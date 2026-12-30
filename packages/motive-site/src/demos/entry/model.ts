import { Simulator } from "@radiantops/motive"
import { Effect, Option, Predicate, Result } from "effect"
import { JobChart, Prep, PrepOnly, ReenterRun } from "./job.js"
import {
  AddNote,
  Assigned,
  Claim,
  Escalate,
  Pause,
  Paused,
  Reassign,
  Resume,
  Ticket,
  TicketChart,
  Unassigned,
  Working,
} from "./ticket.js"

export const startTicket = () => Effect.runSync(Simulator.make(TicketChart))
export const startJob = () =>
  Effect.runSync(Simulator.make(JobChart, { timers: { Timeout: ({ input }) => input.ms } }))
type TicketRun = ReturnType<typeof startTicket>
type JobRun = ReturnType<typeof startJob>

function path({ trace, snapshot }: TicketRun | JobRun, phase: "entries" | "exits") {
  return trace
    .at(-1)!
    .step!.trace!.flatMap((row) => row[phase].map((index) => snapshot.program.nodes[index]!.tag))
}

export function ticketControls({ snapshot }: TicketRun) {
  const assigned = Option.isSome(snapshot.at(Assigned))
  const working = Option.isSome(snapshot.at(Working))
  const paused = Option.isSome(snapshot.at(Paused))
  return [
    {
      event: Claim.make({ assignee: "Ada" }),
      label: "Claim",
      enabled: Option.isSome(snapshot.at(Unassigned)),
    },
    { event: AddNote.make({ text: "Checked logs" }), label: "Add note", enabled: assigned },
    { event: Reassign.make({ assignee: "Sam" }), label: "Reassign", enabled: assigned },
    { event: Pause.make({}), label: "Pause", enabled: working },
    { event: Resume.make({}), label: "Resume", enabled: paused },
    { event: Escalate.make({ assignee: "Kai" }), label: "Escalate", enabled: paused },
  ]
}

export function sendTicket(run: TicketRun, command: string) {
  const control = ticketControls(run).find((c) => c.event._tag === command)
  return control?.enabled ? Result.getOrThrow(run.send(control.event)) : run
}

function lastEvent(run: TicketRun | JobRun) {
  const { event } = run.trace.at(-1)!
  return Predicate.hasProperty(event, "_tag") ? String(event._tag) : undefined
}

function lastMove(run: TicketRun, exits: string[], entries: string[]) {
  const name = lastEvent(run)
  if (!name) return `Birth: entered ${entries.join(", ")} (Working.entry() ran)`
  if (!exits.length && !entries.length) return `${name}: targetless (no exit, no entry())`
  if (entries.length > 1) return `${name}: entered ${entries.join(" and ")} outermost first`
  if (entries[0] === exits[0])
    return `${name}: .reenter() exited and entered ${entries[0]} (Working stayed active)`
  const retained = Option.isSome(run.snapshot.at(Working)) && !entries.includes("Working")
  return `${name}: exited ${exits.join(", ")}, entered ${entries.join(", ")}${retained ? " (Working stayed active)" : ""}`
}

export function inspectTicket(run: TicketRun) {
  const ticket = Option.getOrThrow(run.snapshot.at(Ticket))
  const assignment = Option.getOrUndefined(run.snapshot.at(Assigned))
  const exits = path(run, "exits")
  const entries = path(run, "entries")
  return {
    active: run.snapshot.active.map((i) => run.snapshot.program.nodes[i]!.tag),
    lastMove: lastMove(run, exits, entries),
    working: ticket.workingEntries,
    assigned: ticket.assignedEntries,
    assignee: assignment?.assignee,
    round: assignment?.startedInRound,
    notes: ticket.notes,
    exits,
    entries,
  }
}

export const jobControls = [
  {
    event: undefined,
    label: "Birth",
    verdict:
      'Run -> Setup -> Prep -> Worker entered fresh. Worker was not installed yet when Prep.entry() ran ("none").',
  },
  {
    event: ReenterRun.make({}),
    label: "Reenter Run (both regions)",
    verdict:
      'Both regions exited and re-entered. Prep.entry() ran before Worker was replaced, so it saw Worker\'s exit patch ("departing").',
  },
  {
    event: PrepOnly.make({}),
    label: "Reenter Prep only",
    verdict:
      'Setup retained Worker untouched while Prep re-entered, so Prep.entry() saw the live Worker ("fresh").',
  },
] as const

export function sendJob(run: JobRun, command: string) {
  if (command === "Birth") return startJob()
  const event = jobControls.find((c) => c.event?._tag === command)?.event
  return event ? Result.getOrThrow(run.send(event)) : run
}

export function inspectJob(run: JobRun) {
  const { snapshot } = run
  const prep = Option.getOrThrow(snapshot.at(Prep))
  const event = lastEvent(run)
  return {
    mode: jobControls.find((control) => control.event?._tag === event)!,
    entries: path(run, "entries"),
    sawWorker: prep.sawWorker,
    version: prep.version,
    child: snapshot.children[0]!.input,
    activity: snapshot.activities[0]!.input,
    timer: snapshot.timers[0]!.input,
  }
}
