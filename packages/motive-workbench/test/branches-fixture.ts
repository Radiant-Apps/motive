import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import * as DiagramModel from "@radiantops/motive-ui/DiagramModel"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { Cause, Effect, Schema } from "effect"
import {
  branchWitness,
  Call,
  Decide,
  LoanChart,
  Reset,
  SessionChart,
} from "../../motive/fixtures/Branches.js"
import { read, record } from "./diagram-fixture.js"

export const loan = ReadModel.projectStatechart(LoanChart)

const Submit = Schema.TaggedStruct("Submit", { urgent: Schema.Boolean })
/** The edited version puts a rule before the one that the first version ran. */
function desk(edited: boolean) {
  const rules = Rules.of<typeof Desk>()
  class Desk extends State.Compound<Desk>()("Desk") {
    static states = States.make(() => [Draft, Review, FastTrack])
  }
  class Draft extends State.Atomic<Draft>()("Draft") {
    static rules = rules(this, ({ on }) =>
      edited
        ? [on(Submit, FastTrack).when(({ event }) => event.urgent), on(Submit, Review)]
        : [on(Submit, Review)],
    )
  }
  class Review extends State.Atomic<Review>()("Review") {}
  class FastTrack extends State.Atomic<FastTrack>()("FastTrack") {}
  return Statechart.make(Desk, { accepts: [Submit] })
}
export const edited = ReadModel.projectStatechart(desk(true))

const rowsOf = (chart: Statechart.AnyStatechart, events: readonly { readonly _tag: string }[]) =>
  Effect.gen(function* () {
    let head = yield* Simulator.make(chart)
    for (const event of events) head = read(head.send(event))
    return head.trace.flatMap(record)
  })
export const signalsOf = (model: ReadModel.StatechartReadModel, row: ReadModel.InspectStepRow) =>
  read(
    DiagramModel.projectSelectedSignals(
      read(DiagramModel.buildSemanticIndex(model)),
      read(ReadModel.projectSelectedMacrostep(row, model)),
    ),
  )

/** One retained step for every way a match can choose. */
export const branchRows = rowsOf(
  LoanChart,
  branchWitness.map(({ event }) => event),
)
/** The first branch of Decide runs three times and the second once. */
export const observed = Effect.map(
  rowsOf(
    LoanChart,
    [5, 6, 7, 500].flatMap((amount) => [Decide.make({ amount }), Reset.make({})]),
  ),
  (rows) =>
    read(
      ReadModel.projectTemporalIndex({
        model: loan,
        rows,
        retainedStartSeq: 1,
        coherentHeadSeq: rows.length,
      }),
    ),
)
/** A step that the first version saved, for reading with the edited one. */
export const foreignRow = Effect.map(
  rowsOf(desk(false), [Submit.make({ urgent: false })]),
  (rows) => rows[1]!,
)

const Knock = Schema.TaggedStruct("Knock", { late: Schema.Boolean })
const gateRules = Rules.of<typeof Gate>()
class Gate extends State.Compound<Gate>()("Gate") {
  static states = States.make(() => [Open, Shut])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = gateRules(this, ({ on }) => [
    on(Knock, ({ match }) =>
      match
        .when(
          ({ event }) => event.late,
          (then) => then(Shut),
        )
        .orElse((then) => then(Open)),
    ),
  ])
}
class Shut extends State.Atomic<Shut>()("Shut") {}
const gateChart = Statechart.make(Gate, { accepts: [Knock] })
export const gate = ReadModel.projectStatechart(gateChart)
/** The branch that ran targets the state it was already in. */
export const selfRow = Effect.map(rowsOf(gateChart, [Knock.make({ late: false })]), (rows) => rows[1]!)

const Fill = Schema.TaggedStruct("Fill", {})
const Shake = Schema.TaggedStruct("Shake", {})
const shelfRules = Rules.of<typeof Shelf>()
class Shelf extends State.Compound<Shelf>()("Shelf") {
  static states = States.make(() => [Box])
}
class Box extends State.Compound<Box>()("Box") {
  static states = States.make(() => [Empty, Full])
  static rules = shelfRules(this, ({ on }) => [
    on(Fill, ({ match }) =>
      match
        .when(
          () => true,
          (then) => then(Full).reenter(),
        )
        .orElse(),
    ),
    on(Shake, Box).reenter(),
  ])
}
class Empty extends State.Atomic<Empty>()("Empty") {}
class Full extends State.Atomic<Full>()("Full") {}
const shelfChart = Statechart.make(Shelf, { accepts: [Fill, Shake] })
export const shelf = ReadModel.projectStatechart(shelfChart)
/** A state reenters itself, first on the way to a new child, then with no other target. */
export const reentryRows = rowsOf(shelfChart, [Fill.make({}), Shake.make({})])

export const session = ReadModel.projectStatechart(SessionChart)
export const escalatedRow = Effect.map(Simulator.make(SessionChart), (start) => {
  const ended = read(start.reject(Call, Cause.fail("stop")))
  return ended.trace.flatMap(record)[1]!
})
