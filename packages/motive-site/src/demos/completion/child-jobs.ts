import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const CancelAll = Schema.TaggedStruct("CancelAll", {})
export const SendAgain = Schema.TaggedStruct("SendAgain", {})
const Finish = Schema.TaggedStruct("Finish", {})

const worker = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Busy, Complete])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = worker(this, ({ on }) => [on(Finish, Complete)])
}
class Complete extends State.Done<Complete>()("Complete") {}
export const WorkerChart = Statechart.make(Worker, { accepts: [Finish] })

export const Jobs = WorkerChart.batch("Jobs")
const rules = Rules.of<typeof Queue>()
export class Queue extends State.Compound<Queue>()("Queue", {
  sends: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Processing, Stopped, Finished])
}
class Processing extends State.Atomic<Processing>()("Processing") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Jobs, () => ["legal", "editorial"]),
    on(Jobs.Done, Finished),
    on(CancelAll, Stopped),
    on(SendAgain)
      .update(Queue, ({ target }) => ({ sends: target.sends + 1 }))
      .send(Jobs.events.Finish, ({ to }) => to("legal")),
  ])
}
class Stopped extends State.Atomic<Stopped>()("Stopped") {}
class Finished extends State.Atomic<Finished>()("Finished") {}
export const JobsChart = Statechart.make(Queue, { accepts: [CancelAll, SendAgain] })
