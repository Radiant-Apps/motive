import { Selection, type Frame } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Result, Scope, Stream } from "effect"
import type { LessonBeatTraceEntry } from "../../contracts.js"
import { action, experiment, readout } from "../runtime.js"
import * as T from "./charts/ticket.js"

type Task = "birth" | "changes" | "timeline"

function start(task: Task) {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(T.live, scope))
  const handles = Effect.runSync(Effect.provide(T.address, context))
  const { client } = handles
  const unborn = task === "birth"
  if (!unborn) Effect.runSync(client.start())
  if (task === "changes" || task === "timeline") Effect.runSync(client.send.Assign({ assignee: "Mina" }))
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
    read: "—",
    result: "—",
    delivery: "—",
    page: "—",
    confirmed: "—",
    floor: 0,
    next: 1,
  }
}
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
