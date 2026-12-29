import { type Frame, Selection, type Statechart } from "@radiantops/motive"
import { eventName } from "@radiantops/motive/driver"
import { type Command, DiagramModel, ReadModel, WorkbenchChart as W } from "@radiantops/motive-ui"
import {
  Cause,
  DateTime,
  Effect,
  Equal,
  Exit,
  Option,
  Predicate,
  Queue,
  Result,
  Schema,
  Stream,
  Struct,
  SubscriptionRef,
} from "effect"
import type { MacrostepSummaryRow, ManualSendRequest, WorkbenchProps } from "../Contracts.js"
import type { EventSchemas, SendEvent } from "../Controls.js"
import {
  compareFork,
  type ForkBridge,
  type ForkComparison,
  type ForkCreationError,
  type ForkDispatchError,
  type ForkNotFoundError,
  type ForkSession,
  type LiveSummary,
} from "../Scrubber.js"

export type WorkbenchClient = Statechart.Client<typeof W.chart>
export type WorkbenchFrame = Effect.Success<WorkbenchClient["snapshot"]>

/** All chart facts remain props. The additional fields are optional so a host
 * can also supply the shared renderer-neutral WorkbenchProps directly. */
export interface WorkbenchInput extends Omit<WorkbenchProps, "onSend" | "onForkSend"> {
  readonly onSend?: SendEvent
  readonly onForkSend?: (branchId: string, request: ManualSendRequest) => ReturnType<SendEvent>
  readonly inspectorWidthPercent?: number
  readonly playing?: boolean
  readonly schemas?: EventSchemas
  readonly live?: LiveSummary
  readonly comparison?: ForkComparison
  readonly forkEvents?: readonly ReadModel.AcceptedEventFact[]
  readonly forkError?: string
}

const root = W.chart.select()
const focus = W.chart.at(W.Focused).select()

export function workbenchCursor(frame: WorkbenchFrame) {
  const current = Selection.option(root, frame)
  if (Option.isNone(current)) return
  const { state } = current.value
  const pending =
    W.chart.at(W.Resolving).isPresent(frame) ||
    W.chart.at(W.ScrubResolving).isPresent(frame) ||
    W.chart.at(W.PlaybackResolving).isPresent(frame)
  const pinned =
    !W.chart.at(W.FollowingHead).isPresent(frame) &&
    !W.chart.at(W.Unresolved).isPresent(frame) &&
    !(pending && state.pendingOrigin === "FromHead")
  const availability: DiagramModel.WorkbenchAvailability = W.chart.at(W.Ready).isPresent(frame)
    ? "Ready"
    : W.chart.at(W.Reconnecting).isPresent(frame)
      ? "Reconnecting"
      : W.chart.at(W.OwnerDeposed).isPresent(frame)
        ? "OwnerDeposed"
        : "CatchingUp"
  const inspectorMode: Command.InspectorMode = W.chart.at(W.StateMode).isPresent(frame)
    ? "State"
    : W.chart.at(W.JSONMode).isPresent(frame)
      ? "JSON"
      : "Diff"
  const paintMode: WorkbenchProps["paintMode"] = W.chart.at(W.ModelPaint).isPresent(frame)
    ? "model"
    : "observed"
  const focused = Option.map(Selection.option(focus, frame), (value) => value.focusedId)
  return {
    retainedStartSeq: state.retainedStartSeq,
    liveHeadSeq: state.coherentHeadSeq,
    selectedSeq: pinned ? state.selectedSeq : state.coherentHeadSeq,
    pinned,
    pendingSeq: pending ? state.pendingSeq : null,
    ...(state.lastFailure?._tag === "RowResolutionFailed" && {
      rowFailure: { seq: state.rowFailureSeq, cause: state.lastFailure.cause },
    }),
    requestedWindow: state.requestedWindow,
    playing: W.chart.at(W.PlayingHistory).isPresent(frame),
    availability,
    inspectorMode,
    paintMode,
    inspectorWidthPercent: state.inspectorWidthPercent,
    focused: Option.getOrUndefined(focused),
    anatomyId: state.anatomyId?.value ?? null,
    layout: state.geometry,
  }
}
export type WorkbenchCursor = NonNullable<ReturnType<typeof workbenchCursor>>

