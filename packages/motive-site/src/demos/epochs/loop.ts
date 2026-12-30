import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { Enqueue, Jobs, Resize } from "../../lessons/wave2c/charts/epochs02.js"

const rules = Rules.of<typeof JobQueue>()
export class JobQueue extends State.Compound<JobQueue>()("JobQueue", {
  queue: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["A"]))),
  width: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
}) {
  static states = States.make(() => [Working])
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
    on(Jobs.MemberDone).update(JobQueue, ({ target, event }) => ({
      queue: target.queue.filter((key) => key !== event.key),
    })),
    on(Jobs.Done, Working).reenter(),
  ])
}
export const QueueChart = Statechart.make(JobQueue, { accepts: [Enqueue, Resize] })
export { Jobs }
