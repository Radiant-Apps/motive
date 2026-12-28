import { Query, Rules, type Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const Recurse = Schema.TaggedStruct("Recurse", {})
export const Fall = Timer.relative("Fall")
export const Rise = Timer.relative("Rise")

// A chamber may hold another chamber. The contract says how deep that can go.
export const Self = Statechart.contract({
  name: "Chamber",
  output: Schema.Int,
  error: Schema.Never,
  accepts: [Recurse],
  recursive: { maximumDepth: 3 },
})
const Inner = Self.each("Inner")

const rules = Rules.of<typeof Chamber>()
export class Chamber extends State.Compound<Chamber>()("Chamber") {
  static states = States.make(() => [Level, Falling, Open, Rising, Closed])
}
class Level extends State.Atomic<Level>()("Level") {
  static rules = rules(this, ({ on, always }) => [
    on(Recurse, Falling),
    always(Falling).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}
export class Falling extends State.Atomic<Falling>()("Falling") {
  static rules = rules(this, ({ arm, on }) => [arm(Fall), on(Fall.Done, Open)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Inner, () => ["next"]),
    on(Inner.MemberDone, Rising, () => ({ refused: null })),
    // Depth 4 is never born. Its parent hears why.
    on(Inner.MemberDefect, Rising, ({ event }) => ({ refused: event.defect })),
  ])
}
export class Rising extends State.Atomic<Rising>()("Rising", { refused: Schema.Unknown }) {
  static rules = rules(this, ({ arm, on }) => [arm(Rise), on(Rise.Done, Closed, Self.depth)])
}
class Closed extends State.Done<Closed>()("Closed", Schema.Int) {}

export const ChamberChart = Self.make(Chamber)

/** Tell a waiting chamber that the one inside it has closed. */
export function rejoin(parent: Simulator.Simulator<typeof ChamberChart>, depth: number) {
  return parent.resolveChild<typeof Inner>(Inner, "next", depth)
}
