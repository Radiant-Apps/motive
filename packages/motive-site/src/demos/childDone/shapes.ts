import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { RenderJobChart, RenderResult } from "../../lessons/wave2c/charts/done01.js"

const rules = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Batch])
  static rules = rules(this, ({ on }) => [on(State.done(Batch))])
}
class Batch extends State.Compound<Batch>()("Batch") {
  static states = States.make(() => [BatchDone])
}
class BatchDone extends State.Done<BatchDone>()("BatchDone") {}
const worker = Statechart.make(Worker)

class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Left, Right])
}
class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [LeftDone])
}
class LeftDone extends State.Done<LeftDone>()("LeftDone") {}
class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [RightDone])
}
class RightDone extends State.Done<RightDone>()("RightDone") {}
const pair = Statechart.make(Pair)

const openRules = Rules.of<typeof OpenPair>()
class OpenPair extends State.Parallel<OpenPair>()("OpenPair") {
  static states = States.make(() => [Left, Listening])
  static rules = openRules(this, ({ on }) => [on(State.done(Left))])
}
class Listening extends State.Atomic<Listening>()("Listening") {}
const openPair = Statechart.make(OpenPair)

const sync = Statechart.contract({ name: "LiveSync", output: Schema.Never, error: Schema.Never })

export const shapes = {
  direct: {
    label: "Direct",
    site: RenderJobChart.as("Site"),
    code: `class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered])
}
class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}`,
  },
  nested: {
    label: "Nested",
    site: worker.as("Site"),
    code: `class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Batch])
  static rules = rules(this, ({ on }) => [on(State.done(Batch))])
}
class Batch extends State.Compound<Batch>()("Batch") {
  static states = States.make(() => [BatchDone])
}
class BatchDone extends State.Done<BatchDone>()("BatchDone") {}`,
  },
  parallel: {
    label: "Parallel",
    site: pair.as("Site"),
    code: `class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Left, Right])
}
class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [LeftDone])
}
class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [RightDone])
}`,
  },
  open: {
    label: "One open region",
    site: openPair.as("Site"),
    code: `class OpenPair extends State.Parallel<OpenPair>()("OpenPair") {
  static states = States.make(() => [Left, Listening])
  static rules = openRules(this, ({ on }) => [on(State.done(Left))])
}
class Listening extends State.Atomic<Listening>()("Listening") {}`,
  },
  contract: {
    label: "Contract",
    site: sync.as("Site"),
    code: `const LiveSync = Statechart.contract({
  name: "LiveSync",
  output: Schema.Never,
  error: Schema.Never,
})`,
  },
}
export type Shape = keyof typeof shapes
export function inspect(shape: Shape) {
  const { site, code } = shapes[shape]
  const ast = site.spec.output.ast
  const output =
    ast._tag === "Never"
      ? "Schema.Never"
      : ast === RenderResult.ast
        ? "RenderResult"
        : ast._tag === "Objects"
          ? "{ " + ast.propertySignatures.map((p) => String(p.name) + ": Exit").join(", ") + " }"
          : ast._tag
  return { output, present: "Done" in site, code }
}
