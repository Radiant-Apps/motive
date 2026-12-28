import { type Frame, Statechart, StatechartEngine } from "@radiantops/motive"
import { eventName } from "@radiantops/motive/driver"
import { BrowserInspect, BrowserStatechartClient } from "@radiantops/motive-browser"
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import { ReadModel, WorkbenchChart as W } from "@radiantops/motive-ui"
import type { ManualSendRequest, WorkbenchOutboxItem } from "@radiantops/motive-workbench/Contracts"
import { makeForkBridge } from "@radiantops/motive-workbench/Scrubber"
import { bindWorkbenchChart, Workbench } from "@radiantops/motive-workbench/Workbench"
import {
  Cause,
  DateTime,
  Deferred,
  Effect,
  Layer,
  ManagedRuntime,
  Option,
  Result,
  Schema,
  Stream,
} from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { chart, events, reviewMillis } from "./workbench-chromium-model.js"

const tab = ManagedRuntime.make(
  BrowserStatechartClient.layerResident({ workerUrl: "/worker.js", workerName: "incident-explorer" }),
)
const subject = (await tab.runPromise(chart.client))(Statechart.id("incident-42"))
const inspect = await tab.runPromise(BrowserInspect)
const target = { chartName: subject.chartName, instanceId: subject.id }
const model = ReadModel.projectStatechart(chart)
const schemas = Object.fromEntries(
  events.map((event) => [eventName(event), Schema.toJsonSchemaDocument(event)]),
)
const decode = Schema.decodeUnknownSync(Schema.Union(events), { onExcessProperty: "error" })
function send({ tag, fields }: ManualSendRequest) {
  const event = decode({ ...fields, _tag: tag })
  switch (event._tag) {
    case "Assign":
      return tab.runPromise(subject.send.Assign({ assignee: event.assignee }))
    case "Pause":
      return tab.runPromise(subject.send.Pause({ reason: event.reason }))
    case "Resume":
      return tab.runPromise(subject.send.Resume())
    case "Resolve":
      return tab.runPromise(subject.send.Resolve({ summary: event.summary }))
    case "Annotate":
      return tab.runPromise(subject.send.Annotate({ note: event.note }))
    case "Sample":
      return tab.runPromise(subject.send.Sample())
    case "Cancel":
      return tab.runPromise(subject.send.Cancel())
  }
}

// These illustrative delivery states and lint examples exercise the two
// optional feeds. The worker's actual Assigned delivery is checked separately.
const outbox: readonly WorkbenchOutboxItem[] = [
  {
    id: "inc-42.5b",
    kind: "Emit",
    destination: "Monitoring started",
    status: "pending",
    attempts: 0,
    seq: 5,
  },
  { id: "inc-42.5a", kind: "Send", destination: "Status page", status: "delivering", attempts: 1, seq: 5 },
  {
    id: "inc-42.4",
    kind: "Send",
    destination: "On-call rota",
    status: "refused",
    attempts: 1,
    seq: 4,
    lastError: "The shift has ended.",
  },
  {
    id: "inc-42.3",
    kind: "Emit",
    destination: "Incident webhook",
    status: "exhausted",
    attempts: 3,
    seq: 3,
    lastError: "Delivery timed out.",
  },
  { id: "inc-42.2", kind: "Emit", destination: "Assigned", status: "delivered", attempts: 1, seq: 2 },
]
const rows: ReadModel.InspectStepRow[] = []
const heads = new Map<number, ReadModel.InspectHeadRow>()
const frames = new Map<number, Frame>()
const resolve = W.ResolveWindow.of(({ input }) =>
  frames.has(input.pendingSeq)
    ? Effect.succeed({ fromSeq: 1, toSeq: rows.length })
    : Effect.fail(new W.RowResolutionError({ seq: input.pendingSeq, reason: "truncation" })),
)

const checkpoint = inspect.headCheckpoint(target).pipe(Effect.map(Option.getOrThrow))
const evidence = Effect.gen(function* () {
  const head = yield* checkpoint
  const steps = yield* inspect.steps({ ...target, toSeq: head.seq })
  const snapshot = yield* subject.snapshot
  const assignment = yield* subject.timeline({ fromSeq: 1, limit: 2 })
  return {
    head,
    assignment: assignment.entries.map((entry) => entry.snapshot),
    steps: steps.map((step) => ({ ...step, occurredAt: DateTime.toEpochMillis(step.occurredAt) })),
    snapshot: {
      instanceId: snapshot.instanceId,
      chartName: snapshot.chartName,
      seq: snapshot.seq,
      status: snapshot._tag,
      configuration: snapshot.configuration,
      states: snapshot.states,
      facets: snapshot.facets,
      result: snapshot.result,
    },
  }
})

const stop = Deferred.makeUnsafe<void>()
const close = () => Deferred.doneUnsafe(stop, Effect.void)
window.addEventListener("pagehide", close)
const report = (cause: Cause.Cause<unknown>) => {
  if (!Cause.hasInterruptsOnly(cause)) console.error(Cause.pretty(cause))
}
const watch = <A, E>(effect: Effect.Effect<A, E>) =>
  effect.pipe(
    Effect.tapCause((cause) => Effect.sync(() => report(cause))),
    Effect.forkScoped,
  )

