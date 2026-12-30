import { Query, Rules, Selection, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const ReopenPacking = Schema.TaggedStruct("ReopenPacking", {})
const PrintLabel = Schema.TaggedStruct("PrintLabel", {})
const VoidLabel = Schema.TaggedStruct("VoidLabel", {})
const rules = Rules.of<typeof PackingStation>()

export class PackingStation extends State.Parallel<PackingStation>()("PackingStation", {
  stationId: Schema.String,
}) {
  static states = States.make(() => [Picking, Labeling])
}
export class Picking extends State.Compound<Picking>()("Picking", {
  picker: Schema.String,
  passes: Schema.Int,
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(FinishPacking, Ready).update(Picking, ({ target }) => ({ passes: target.passes + 1 })),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [
    on(ReopenPacking, Collecting, () => ({ items })).update(Picking, ({ target }) => ({
      passes: target.passes + 1,
    })),
  ])
}
export class Labeling extends State.Compound<Labeling>()("Labeling", {
  prints: Schema.Int,
  voids: Schema.Int,
}) {
  static states = States.make(() => [Unlabeled, Printed])
}
class Unlabeled extends State.Atomic<Unlabeled>()("Unlabeled") {
  static rules = rules(this, ({ on }) => [
    on(PrintLabel, Printed, () => ({ carrier: "Ground" })).update(Labeling, ({ target }) => ({
      prints: target.prints + 1,
    })),
  ])
}
class Printed extends State.Atomic<Printed>()("Printed", { carrier: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(VoidLabel, Unlabeled).update(Labeling, ({ target }) => ({ voids: target.voids + 1 })),
  ])
}

const items = ["label", "seal"]
export const StationChart = Statechart.make(PackingStation, {
  accepts: [FinishPacking, ReopenPacking, PrintLabel, VoidLabel],
  input: Schema.Struct({ stationId: Schema.String }),
  init: ({ input }) => [
    new PackingStation(input),
    new Picking({ picker: "Mina", passes: 0 }),
    new Collecting({ items }),
    new Labeling({ prints: 0, voids: 0 }),
  ],
})

const atomic = StationChart.at(Collecting).select()
const compound = StationChart.at(Picking).select()
const child = StationChart.at(Picking).select(Query.substate(Picking))
const parallel = StationChart.at(PackingStation).select()
const regions = StationChart.at(PackingStation).select(Query.substates(PackingStation))
const labeling = StationChart.at(Labeling).select(Query.substate(Labeling))

export const shapeIds = ["atomic", "compound", "child", "parallel", "regions"] as const
export type Shape = (typeof shapeIds)[number]
const regionType = "{ readonly Picking: Picking; readonly Labeling: Labeling }"
export const shapes = {
  atomic: ["at(Atomic)", "StationChart.at(Collecting).select()", "Option<Collecting>"],
  compound: [
    "at(Compound)",
    "StationChart.at(Picking).select()",
    "Option<{ readonly state: Picking; readonly substate: Collecting | Ready }>",
  ],
  child: [
    "Query.substate",
    "StationChart.at(Picking).select(Query.substate(Picking))",
    "Option<Collecting | Ready>",
  ],
  parallel: [
    "at(Parallel)",
    "StationChart.at(PackingStation).select()",
    "Option<{ readonly state: PackingStation; readonly substates: " + regionType + " }>",
  ],
  regions: [
    "Query.substates",
    "StationChart.at(PackingStation).select(Query.substates(PackingStation))",
    "Option<" + regionType + ">",
  ],
} as const

export function startStation() {
  return Effect.runSync(Simulator.make(StationChart, { input: { stationId: "Bay-4" } }))
}
type Run = ReturnType<typeof startStation>
const commands = {
  FinishPacking: FinishPacking.make({}),
  ReopenPacking: ReopenPacking.make({}),
  PrintLabel: PrintLabel.make({}),
  VoidLabel: VoidLabel.make({}),
}
export type StationCommand = keyof typeof commands
export function sendStation(run: Run, command: StationCommand) {
  return Result.getOrThrow(run.send(commands[command]))
}
export function stationReads({ snapshot }: Run) {
  return {
    atomic: Selection.option(atomic, snapshot),
    compound: Selection.option(compound, snapshot),
    child: Selection.option(child, snapshot),
    parallel: Selection.option(parallel, snapshot),
    regions: Selection.option(regions, snapshot),
    labeling: Selection.option(labeling, snapshot),
  }
}
