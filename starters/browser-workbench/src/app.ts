/// <reference types="vite/client" />
import { type Frame, Simulator, Statechart, StatechartEngine } from "@radiantops/motive"
import { eventName } from "@radiantops/motive/driver"
import { BrowserInspect, BrowserStatechartClient, type InspectHead } from "@radiantops/motive-browser"
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import { ReadModel, WorkbenchChart } from "@radiantops/motive-ui"
import type { ManualSendRequest } from "@radiantops/motive-workbench/Contracts"
import { makeForkBridge } from "@radiantops/motive-workbench/Scrubber"
import { bindWorkbenchChart, Workbench } from "@radiantops/motive-workbench/Workbench"
import { Context, DateTime, Effect, Equal, Layer, Option, Schema, Stream } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { events, TicketChart, timers } from "./ticket.js"
import workerUrl from "./worker.ts?sharedworker&url"

const model = ReadModel.projectStatechart(TicketChart)
const schemas = Object.fromEntries(
  events.map((event) => [eventName(event), Schema.toJsonSchemaDocument(event)]),
)
const decode = Schema.decodeUnknownSync(Schema.Union(events), { onExcessProperty: "error" })
const ticketId = new URL(location.href).searchParams.get("ticket") || "42"
const instanceId = Statechart.id(ticketId)
const target = { chartName: TicketChart.name, instanceId }
const host = document.querySelector("main")
if (!host) throw new Error("Missing workbench host")

