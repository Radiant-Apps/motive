import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { Both, JobChart, Prep, PrepOnly } from "./job.js"
import {
  AddNote,
  Assigned,
  Claim,
  Escalate,
  Pause,
  Paused,
  Reassign,
  Reset,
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
    { event: Reset.make({}), label: "Reset working", enabled: working },
    { event: Pause.make({}), label: "Pause", enabled: working },
    { event: Resume.make({}), label: "Resume", enabled: paused },
    { event: Escalate.make({ assignee: "Kai" }), label: "Escalate", enabled: paused },
  ]
}

export function sendTicket(run: TicketRun, command: string) {
  const control = ticketControls(run).find((c) => c.event._tag === command)
  return control?.enabled ? Result.getOrThrow(run.send(control.event)) : run
}

export function inspectTicket(run: TicketRun) {
  const ticket = Option.getOrThrow(run.snapshot.at(Ticket))
  const assignment = Option.getOrUndefined(run.snapshot.at(Assigned))
  return {
    active: run.snapshot.active.map((i) => run.snapshot.program.nodes[i]!.tag),
    initial: Option.getOrThrow(run.trace[0]!.step!.snapshot.at(Ticket)).workingEntries,
    working: ticket.workingEntries,
    assigned: ticket.assignedEntries,
    assignee: assignment?.assignee,
    round: assignment?.startedInRound,
    notes: ticket.notes,
    exits: path(run, "exits"),
    entries: path(run, "entries"),
  }
}

export const jobControls = [
  { event: Both.make({}), label: "Reenter parallel (Both)" },
  { event: PrepOnly.make({}), label: "Reenter Prep only" },
]

export function sendJob(run: JobRun, command: string) {
  const control = jobControls.find((c) => c.event._tag === command)
  return control ? Result.getOrThrow(run.send(control.event)) : run
}

export function inspectJob(run: JobRun) {
  const { snapshot } = run
  const prep = Option.getOrThrow(snapshot.at(Prep))
  return {
    entries: path(run, "entries"),
    sawWorker: prep.sawWorker,
    version: prep.version,
    child: snapshot.children[0]!.input,
    activity: snapshot.activities[0]!.input,
    timer: snapshot.timers[0]!.input,
  }
}