/** Supply the ascending page, selected row and head. Additional arming and
 * predecessor rows may be outside that page and are never displayed as commits.
 *
 * Every row must name its machine, and rows from storage do not. Pass each one
 * through `ReadModel.inspectStepRow(target, row)` where you read it. The Workbench
 * shows nothing from a page with a row that names no machine, or another one. */
export interface WorkbenchData extends Pick<
  WorkbenchInput,
  | "model"
  | "temporalIndex"
  | "lintDiagnostics"
  | "acceptedEvents"
  | "schemas"
  | "outbox"
  | "brush"
  | "polarity"
  | "motion"
  | "className"
> {
  readonly rows: readonly ReadModel.InspectStepRow[]
  /** Inclusive bounds of fetched pages in a merged cache. At least one
   * page must cover the selection. Without bounds, supply the requested
   * scroll page or the 49-row neighborhood of the selection (clamped to
   * retention), plus the selected and live rows. */
  readonly pages?: readonly { readonly fromSeq: number; readonly toSeq: number }[]
  readonly coherentHead?: ReadModel.InspectHeadRow
  readonly armingRows?: readonly ReadModel.InspectStepRow[]
  readonly predecessor?: ReadModel.InspectStepRow
  readonly referenceTime: DateTime.Utc
}
export type WorkbenchBindings = Pick<
  WorkbenchInput,
  "onCommand" | "onBrushChange" | "onSend" | "onForkAtStep" | "onForkSend" | "onCloseFork" | "renderDiagram"
>

// Keep the destination legible in a narrow diary. Repeated leaf names
// still need their parent paths, including peers in parallel regions.
function leafLabels(paths: readonly string[]) {
  const leaf = (path: string) => path.slice(path.lastIndexOf(".") + 1)
  const names = new Map<string, string | null>()
  for (const path of paths) {
    const name = leaf(path)
    names.set(name, names.has(name) ? null : path)
  }
  return (path: string) => {
    if (!path) return "Root"
    const name = leaf(path)
    return names.get(name) === path ? name : path
  }
}

function describe(outcome: ReadModel.StepOutcome, label: (path: string) => string) {
  switch (outcome._tag) {
    case "Stayed":
      if (outcome.sources?.length) return `${outcome.sources.map(label).join(" + ")} · stayed`
      return Option.isSome(outcome.stateLeaf) ? label(outcome.stateLeaf.value) : "Stayed"
    case "Moved":
      return `${label(outcome.sourceLeaf)} → ${label(outcome.targetLeaf)}`
    case "MovedMultiRegion": {
      const regions = outcome.regionSummaries
      const first = regions[0]
      if (first && regions.every((region) => region.sourceLeaf === first.sourceLeaf))
        return `${label(first.sourceLeaf)} → ${regions.map((region) => label(region.targetLeaf)).join(" + ")}`
      return regions
        .map(({ sourceLeaf, targetLeaf }) => `${label(sourceLeaf)} → ${label(targetLeaf)}`)
        .join(" · ")
    }
  }
}

function configurationOf({ snapshot }: ReadModel.InspectStepRow): readonly string[] {
  return Array.isArray(snapshot.configuration) ? snapshot.configuration.filter(Predicate.isString) : []
}

/** Only a running machine can take another event. Storage can have parked it. */
function acceptedAt(data: WorkbenchData, head: ReadModel.InspectStepRow) {
  const { model, coherentHead, acceptedEvents } = data
  return head.snapshot._tag === "Running" && (coherentHead?.status ?? "running") === "running"
    ? (acceptedEvents ?? ReadModel.projectAcceptedEvents(model, configurationOf(head)))
    : []
}

function neighborhood({ retainedStartSeq, liveHeadSeq, selectedSeq }: WorkbenchCursor) {
  const fromSeq = Math.max(retainedStartSeq, Math.min(selectedSeq - 24, liveHeadSeq - 48))
  return { fromSeq, toSeq: Math.min(liveHeadSeq, fromSeq + 48) }
}