const page = Effect.gen(function* () {
  // Only the subject lives in IndexedDB. Selections and forks belong to this tab.
  const tab = yield* Layer.build(
    BrowserStatechartClient.layerResident({ workerUrl, workerName: "ticket-workbench" }),
  )
  const inspect = Context.get(tab, BrowserInspect)
  const driver = Context.get(tab, StatechartEngine.StatechartEngine)
  const ticket = (yield* TicketChart.client.pipe(Effect.provideContext(tab)))(instanceId)
  const checkpoint = inspect.headCheckpoint(target).pipe(Effect.map(Option.getOrThrow))
  if (Option.isNone(yield* inspect.headCheckpoint(target))) {
    const start = yield* ticket.start({ ticketId })
    if (start.outcome === "Started") yield* ticket.send.Assign({ assignee: "Sam" })
  }

  function onSend({ tag, fields }: ManualSendRequest) {
    const event = decode({ ...fields, _tag: tag })
    switch (event._tag) {
      case "Assign":
        return Effect.runPromise(ticket.send.Assign({ assignee: event.assignee }))
      case "Pause":
        return Effect.runPromise(ticket.send.Pause({ reason: event.reason }))
      case "Resume":
        return Effect.runPromise(ticket.send.Resume())
      case "Resolve":
        return Effect.runPromise(ticket.send.Resolve({ summary: event.summary }))
    }
  }

  // Leave room in the worker's 128 retained steps for writes during replay.
  const first = yield* checkpoint
  const fromSeq = Math.max(1, first.seq - 63)
  const history = yield* ticket.timeline({ fromSeq, limit: first.seq - fromSeq + 1 })
  const rows = history.entries.map((entry) => ReadModel.inspectStepRow(target, entry))
  const frames = new Map<number, Frame>()
  const heads = new Map<number, ReadModel.InspectHeadRow>()
  const changes = (seq: number) => driver.changes(TicketChart.name, instanceId, { after: { seq } })

  // A fork needs decoded frames, including bookmarks. Resume cursors start at
  // one, so only the deterministic birth needs reconstructing from its input.
  if (fromSeq === 1) {
    const birth = rows[0]
    if (!birth) throw new Error("Missing ticket birth")
    const simulation = yield* Simulator.make(TicketChart, {
      input: { ticketId },
      name: instanceId,
      timers,
      startAt: DateTime.makeUnsafe(birth.occurredAt),
    })
    const { configuration, states } = simulation.snapshot
    const facets = Object.fromEntries(configuration.map((path, index) => [path, { ...states[index] }]))
    if (
      !Equal.equals(configuration, birth.snapshot.configuration) ||
      !Equal.equals(facets, birth.snapshot.facets)
    )
      throw new Error("Stored ticket birth differs from the current chart")
    frames.set(1, simulation.snapshot)
  }
  const cursor = Math.max(1, fromSeq - 1)
  if (cursor < first.seq) {
    yield* changes(cursor).pipe(
      Stream.take(first.seq - cursor),
      Stream.runForEach(({ snapshot }) => Effect.sync(() => frames.set(snapshot.seq, snapshot))),
    )
  }

  const resolve = WorkbenchChart.ResolveWindow.of(({ input }) =>
    frames.has(input.pendingSeq)
      ? Effect.succeed({ fromSeq: rows[0]!.seq, toSeq: rows.at(-1)!.seq })
      : Effect.fail(new WorkbenchChart.RowResolutionError({ seq: input.pendingSeq, reason: "truncation" })),
  )
  yield* WorkbenchChart.chart.register({
    activities: {
      CatchUp: () => Effect.succeed({}),
      ResolveWindow: resolve,
      ResolveScrubWindow: resolve,
      ResolvePlaybackWindow: resolve,
    },
    timers: { PlaybackCadence: () => WorkbenchChart.PLAYBACK_CADENCE_MILLIS },
  })
  const bench = (yield* WorkbenchChart.chart.client)(Statechart.id("inspector"))
  yield* bench.start()
  yield* bench.awaitPresent(WorkbenchChart.chart.at(WorkbenchChart.Ready))

  const publish = (head: InspectHead) => {
    if (rows.at(-1)?.seq !== head.seq || !frames.has(head.seq))
      throw new Error("Incomplete ticket history at #" + head.seq)
    heads.set(head.seq, head)
    return bench.send.CoherentHeadResolved({ seq: head.seq, retainedStartSeq: rows[0]!.seq })
  }
  yield* publish(first)
  const fork = yield* makeForkBridge({
    chart: TicketChart,
    timers,
    snapshotAt: (seq) => frames.get(seq),
    live: () => frames.get(rows.at(-1)!.seq)!,
  })
  const controller = yield* bindWorkbenchChart(
    bench,
    ({ liveHeadSeq }) => {
      const coherentHead = heads.get(liveHeadSeq)
      if (!coherentHead) throw new Error("Missing checkpoint #" + liveHeadSeq)
      return {
        model,
        rows,
        armingRows: rows,
        coherentHead,
        schemas,
        referenceTime: DateTime.makeUnsafe(Date.now()),
      }
    },
    { fork, onSend },
  )

  const initial = yield* controller.read
  const rendered = yield* HtmlServer.renderToHtml(Workbench, initial)
  if (rendered.failures.length) throw new Error(JSON.stringify(rendered.failures))
  host.innerHTML = rendered.html
  const root = yield* HtmlHydrate.hydrateEffect(Workbench, initial, host, rendered.state)
  yield* root.adopted

  const updates = changes(first.seq).pipe(
    Stream.tap(({ snapshot }) =>
      Effect.gen(function* () {
        const { entries } = yield* ticket.timeline({ fromSeq: snapshot.seq, limit: 1 })
        const entry = entries[0]
        if (entry?.seq !== snapshot.seq || snapshot.seq !== rows.at(-1)!.seq + 1)
          throw new Error("Gap in ticket history at #" + snapshot.seq)
        frames.set(snapshot.seq, snapshot)
        rows.push(ReadModel.inspectStepRow(target, entry))
        // A second tab may have advanced again. Wait for the matching frame.
        const head = yield* checkpoint
        if (head.seq !== snapshot.seq) return
        while (rows.length > 64) {
          const oldest = rows.shift()!.seq
          frames.delete(oldest)
          heads.delete(oldest)
        }
        yield* publish(head)
      }),
    ),
    Stream.drain,
  )
  // Reproject the clock from the local inspector. Pinning a row freezes time.
  const paint = controller.changes.pipe(
    Stream.switchMap((props) =>
      props.pinned || !props.inspection?.views.now.timers.length
        ? Stream.make(props)
        : Stream.tick("1 second").pipe(Stream.mapEffect(() => controller.read)),
    ),
  )
  yield* Stream.merge(paint, updates).pipe(
    Stream.runForEach((props) => Effect.sync(() => root.setProps(props))),
  )
})

const lifetime = new AbortController()
window.addEventListener("pagehide", () => lifetime.abort(), { once: true })
void Effect.runPromise(
  page.pipe(Effect.provide(Layer.mergeAll(StatechartEngine.layerMemory, LayoutElkjs.layer)), Effect.scoped),
  { signal: lifetime.signal },
).catch((error: unknown) => {
  if (!lifetime.signal.aborted) host.textContent = "Could not open this ticket. " + String(error)
})
