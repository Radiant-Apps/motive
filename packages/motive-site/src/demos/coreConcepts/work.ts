import {
  Activity,
  type Frame,
  HistoryDefault,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { DateTime, Effect, Result, Schema } from "effect"
import { Assign, Pause, Resume } from "./coreTicket.js"
import { assign, controls, pause, resume } from "./ticket.js"

const durationMs = 5000
const Reminder = Timer.relative("Reminder")
const Enrich = Activity.make("Enrich", { success: Schema.Never })
export type Owner = "Assigned" | "Ticket"
function chart(owner: Owner) {
  const rules = Rules.of<typeof Ticket>()
  class Ticket extends State.Compound<Ticket>()("Ticket") {
    static states = States.make(() => [Working, Paused])
    static rules = rules(this, ({ on, arm }) => [
      on(Reminder.Done),
      ...(owner === "Ticket" ? [arm(Reminder)] : []),
    ])
  }
  class Working extends State.Compound<Working>()("Working") {
    static states = States.make(() => [Unassigned, Assigned, LastWorking])
    static rules = rules(this, ({ on }) => [on(Pause, Paused)])
  }
  class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
    static rules = rules(this, ({ on }) => [on(Assign, Assigned)])
  }
  class Assigned extends State.Atomic<Assigned>()("Assigned") {
    static rules = rules(this, ({ invoke, arm }) => [
      invoke(Enrich),
      ...(owner === "Assigned" ? [arm(Reminder)] : []),
    ])
  }
  class LastWorking extends State.DeepHistory()("LastWorking") {
    static default = HistoryDefault.make(this, () => Unassigned)
  }
  class Paused extends State.Atomic<Paused>()("Paused") {
    static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
  }
  return Statechart.make(Ticket, { accepts: [Assign, Pause, Resume] })
}
const charts = { Ticket: chart("Ticket"), Assigned: chart("Assigned") }
const start = (owner: Owner) =>
  Effect.runSync(Simulator.make(charts[owner], { timers: { Reminder: durationMs } }))
type Run = ReturnType<typeof start>
interface Cursor {
  readonly view: ReturnType<typeof describeWork>
  readonly step: (input: string) => Cursor
}
type Runs = Record<Owner, Cursor>
export const startWork = (): Runs => ({
  Ticket: cursor(start("Ticket")),
  Assigned: cursor(start("Assigned")),
})
const commands = [assign, pause, resume]
export const advances = new Map([
  ["Advance +2s", 2000],
  ["Advance +3s", 3000],
])

// Keep both mounts on the same clock so changing the owner compares the
// same sequence of commands, even when the clock advanced during Pause.
export function advanceWork(runs: Runs, input: string): Runs {
  return { Ticket: runs.Ticket.step(input), Assigned: runs.Assigned.step(input) }
}

function cursor(run: Run): Cursor {
  return {
    view: describeWork(run.snapshot, run.trace, DateTime.toEpochMillis(run.now)),
    step(input) {
      const event = commands.find((e) => e._tag === input)
      if (event) return cursor(Result.getOrThrow(run.send(event)))
      const duration = advances.get(input)
      if (duration !== undefined) return cursor(Result.getOrThrow(run.advance(duration)))
      throw new Error("Unknown work command " + input)
    },
  }
}

function describeWork(snapshot: Frame, trace: readonly Simulator.TraceEntry[], now: number) {
  const timer = snapshot.timers[0]
  const activity = snapshot.activities[0]
  // Only the latest lifetime matters. A Stop for an earlier timer cannot
  // cancel a new one, and a late advance reports the actual firing instant.
  const stops = (tag: string, row: Simulator.TraceEntry) =>
    row.step?.plan.some(
      (item) => item._tag === "Stop" && snapshot.program.mounts[item.member.mount]!.tag === tag,
    )
  const ended = timer
    ? undefined
    : trace.findLast((row) => (row.op === "advance" && row.step?.committed) || stops("Reminder", row))
  const firedAt = ended?.op === "advance" ? ended.to : undefined
  const remaining = timer?.deadline === undefined ? undefined : timer.deadline - now
  return {
    path: snapshot.configuration,
    now,
    timer,
    activity,
    firedAt,
    remaining,
    elapsed:
      remaining !== undefined ? durationMs - remaining : firedAt !== undefined ? durationMs : undefined,
    controls: controls(snapshot).filter((a) => a.id === "Pause" || a.id === "Resume"),
    cancelled: {
      Enrich: !activity && trace.some((row) => stops("Enrich", row)),
      Reminder: ended?.op === "send",
    },
  }
}