// A caller can supply the full diary or just the current page. Summarize
// only the visible neighborhood, the requested scroll page and the head.
function visible(cursor: WorkbenchCursor, rows: readonly ReadModel.InspectStepRow[]) {
  const { retainedStartSeq, liveHeadSeq, requestedWindow } = cursor
  const { fromSeq: from, toSeq: to } = neighborhood(cursor)
  return rows.filter(
    ({ seq }) =>
      seq >= retainedStartSeq &&
      seq <= liveHeadSeq &&
      (rows.length <= 100 ||
        seq === liveHeadSeq ||
        (seq >= from && seq <= to) ||
        (requestedWindow !== null &&
          seq >= requestedWindow.fromSeq &&
          seq <= Math.min(requestedWindow.toSeq, requestedWindow.fromSeq + 49))),
  )
}

/** One unreadable step stays in the list and leaves the others usable. */
function summarize(
  cursor: WorkbenchCursor,
  { rows, model }: WorkbenchData,
  bySeq: ReadonlyMap<number, ReadModel.InspectStepRow>,
) {
  const { retainedStartSeq, liveHeadSeq: coherentHeadSeq, selectedSeq } = cursor
  const label = leafLabels(model.semanticOrder)
  return visible(cursor, rows).map((row) => {
    const entry = Option.getOrUndefined(
      Result.getSuccess(
        ReadModel.projectMacrostepPosition({
          row,
          predecessor: bySeq.get(row.seq - 1),
          model,
          retainedStartSeq,
          coherentHeadSeq,
          selectedSeq,
        }),
      ),
    )
    const summary: MacrostepSummaryRow = {
      seq: row.seq,
      occurredAtMs: row.occurredAt,
      causeKind: entry?.cause._tag ?? "Unknown",
      triggerLabel:
        (entry?.cause._tag === "External" ? entry.cause.tag : entry?.eventTag) ??
        (Predicate.hasProperty(row.event, "_tag") && Predicate.isString(row.event._tag)
          ? row.event._tag
          : "Unknown"),
      moved: entry !== undefined && entry.outcome._tag !== "Stayed",
      summaryText: entry ? describe(entry.outcome, label) : "Cannot show",
      activeStateCount: configurationOf(row).length,
    }
    return { entry, summary }
  })
}

function forked(model: ReadModel.StatechartReadModel, branch: ForkSession) {
  const candidates = ReadModel.projectAcceptedEvents(model, branch.activeStates)
  const forkEvents = branch.chart.accepts
    .map((address) => eventName(address))
    .map(
      (tag) =>
        candidates.find((fact) => fact.tag === tag) ??
        new ReadModel.AcceptedEventFact({ tag, candidates: [] }),
    )
  return { activeFork: branch.toForkBranchState(), forkEvents }
}

function invalid(detail: string, seq?: number) {
  return Result.fail(
    new ReadModel.ReadModelProjectionError({
      reason: "InvalidWindow",
      detail,
      ...(seq !== undefined && { seq }),
    }),
  )
}

function mismatch(detail: string) {
  return Result.fail(new ReadModel.ReadModelProjectionError({ reason: "IdentityMismatch", detail }))
}

/** Check that the window, its head and the branch all belong to one machine.
 * No trace is read, so this also covers steps the model cannot show. */
