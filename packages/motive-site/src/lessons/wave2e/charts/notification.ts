import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

const Notify = Schema.TaggedStruct("Notify", {})
const MailRequested = Schema.TaggedStruct("MailRequested", {})
const rules = Rules.of<typeof Notification>()
export class Notification extends State.Compound<Notification>()("Notification") {
  static states = States.make(() => [Draft, Requested])
}
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [on(Notify, Requested).emit(MailRequested)])
}
class Requested extends State.Atomic<Requested>()("Requested") {}
export const NotificationChart = Statechart.make(Notification, { accepts: Notify })
export const investigate = Effect.gen(function* () {
  const start = yield* Simulator.make(NotificationChart, { name: "42" })
  const sent = Result.getOrThrow(start.send(Notify.make({})))
  const step = sent.trace.at(-1)!.step!
  const actionIndex = step.plan.findIndex((item) => item._tag === "Emit")
  return { sent, actionIndex, seq: step.snapshot.seq }
})