const explorer = Effect.gen(function* () {
  yield* W.chart.register({
    activities: {
      CatchUp: () => Effect.succeed({}),
      ResolveWindow: resolve,
      ResolveScrubWindow: resolve,
      ResolvePlaybackWindow: resolve,
    },
    timers: { PlaybackCadence: () => W.PLAYBACK_CADENCE_MILLIS },
  })
  const bench = (yield* W.chart.client)(Statechart.id("explorer"))
  yield* bench.start()
  yield* bench.awaitPresent(W.chart.at(W.Ready))

  // Keep the native frames the worker actually returned. Timeline rows carry
  // inspection evidence, but do not retain the program needed by Simulator.
  const append = Effect.fnUntraced(function* (frame: Frame) {
    if (frame.seq === rows.length) return
    const [entry] = (yield* subject.timeline({ fromSeq: frame.seq, limit: 1 })).entries
    if (!entry || entry.seq !== frame.seq || frame.seq !== rows.length + 1)
      throw new Error("Non-contiguous incident timeline at #" + frame.seq)
    const head = yield* checkpoint
    frames.set(frame.seq, frame)
    rows.push(ReadModel.inspectStepRow(target, entry))
    // A checkpoint read can race the next commit. Keep the intervening
    // frames but only publish a head after its own row has arrived.
    if (head.seq !== frame.seq) return
    heads.set(head.seq, head)
    yield* bench.send.CoherentHeadResolved({ seq: head.seq, retainedStartSeq: 1 })
  })
  yield* subject.start({ ticket: "INC-42" })
  yield* append(yield* subject.snapshot)
  for (const command of [
    subject.send.Assign({ assignee: "Ada Chen" }),
    subject.send.Pause({ reason: "Awaiting rollout" }),
    subject.send.Resume(),
    subject.send.Resolve({ summary: "Latency recovered" }),
  ]) {
    const receipt = yield* command
    if (receipt.outcome !== "Handled") throw new Error(receipt.outcome)
    yield* append(yield* subject.snapshot)
  }
  const fork = yield* makeForkBridge({
    chart,
    timers: { Review: reviewMillis },
    snapshotAt: (seq) => frames.get(seq),
    live: () => {
      const current = frames.get(rows.length)
      if (!current) throw new Error("Missing live incident frame")
      return current
    },
  })
  const controller = yield* bindWorkbenchChart(
    bench,
    ({ liveHeadSeq }) => {
      const coherentHead = heads.get(liveHeadSeq)
      if (!coherentHead) throw new Error("Missing checkpoint at #" + liveHeadSeq)
      const temporal = ReadModel.projectTemporalIndex({
        model,
        rows,
        retainedStartSeq: 1,
        coherentHeadSeq: liveHeadSeq,
      })
      return {
        model,
        rows,
        armingRows: rows,
        coherentHead,
        ...(Result.isSuccess(temporal) && { temporalIndex: temporal.success }),
        schemas,
        outbox,
        referenceTime: DateTime.makeUnsafe(Date.now()),
        lintDiagnostics: [
          {
            severity: "warning",
            ruleId: "state-order",
            message: "Declare the parent before its children.",
            filePath: "incident.ts",
            line: 34,
            column: 1,
          },
          {
            severity: "error",
            ruleId: "state-tag",
            message: "Match the class name to its state tag.",
            filePath: "incident.ts",
            line: 41,
            column: 7,
          },
        ],
      }
    },
    { fork, onSend: send, onError: report },
  )
  const initial = yield* controller.read
  const page = yield* HtmlServer.renderToHtml(Workbench, initial)
  if (page.failures.length) throw new Error(JSON.stringify(page.failures))
  const host = document.createElement("main")
  host.innerHTML = page.html
  document.body.append(host)
  const root = yield* HtmlHydrate.hydrateEffect(Workbench, initial, host, page.state)
  yield* root.adopted
  yield* watch(Stream.runForEach(controller.changes, (props) => Effect.sync(() => root.setProps(props))))
  yield* watch(Stream.runForEach(subject.changes, append))

  Object.assign(window, {
    proof: {
      evidence: () => tab.runPromise(evidence),
      branch: () =>
        tab.runPromise(Effect.map(fork.current, (session) => session?.toForkBranchState() ?? null)),
      cancel: () => tab.runPromise(subject.send.Cancel()),
      sample: () => tab.runPromise(subject.send.Sample()),
      close: (): Promise<void> => {
        close()
        return running
      },
    },
  })
  yield* Deferred.await(stop)
})
const running = Effect.runPromise(
  explorer.pipe(
    Effect.provide(Layer.mergeAll(StatechartEngine.layerMemory, LayoutElkjs.layer)),
    Effect.scoped,
    Effect.ensuring(Effect.promise(() => tab.dispose())),
  ),
)
void running.catch((error: unknown) => console.error(String(error)))