function checkWindow(
  cursor: WorkbenchCursor,
  data: WorkbenchData,
  branch: ForkSession | null | undefined,
  expected?: ReadModel.StepIdentity,
) {
  return Result.gen(function* () {
    const { retainedStartSeq, liveHeadSeq, selectedSeq } = cursor
    const { model, rows, coherentHead, temporalIndex } = data
    const bySeq = new Map(rows.map((row) => [row.seq, row]))
    const selected = bySeq.get(selectedSeq)
    const head = bySeq.get(liveHeadSeq)
    if (!selected || !head || selectedSeq < retainedStartSeq || selectedSeq > liveHeadSeq)
      return yield* invalid("The selected and live rows must both be available.")
    const owner = yield* ReadModel.projectStepIdentity(selected, model)
    if (!owner.instanceId)
      return yield* invalid("Diary rows name no instance. Read them with inspectStepRow.")
    if (expected && (owner.chartName !== expected.chartName || owner.instanceId !== expected.instanceId))
      return yield* mismatch("The diary belongs to a different subject.")
    let previousSeq = retainedStartSeq - 1
    for (const row of rows) {
      if ((yield* ReadModel.projectStepIdentity(row, model)).instanceId !== owner.instanceId)
        return yield* mismatch("Diary rows belong to different instances.")
      const { seq } = row
      if (seq < retainedStartSeq || seq > liveHeadSeq) continue
      if (seq <= previousSeq) return yield* invalid("Diary rows must be in ascending sequence order.")
      previousSeq = seq
    }
    // A scroll page, a pin and the head can be far apart. Only a page's
    // own endpoints promise every intervening sequence has been fetched.
    const pages = data.pages ?? []
    if (pages.length && !pages.some(({ fromSeq, toSeq }) => fromSeq <= selectedSeq && selectedSeq <= toSeq))
      return yield* invalid("No diary page covers the selected step.")
    const request = cursor.requestedWindow
    const windows =
      request && request.toSeq >= retainedStartSeq && request.fromSeq <= liveHeadSeq
        ? [...pages, request]
        : pages.length
          ? pages
          : [neighborhood(cursor)]
    for (const page of windows) {
      if (
        !Number.isSafeInteger(page.fromSeq) ||
        !Number.isSafeInteger(page.toSeq) ||
        page.fromSeq < 0 ||
        page.fromSeq > page.toSeq
      )
        return yield* invalid("Invalid diary page bounds.")
      const from = Math.max(retainedStartSeq, page.fromSeq)
      const to = Math.min(liveHeadSeq, page.toSeq)
      for (let seq = from; seq <= to; seq++) {
        if (!bySeq.has(seq)) return yield* invalid("Incomplete diary page.", seq)
      }
    }
    if (coherentHead) {
      const { chartName, instanceId } = coherentHead
      if (
        coherentHead.seq !== liveHeadSeq ||
        chartName !== owner.chartName ||
        instanceId !== owner.instanceId ||
        ("snapshot" in coherentHead && coherentHead.snapshot.seq !== liveHeadSeq)
      )
        return yield* mismatch("The checkpoint does not identify this diary head.")
    }
    if (
      temporalIndex &&
      (temporalIndex.chartName !== owner.chartName ||
        temporalIndex.instanceId !== owner.instanceId ||
        temporalIndex.retainedStartSeq !== retainedStartSeq ||
        temporalIndex.coherentHeadSeq !== liveHeadSeq)
    )
      return yield* mismatch("The temporal index belongs to a different instance or interval.")
    if (
      branch &&
      (branch.derivedFrom.chartName !== owner.chartName ||
        branch.derivedFrom.instanceId !== owner.instanceId)
    )
      return yield* mismatch("The branch belongs to a different subject.")
    return { selected, head, owner, bySeq }
  })
}

function projectStep(cursor: WorkbenchCursor, data: WorkbenchData, selected: ReadModel.InspectStepRow) {
  return Result.gen(function* () {
    const { model, rows, coherentHead, armingRows, predecessor, referenceTime } = data
    const inspection = yield* ReadModel.projectInspection({
      selected,
      model,
      coherentHead,
      armingRows: armingRows ?? [],
      predecessor: predecessor ?? rows.find((row) => row.seq === selected.seq - 1),
      referenceTime: cursor.pinned ? DateTime.makeUnsafe(selected.occurredAt) : referenceTime,
    })
    const index = yield* DiagramModel.buildSemanticIndex(model)
    const signals = yield* DiagramModel.projectSelectedSignals(index, inspection.selected, cursor.focused)
    return { inspection, signals }
  })
}

interface Page {
  readonly view: WorkbenchInput
  readonly owner?: ReadModel.StepIdentity
  /** Why this model cannot show the selected step. The rest of the page holds. */
  readonly problem?: ProjectionError
}

function display(cursor: WorkbenchCursor) {
  return {
    ...Struct.pick(cursor, ["inspectorMode", "paintMode", "inspectorWidthPercent", "anatomyId", "layout"]),
    focusedId: cursor.focused?.value ?? null,
  }
}

/** A host can still hold the previous page while the new one is loading.
 * Keep only what describes the chart or the display until the window checks out. */
