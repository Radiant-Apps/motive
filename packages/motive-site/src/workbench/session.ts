import { type Frame, type RootInstanceId, Statechart, StatechartEngine } from "@radiantops/motive"
import {
  BrowserInspect,
  BrowserStatechartClient,
  type InspectHead,
  type InspectStep,
} from "@radiantops/motive-browser"
import { ReadModel, WorkbenchChart as W } from "@radiantops/motive-ui"
import type { ManualSendRequest } from "@radiantops/motive-workbench/Contracts"
import { ForkCreationError, makeForkBridge } from "@radiantops/motive-workbench/Scrubber"
import {
  bindWorkbenchChart,
  projectWorkbench,
  workbenchCursor,
  type WorkbenchCursor,
  type WorkbenchData,
  type WorkbenchInput,
} from "@radiantops/motive-workbench/Workbench"
import { Cause, Context, DateTime, Effect, Equal, Layer, Option, Predicate, Result, Stream } from "effect"
import type { WorkbenchScenarioId } from "../contracts.js"
import { makeDiary, retainedStart } from "./diary.js"
import { getWorkbenchScenario, historySize, type WorkbenchSubject } from "./models.js"

export interface SessionOptions {
  readonly scenario: WorkbenchScenarioId
  readonly workerUrl: string
  readonly diagnostics: boolean
}

export interface Presentation {
  readonly instanceId: string
  readonly version: number
  readonly workbench: WorkbenchInput
  readonly preview?: (seq: number) => WorkbenchInput | undefined
}

/** Another build's worker still holds the store. It leaves when its last tab closes. */
export const Waiting = "waiting" as const
const isWaiting = (error: unknown) =>
  error instanceof StatechartEngine.GenerationProtocolFailure && error.reason === "AnotherWorkerActive"

/** A browser can keep a page that the visitor left, for its Back button, and that page keeps its worker.
 * Chromium drops one whose lock others wait for, but only when somebody asks about the locks. */
const releaseLeftPages = Effect.promise(() => navigator.locks.query().catch(() => undefined))

/** Preserve placement names when multiple regions have a Waiting leaf. */
export function selectedLeaves(paths: readonly string[]) {
  const leaves = paths.filter((path, i) => path && !paths[i + 1]?.startsWith(path + "."))
  return leaves
    .map((path) => (leaves.length > 1 ? path.slice(path.indexOf(".") + 1) : path).replaceAll(".", " › "))
    .join(" + ")
}

const generationKey = (scenario: WorkbenchScenarioId) => "motive-site:workbench:" + scenario
function generation(scenario: WorkbenchScenarioId) {
  const stored = localStorage.getItem(generationKey(scenario))
  return stored && /^v[1-9]\d*$/.test(stored) ? stored : "v1"
}

export function resetInstance(scenario: WorkbenchScenarioId) {
  const next = BigInt(generation(scenario).slice(1)) + 1n
  localStorage.setItem(generationKey(scenario), "v" + next)
}

function sender(subject: WorkbenchSubject) {
  return (request: ManualSendRequest) => Effect.runPromise(subject.dispatch(request))
}

function report(cause: Cause.Cause<unknown>) {
  if (!Cause.hasInterruptsOnly(cause)) console.error(Cause.pretty(cause))
}

// The proof is opt-in and read-only. It does fresh worker reads, independent
// of the controller's row cache, so a stale render can't vouch for itself.
function publishProof<A, E, B>(evidence: Effect.Effect<A, E>, branch: Effect.Effect<B>) {
  const proof = {
    evidence: () => Effect.runPromise(evidence),
    branch: () => Effect.runPromise(branch),
  }
  Object.assign(window, { __motiveWorkbenchProof: proof })
  return Effect.sync(() => {
    if (Reflect.get(window, "__motiveWorkbenchProof") === proof)
      Reflect.deleteProperty(window, "__motiveWorkbenchProof")
  })
}

