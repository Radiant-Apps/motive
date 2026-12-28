import { expect, it } from "@effect/vitest"
import { Activity, Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
import { ReadModel, WorkbenchChart as W } from "@radiantops/motive-ui"
import { StatechartInspect } from "@radiantops/motive-storage"
import { Cause, DateTime, Effect, Layer, Option, Schema, Stream } from "effect"
import { layerSingle } from "../../motive-cluster/src/index.js"
import { database } from "../../motive-storage/test/backend.js"
import { bindWorkbenchChart, type WorkbenchData } from "../src/Workbench.js"

const Alert = Activity.make("Alert", { success: Schema.Void })
const Acknowledge = Schema.TaggedStruct("Acknowledge", {})
const rules = Rules.of<typeof Notify>()
class Notify extends State.Atomic<Notify>()("Notify") {
  static rules = rules(this, ({ on, invoke }) => [on(Acknowledge), invoke(Alert), on(Alert.Done)])
}
const chart = Statechart.make(Notify, { accepts: [Acknowledge] })
const model = ReadModel.projectStatechart(chart)
const storage = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_cluster" }).pipe(Layer.provideMerge(database({ prefix })))

/** What the Workbench shows for this data, through its change stream. */
const shown = Effect.fnUntraced(function* (seq: number, data: Partial<WorkbenchData>) {
  const window = Effect.succeed({ fromSeq: 1, toSeq: seq })
  yield* W.chart.register({
    activities: {
      CatchUp: () => Effect.succeed({}),
      ResolveWindow: () => window,
      ResolveScrubWindow: () => window,
      ResolvePlaybackWindow: () => window,
    },
    timers: { PlaybackCadence: () => W.PLAYBACK_CADENCE_MILLIS },
  })
  const bench = (yield* W.chart.client)(Statechart.id("bench"))
  yield* bench.start()
  yield* bench.awaitPresent(W.chart.at(W.Ready))
  yield* bench.send.CoherentHeadResolved({ seq, retainedStartSeq: 1 })
  const errors: unknown[] = []
  const { changes } = yield* bindWorkbenchChart(
    bench,
    () => ({ model, rows: [], referenceTime: DateTime.makeUnsafe(0), ...data }),
    { onSend: () => {}, onError: (cause) => errors.push(Cause.squash(cause)) },
  )
  return { view: Option.getOrThrow(yield* Stream.runHead(changes)), errors }
}, Effect.provide(StatechartEngine.layerMemory))

it.live("refuses stored rows that do not say which machine they belong to", () =>
  Effect.gen(function* () {
    yield* chart.register({ activities: { Alert: () => Effect.never } })
    const client = yield* chart.client
    const histories = yield* Effect.forEach(["A", "B"], (id) =>
      Effect.gen(function* () {
        const machine = client(Statechart.id(id))
        yield* machine.start()
        yield* machine.send.Acknowledge()
        return (yield* machine.timeline()).entries
      }),
    )
    const [first] = histories[0]!
    const [, second] = histories[1]!
    const mixed = yield* shown(2, { rows: [first!, second!] })
    expect(mixed.view).toMatchObject({ unavailable: "History", rows: [], acceptedEvents: [] })
    expect(mixed.errors).toHaveLength(1)
    const named = histories[1]!.map((row) =>
      ReadModel.inspectStepRow({ chartName: chart.name, instanceId: "B" }, row),
    )
    const own = yield* shown(2, { rows: named })
    expect(own.errors).toEqual([])
    expect(own.view.rows).toHaveLength(2)
    expect(own.view.acceptedEvents?.map((event) => event.tag)).toEqual(["Acknowledge"])
  }).pipe(Effect.provide(storage("anonymous"))),
)

it.live("offers no events for a machine that storage has parked", () =>
  Effect.gen(function* () {
    const target = { chartName: chart.name, instanceId: "parked" }
    const inspect = yield* StatechartInspect
    const ops = yield* StatechartEngine.StatechartOps
    yield* chart.register({ activities: { Alert: () => Effect.die("The Activity failed") } })
    const machine = (yield* chart.client)(Statechart.id(target.instanceId))
    yield* machine.start()
    while ((yield* ops.listParked(chart.name)).length === 0) yield* Effect.sleep("20 millis")
    const head = yield* inspect.headCheckpoint(target)
    if (!head) throw new Error("Missing stored head")
    const rows = (yield* machine.timeline()).entries.map((row) => ReadModel.inspectStepRow(target, row))
    const data = { rows, coherentHead: { ...head, members: yield* inspect.members(target) } }
    const acceptedEvents = [new ReadModel.AcceptedEventFact({ tag: "Acknowledge", candidates: [] })]
    for (const extra of [{}, { acceptedEvents }]) {
      const { view, errors } = yield* shown(head.seq, { ...data, ...extra })
      expect(errors).toEqual([])
      expect(view.inspection?.views.now.coherentHeadStorageStatus).toBe("parked")
      expect(view.acceptedEvents).toEqual([])
    }
  }).pipe(Effect.provide(storage("parked"))),
)
