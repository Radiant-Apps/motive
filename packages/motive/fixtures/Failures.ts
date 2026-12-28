import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Revision } from "./Send.js"

export const Changed = Schema.TaggedStruct("Changed", { revision: Revision })
const Failed = Schema.Union([Changed, Schema.TaggedStruct("Closed", {})])
const Task = Activity.make("Task", { success: Schema.Never, error: Failed })
const work = Rules.of<typeof Worker>()
export class Worker extends State.Atomic<Worker>()("Worker") {
  static rules = work(this, ({ on, invoke }) => [
    invoke(Task),
    on(Task.Error, ({ match }) => match.tag("Changed", (then) => then.escalate()).orElse()),
  ])
}
export const worker = Statechart.make(Worker)
const parentRules = Rules.of<typeof Parent>()
export class Parent extends State.Atomic<Parent>()("Parent") {
  static rules = parentRules(this, ({ on, spawn }) => [
    spawn(worker),
    on(worker.Error, ({ match }) => match.when(() => false).orElse((then) => then.escalate())),
  ])
}
export const parent = Statechart.make(Parent)
const Tasks = Task.each("Tasks")
const batchRules = Rules.of<typeof Batch>()
export class Batch extends State.Atomic<Batch>()("Batch") {
  static rules = batchRules(this, ({ on, invoke }) => [
    invoke(Tasks, () => ["alpha"]),
    on(Tasks.MemberError, ({ match }) =>
      match
        .when(
          () => true,
          (then) => then.escalate(),
        )
        .orElse(),
    ),
  ])
}
export const batch = Statechart.make(Batch)
const broken = Rules.of<typeof Outer>()
export class Outer extends State.Compound<Outer>()("Outer") {
  static states = States.make(() => [Inner])
}
export class Inner extends State.Compound<Inner>()("Inner") {
  static states = States.make(() => [Stopped])
  static rules = broken(this, ({ on }) => [on(State.error(Inner)).escalate()])
}
export class Stopped extends State.Error<Stopped>()("Stopped", Changed) {}
export const nested = Statechart.make(Outer, {
  input: Schema.Void,
  init: () => [new Stopped({ error: Changed.make({ revision: 7 }) })],
})
