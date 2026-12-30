import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { Enqueue, IndexJob, Resize } from "../../lessons/wave2c/charts/epochs02.js"

export const Guard = Schema.TaggedStruct("Guard", {})
export const Jobs = IndexJob.each("Jobs")
const rules = Rules.of<typeof JobQueue>()
export class JobQueue extends State.Compound<JobQueue>()("JobQueue", {
  queue: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["A", "B", "C", "D", "E"])),
  ),
  width: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
  guarded: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static states = States.make(() => [Working, Drained])
  // Keep observing queued notifications even when Settled exits Working.
  static rules = rules(this, ({ on }) => [on(Jobs.MemberAdded), on(Jobs.MemberRemoved), on(Jobs.Empty)])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Jobs,
      Query.gen(function* () {
        const { queue, width } = yield* JobQueue
        return new Map(queue.slice(0, width).map((key) => [key, key]))
      }),
    ),
    on(Enqueue).update(JobQueue, ({ target, event }) => ({ queue: [...target.queue, event.job] })),
    on(Resize).update(JobQueue, ({ event }) => ({ width: event.width })),
    on(Guard).update(JobQueue, ({ target }) => ({ guarded: !target.guarded })),
    on(Jobs.MemberDone).update(JobQueue, ({ target, event }) => ({
      queue: target.queue.filter((key) => key !== event.key),
    })),
    on(Jobs.Settled, Drained).when(
      Query.gen(function* () {
        const { guarded, queue } = yield* JobQueue
        return !guarded || queue.length === 0
      }),
    ),
    on(Jobs.Settled),
  ])
}
class Drained extends State.Atomic<Drained>()("Drained") {}
export const QueueChart = Statechart.make(JobQueue, { accepts: [Enqueue, Resize, Guard] })
