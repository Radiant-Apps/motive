import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Query, Statechart, View } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"
import * as Send from "../../motive/fixtures/Send.js"
import { backends, connect, engine, protocols } from "./transport.js"

const pending = Send.SendChart.at(Send.Sending).select(
  Query.gen(function* () {
    return (yield* Send.Sending).pending.editId
  }),
)
const inbox = ViewRpc.make(
  View.make(Send.SendChart)
    .withView("pending", pending, { schema: Schema.String, error: Schema.Never })
    .withSend(Send.Submit),
)
const first = Send.staged({ editId: "A", submission: "t/A" }, "private A")
const second = Send.staged({ editId: "B", submission: "t/B" }, "private B")

for (const backend of backends)
  for (const protocol of protocols)
    for (const expired of [false, true]) {
      const outcome = expired
        ? "rejects an expired receipt"
        : "recovers a receipt and rejects changed bytes"
      it.effect(backend + " / " + protocol + " / Send " + outcome + " while B is pending", () =>
        Effect.gen(function* () {
          const preparing = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const finished = yield* Deferred.make<void>()
          const prepared: string[] = []
          const ids: Array<string | undefined> = []
          const services = Layer.mergeAll(
            Layer.succeed(Send.DecodeRevision)(Number),
            Layer.succeed(Send.EncodeRevision)(String),
            Send.Submission.toLayer(
              Send.Submission.of({
                acquire: ({ key }) => Effect.succeed({ text: "private " + key.slice(2) }),
                release: () => Effect.void,
                releaseGrant: () => Effect.void,
                settle: ({ key }) =>
                  key === "t/B" ? Effect.asVoid(Deferred.succeed(finished, undefined)) : Effect.void,
              }),
            ),
            Send.Transcript.toLayer(
              Send.Transcript.of({
                prepare: ({ material }) =>
                  Effect.gen(function* () {
                    prepared.push(material.append)
                    if (material.base === 1) {
                      yield* Deferred.succeed(preparing, undefined)
                      yield* Deferred.await(release)
                    }
                    return material.base + 1
                  }),
                abandon: () => Effect.void,
                settle: () => Effect.void,
              }),
            ),
          )
          const handlers = inbox.toLayer({
            authorize: (request) =>
              Effect.sync(() => {
                if (request.operation === "send") ids.push(request.payload.messageId)
              }),
          })
          yield* Send.AuditChart.register({ activities: { Scan: () => Effect.void } })
          yield* Layer.build(Send.bindings.pipe(Layer.provide(services)))
          const local = (yield* Send.SendChart.client)(Statechart.id("thread"))
          yield* local.start({ thread: "t", head: 0 }).pipe(Effect.provide(services))
          const { rpc } = yield* connect(protocol, inbox.group).pipe(Effect.provide(handlers))
          const original = yield* inbox.client(rpc, "thread").send.Submit(first)
          expect(original).toEqual({
            _tag: "Handled",
            position: { chart: "Send", instance: "thread", seq: 2 },
          })
          const retry = inbox.client(rpc, "thread")
          const next = yield* retry.send.Submit(second)
          yield* Deferred.await(preparing)
          if (expired) {
            expect(yield* Effect.flip(retry.send.Submit(first))).toMatchObject({
              _tag: "ReceiptExpired",
              address: "Submit",
              key: "A",
            })
          } else {
            expect(yield* retry.send.Submit(first)).toEqual(original)
            const changed = Send.staged(first.edit, "different bytes")
            expect(yield* Effect.flip(retry.send.Submit(changed))).toMatchObject({
              _tag: "Conflict",
              address: "Submit",
              key: "A",
            })
          }
          expect(ids).toEqual(expired ? ["A", "B", "A"] : ["A", "B", "A", "A"])
          expect(yield* retry.read("pending", { after: next.position })).toEqual(Option.some("B"))
          yield* Deferred.succeed(release, undefined)
          yield* Deferred.await(finished)
          expect(yield* retry.read("pending")).toEqual(Option.none())
          expect(prepared).toEqual(["private A", "private B"])
        }).pipe(Effect.scoped, Effect.provide(engine(backend, expired)), TestClock.withLive),
      )
    }