// A drag only previews an already committed row. Use the same workbench
// projector and coherent checkpoint as the inspector, without scheduling a
// second window read or stream round-trip on every pointer move. Release,
// keyboard selection, playback, live changes and branches still go through
// the chart.
function previewable(
  input: WorkbenchInput,
  cursor: WorkbenchCursor,
  data: WorkbenchData,
  format: (view: WorkbenchInput) => WorkbenchInput,
): {
  readonly workbench: WorkbenchInput
  readonly preview?: (seq: number) => WorkbenchInput | undefined
} {
  if (input.activeFork || input.playing || cursor.pendingSeq !== null || input.availability !== "Ready")
    return { workbench: format(input) }
  // One bounded cache per coherent cursor, invalidated by any chart change.
  const drafts = new Map<number, WorkbenchInput>()
  const preview = (seq: number): WorkbenchInput | undefined => {
    if (seq < input.retainedStartSeq || seq > input.liveHeadSeq) return undefined
    const cached = drafts.get(seq)
    if (cached) return cached
    const projection = projectWorkbench(
      { ...cursor, selectedSeq: seq, pinned: true, inspectorMode: "Diff" },
      data,
      { onCommand },
    )
    if (projection._tag === "Failure") return undefined
    const draft = format({ ...view, ...projection.success })
    if (drafts.size >= 32) drafts.delete(drafts.keys().next().value!)
    drafts.set(seq, draft)
    return draft
  }
  const onCommand: WorkbenchInput["onCommand"] = (command) => {
    if (command._tag === "PreviewMacrostep" && preview(command.seq)) return
    return input.onCommand(command)
  }
  const view = format({ ...input, onCommand })
  return { workbench: view, preview }
}

interface Paint {
  readonly input: WorkbenchInput
  readonly preview?: (seq: number) => WorkbenchInput | undefined
  readonly version: number
  readonly referenceTime: DateTime.Utc
}

// Only timers matched to the coherent head have a countdown. Use the same
// sample as the projector and measure total elapsed time on each wake so a
// background tab catches up without accumulating drift or rereading history.
function countdown({ input, preview, version, referenceTime }: Paint) {
  const { inspection } = input
  const running = (timer: ReadModel.ArmedTimerFact) =>
    Option.isSome(timer.remainingMillis) && timer.remainingMillis.value > 0
  if (input.pinned || !inspection || !inspection.views.now.timers.some(running))
    return Stream.make({ workbench: input, preview, version })
  const { views } = inspection
  const start = DateTime.toEpochMillis(referenceTime)
  return Stream.tick(1000).pipe(
    Stream.map(() => {
      const elapsed = Date.now() - start
      return views.now.timers.map(
        (timer) =>
          new ReadModel.ArmedTimerFact({
            timer: timer.timer,
            armingRowRetained: timer.armingRowRetained,
            remainingMillis: Option.map(timer.remainingMillis, (millis) => Math.max(0, millis - elapsed)),
          }),
      )
    }),
    Stream.takeUntil((timers) => !timers.some(running)),
    Stream.map((timers) => {
      const baseNow = views.now
      const now = new ReadModel.NowView({
        snapshot: baseNow.snapshot,
        ...(baseNow.coherentHeadStorageStatus !== undefined
          ? { coherentHeadStorageStatus: baseNow.coherentHeadStorageStatus }
          : {}),
        configuration: baseNow.configuration,
        data: baseNow.data,
        timers,
        activities: baseNow.activities,
        resourceAdmissions: baseNow.resourceAdmissions,
        childFamilies: baseNow.childFamilies,
        mountedFamilies: baseNow.mountedFamilies,
        acceptedEvents: baseNow.acceptedEvents,
        suppressedEmptyLabels: baseNow.suppressedEmptyLabels,
      })
      return {
        workbench: {
          ...input,
          inspection: {
            ...inspection,
            views: new ReadModel.InspectorViews({
              identity: views.identity,
              now,
              step: views.step,
              json: views.json,
            }),
          },
        },
        preview,
        version,
      }
    }),
  )
}

const open = Effect.fnUntraced(function* ({ scenario, workerUrl, diagnostics }: SessionOptions) {
  const spec = getWorkbenchScenario(scenario)
  const instanceId = Statechart.id(spec.baseId + "-" + generation(scenario))
  // Keep the subject driver separate from the short-lived inspector engine.
  const tab = yield* Layer.build(
    BrowserStatechartClient.layerResident({ workerUrl, workerName: "motive-site-workbench" }),
  )
  const subject = yield* spec.connect(instanceId).pipe(Effect.provideContext(tab))
  return yield* openWorkbench(tab, subject, scenario, instanceId, diagnostics)
})

