import { Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Refresh = Schema.TaggedStruct("Refresh", {})

const rules = Rules.of<typeof Board>()

export class Board extends State.Atomic<Board>()("Board") {
  static rules = rules(this, ({ on }) => [on(Refresh)])
}

export const BoardChart = Statechart.make(Board, { accepts: Refresh })
