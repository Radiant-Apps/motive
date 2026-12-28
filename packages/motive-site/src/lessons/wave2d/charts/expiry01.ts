import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const AdmissionReceipt = Schema.Struct({ gate: Schema.String })

const Expirations = Timer.relative("Retention", { input: Schema.String }).each("Expirations")
export const AccessCode = Resource.make("AccessCode", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expirations),
  Resource.eraseOnAcknowledged(AdmissionReceipt),
)
const Codes = AccessCode.as("Codes")
export const Issue = Activity.make("Issue", { success: Schema.Struct({ code: AccessCode.Output }) })

const rules = Rules.of<typeof Venue>()
class Venue extends State.Compound<Venue>()("Venue") {
  static states = States.make(() => [Open])
}
export class Open extends State.Compound<Open>()("Open") {
  static states = States.make(() => [Issuing, Ready])
  static rules = rules(this, ({ provide }) => [provide(Codes)])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {}

export const chart = Statechart.make(Venue)
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
