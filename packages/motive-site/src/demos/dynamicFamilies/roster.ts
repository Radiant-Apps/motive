import { Activity, Query, Rules, Selection, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Cause, Effect, Exit, Option, Result, Schema } from "effect"

export const keys = ["alpha", "beta", "gamma"] as const
const Key = Schema.Literals(keys)
const ToggleKey = Schema.TaggedStruct("ToggleKey", { key: Key })
const BumpInput = Schema.TaggedStruct("BumpInput", { key: Key })
const Reenter = Schema.TaggedStruct("Reenter", {})
const Pause = Schema.TaggedStruct("Pause", {})
const ResumeEmpty = Schema.TaggedStruct("ResumeEmpty", {})
const RestartKey = Schema.TaggedStruct("RestartKey", { key: Key })
const CancelKey = Schema.TaggedStruct("CancelKey", { key: Key })
const SyncItem = Activity.make("SyncItem", {
  input: Schema.String,
  success: Schema.String,
  error: Schema.String,
})
export const Workers = SyncItem.each("Workers")
const Fixed = SyncItem.batch("Workers")

const fields = {
  desired: Schema.Record(Schema.String, Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed({ alpha: "v1", beta: "v1" })),
  ),
  // Remember each edit even while the key is out of the desired mapping.
  edited: Schema.Array(Key).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  events: Schema.Array(Schema.Struct({ seq: Schema.Int, signal: Schema.String })).pipe(
    Schema.withConstructorDefault(Effect.succeed([])),
  ),
}
type Roster = Schema.Struct<typeof fields>["Type"]

function toggle({ state, event: { key } }: { state: Roster; event: typeof ToggleKey.Type }) {
  const desired = { ...state.desired }
  if (key in desired) delete desired[key]
  else desired[key] = state.edited.includes(key) ? "v2" : "v1"
  return { desired }
}
function bump({ state, event: { key } }: { state: Roster; event: typeof BumpInput.Type }) {
  return { desired: { ...state.desired, [key]: "v2" }, edited: [...state.edited, key] }
}
function record(name: string) {
  return ({ state, meta, event }: { state: Roster; meta: { seq: number }; event: unknown }) => {
    const signal =
      event && typeof event === "object" && "key" in event ? name + "(" + String(event.key) + ")" : name
    return { events: [...state.events.filter((row) => row.seq === meta.seq), { seq: meta.seq, signal }] }
  }
}

const rules = Rules.of<typeof Workspace>()
class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Syncing, Paused])
}
class Syncing extends State.Atomic<Syncing>()("Syncing", fields) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Workers, ({ state }) => state.desired),
    on(ToggleKey).update(Syncing, toggle),
    on(BumpInput).update(Syncing, bump),
    on(Pause, Paused),
    on(RestartKey).restart(Workers, ({ event }) => event.key),
    on(CancelKey).cancel(Workers, ({ event }) => event.key),
    on(Workers.MemberDone).update(Syncing, record("MemberDone")),
    on(Workers.MemberError).update(Syncing, record("MemberError")),
    on(Workers.MemberAdded).update(Syncing, record("MemberAdded")),
    on(Workers.MemberRemoved).update(Syncing, record("MemberRemoved")),
    on(Workers.Settled).update(Syncing, record("Settled")),
    on(Workers.Empty).update(Syncing, record("Empty")),
  ])
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(ResumeEmpty, Syncing, () => ({ desired: {} }))])
}
export const EachWorkspaceChart = Statechart.make(Workspace, {
  accepts: [ToggleKey, BumpInput, Pause, ResumeEmpty, RestartKey, CancelKey],
})
export const strictWorkers = EachWorkspaceChart.at(Syncing).select(Query.each(Workers))
export const optionalWorkers = EachWorkspaceChart.at(Workspace).select(Query.option(Workers))

const batchRules = Rules.of<typeof BatchWorkspace>()
class BatchWorkspace extends State.Compound<BatchWorkspace>()("BatchWorkspace") {
  static states = States.make(() => [BatchSyncing, BatchPaused])
}
class BatchSyncing extends State.Atomic<BatchSyncing>()("BatchSyncing", fields) {
  static rules = batchRules(this, ({ invoke, on }) => [
    invoke(Fixed, ({ state }) => state.desired),
    on(ToggleKey).update(BatchSyncing, toggle),
    on(BumpInput).update(BatchSyncing, bump),
    on(Reenter, BatchSyncing, ({ state }) => ({ desired: state.desired, edited: state.edited })).reenter(),
    on(Pause, BatchPaused),
    on(Fixed.MemberDone).update(BatchSyncing, record("MemberDone")),
    on(Fixed.MemberError).update(BatchSyncing, record("MemberError")),
    on(Fixed.Done).update(BatchSyncing, record("Workers.Done")),
  ])
}
class BatchPaused extends State.Atomic<BatchPaused>()("BatchPaused") {
  static rules = batchRules(this, ({ on }) => [on(ResumeEmpty, BatchSyncing, () => ({ desired: {} }))])
}
export const BatchWorkspaceChart = Statechart.make(BatchWorkspace, {
  accepts: [ToggleKey, BumpInput, Reenter, Pause, ResumeEmpty],
})
const batchStrict = BatchWorkspaceChart.at(BatchSyncing).select(Query.each(Fixed))
const batchOptional = BatchWorkspaceChart.at(BatchWorkspace).select(Query.option(Fixed))

