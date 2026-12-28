import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChangeMessage = Schema.TaggedStruct("ChangeMessage", {
  message: Schema.Trim.check(Schema.isNonEmpty()),
})

const rules = Rules.of<typeof Board>()

export class Board extends State.Atomic<Board>()("Board", {
  message: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Welcome"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(ChangeMessage).update(Board, ({ event }) => ({ message: event.message })),
  ])
}

export const BoardChart = Statechart.make(Board, { accepts: ChangeMessage })
