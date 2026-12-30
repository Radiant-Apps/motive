import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Crash = Schema.TaggedStruct("Crash", {})
const Closed = Schema.TaggedStruct("Closed", {})

export const Revision = Resource.make("Revision", { key: Schema.String, resource: Schema.String })
export const Watch = Activity.make("Watch", {
  input: Schema.Struct({ draft: Revision.Input }),
  success: Schema.Never,
})
export const Write = Activity.make("Write", { success: Schema.Struct({ revision: Revision.Output }) })

const rules = Rules.of<typeof PublishJob>()
export class PublishJob extends State.Compound<PublishJob>()("PublishJob", {
  marker: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("start"))),
}) {
  static states = States.make(() => [Active, Published, Rejected])
  static rules = rules(this, ({ exit, provide }) => [
    provide(Revision),
    exit()
      .update(PublishJob, ({ target }) => ({ marker: target.marker + ":terminal" }))
      .emit(Closed),
  ])
}
class Active extends State.Compound<Active>()("Active") {
  static states = States.make(() => [Working, Broken])
  static rules = rules(this, ({ on }) => [on(State.error(Active)).escalate()])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, exit, on }) => [
    invoke(Watch, () => ({ draft: Revision.acquire("draft") })),
    invoke(Write),
    on(Watch.Error).escalate(),
    on(Write.Error).escalate(),
    on(Write.Done),
    exit().update(PublishJob, ({ target }) => ({ marker: target.marker + ":exited" })),
    on(
      Finish,
      Published,
      Query.gen(function* () {
        return (yield* PublishJob).marker
      }),
    ),
    on(Fail, Rejected, () => "invalid"),
    on(Crash, Broken, () => "lost connection"),
  ])
}
class Broken extends State.Error<Broken>()("Broken", Schema.String) {}
class Published extends State.Done<Published>()("Published", Schema.String) {}
class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
export const PublishJobChart = Statechart.make(PublishJob, { accepts: [Finish, Fail, Crash] })