function pageBase(cursor: WorkbenchCursor, data: WorkbenchData, bindings: WorkbenchBindings) {
  return {
    ...Struct.pick(data, [
      "model",
      "lintDiagnostics",
      "schemas",
      "brush",
      "polarity",
      "motion",
      "className",
    ]),
    ...bindings,
    ...Struct.pick(cursor, [
      "retainedStartSeq",
      "liveHeadSeq",
      "selectedSeq",
      "pinned",
      "playing",
      "availability",
    ]),
    ...display(cursor),
    rows: [],
    totalRetainedCount: 0,
    acceptedEvents: [],
    inspection: null,
  } satisfies WorkbenchInput
}

function projectPage(
  cursor: WorkbenchCursor,
  data: WorkbenchData,
  bindings: WorkbenchBindings,
  branch?: ForkSession | null,
  liveFrame?: Frame,
  expected?: ReadModel.StepIdentity,
): Result.Result<Page, ProjectionError> {
  return Result.gen(function* () {
    const base = pageBase(cursor, data, bindings)
    const { model, retainedStartSeq, liveHeadSeq } = base
    if (liveHeadSeq === 0)
      return expected ? yield* invalid("The previous diary head is missing.") : { view: base }
    const { selected, head, owner, bySeq } = yield* checkWindow(cursor, data, branch, expected)
    const comparison =
      branch && liveFrame?.seq === liveHeadSeq ? yield* compareFork(branch, liveFrame) : undefined
    const summaries = summarize(cursor, data, bySeq)
    const last = summaries.find(({ summary }) => summary.seq === liveHeadSeq)
    const lastOutcome = last?.entry?.outcome._tag
    const live = Option.getOrUndefined(Result.getSuccess(ReadModel.projectSelectedMacrostep(head, model)))
    const step = projectStep(cursor, data, selected)
    const view = {
      ...base,
      ...(cursor.rowFailure && { historyError: historyError(cursor.rowFailure.cause) }),
      ...Struct.pick(data, ["temporalIndex", "outbox"]),
      ...Option.getOrUndefined(Result.getSuccess(step)),
      ...(Result.isFailure(step) && { unavailable: "Step" as const }),
      rows: summaries.map(({ summary }) => summary),
      totalRetainedCount: liveHeadSeq - retainedStartSeq + 1,
      acceptedEvents: acceptedAt(data, head),
      ...(live && {
        live: {
          activeStates: live.configuration,
          status: live.snapshot._tag,
          lastEventTag: last?.summary.triggerLabel ?? live.event.event._tag,
          ...(lastOutcome && { lastOutcome }),
        },
      }),
      ...(branch && forked(model, branch)),
      ...(comparison && { comparison }),
    } satisfies WorkbenchInput
    return { view, owner, ...(Result.isFailure(step) && { problem: step.failure }) }
  })
}

/** Before the first checked page even the step numbers are untrusted. */
function withoutWindow(
  cursor: WorkbenchCursor,
  data: WorkbenchData,
  bindings: WorkbenchBindings,
): WorkbenchInput {
  return {
    ...pageBase(cursor, data, bindings),
    unavailable: "History",
    availability: cursor.availability === "Ready" ? "CatchingUp" : cursor.availability,
    retainedStartSeq: 0,
    liveHeadSeq: 0,
    selectedSeq: 0,
    pinned: false,
  }
}

function readError(cause: Cause.Cause<ProjectionError>): ProjectionError {
  return Option.getOrElse(
    Cause.findErrorOption(cause),
    () =>
      new ReadModel.ReadModelProjectionError({
        reason: "InvalidWindow",
        detail: Cause.hasInterrupts(cause) ? "History read interrupted." : "Cannot read diary.",
      }),
  )
}

function historyError(cause: Cause.Cause<ProjectionError>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause))
  if (error?._tag === "RowResolutionError")
    return error.reason === "truncation"
      ? `Step #${error.seq} was pruned`
      : `Cannot read step #${error.seq}`
  if (Cause.hasInterrupts(cause)) return "History read interrupted"
  if (error?._tag === "ReadModelProjectionError") {
    if (error.reason === "IdentityMismatch") return "History identity mismatch"
    if (error.reason === "InvalidWindow" && error.seq !== undefined)
      return `Gap in history at #${error.seq}`
  }
  return "Cannot refresh history"
}

