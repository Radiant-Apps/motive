import { type Frame, type StatechartEngine } from "@radiantops/motive"
import { Effect, Option, Predicate, Result, Schema } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { liveReaders } from "./inspectInstance/liveReaders.js"
import { parkedFence } from "./inspectInstance/parkedFence.js"
import { styles } from "./inspectInstance/styles.js"

type UI = SiteView<string>
type Control = (id: string, label: string, primary?: boolean) => View.Content<string>
interface Instrument<S> {
  readonly display: () => S
  readonly dispatch: (id: string) => S
  readonly close: () => void
}

function instrument<S extends { enabled: Record<string, boolean> }>(
  id: string,
  title: string,
  instance: string,
  open: () => Instrument<S>,
  draw: (h: UI, state: S, button: Control) => ReadonlyArray<View.Content<string>>,
): Pick<Explorable, "title" | "render"> {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/" + id)({}) {
    current = open()
  }
  class Lifetime extends Command.Service<Lifetime>()("@radiantops/motive-site/" + id, {
    args: { cursor: Cursor },
    success: Schema.Never,
  }) {}
  const Panel = Component.provide(
    Html.component({
      name: "InspectInstance-" + id,
      props: Schema.Struct({}),
      model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
      message: Schema.String,
      restore: false,
    }).make({
      init: () => ({ cursor: new Cursor(), revision: 0 }),
      update: ($, event) => {
        const { cursor, revision } = $.model
        if (event === "Reset") {
          cursor.current.close()
          cursor.current = open()
        } else cursor.current.dispatch(event)
        // The adopted model owns the reader. Attach cleanup on first use so
        // prerendering never starts a command or serializes an engine.
        const next = { cursor, revision: revision + 1 }
        return revision === 0 ? $.set(next).run(Lifetime.make({ cursor })) : next
      },
      head: () => (id === "live-readers" ? [HtmlHead.style(styles)] : []),
      view(h, { cursor }) {
        const state = cursor.current.display()
        const button: Control = (command, label, primary = false) =>
          h.button
            .attrs({ type: "button", "data-command": command, "data-primary": primary ? "" : undefined })
            .disabled(command !== "Reset" && !state.enabled[command])
            .on("click", command)
            .children(label)
        return h.div
          .class("ii-panel")
          .attrs({ role: "group", "aria-label": title, "data-explorable": id })
          .children(
            h.div
              .class("ii-bar")
              .children(
                h.h3(instance),
                id === "live-readers" && h.code("timelineRetention: 1"),
                button("Reset", "Reset"),
              ),
            ...draw(h, state, button),
          )
      },
    }),
    Lifetime.toLayer(({ cursor }) =>
      Effect.never.pipe(Effect.ensuring(Effect.sync(() => cursor.current.close()))),
    ),
  )
  return { title, render: (h, key) => Panel(h, { key, props: {} }) }
}

const actions = (h: UI, ...buttons: View.Content<string>[]) =>
  h.div.class("ii-actions").children(...buttons)
const grid = (h: UI, ...cells: View.Content<string>[]) =>
  h.dl
    .class("ii-grid")
    .attr("role", "status")
    .children(...cells)
type Ink = "ok" | "warn" | "error" | "muted"
function cell(h: UI, label: string, value: string, ink?: Ink, selected = false) {
  return h.div
    .attrs({ "data-probe": selected ? "" : undefined })
    .children(h.dt(h.code(label)), h.dd.attr("data-ink", ink).children(h.pre(value)))
}
function option<A>(value: Option.Option<A>, present: (a: A) => string = JSON.stringify): string {
  return Option.isSome(value) ? "Option.some(" + present(value.value) + ")" : "Option.none()"
}
function format<A>(result: Result.Result<A, { readonly _tag: string }>, show: (value: A) => string) {
  return Result.isSuccess(result) ? show(result.success) : result.failure._tag
}
function frame(head: Frame) {
  const status = head._tag === "Done" ? "Done(" + JSON.stringify(head.value) + ")" : head._tag
  return (
    status + (head._tag === "Interrupted" ? "" : " · " + head.configuration.at(-1)) + "\u00a0#" + head.seq
  )
}
function eventName(row: StatechartEngine.Row) {
  return Predicate.hasProperty(row.event, "_tag") ? String(row.event._tag) : ""
}
function timeline({ entries }: StatechartEngine.Timeline, events = false) {
  if (!entries.length) return "{ entries: [] }"
  const rows = entries.map((row) => "#" + row.seq + (events ? " " + eventName(row) : ""))
  return "[" + rows.join(events && rows.length > 2 ? ",\n " : ", ") + "]"
}

