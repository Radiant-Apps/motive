import { Activity, Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
import { ChildProbe, Version } from "./probe.js"

export const Both = Schema.TaggedStruct("Both", {})
export const PrepOnly = Schema.TaggedStruct("PrepOnly", {})

const AuditWork = Activity.make("AuditWork", { input: Version, success: Schema.Never })
const Timeout = Timer.relative("Timeout", { input: Schema.Struct({ ms: Schema.Int }) })

const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Run])
}
class Run extends State.Parallel<Run>()("Run") {
  static states = States.make(() => [Setup, Worker])
  static rules = rules(this, ({ on }) => [on(Both, Run).reenter()])
}

// A parallel state cannot be the retained compound domain of Prep's re-entry.
// Give Prep a local domain so that PrepOnly leaves the Worker instance intact.
class Setup extends State.Compound<Setup>()("Setup") {
  static states = States.make(() => [Prep])
}
export class Prep extends State.Atomic<Prep>()("Prep", {
  version: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
  sawWorker: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("none"))),
}) {
  static rules = rules(this, ({ spawn, invoke, arm, entry, on }) => [
    spawn(ChildProbe, ({ state }) => ({ version: state.version })),
    invoke(AuditWork, ({ state }) => ({ version: state.version })),
    arm(Timeout, ({ state }) => ({ ms: state.version * 1000 })),
    entry().update(
      Prep,
      Query.gen(function* () {
        const worker = yield* Query.option(Worker)
        return { version: 2, sawWorker: Option.isSome(worker) ? worker.value.mark : "none" }
      }),
    ),
    on(Timeout.Done),
    on(PrepOnly, Prep).reenter(),
  ])
}
export class Worker extends State.Atomic<Worker>()("Worker", {
  mark: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("fresh"))),
}) {
  static rules = rules(this, ({ exit }) => [exit().update(Worker, () => ({ mark: "departing" }))])
}

export const JobChart = Statechart.make(Job, { accepts: [Both, PrepOnly] })
