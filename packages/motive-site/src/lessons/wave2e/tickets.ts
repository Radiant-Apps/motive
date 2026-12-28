import { Selection, Simulator, type Frame } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Result, Scope, Stream } from "effect"
import type { LessonBeatTraceEntry } from "../../contracts.js"
import { action, experiment, readout } from "../runtime.js"
import * as T from "./charts/ticket.js"

type Task = "overview" | "birth" | "changes" | "timeline" | "proof" | "options" | "terminal"
const lenses = ["Local client", "Constrained View", "Retained evidence", "Simulator branch"]

function start(task: Task) {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(T.live, scope))
  const handles = Effect.runSync(Effect.provide(T.address, context))
  const { client } = handles
  const unborn = task === "birth"
  if (!unborn) Effect.runSync(client.start())
  if (task === "changes" || task === "timeline" || task === "terminal")
    Effect.runSync(client.send.Assign({ assignee: "Mina" }))
  const frame = unborn ? undefined : Effect.runSync(client.snapshot)
  const trace: LessonBeatTraceEntry[] = [
    {
      trigger: unborn ? "Address" : frame?.seq === 1 ? "Start" : "Assign",
      outcome: unborn ? "Noop" : "Handled",
      summary: unborn ? "No snapshot yet" : "Current frame",
      seq: frame?.seq ?? 0,
      activePaths: frame?.configuration ?? [""],
    },
  ]
  return {
    ...handles,
    scope,
    frame,
    trace,
    lens: lenses[0]!,
    read: "—",
    result: "—",
    delivery: "—",
    page: "—",
    confirmed: "—",
    waited: "—",
    floor: 0,
    next: 1,
  }
}
type Session = ReturnType<typeof start>
function project(frame: Frame) {
  return Effect.runSync(T.surface.project("owner", frame))
}
function describe(option: Option.Option<Option.Option<string>>) {
  return Option.isNone(option)
    ? "None"
    : Option.isNone(option.value)
      ? "Some(None)"
      : "Some(Some(" + option.value.value + "))"
}
function overview({ client, lens }: Session, frame: Frame) {
  if (lens === lenses[1]) return [readout("Encoded owner", JSON.stringify(project(frame)))]
  if (lens === lenses[2]) {
    const rows = Effect.runSync(client.timeline())
    return [
      readout(
        "Committed steps",
        rows.entries.map((row) => "#" + row.seq + " " + JSON.stringify(row.event)).join(" · "),
      ),
    ]
  }
  if (lens === lenses[3]) {
    const branch = Effect.runSync(Simulator.fromSnapshot(T.TicketChart, frame))
    const hypothetical = Result.getOrThrow(branch.send(T.Resolve.make({})))
    return [
      readout("What if Resolve?", hypothetical.trace.at(-1)!.outcome),
      readout("Branch", hypothetical.snapshot.configuration.at(-1)! + " #" + hypothetical.snapshot.seq),
      readout("Live client", frame.configuration.at(-1)! + " #" + frame.seq),
    ]
  }
  const data = Selection.option(T.details, frame)
  return [
    readout("Assignee", Option.isSome(data) ? data.value.assignee : "—"),
    readout(
      "Private note",
      Option.isSome(data) ? Option.getOrElse(data.value.note, () => "Empty") : "No assignment",
    ),
  ]
}

