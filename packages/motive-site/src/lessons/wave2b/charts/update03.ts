import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChangeMessage = Schema.TaggedStruct("ChangeMessage", { message: Schema.String })

const rules = Rules.of<typeof Sign>()

export class Sign extends State.Atomic<Sign>()("Sign", {
  message: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Welcome"))),
  revision: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  foldedMessage: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(ChangeMessage)
      .update(Sign, ({ event }) => ({ message: event.message }))
      .update(Sign, ({ target }) => ({ foldedMessage: target.message, revision: target.revision + 1 })),
  ])
}

export const SignChart = Statechart.make(Sign, { accepts: ChangeMessage })
