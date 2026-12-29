import { type Frame, Statechart, StatechartEngine } from "@radiantops/motive"
import { DiagramModel, ReadModel } from "@radiantops/motive-ui"
import * as Scrubber from "@radiantops/motive-workbench/Scrubber"
import { DateTime, Effect, Layer, Result } from "effect"
import { Assign, Pause, Resolve, Resume, TicketChart } from "../../scenarios/charts/ticketChart.js"
import { VirtualClock } from "../retryPolicies/runner.js"

export const tabs = ["State", "Diff", "JSON"] as const
export type InspectorTab = (typeof tabs)[number]
export const liveCommands = {
  reassign: Assign.make({ assignee: "Ada Lin" }),
  pause: Pause.make({ reason: "Waiting on customer" }),
  resume: Resume.make({}),
  resolve: Resolve.make({ summary: "Shipped fix" }),
}
export const forkCommands = {
  "fork-resolve": Resolve.make({ summary: "Fixed on fork" }),
  "fork-pause": Pause.make({ reason: "What if" }),
  "fork-resume": liveCommands.resume,
  "fork-assign": liveCommands.reassign,
}
export type LiveCommandId = keyof typeof liveCommands
export type ForkCommandId = keyof typeof forkCommands
export interface ExplorerState {
  readonly liveCommands: readonly LiveCommandId[]
  readonly pinnedSeq: number | null
  readonly tab: InspectorTab
  readonly withholdPredecessor: boolean
  readonly fork: { readonly baseSeq: number; readonly commands: readonly ForkCommandId[] } | null
}

export const initialExplorer: ExplorerState = {
  liveCommands: [],
  pinnedSeq: null,
  tab: "State",
  withholdPredecessor: false,
  fork: null,
}

const model = ReadModel.projectStatechart(TicketChart)
const index = Result.getOrThrow(DiagramModel.buildSemanticIndex(model))
const live = TicketChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemoryWith({ trace: true })),
)
const id = Statechart.id("T-42")
const target = { chartName: TicketChart.name, instanceId: id }
const seed = [
  Assign.make({ assignee: "Sam Rivera" }),
  Pause.make({ reason: "Waiting for a reply" }),
  Resume.make({}),
]

function accepted(frame: Frame) {
  return new Set(
    frame._tag === "Running"
      ? ReadModel.projectAcceptedEvents(model, frame.configuration).map(({ tag }) => tag)
      : [],
  )
}

function simulate(fork: NonNullable<ExplorerState["fork"]>, frames: readonly Frame[], head: Frame) {
  return Effect.gen(function* () {
    const snapshot = frames[fork.baseSeq - 1]!
    let session = yield* Scrubber.createForkSession({ chart: TicketChart, snapshot, baseSeq: fork.baseSeq })
    for (const command of fork.commands) {
      const { _tag: tag, ...fields } = forkCommands[command]
      session = (yield* Scrubber.sendToFork(session, { tag, fields, live: head })).session
    }
    return {
      session,
      comparison: Result.getOrThrow(Scrubber.compareFork(session, head)),
      accepted: accepted(session.snapshot),
    }
  })
}

// Replay the inputs in a fresh scope. A fork needs the decoded frame, whereas
// the inspector reads the encoded diary with its exact predecessor.
export function evaluateExplorer(state: ExplorerState) {
  const clock = new VirtualClock()
  clock.now = Date.parse("2026-01-15T10:00:00.000Z")
  const program = Effect.gen(function* () {
    const ticket = (yield* TicketChart.client)(id)
    yield* ticket.start({ ticketId: id })
    const frames: Frame[] = [yield* ticket.snapshot]
    for (const event of [...seed, ...state.liveCommands.map((command) => liveCommands[command])]) {
      clock.now += 1000
      const ack = yield* event._tag === "Assign"
        ? ticket.send.Assign(event)
        : event._tag === "Pause"
          ? ticket.send.Pause(event)
          : event._tag === "Resolve"
            ? ticket.send.Resolve(event)
            : ticket.send.Resume()
      if (ack.outcome === "Handled") frames.push(yield* ticket.snapshot)
    }
    const liveFrame = frames.at(-1)!
    const rows = (yield* ticket.timeline()).entries.map((row) => ReadModel.inspectStepRow(target, row))
    const retainedStartSeq = rows[0]!.seq
    const liveHeadSeq = liveFrame.seq
    const truncated = state.pinnedSeq !== null && state.pinnedSeq < retainedStartSeq
    const pinned = !truncated && state.pinnedSeq !== null
    const selectedSeq = pinned ? state.pinnedSeq! : liveHeadSeq
    const selected = rows.find((row) => row.seq === selectedSeq)!
    const predecessor = rows.find((row) => row.seq === selectedSeq - 1)
    const withholdPredecessor = !truncated && predecessor !== undefined && state.withholdPredecessor
    const badge = Scrubber.lagBadge({
      retainedStartSeq,
      liveHeadSeq,
      selectedSeq,
      pinned,
      availability: "Ready",
    })
    const inspection = Result.getOrThrow(
      ReadModel.projectInspection({
        model,
        selected,
        predecessor: withholdPredecessor ? undefined : predecessor,
        armingRows: [],
        referenceTime: DateTime.makeUnsafe(selected.occurredAt),
      }),
    )
    const signals = Result.getOrThrow(DiagramModel.projectSelectedSignals(index, inspection.selected))
    return {
      state: { ...state, pinnedSeq: pinned ? selectedSeq : null, withholdPredecessor },
      hasPredecessor: predecessor !== undefined,
      root: model.root,
      rows,
      retainedStartSeq,
      liveHeadSeq,
      selectedSeq,
      pinned,
      truncated,
      badge,
      inspection,
      signals,
      liveFrame,
      accepted: accepted(liveFrame),
      canFork: frames[selectedSeq - 1]!._tag === "Running",
      fork: state.fork ? yield* simulate(state.fork, frames, liveFrame) : null,
    }
  })
  return clock.run(program.pipe(Effect.provide(live), Effect.scoped))
}

export type Explorer = ReturnType<typeof evaluateExplorer>

export function updateExplorer(view: Explorer, command: string): ExplorerState {
  const { state, selectedSeq, retainedStartSeq, liveHeadSeq } = view
  if (command === "reset") return initialExplorer
  if (command === "live") return { ...state, pinnedSeq: null, withholdPredecessor: false }
  if (command === "withhold" && view.hasPredecessor)
    return { ...state, withholdPredecessor: !state.withholdPredecessor, tab: "Diff" }
  if (command === "fork" && view.canFork) return { ...state, fork: { baseSeq: selectedSeq, commands: [] } }
  if (command === "close") return { ...state, fork: null }
  const tab = tabs.find((t) => t === command)
  if (tab) return { ...state, tab }
  if (command.startsWith("#")) {
    const seq = Number(command.slice(1))
    if (Number.isInteger(seq) && seq >= retainedStartSeq && seq <= liveHeadSeq)
      return { ...state, pinnedSeq: seq, withholdPredecessor: false, tab: "Diff" }
  }
  if (Object.hasOwn(liveCommands, command)) {
    const key = command as LiveCommandId
    if (view.accepted.has(liveCommands[key]._tag))
      return {
        ...state,
        liveCommands: [...state.liveCommands, key],
        withholdPredecessor: view.pinned && state.withholdPredecessor,
      }
  }
  if (state.fork && Object.hasOwn(forkCommands, command)) {
    const key = command as ForkCommandId
    if (view.fork?.accepted.has(forkCommands[key]._tag))
      return { ...state, fork: { ...state.fork, commands: [...state.fork.commands, key] } }
  }
  return state
}