export function tickets(task: Task) {
  return experiment(
    () => start(task),
    (s) => {
      const { frame } = s
      const active = frame?._tag === "Running"
      const assigned = !!frame && T.assignment.isPresent(frame)
      const actions = [
        ...(task === "birth"
          ? [action("Read", "Read snapshot", "preset"), action("Start", "Start", "send", !frame)]
          : []),
        action("Assign", "Assign Mina", "send", !frame || (active && !assigned)),
        action("Note", "Add private note", "send", assigned),
        action("Resolve", "Resolve", "send", active),
      ]
      const readouts = [readout("Ticket 42", frame?.configuration.at(-1) ?? "No instance", "active")]
      if (task === "birth") readouts.push(readout("Snapshot read", s.read), readout("Command", s.result))
      if (frame) {
        if (task === "overview") {
          actions.push(...lenses.map((name) => action(name, name, "preset")))
          readouts.push(readout("Lens", s.lens), ...overview(s, frame))
        }
        if (task === "changes") {
          const current = Option.getOrThrow(Effect.runSync(Stream.runHead(s.client.changes)))
          readouts.push(
            readout("New subscription", "#" + current.seq),
            readout("Encoded owner", JSON.stringify(project(frame))),
            readout("Ongoing View", s.delivery),
            readout("Private note", describe(Selection.option(T.note, frame))),
          )
        }
        if (task === "timeline") {
          actions.push(
            action("Page", "Read from #" + s.next, "preset"),
            action("Confirm", "Read after receipt", "preset", s.floor > 0),
          )
          readouts.push(
            readout("Page · limit 1", s.page),
            readout("Receipt floor", s.floor || "—"),
            readout("Positioned read", s.confirmed),
          )
        }
        if (task === "proof") {
          const exact = T.assignment.isPresent(frame) ? T.owner(frame) : "Outside perspective"
          readouts.push(
            readout("Strict owner", exact),
            readout(
              "Ticket.substate",
              Option.getOrThrow(Selection.option(T.structure, frame)).substate._tag,
            ),
          )
        }
        if (task === "options") {
          const nested = Selection.option(T.optionalAssignment, frame)
          readouts.push(
            readout("Assigned → note", describe(Selection.option(T.note, frame))),
            readout(
              "Ticket → optional Assigned",
              describe(Option.map(nested, (a) => Option.map(a, (v) => v.assignee))),
            ),
            readout(
              "Guard proof",
              Option.getOrElse(Selection.option(T.onDuty, frame), () => "None"),
            ),
          )
        }
        if (task === "terminal") {
          actions.push(
            action("Wait", "Await Assigned", "preset"),
            action("Retry", "Send after end", "send", !active),
          )
          const terminal = Effect.runSync(s.client.read(T.closedBy))
          readouts.push(
            readout("Resolved.value", Option.isSome(terminal) ? terminal.value.value : "—"),
            readout("awaitPresent", s.waited),
            readout("Command", s.result),
          )
        }
      }
      return {
        seq: frame?.seq ?? 0,
        activePaths: frame?.configuration ?? [""],
        trace: s.trace,
        actions,
        readouts,
      }
    },
    (s, id) => {
      const { client, view } = s
      if (lenses.includes(id)) return { ...s, lens: id }
      if (id === "Read") {
        const read = Effect.runSync(Effect.result(client.snapshot))
        return { ...s, read: Result.isFailure(read) ? read.failure._tag : "#" + read.success.seq }
      }
      if (id === "Page") {
        const page = Effect.runSync(client.timeline({ fromSeq: s.next, limit: 1 }))
        return {
          ...s,
          page: page.entries.map((row) => "#" + row.seq).join() || "End",
          next: page.next ?? 1,
        }
      }
      if (id === "Confirm") {
        const confirmed = Effect.runSync(
          view.read("owner", {
            after: { chart: "Ticket", instance: "42", seq: s.floor },
            positioned: true,
          }),
        )
        return {
          ...s,
          confirmed: "#" + confirmed.position.seq + " · " + Option.getOrElse(confirmed.value, () => "None"),
        }
      }
      if (id === "Wait") {
        const proof = Effect.runSync(Effect.result(client.awaitPresent(T.assignment)))
        return { ...s, waited: Result.isFailure(proof) ? proof.failure._tag : T.owner(proof.success) }
      }
      if (id === "Retry") {
        const retry = Effect.runSync(Effect.result(client.send.Resolve()))
        return { ...s, result: Result.isFailure(retry) ? retry.failure._tag : retry.success.outcome }
      }
      const ack =
        id === "Start"
          ? Effect.runSync(client.start())
          : id === "Assign"
            ? Effect.runSync(client.send.Assign({ assignee: "Mina" }))
            : id === "Note"
              ? Effect.runSync(client.send.AddNote({ text: "Call after lunch" }))
              : Effect.runSync(client.send.Resolve())
      if (ack.outcome === "NotStarted") return { ...s, result: ack.outcome }
      const frame = Effect.runSync(client.snapshot)
      const row: LessonBeatTraceEntry = {
        trigger: id === "Note" ? "AddNote" : id,
        seq: frame.seq,
        activePaths: frame.configuration,
        summary: ack.outcome,
        outcome: ack.outcome === "Refused" ? "Refused" : "Handled",
      }
      // Compare the actual wire values for this single-string View. The
      // stream test also observes a complete subscription through termination.
      const equal = s.frame && JSON.stringify(project(s.frame)) === JSON.stringify(project(frame))
      return {
        ...s,
        frame,
        trace: [...s.trace, row],
        result: ack.outcome,
        floor: ack.outcome === "Handled" ? ack.position.seq : s.floor,
        delivery: ack.outcome === "Refused" ? "No commit" : equal ? "Suppressed" : "Emitted",
      }
    },
    ({ scope }) => Effect.runSync(Scope.close(scope, Exit.void)),
  )
}
