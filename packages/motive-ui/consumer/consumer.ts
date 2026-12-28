import { type Selection, type SendResult, type Statechart } from "@radiantops/motive"
import * as Command from "@radiantops/motive-ui/Command"
import * as DiagramIdentity from "@radiantops/motive-ui/DiagramIdentity"
import * as DiagramModel from "@radiantops/motive-ui/DiagramModel"
import { SemanticId } from "@radiantops/motive-ui/Layout"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { stateFactsInSemanticOrder } from "@radiantops/motive-ui/ReadModelTraversal"
import * as TransitionLabel from "@radiantops/motive-ui/TransitionLabel"
import * as W from "@radiantops/motive-ui/WorkbenchChart"
import * as Fact from "@radiantops/motive-ui/WorkbenchFact"
import { Effect, Option, Result } from "effect"
import { bind, chart, cursor, handlers, live } from "./exporter.js"

type Matches<A, B> = [A, B] extends [B, A] ? (0 extends 1 & A ? false : true) : false
type Prove<A extends true> = A
type Client = Effect.Success<ReturnType<typeof bind>>
type Row = { selected: number; head: number }
export type Proof = [
  Prove<Matches<typeof chart, typeof W.chart>>,
  Prove<Matches<Selection.ResultOf<typeof cursor>, Row>>,
  Prove<Matches<keyof Client["send"], (Command.WorkbenchCommand | Fact.WorkbenchFact)["_tag"]>>,
  Prove<Matches<Client["send"]["Focus"], Statechart.Command<typeof Command.Focus>>>,
  Prove<Matches<Effect.Success<ReturnType<Client["send"]["SelectPreviousMacrostep"]>>, SendResult>>,
  Prove<
    Matches<
      keyof typeof handlers.activities,
      "ResolveWindow" | "ResolveScrubWindow" | "ResolvePlaybackWindow" | "CatchUp"
    >
  >,
  Prove<Matches<keyof typeof handlers.timers, "PlaybackCadence">>,
]

const document = ReadModel.exportStatechart(chart)
const model = ReadModel.projectStatechart(chart.name, document)
const index = Result.getOrThrow(DiagramModel.buildSemanticIndex(model))
const states = stateFactsInSemanticOrder(model)
const rootId = new SemanticId({ value: DiagramIdentity.semanticIdValue(model.root) })
const focus = new Command.Focus({ id: rootId })
if (states[0] !== model.root || !index.statesBySemanticId.has(rootId.value)) throw Error("Root missing")
if (TransitionLabel.make(model)("Focus") !== "Focus") throw Error("Command label changed")
if (W.chart !== chart || W.RowResolutionError !== Fact.RowResolutionError) throw Error("Split identities")

const observed = await Effect.runPromise(
  Effect.gen(function* () {
    const client = yield* bind("packed")
    yield* client.start()
    const local = yield* client.send.Focus({ id: focus.id })
    yield* client.send.CoherentHeadResolved({ seq: 12, retainedStartSeq: 9 })
    yield* client.awaitPresent(chart.at(W.Ready))
    const previous = yield* client.send.SelectPreviousMacrostep()
    const snapshot = yield* client.awaitPresent(chart.at(W.Resolved))
    const selected: Option.Option<Row> = yield* client.read(cursor)
    return { local, previous, pinned: cursor(snapshot), selected }
  }).pipe(Effect.provide(live)),
)
if (observed.local._tag !== "Handled" || observed.previous._tag !== "Handled")
  throw Error("Command refused")
if (
  observed.pinned.selected !== 11 ||
  observed.pinned.head !== 12 ||
  Option.getOrThrow(observed.selected).selected !== 11
)
  throw Error("Wrong resolved cursor")
