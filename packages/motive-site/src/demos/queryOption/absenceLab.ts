import { Query, Selection, Simulator, type Frame } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import {
  Assign,
  Assigned,
  Pause,
  Resolve,
  Resume,
  Ticket,
  TicketChart,
  Working,
} from "../../scenarios/charts/ticketChart.js"

export const optionalAssignee: Selection.Of<typeof TicketChart, Option.Option<string>> = TicketChart.at(
  Working,
).select(
  Query.gen(function* () {
    const assigned = yield* Query.option(Assigned)
    return Option.map(assigned, (state) => state.assignee)
  }),
)

export const workingHeader: Selection.Of<
  typeof TicketChart,
  { id: string; assignee: Option.Option<string> }
> = TicketChart.at(Working).select(
  Query.gen(function* () {
    const id = (yield* Ticket).ticketId
    const assigned = yield* Query.option(Assigned)
    return { id, assignee: Option.map(assigned, (state) => state.assignee) }
  }),
)

export const assignedBanner: Selection.Of<typeof TicketChart, { id: string; assignee: string }> =
  TicketChart.at(Assigned).select(
    Query.gen(function* () {
      return { id: (yield* Ticket).ticketId, assignee: (yield* Assigned).assignee }
    }),
  )

const commands = [
  Assign.make({ assignee: "Sam" }),
  Pause.make({ reason: "waiting" }),
  Resume.make({}),
  Resolve.make({ summary: "done" }),
]

export const startAbsenceLab = () =>
  Effect.runSync(Simulator.make(TicketChart, { input: { ticketId: "42" } }))
type Run = ReturnType<typeof startAbsenceLab>

export function stepAbsenceLab(run: Run, command: string) {
  const event = commands.find((e) => e._tag === command)
  if (
    !event ||
    !run.snapshot.active.some((i) => run.snapshot.program.nodes[i]!.dispatch["e:" + command]?.length)
  )
    throw new Error("Unavailable ticket command " + command)
  return Result.getOrThrow(run.send(event))
}

// Every button visits a point in one real trace. Even after Resolve, the
// reader can revisit an earlier snapshot without sending to a terminal run.
export function ticketTrace() {
  let run = startAbsenceLab()
  const steps = [{ id: "Start", label: "Start", snapshot: run.snapshot }]
  for (const event of commands) {
    run = stepAbsenceLab(run, event._tag)
    const payload = Object.values(event)
      .slice(1)
      .map((v) => JSON.stringify(v))
    const label = payload.length ? event._tag + "(" + payload.join(", ") + ")" : event._tag
    steps.push({ id: event._tag, label, snapshot: run.snapshot })
  }
  return steps
}

function show<A>(value: Option.Option<A>, format: (a: A) => string) {
  return Option.isSome(value) ? "Some(" + format(value.value) + ")" : "None"
}
const name = (value: Option.Option<string>) => show(value, JSON.stringify)

export function absenceCase(snapshot: Frame) {
  const outer = Selection.option(optionalAssignee, snapshot)
  return Option.isNone(outer) ? "none" : Option.isNone(outer.value) ? "some-none" : "some-some"
}

export function readouts(snapshot: Frame) {
  return {
    optionalAssignee: show(Selection.option(optionalAssignee, snapshot), name),
    workingHeader: show(
      Selection.option(workingHeader, snapshot),
      ({ id, assignee }) => `{ id: "${id}", assignee: ${name(assignee)} }`,
    ),
    assignedBanner: show(
      Selection.option(assignedBanner, snapshot),
      ({ id, assignee }) => `{ id: "${id}", assignee: "${assignee}" }`,
    ),
  }
}
