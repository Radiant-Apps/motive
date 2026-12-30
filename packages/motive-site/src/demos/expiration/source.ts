// Verbatim lab modules checked by expiration.test.ts.
export const venueSource = `import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const AdmissionReceipt = Schema.Struct({ gate: Schema.String })
const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", {
  key: Schema.String,
  resource: Schema.String,
}).pipe(Resource.expires(Expirations), Resource.eraseOnAcknowledged(AdmissionReceipt))

export const Again = Schema.TaggedStruct("Again", {})
export const Read = Schema.TaggedStruct("Read", {})
export const Close = Schema.TaggedStruct("Close", {})
export const Reopen = Schema.TaggedStruct("Reopen", {})
export const CodeAdmitted = Schema.TaggedStruct("CodeAdmitted", {
  key: Schema.String,
  evidence: AdmissionReceipt,
})

export function venue(consume = false): {
  VenueChart: Statechart.AnyStatechart
  Issue: Activity.Any
  Check: Activity.Any
} {
  const Code = consume ? Resource.consumeOnSuccess(AccessCode) : AccessCode
  const Codes = Code.as("Codes")
  const Issue = Activity.make("Issue", { success: Schema.Struct({ code: Code.Output }) })
  const Check = Activity.make("Check", {
    input: Schema.Struct({ code: Code.Input }),
    success: Schema.String,
  })

  const rules = Rules.of<typeof Venue>()
  class Venue extends State.Compound<Venue>()("Venue") {
    static states = States.make(() => [Open, Closed])
  }
  class Open extends State.Compound<Open>()("Open") {
    static states = States.make(() => [Ready, Issuing, Reading])
    static rules = rules(this, ({ provide, on }) => [
      provide(Codes),
      on(Close, Closed),
      on(CodeAdmitted).acknowledge(Codes, ({ event }) => ({
        key: event.key,
        evidence: event.evidence,
      })),
    ])
  }
  class Ready extends State.Atomic<Ready>()("Ready") {
    static rules = rules(this, ({ on }) => [on(Again, Issuing), on(Read, Reading)])
  }
  class Issuing extends State.Atomic<Issuing>()("Issuing") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Issue),
      on(Issue.Done, Ready),
      on(Issue.Error, Ready),
    ])
  }
  class Reading extends State.Atomic<Reading>()("Reading") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Check, () => ({ code: Code.acquire("code-1") })),
      on(Check.Done, Ready),
      on(Check.Error, Ready),
    ])
  }
  class Closed extends State.Atomic<Closed>()("Closed") {
    static rules = rules(this, ({ on }) => [on(Reopen, Open)])
  }
  const VenueChart = Statechart.make(Venue, { accepts: [Again, Read, Close, Reopen, CodeAdmitted] })
  return { VenueChart, Issue, Check }
}`
export const storeSource = `import { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { AccessCode } from "./venue.js"

type Code = typeof AccessCode.source
export function codeStore() {
  const cells = new Map<string, Resource.SettlementCell<string>>()
  const staged = new Map<string, Map<string, string>>()
  let loads = 0
  const hooks = AccessCode.of({
    prepare: ({ grant, path, material }: Resource.Operation<Code> & { material: string }) =>
      Effect.sync(() => {
        const paths = staged.get(grant.id) ?? new Map<string, string>()
        paths.set(JSON.stringify(path), material)
        staged.set(grant.id, paths)
        return "code-1"
      }),
    abandon: ({ grant }: Resource.Operation<Code>) =>
      Effect.sync(() => {
        staged.delete(grant.id)
      }),
    settle: (op: Resource.Settlement<Code>) =>
      Effect.sync(() => {
        const key = JSON.stringify([op.provider, op.key])
        const paths = staged.get(op.grant.id)
        const path = JSON.stringify(op.path)
        const next = Resource.orderedSettlement(cells.get(key), op, () => {
          loads++
          const material = paths?.get(path)
          if (material === undefined) throw new Error("Missing material for " + op.key)
          return material
        })
        cells.set(key, next)
        if (op._tag === "Publish" && paths) {
          paths.delete(path)
          if (!paths.size) staged.delete(op.grant.id)
        }
      }),
  })
  return { hooks, cells, staged, loads: () => loads }
}`