function stale(
  view: WorkbenchInput,
  cursor: WorkbenchCursor,
  cause: Cause.Cause<ProjectionError>,
): WorkbenchInput {
  return {
    ...Struct.omit(view, ["onSend", "onForkAtStep", "onForkSend", "onCloseFork"]),
    ...display(cursor),
    unavailable: "History",
    historyError: `Stale · ${historyError(cause)}`,
    availability: cursor.availability === "Ready" ? "CatchingUp" : cursor.availability,
    acceptedEvents: [],
    forkEvents: [],
    playing: false,
  }
}

export function projectWorkbench(
  cursor: WorkbenchCursor,
  data: WorkbenchData,
  bindings: WorkbenchBindings,
  branch?: ForkSession | null,
  liveFrame?: Frame,
): Result.Result<WorkbenchInput, ProjectionError> {
  return Result.flatMap(projectPage(cursor, data, bindings, branch, liveFrame), ({ view, problem }) =>
    problem ? Result.fail(problem) : Result.succeed(view),
  )
}

/** This switch is deliberately exhaustive. New chart events require a typed
 * sender here before they can cross the UI boundary. */
export function dispatchWorkbench(client: WorkbenchClient, command: Command.WorkbenchCommand) {
  const send = client.send
  switch (command._tag) {
    case "SelectMacrostep":
      return send.SelectMacrostep({ seq: command.seq })
    case "PreviewMacrostep":
      return send.PreviewMacrostep({ seq: command.seq })
    case "ReleaseMacrostep":
      return send.ReleaseMacrostep({ seq: command.seq })
    case "SelectPreviousMacrostep":
      return send.SelectPreviousMacrostep()
    case "SelectNextMacrostep":
      return send.SelectNextMacrostep()
    case "SelectRetainedStart":
      return send.SelectRetainedStart()
    case "ReturnToLive":
      return send.ReturnToLive()
    case "PlayTimeline":
      return send.PlayTimeline()
    case "PauseTimeline":
      return send.PauseTimeline()
    case "ReplayTimeline":
      return send.ReplayTimeline()
    case "RequestWindow":
      return send.RequestWindow({ fromSeq: command.fromSeq, toSeq: command.toSeq })
    case "SelectMode":
      return send.SelectMode({ mode: command.mode })
    case "ResizeInspector":
      return send.ResizeInspector({ widthPercent: command.widthPercent })
    case "Focus":
      return send.Focus({ id: command.id })
    case "ClearFocus":
      return send.ClearFocus()
    case "OpenAnatomy":
      return send.OpenAnatomy({ id: command.id })
    case "CloseAnatomy":
      return send.CloseAnatomy()
    case "ShowModelPaint":
      return send.ShowModelPaint()
    case "ShowObservedPaint":
      return send.ShowObservedPaint()
  }
}

export interface BindOptions extends Omit<WorkbenchBindings, "onCommand"> {
  readonly fork?: ForkBridge
  readonly onError?: (cause: Cause.Cause<DispatchError | ProjectionError>) => void
  /** How many commands can wait for the chart. Defaults to 256. A command beyond
   * these is reported to `onError` as `CommandCapacityExceeded` and dropped. */
  readonly commandCapacity?: number
}
/** The inspector fell so far behind that it dropped a command. */
export class CommandCapacityExceeded extends Schema.TaggedError<
  CommandCapacityExceeded,
  { readonly brand: unique symbol }
>()("CommandCapacityExceeded", { command: Schema.String, capacity: Schema.Int }) {
  override get message(): string {
    return `The Workbench dropped ${this.command} because ${this.capacity} commands were already waiting.`
  }
}
/** While one of these waits, the next of the same kind replaces it. A drag, a
 * scroll or a resize only needs its latest position. */
const latestWins: ReadonlySet<Command.WorkbenchCommand["_tag"]> = new Set([
  "PreviewMacrostep",
  "RequestWindow",
  "ResizeInspector",
])
type ProjectionError =
  | ReadModel.ReadModelProjectionError
  | W.RowResolutionError
  | DiagramModel.SemanticIndexConflict
  | DiagramModel.DiagramIdentityMismatch
  | ForkDispatchError
type DispatchError =
  | Effect.Error<ReturnType<typeof dispatchWorkbench>>
  | ForkCreationError
  | ForkNotFoundError
  | CommandCapacityExceeded
