import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const AdmissionReceipt = Schema.Struct({ gate: Schema.String })
export const Again = Schema.TaggedStruct("Again", {})
export const Read = Schema.TaggedStruct("Read", {})
export const Close = Schema.TaggedStruct("Close", {})

const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expirations),
  Resource.eraseOnAcknowledged(AdmissionReceipt),
)
const Codes = AccessCode.as("Codes")
export const Issue = Activity.make("Issue", { success: Schema.Struct({ code: AccessCode.Output }) })
export const Check = Activity.make("Check", {
  input: Schema.Struct({ code: AccessCode.Input }),
  success: Schema.String,
})
const rules = Rules.of<typeof Venue>()
class Venue extends State.Compound<Venue>()("Venue") {
  static states = States.make(() => [Open, Closed])
}
export class Open extends State.Compound<Open>()("Open", { result: Schema.optionalKey(Schema.String) }) {
  static states = States.make(() => [Issuing, Ready, Reading])
  static rules = rules(this, ({ provide, on }) => [provide(Codes), on(Close, Closed)])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(Again, Issuing),
    on(Read, Reading, ({ state }) => ({ key: state.key })),
  ])
}
class Reading extends State.Atomic<Reading>()("Reading", { key: Schema.String }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Check, ({ state }) => ({ code: AccessCode.acquire(state.key) })),
    on(Check.Done, Ready, ({ state }) => ({ key: state.key })).update(Open, ({ event }) => ({
      result: event.value,
    })),
    on(Check.Error, Ready, ({ state }) => ({ key: state.key })).update(Open, ({ event }) => ({
      result: event.error.reason,
    })),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
export const chart = Statechart.make(Venue, { accepts: [Again, Read, Close] })
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
