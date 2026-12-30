import { StatechartEngine as Engine } from "@radiantops/motive"
import { Effect, References, Schema } from "effect"
import { expect, it } from "vitest"
import { openCustomer } from "../src/demos/viewsRpc/customer.js"
import { openOperator } from "../src/demos/viewsRpc/operator.js"
import { openUnary } from "../src/demos/viewsRpc/unary.js"

it("keeps one observation open through equal writes, then revokes before deduplication", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openCustomer
        const refused = yield* act("resolve")
        expect(refused).toMatchObject({ seq: 1, lastCommand: "resolve" })
        expect(refused.last).toEqual({
          _tag: "EventRefused",
          chartName: "Ticket",
          instanceId: "T-42",
          address: "Resolve",
        })
        yield* act("sam")
        const note = yield* act("note")
        expect(note.note).toBe("Billing reviewed the credit at #3")
        expect(note.path).toBe("Ticket → Working → Assigned")
        expect(note.last).toEqual({
          _tag: "Handled",
          position: { chart: "Ticket", instance: "T-42", seq: 3 },
        })
        expect(note.log).toEqual(["None #1", 'Some("Sam") #2', "seq #3 suppressed (equal encoded value)"])
        expect(note.read).toBe('Some("Sam") #3')
        expect((yield* act("policy")).lastCommand).toBe("note")
        expect(yield* act("lee")).toMatchObject({
          seq: 3,
          lastCommand: "lee",
          last: { _tag: "AccessDenied" },
          read: "AccessDenied",
        })
        yield* act("policy")
        yield* act("authorize")
        const revoked = yield* act("note")
        expect(revoked.log.at(-1)).toBe("Stream closed at #4: AccessRevoked (wire ViewRefused)")
        expect(revoked.read).toBe("AccessRevoked")
        yield* act("authorize")
        expect((yield* act("lee")).log).toEqual(revoked.log)
      }),
    ),
  ))

it("delivers absence when the ticket leaves Assigned", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openCustomer
        yield* act("lee")
        expect((yield* act("resolve")).log).toEqual(["None #1", 'Some("Lee") #2', "None #3"])
      }),
    ),
  ))

it("routes real HTTP bodies through admission, key checks, and the receipt store", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openUnary
        const sent = yield* act("Start")
        expect(sent).toMatchObject({
          action: "Start",
          status: 200,
          seq: 2,
          advanced: true,
          event: { _tag: "ApproveCredit", amount: 50, creditId: "cred-7" },
          matches: true,
        })
        expect(JSON.parse(sent.text)).toEqual({
          _tag: "Handled",
          position: { chart: "Ticket", instance: "T-42", seq: 2 },
        })
        expect(yield* act("replay")).toMatchObject({
          action: "replay",
          text: sent.text,
          status: 200,
          seq: 2,
          advanced: false,
        })
        expect(yield* act("reuse")).toMatchObject({
          text: expect.stringContaining("Conflict"),
          status: 409,
          matches: true,
          event: { amount: 90 },
          seq: 2,
        })
        expect(yield* act("tamper")).toMatchObject({
          text: expect.stringContaining("ProviderIdentityHeaderViolation"),
          status: 400,
          matches: false,
          advanced: false,
          seq: 2,
        })
      }),
    ),
  ))

it("isolates cold reads and traces authorization and incident redaction", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openOperator
        expect(yield* act("customer")).toMatchObject({
          response: { _tag: "InstanceParked" },
          trace: ["authorize", "Engine"],
        })
        expect(yield* act("headCheckpoint")).toMatchObject({
          response: {
            status: "parked",
            seq: 1,
            through: 0,
            head: {
              version: 1,
              status: "Running",
              providers: {},
              states: { "state:Ticket/": { _tag: "Ticket", internalNote: "VIP tier, credit cap $200" } },
              work: {
                "mount:state:Ticket%2f/Activity/NotifyBilling": {
                  token: expect.any(String),
                  single: { status: "Running", input: null, attempt: 1 },
                },
              },
            },
          },
          trace: ["authorize", "Storage"],
        })
        const journal = yield* act("parkJournal")
        expect(yield* act("incident")).toMatchObject({
          response: { _tag: "AccessDenied" },
          trace: ["authorize"],
        })
        const wired = yield* act("redact")
        expect(wired.trace).toEqual(["authorize", "Engine", "redactIncident"])
        expect(wired.response).toMatchObject({
          occurredAt: expect.any(Number),
          cause: [{ kind: "Die", index: 0 }],
          duties: [expect.objectContaining({ destination: "[redacted]" })],
        })
        const { occurredAt } = yield* Schema.decodeUnknownEffect(Engine.Incident)(wired.response)
        expect(journal.response).toMatchObject([{ seq: 1, occurredAt: new Date(occurredAt).toISOString() }])
        expect(JSON.stringify(wired.response)).not.toMatch(/undeclared|sk_live|Stripe/u)
        expect(yield* act("listParked")).toMatchObject({
          trace: ["authorize", "Engine", "redactIncident"],
          response: [wired.response],
        })
        const omitted = yield* act("redact")
        expect(omitted).toMatchObject({
          operation: "listParked",
          trace: ["authorize", "Engine"],
          response: [{ cause: [{ kind: "Die", index: 0 }], duties: [{ destination: "Outcome" }] }],
        })
        expect(JSON.stringify(omitted.response)).not.toMatch(/sk_live|Stripe/u)
      }).pipe(Effect.provideService(References.MinimumLogLevel, "None")),
    ),
  ))