type Source = (cursor: WorkbenchCursor) => WorkbenchData

function forkSubmit(bridge: ForkBridge) {
  return (id: string, request: ManualSendRequest) =>
    Effect.runPromise(
      bridge
        .send(id, request)
        .pipe(Effect.map(({ session }) => ({ _tag: session.lastOutcome ?? "Error" }))),
    )
}

/** Bind one subject for the lifetime of this inspector. A failed selection
 * leaves a notice on its checked fallback. An unchecked page stays inert. */
export function bindWorkbenchChart(client: WorkbenchClient, source: Source, options: BindOptions = {}) {
  return Effect.gen(function* () {
    const { fork, onError, commandCapacity = 256, ...hooks } = options
    if (!Number.isSafeInteger(commandCapacity) || commandCapacity < 1)
      return yield* Effect.die(new RangeError("commandCapacity must be a positive integer"))
    type Entry = { command: Command.WorkbenchCommand } | { task: Effect.Effect<unknown, DispatchError> }
    const mailbox = yield* Queue.bounded<Entry>(commandCapacity)
    const report = (cause: Cause.Cause<DispatchError | ProjectionError>) =>
      onError ? Effect.sync(() => onError(cause)) : Effect.logError(cause)
    const context = yield* Effect.context<never>()
    let tail: Entry | undefined
    yield* Effect.addFinalizer(() => {
      tail = undefined
      return Queue.shutdown(mailbox)
    })
    const offer = (entry: Entry, name: string) => {
      if (Queue.offerUnsafe(mailbox, entry)) {
        tail = entry
        return true
      }
      const dropped = new CommandCapacityExceeded({ command: name, capacity: commandCapacity })
      Effect.runForkWith(context)(report(Cause.fail(dropped)))
      return false
    }
    const submit = (task: Effect.Effect<unknown, DispatchError>, name: string) => {
      offer({ task }, name)
    }
    const dispatch = (command: Command.WorkbenchCommand) => dispatchWorkbench(client, command)
    yield* Queue.take(mailbox).pipe(
      Effect.flatMap((entry) => {
        if (tail === entry) tail = undefined
        const task = "task" in entry ? entry.task : Effect.suspend(() => dispatch(entry.command))
        return Effect.catchCause(task, report)
      }),
      Effect.forever,
      Effect.forkScoped,
    )
    const command = (next: Command.WorkbenchCommand) => {
      const finish = next._tag === "ReleaseMacrostep" || next._tag === "ReturnToLive"
      if (
        tail &&
        "command" in tail &&
        ((tail.command._tag === next._tag && latestWins.has(next._tag)) ||
          (finish && tail.command._tag === "PreviewMacrostep"))
      ) {
        tail.command = next
        return true
      }
      if (finish && Queue.isFullUnsafe(mailbox)) {
        // A window request or another command may have followed the preview.
        // Keep those commands in order and put the release after them.
        const waiting: Entry[] = []
        while (Queue.sizeUnsafe(mailbox)) {
          const item = Queue.takeUnsafe(mailbox)
          if (!item || Exit.isFailure(item)) break
          waiting.push(item.value)
        }
        const preview = waiting.findLastIndex(
          (e) => "command" in e && e.command._tag === "PreviewMacrostep",
        )
        if (preview >= 0) waiting.splice(preview, 1)
        Queue.offerAllUnsafe(mailbox, waiting)
      }
      return offer({ command: next }, next._tag)
    }
    // A failed open leaves fork.current unchanged. Publish its notice
    // independently so the host can keep showing the existing simulation.
    const refusal = yield* SubscriptionRef.make<{ seq: number; message: string } | null>(null)
    const clearRefusal = Effect.gen(function* () {
      if (yield* SubscriptionRef.get(refusal)) yield* SubscriptionRef.set(refusal, null)
    })
    const bindings: WorkbenchBindings = {
      ...hooks,
      onCommand: command,
      ...(fork && {
        onForkAtStep: (seq: number) =>
          submit(
            Effect.andThen(clearRefusal, fork.open(seq)).pipe(
              Effect.tapError((error) =>
                SubscriptionRef.set(refusal, {
                  seq,
                  message: `Cannot fork #${seq}. ${error.reason}`,
                }),
              ),
            ),
            "ForkAtStep",
          ),
        onForkSend: forkSubmit(fork),
        onCloseFork: (id: string) => submit(Effect.andThen(fork.close(id), clearRefusal), "CloseFork"),
      }),
    }
    const liveFrame = (branch: ForkSession | null) => (branch ? fork?.source.live() : undefined)
    const load = (cursor: WorkbenchCursor) =>
      Result.try({
        try: () => source(cursor),
        catch: (error) => {
          if (error instanceof ReadModel.ReadModelProjectionError || error instanceof W.RowResolutionError)
            return Cause.fail(error)
          if (Predicate.hasProperty(error, "name") && error.name === "AbortError") return Cause.interrupt()
          return Cause.die(error)
        },
      })
    let previous: Page | undefined
    let reportedRow: number | undefined
    let reportedProblem: ProjectionError | undefined
    const reportProblem = (cause: Cause.Cause<ProjectionError>) => {
      const problem = readError(cause)
      if (Equal.equals(reportedProblem, problem)) return Effect.void
      reportedProblem = problem
      return report(cause)
    }
    const project = (
      frame: WorkbenchFrame,
      branch: ForkSession | null,
    ): Result.Result<WorkbenchInput, ProjectionError> => {
      const cursor = workbenchCursor(frame)
      if (!cursor) return invalid("Workbench is inactive.")
      return Result.flatMap(Result.mapError(load(cursor), readError), (data) =>
        projectWorkbench(cursor, data, bindings, branch, liveFrame(branch)),
      )
    }
    // Share only checked pages across reads and subscriptions. Never relabel
    // an older inspection with the coordinates of the unsuccessful read.
    const show = (frame: WorkbenchFrame, branch: ForkSession | null) =>
      Effect.gen(function* () {
        const cursor = workbenchCursor(frame)
        if (!cursor) return yield* Effect.fromResult(invalid("Workbench is inactive."))
        if (cursor.rowFailure && cursor.rowFailure.seq !== reportedRow) {
          reportedRow = cursor.rowFailure.seq
          yield* report(cursor.rowFailure.cause)
        }
        const data = load(cursor)
        if (Result.isFailure(data)) {
          yield* reportProblem(data.failure)
          if (previous) return stale(previous.view, cursor, data.failure)
          return yield* readError(data.failure)
        }
        const result = projectPage(
          cursor,
          data.success,
          bindings,
          branch,
          liveFrame(branch),
          previous?.owner,
        )
        if (Result.isFailure(result)) {
          const cause = Cause.fail(result.failure)
          yield* reportProblem(cause)
          if (previous) return stale(previous.view, cursor, cause)
          return withoutWindow(cursor, data.success, bindings)
        }
        const page = result.success
        previous = page.owner ? page : undefined
        if (page.problem) yield* reportProblem(Cause.fail(page.problem))
        else reportedProblem = undefined
        return page.view
      })
    const withRefusal = (
      view: WorkbenchInput,
      notice: { seq: number; message: string } | null,
    ): WorkbenchInput =>
      notice?.seq === view.selectedSeq && !view.unavailable ? { ...view, forkError: notice.message } : view
    const read = Effect.gen(function* () {
      const frame = yield* client.snapshot
      const view = yield* show(frame, fork ? yield* fork.current : null)
      return withRefusal(view, yield* SubscriptionRef.get(refusal))
    })
    const frames = fork
      ? Stream.zipLatest(client.changes, fork.changes)
      : Stream.map(client.changes, (frame) => [frame, null] satisfies [WorkbenchFrame, null])
    const views = frames.pipe(
      Stream.filterMapEffect(([frame, branch]) => Effect.result(show(frame, branch))),
    )
    const changes = fork
      ? Stream.zipLatestWith(views, SubscriptionRef.changes(refusal), withRefusal)
      : views
    return { read, changes, dispatch, onCommand: command, project }
  })
}
export type WorkbenchController = Effect.Success<ReturnType<typeof bindWorkbenchChart>>

export const WorkbenchController = {
  cursor: workbenchCursor,
  project: projectWorkbench,
  dispatch: dispatchWorkbench,
  bind: bindWorkbenchChart,
}
