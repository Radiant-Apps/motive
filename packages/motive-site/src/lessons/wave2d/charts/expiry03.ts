import { Activity, Resource, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const AdmissionReceipt = Schema.Struct({ gate: Schema.String })
export const Again = Schema.TaggedStruct("Again", {})

export const CodeAdmitted = Schema.TaggedStruct("CodeAdmitted", {
  key: Schema.String,
  evidence: AdmissionReceipt,
})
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
  static rules = rules(this, ({ provide, on }) => [
    provide(Codes),
    on(CodeAdmitted).acknowledge(Codes, ({ event }) => ({ key: event.key, evidence: event.evidence })),
  ])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Issue),
    on(Issue.Done, Ready, ({ event }) => ({ key: event.value.code })),
    on(Issue.Error),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready", { key: Schema.String }) {
  static rules = rules(this, ({ on }) => [on(Again, Issuing)])
}

export const chart = Statechart.make(Venue, { accepts: [Again, CodeAdmitted] })
export const options = { timers: { Retention: 100 } }
export const prepared = { code: "code-1" }

export const simulation = Simulator.make(chart, options)