export const openWorkbench = Effect.fnUntraced(function* (
  tab: Context.Context<BrowserInspect | StatechartEngine.StatechartEngine>,
  subject: WorkbenchSubject,
  scenario: WorkbenchScenarioId,
  instanceId: RootInstanceId,
  diagnostics: boolean,
) {
  const spec = getWorkbenchScenario(scenario)
  const target = { chartName: spec.chart.name, instanceId }
  const model = ReadModel.projectStatechart(spec.chart)
  const inspect = Context.get(tab, BrowserInspect)
  const driver = Context.get(tab, StatechartEngine.StatechartEngine)
  const checkpoint = inspect.headCheckpoint(target)
  if (Option.isNone(yield* checkpoint)) {
    // Simultaneous first visits race on start. Only the winner seeds.
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        if ((yield* subject.start).outcome !== "Started") return
        for (const request of spec.seed) {
          const reply = yield* subject.dispatch(request)
          if (reply.outcome !== "Handled") throw new Error(request.tag + " was " + reply.outcome)
        }
      }),
    )
  }

  // Read both contracts at the same coordinates before caching a page.
  const diary = makeDiary(
    model,
    Effect.fnUntraced(function* (fromSeq: number, limit: number) {
      const toSeq = fromSeq + limit - 1
      const [timeline, steps] = yield* Effect.all(
        [subject.timeline({ fromSeq, limit }), inspect.steps({ ...target, fromSeq, toSeq, limit })],
        { concurrency: 2 },
      )
      const rows: ReadModel.InspectStepRow[] = []
      for (const [index, entry] of timeline.entries.entries()) {
        const step = steps[index]
        if (
          !step ||
          entry.seq !== step.seq ||
          entry.snapshot.seq !== entry.seq ||
          entry.occurredAt !== DateTime.toEpochMillis(step.occurredAt) ||
          !Equal.equals(entry.event, step.event)
        )
          return yield* new W.RowResolutionError({ seq: fromSeq, reason: "resolution" })
        rows.push(ReadModel.inspectStepRow(target, entry))
      }
      return rows
    }),
  )
  const capture = Effect.fnUntraced(function* (frame: Frame, head: InspectHead) {
    if (
      frame.seq !== head.seq ||
      frame.chartName !== target.chartName ||
      frame.instanceId !== instanceId ||
      head.chartName !== target.chartName ||
      head.instanceId !== instanceId
    )
      throw new Error("Inconsistent workbench head #" + head.seq)
    const [first] = yield* inspect.steps({ ...target, toSeq: head.seq, limit: 1 })
    if (!first) return yield* new W.RowResolutionError({ seq: head.seq, reason: "truncation" })
    const retainedStartSeq = retainedStart(first.seq, head.seq)
    const temporalIndex = yield* diary.temporal(retainedStartSeq, head.seq)
    return { frame, coherentHead: head, temporalIndex, retainedStartSeq, liveHeadSeq: head.seq }
  })
  const resume = (seq: number) => driver.changes(target.chartName, instanceId, { after: { seq } })
  // A concurrent writer can get ahead between the two reads. Recover just
  // the captured native head, without replaying the preceding diary.
  const first = yield* subject.snapshot
  const head = Option.getOrThrow(yield* checkpoint)
  const frameAt = (seq: number) =>
    resume(seq - 1).pipe(
      Stream.runHead,
      Effect.map((change) => Option.getOrThrow(change).snapshot),
    )
  let live = yield* capture(first.seq === head.seq ? first : yield* frameAt(head.seq), head)
  const resolve = W.ResolveWindow.of(({ input: { pendingSeq: seq } }) => {
    if (seq < live.retainedStartSeq || seq > live.liveHeadSeq)
      return Effect.fail(new W.RowResolutionError({ seq, reason: "truncation" }))
    return diary.window({ ...live, selectedSeq: seq, requestedWindow: null }).pipe(
      Effect.map(({ pages }) => pages[0]!),
      Effect.mapError(() => new W.RowResolutionError({ seq, reason: "resolution" })),
    )
  })
  yield* W.chart.register({
    activities: {
      CatchUp: () => Effect.succeed({}),
      ResolveWindow: resolve,
      ResolveScrubWindow: resolve,
      ResolvePlaybackWindow: resolve,
    },
    timers: { PlaybackCadence: () => W.PLAYBACK_CADENCE_MILLIS },
  })
  const bench = (yield* W.chart.client)(Statechart.id("workbench"))
  yield* bench.start()
  yield* bench.awaitPresent(W.chart.at(W.Ready))

  const publish = () =>
    bench.send.CoherentHeadResolved({
      seq: live.liveHeadSeq,
      retainedStartSeq: live.retainedStartSeq,
    })
  yield* publish()

  // Timeline JSON only lists history names. Fetch the native bookmark on
  // demand, keeping the live frame and at most one historical fork source.
  let historical: Frame | undefined
  const bridge = yield* makeForkBridge({
    chart: spec.chart,
    timers: spec.timers,
    snapshotAt: (seq) =>
      seq === live.liveHeadSeq ? live.frame : historical?.seq === seq ? historical : undefined,
    live: () => live.frame,
  })
  const fork = {
    ...bridge,
    open: Effect.fnUntraced(function* (seq: number, label?: string) {
      const unavailable = () =>
        new ForkCreationError({ baseSeq: seq, reason: "Cannot recover the retained frame." })
      if (seq < live.retainedStartSeq || seq > live.liveHeadSeq) return yield* unavailable()
      if (seq !== live.liveHeadSeq && historical?.seq !== seq) {
        if (seq === 1) {
          const [birth] = yield* diary.read(1, 1).pipe(Effect.mapError(unavailable))
          const initial = yield* spec
            .birth(instanceId, DateTime.makeUnsafe(birth!.occurredAt))
            .pipe(Effect.mapError(unavailable))
          if (
            !Equal.equals(initial.configuration, birth!.snapshot.configuration) ||
            !Equal.equals(
              Object.fromEntries(initial.configuration.map((path, i) => [path, { ...initial.states[i] }])),
              birth!.snapshot.facets,
            )
          )
            return yield* unavailable()
          historical = initial
        } else historical = yield* frameAt(seq).pipe(Effect.mapError(unavailable))
      }
      if (seq < live.retainedStartSeq) return yield* unavailable()
      return yield* bridge.open(seq, label)
    }),
  }
  // The controller projects synchronously. Prepare the exact chart cursor
  // first, including list scroll requests that leave the selection alone.
  const prepare = Effect.fnUntraced(function* (cursor: WorkbenchCursor) {
    const { coherentHead, temporalIndex } = live
    const { rows, pages } = yield* diary.window(cursor)
    const armingRows = [...rows]
    const selected = rows.find((row) => row.seq === cursor.selectedSeq)!
    const step = ReadModel.projectSelectedMacrostep(selected, model)
    if (Result.isSuccess(step)) {
      for (const timer of step.success.snapshot.timers) {
        const seq = timer.position.revision
        if (
          seq >= cursor.retainedStartSeq &&
          seq <= cursor.selectedSeq &&
          !armingRows.some((row) => row.seq === seq)
        )
          armingRows.push(...(yield* diary.read(seq, seq)))
      }
    }
    return { rows, pages, armingRows, coherentHead, temporalIndex, model, schemas: spec.schemas }
  })
  let prepared: Effect.Success<ReturnType<typeof prepare>> | undefined
  let latest: { cursor: WorkbenchCursor; data: WorkbenchData }
  const display = {
    ...bench,
    changes: bench.changes.pipe(
      Stream.filterMapEffect((frame) =>
        Effect.gen(function* () {
          const cursor = workbenchCursor(frame)
          if (!cursor || cursor.pendingSeq !== null || cursor.liveHeadSeq !== live.liveHeadSeq)
            return Result.fail(undefined)
          const result = yield* Effect.result(prepare(cursor))
          if (cursor.liveHeadSeq !== live.liveHeadSeq) return Result.fail(undefined)
          prepared = Result.isSuccess(result) ? result.success : undefined
          return Result.succeed(frame)
        }),
      ),
    ),
  }
  const controller = yield* bindWorkbenchChart(
    display,
    (cursor) => {
      if (!prepared || prepared.coherentHead.seq !== cursor.liveHeadSeq)
        throw new W.RowResolutionError({ seq: cursor.selectedSeq, reason: "resolution" })
      const data = { ...prepared, referenceTime: DateTime.makeUnsafe(Date.now()) }
      latest = { cursor, data }
      return data
    },
    { fork, onSend: sender(subject), onError: report },
  )

  if (diagnostics) {
    const evidence = Effect.gen(function* () {
      const head = Option.getOrThrow(yield* checkpoint)
      const steps: InspectStep[] = []
      for (
        let fromSeq = Math.max(live.retainedStartSeq, head.seq - historySize + 1);
        fromSeq <= head.seq;
        fromSeq += 100
      )
        steps.push(
          ...(yield* inspect.steps({
            ...target,
            fromSeq,
            toSeq: Math.min(head.seq, fromSeq + 99),
            limit: 100,
          })),
        )
      const current = yield* subject.snapshot
      return {
        head,
        steps: steps.map((step) => ({ ...step, occurredAt: DateTime.toEpochMillis(step.occurredAt) })),
        snapshot: {
          ...target,
          seq: current.seq,
          status: current._tag,
          configuration: current.configuration,
          states: current.states,
          facets: current.facets,
          result: current.result,
        },
      }
    })
    const release = publishProof(
      evidence,
      Effect.map(fork.current, (session) => session?.toForkBranchState() ?? null),
    )
    yield* Effect.addFinalizer(() => release)
  }

  const updates = resume(head.seq).pipe(
    Stream.tap(({ snapshot }) =>
      Effect.gen(function* () {
        const head = Option.getOrThrow(yield* checkpoint)
        // A second tab may already have advanced past this frame. Publish
        // only when its matching checkpoint and every preceding row agree.
        if (head.seq === snapshot.seq) {
          const next = yield* Effect.result(capture(snapshot, head))
          if (Result.isFailure(next)) {
            // Pruning can overtake the page read. Keep showing the last
            // coherent page until the stream reaches the newer checkpoint.
            if (Option.getOrThrow(yield* checkpoint).seq > head.seq) return
            return yield* next.failure
          }
          live = next.success
          yield* publish()
        }
      }),
    ),
    Stream.drain,
  )
  // The default summary repeats both complete placement paths on each
  // side of a parallel move. Show the resulting leaves in the compact
  // diary. The Diff panel retains the full transition evidence.
  const format = (data: WorkbenchData) => {
    const labels = new Map<number, string>()
    if (spec.id === "desk") {
      for (const { seq, snapshot } of data.rows) {
        const paths = snapshot.configuration
        if (Array.isArray(paths)) labels.set(seq, selectedLeaves(paths.filter(Predicate.isString)))
      }
    }
    return (workbench: WorkbenchInput): WorkbenchInput =>
      labels.size === 0
        ? workbench
        : {
            ...workbench,
            rows: workbench.rows.map((row) => ({
              ...row,
              summaryText: labels.get(row.seq) ?? row.summaryText,
            })),
          }
  }
  let version = 0
  const paint = controller.changes.pipe(
    Stream.map((input): Paint => {
      const source = latest
      const { referenceTime } = source.data
      const { workbench, preview } = previewable(input, source.cursor, source.data, format(source.data))
      return { input: workbench, ...(preview && { preview }), version: ++version, referenceTime }
    }),
  )
  // A new projection (including a pin or release) interrupts the old clock.
  // Closing the session interrupts the entire stream, including its sleep.
  return Stream.merge(Stream.switchMap(paint, countdown), updates).pipe(
    Stream.map(({ workbench, preview, version }): Presentation => ({
      instanceId,
      version,
      workbench,
      ...(preview && { preview }),
    })),
  )
})

export function session(options: SessionOptions): Stream.Stream<Presentation | typeof Waiting, string> {
  return Stream.unwrap(open(options)).pipe(
    Stream.provide(StatechartEngine.layerMemory),
    // Each attempt waits five seconds, so this keeps asking until those tabs are closed.
    Stream.catchIf(isWaiting, () =>
      Stream.concat(Stream.succeed(Waiting), Stream.unwrap(Effect.as(releaseLeftPages, session(options)))),
    ),
    Stream.mapError((error) => String(error)),
  )
}
