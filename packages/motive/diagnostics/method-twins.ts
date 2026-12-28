import { State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
class Root extends State.Parallel<Root>()("Root") {
  static states = States.make(() => [Employer, Employee])
}
class Employer extends State.Compound<Employer>()("Employer") {
  static states = States.make(() => [First])
}
class Employee extends State.Compound<Employee>()("Employee") {
  static states = States.make(() => [Second])
}
class First extends State.Atomic<First>()("Waiting", {
  attempt: Schema.Number.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
}) { number() { return this.attempt } }
class Second extends State.Atomic<Second>()("Waiting", {
  attempt: Schema.Number.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
}) {}
Statechart.make(Root)