export interface RosterLab {
  readonly mode: "each" | "batch"
  readonly each: Simulator.Simulator<typeof EachWorkspaceChart>
  readonly batch: Simulator.Simulator<typeof BatchWorkspaceChart>
}
export function startRosterLab(): RosterLab {
  return {
    mode: Workers.mode,
    each: Effect.runSync(Simulator.make(EachWorkspaceChart)),
    batch: Effect.runSync(Simulator.make(BatchWorkspaceChart)),
  }
}

function batchNote(op: string, event: unknown, count: number) {
  const reentry = Schema.is(Reenter)(event)
  if (op === "make" || reentry || Schema.is(ResumeEmpty)(event)) {
    const entry = reentry ? "reentry" : "entry"
    return `Batch cohort captured on ${entry} (${count} mounted)`
  }
  if (Schema.is(ToggleKey)(event) || Schema.is(BumpInput)(event))
    return "No lifecycle changes (batch frozen)"
  return undefined
}

export function readRoster(lab: RosterLab) {
  const live = lab.mode === "each"
  const { snapshot, trace } = lab[lab.mode]
  const owner = live ? Syncing : BatchSyncing
  const state = Option.getOrUndefined(snapshot.at(owner))
  // A commit can change an input or ref without producing any lifecycle signal.
  const commits = trace.slice(-4).flatMap(({ op, event, step }) => {
    if (!step) return []
    const { seq } = step.snapshot
    const events = Option.getOrUndefined(step.snapshot.at(owner))?.events ?? []
    const signals = events.filter((row) => row.seq === seq).map((row) => row.signal)
    const note = live ? undefined : batchNote(op, event, step.snapshot.activities.length)
    return [{ seq, signals, note }]
  })
  const strict = Selection.option(live ? strictWorkers : batchStrict, snapshot)
  const optional = Option.getOrThrow(Selection.option(live ? optionalWorkers : batchOptional, snapshot))
  const mounted = snapshot.activities.length
  const running = snapshot.activities.filter((row) => row.status === "Running").length
  return { live, snapshot, state, commits, strict, optional, mounted, running }
}

export function outcome(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) return "Success"
  return Cause.hasFails(exit.cause) ? "Failure" : "Interrupted"
}

export function stepRosterLab(lab: RosterLab, command: string): RosterLab {
  if (command === "each" || command === "batch") return { ...lab, mode: command }
  const { mode } = lab
  if (command === "Reset") return { ...lab, [mode]: startRosterLab()[mode] }
  const run = lab[mode]
  const commit = (result: Result.Result<typeof run, unknown>): RosterLab => ({
    ...lab,
    [mode]: Result.getOrThrow(result),
  })
  const workers = mode === "each" ? Workers : Fixed
  const [action, key] = command.split(":")
  const { state } = readRoster(lab)
  if (!state) return action === "ResumeEmpty" ? commit(run.send(ResumeEmpty.make({}))) : lab
  if (action === "Reenter" && mode === "batch")
    return { ...lab, batch: Result.getOrThrow(lab.batch.send(Reenter.make({}))) }
  if (action === "Pause") return commit(run.send(Pause.make({})))
  if (!Schema.is(Key)(key)) return lab
  const member = run.snapshot.activities.find((row) => row.key === key)
  if (action === "ToggleKey") return commit(run.send(ToggleKey.make({ key })))
  if (action === "BumpInput" && state.desired[key] === "v1")
    return commit(run.send(BumpInput.make({ key })))
  if (!member) return lab
  if (action === "Restart" && mode === "each")
    return { ...lab, each: Result.getOrThrow(lab.each.send(RestartKey.make({ key }))) }
  if (member.status !== "Running") return lab
  if (action === "Cancel" && mode === "each")
    return { ...lab, each: Result.getOrThrow(lab.each.send(CancelKey.make({ key }))) }
  if (action === "Done") return commit(run.resolve(workers, "ok", { key }))
  if (action === "Fail") return commit(run.reject(workers, Cause.fail("timeout"), { key }))
  return lab
}
