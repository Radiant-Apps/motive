import { Rules, State, Statechart, issues } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Permit = Schema.TaggedStruct("Permit", { api: Schema.Boolean, identity: Schema.Boolean })
const rules = Rules.of<typeof Revision>()
export class Revision extends State.Atomic<Revision>()("Revision", {
  api: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
  identity: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Permit).update(Revision, ({ event }) => ({
      api: event.api,
      identity: event.identity,
    })),
  ])
}
export const chart = Statechart.make(Revision, { accepts: [Permit] })
export const graph = issues(chart).map((item) => item._tag)