const readers = instrument(
  "live-readers",
  "Live readers, pruning & ChangesHistoryGap on Ticket 42",
  "Ticket 42",
  liveReaders,
  (h, s, button) => {
    const { seq, replay, branch, recovery } = s
    const reading = s.probe !== undefined && !["Fork", "Resume", "Recover"].includes(s.probe)
    const row = s.timeline.entries[0]
    const retained =
      timeline(s.timeline) +
      (row && row.seq > 1 ? " ·\u00a0#" + (row.seq - 1) + " pruned on " + eventName(row) : "")
    const observed =
      s.streamError ??
      (!s.observed
        ? ""
        : !s.emitted
          ? "suppressed, owner unchanged"
          : Option.isNone(s.observed.value)
            ? "emitted None"
            : "emitted " + option(s.observed.value))
    const gap = replay && "_tag" in replay ? replay : undefined
    const cursor = recovery
      ? "Resynced via snapshot\u00a0#" + recovery.head.seq + "\nresumed after\u00a0#" + recovery.head.seq
      : gap
        ? gap._tag + " {\n  expected: " + gap.expected + ", observed: " + gap.observed + "\n}"
        : replay && "cursor" in replay
          ? "after: { seq: 1 } →\u00a0#" + replay.cursor.seq + " · " + replay.snapshot.configuration.at(-1)
          : "after: { seq: 1 }"
    return [
      actions(
        h,
        button("Start", "Start ticket", true),
        button("Assign", "Assign Mina", true),
        button("AddNote", "Add note", true),
        button("Resolve", "Resolve", !s.enabled.AddNote && !s.enabled.Recover),
      ),
      grid(
        h,
        cell(h, "client.snapshot", format(s.head, frame), seq ? "ok" : "warn", reading),
        cell(h, "client.timeline", retained, undefined, reading),
        cell(
          h,
          'view.read("owner")',
          format(s.owner, (o) => option(o.value) + " @\u00a0#" + o.position.seq),
          undefined,
          reading,
        ),
        cell(
          h,
          'view.observe("owner")',
          observed + (s.closed ? ", stream closed" : ""),
          s.emitted === false ? "warn" : undefined,
          reading,
        ),
        cell(
          h,
          "client.read(note)",
          format(s.note, (n) =>
            option(n, (inner) => (Option.isSome(inner) ? "\n  " + option(inner) + "\n" : option(inner))),
          ),
          undefined,
          reading,
        ),
        cell(
          h,
          "client.read(closedBy)",
          format(s.closedBy, (n) =>
            option(n, (closed) => closed._tag + "(" + JSON.stringify(closed.value) + ")"),
          ),
          undefined,
          reading,
        ),
      ),
      actions(
        h,
        button("Resume", "Resume changes after\u00a0#1"),
        button("Recover", "Recover from gap", true),
        button("Fork", "Fork & Resolve"),
      ),
      grid(
        h,
        cell(
          h,
          "engine.changes",
          cursor,
          recovery ? "ok" : gap ? "error" : undefined,
          s.probe === "Resume" || s.probe === "Recover",
        ),
        cell(
          h,
          "Simulator.fromSnapshot",
          branch
            ? (branch.outcome === "Unhandled" ? branch.outcome : frame(branch.snapshot)) +
                "\n(live unchanged at\u00a0#" +
                seq +
                ")"
            : "not forked",
          branch ? (branch.outcome === "Unhandled" ? "warn" : "ok") : "muted",
          s.probe === "Fork",
        ),
      ),
    ]
  },
)

const fence = instrument(
  "parked-fence",
  "Inspecting through an InstanceParked fence",
  "Dispatch 42",
  parkedFence,
  (h, s, button) => {
    const {
      probe,
      incidentId,
      conflict,
      evidence: { incident, parked, disposition },
    } = s
    const reading = probe === "Read"
    const checking = probe === "Ops"
    const status = incidentId ? "Parked\n" + incidentId : format(s.head, frame)
    const error = incidentId ? "error" : undefined
    const id = incidentId && reading ? "\n" + incidentId : ""
    const cause = incident?.cause.map(({ kind, index }) => kind + " · index " + index).join(", ")
    const duties =
      checking && incident?.duties.length
        ? "\n" + incident.duties.map((d) => d.kind + " · " + d.state).join(", ")
        : ""
    const resolution = disposition
      ? 'Disposition {\n  outcome: "' +
        disposition.outcome +
        '", seq: ' +
        disposition.seq +
        ",\n  pending: " +
        JSON.stringify(disposition.pending) +
        "\n}"
      : incidentId
        ? "undefined (no recorded disposition)"
        : "none yet"
    return [
      actions(
        h,
        button("Park", "Park instance", true),
        button("Read", "Read snapshot & View"),
        button("Timeline", "Read client.timeline"),
        button("Ops", "Read StatechartOps"),
      ),
      grid(
        h,
        cell(h, "Instance status", status, incidentId ? "warn" : "ok"),
        cell(h, "client.timeline", timeline(s.timeline, probe === "Timeline"), "ok", probe === "Timeline"),
        cell(h, "client.snapshot", format(s.head, frame) + id, error, reading),
        cell(h, 'view.read("owner")', format(s.owner, (o) => option(o)) + id, error, reading),
        cell(
          h,
          "ops.listParked",
          "[" + parked.map((p) => p.incidentId).join(", ") + "]",
          undefined,
          checking,
        ),
        cell(
          h,
          "ops.incident",
          incident ? "seq: " + incident.seq + " · " + cause + duties : "not run",
          incident ? undefined : "muted",
          checking,
        ),
      ),
      actions(
        h,
        button("Stale", "Interrupt with stale ID"),
        button("Repair", "Fix fault & interruptParked", true),
      ),
      grid(
        h,
        cell(
          h,
          "ops.interruptParked",
          conflict
            ? conflict._tag + '\nexpected: "' + conflict.expected + '"\ncurrent:\n' + conflict.current
            : s.receipt
              ? s.receipt.outcome + "\u00a0#" + s.receipt.seq
              : incidentId
                ? "expectedIncidentId:\n" + incidentId
                : "not run",
          conflict ? "error" : s.receipt ? "ok" : "muted",
          probe === "Stale" || probe === "Repair",
        ),
        cell(
          h,
          'ops.disposition(target, "repair-1")',
          resolution,
          disposition ? "ok" : "muted",
          checking || probe === "Repair",
        ),
      ),
    ]
  },
)

export const explorables = { "live-readers": readers, "parked-fence": fence }
