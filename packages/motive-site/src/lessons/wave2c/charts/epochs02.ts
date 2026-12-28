import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Enqueue = Schema.TaggedStruct("Enqueue", { job: Schema.String })
export const Resize = Schema.TaggedStruct("Resize", { width: Schema.Int.check(Schema.isGreaterThan(0)) })
export const IndexJob = Activity.make("IndexJob", { input: Schema.String, success: Schema.Void })
export const Jobs = IndexJob.batch("Jobs")

const rules = Rules.of<typeof JobQueue>()
export class JobQueue extends State.Compound<JobQueue>()("JobQueue", {
  queue: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["A", "B", "C", "D", "E"])),
  ),
  width: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
}) {
  static states = States.make(() => [Working, Drained])
}
export class Working extends State.Atomic<Working>()("Working") {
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
    on(Jobs.MemberDone).update(JobQueue, ({ target, event }) => ({
      queue: target.queue.filter((key) => key !== event.key),
    })),
    on(Jobs.Done, Working)
      .reenter()
      .when(
        Query.gen(function* () {
          return (yield* JobQueue).queue.length > 0
        }),
      ),
    on(Jobs.Done, Drained),
  ])
}
export class Drained extends State.Atomic<Drained>()("Drained") {}
export const QueueChart = Statechart.make(JobQueue, { accepts: [Enqueue, Resize] })
