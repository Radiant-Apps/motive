import { Option, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  evaluate,
  ForkCommand,
  initialTicketLifecycle,
  Lens,
  lenses,
  LiveCommand,
  TicketLifecycle,
} from "./runAndObserve/ticketLifecycle.js"
import { styles } from "./runAndObserve/styles.js"

const Message = Schema.Union([
  Schema.TaggedStruct("Live", { command: LiveCommand }),
  Schema.TaggedStruct("Fork", { command: ForkCommand }),
  Schema.TaggedStruct("Select", { lens: Lens }),
  Schema.TaggedStruct("Reset", { target: Schema.Literals(["unborn", "assigned", "fork"]) }),
])

type UI = SiteView<typeof Message.Type>
type Evaluation = ReturnType<typeof evaluate>
type Live = NonNullable<Evaluation["live"]>
type Content = View.Content<typeof Message.Type> | string

const title = "One Ticket across Run, Persist, Read, and Rehearse"
const labels = {
  run: "Run",
  recover: "Persist",
  read: "Read",
  rehearse: "Rehearse",
}

function button(h: UI, label: string, message: typeof Message.Type, enabled = true) {
  return h.button.key(label).attr("type", "button").disabled(!enabled).on("click", message).children(label)
}

function tabs(h: UI, selected: typeof Lens.Type) {
  return h.div
    .class("ro-tabs")
    .attrs({ role: "tablist", "aria-label": "Ticket/42" })
    .children(
      lenses.map((lens, i) =>
        h.button
          .key(lens)
          .attrs({
            id: h.id("lens", lens),
            role: "tab",
            type: "button",
            "aria-controls": h.id("panel"),
            "aria-selected": selected === lens ? "true" : "false",
            tabindex: selected === lens ? "0" : "-1",
          })
          .on("click", { _tag: "Select", lens })
          .on(
            "keydown",
            ({ key, meta, ctrl, alt, composing }) => {
              if (meta || ctrl || alt || composing) return undefined
              const next =
                key === "Home"
                  ? lenses[0]
                  : key === "End"
                    ? lenses.at(-1)
                    : key === "ArrowLeft"
                      ? lenses.at(i - 1)
                      : key === "ArrowRight"
                        ? lenses[(i + 1) % lenses.length]
                        : undefined
              if (!next) return undefined
              document.getElementById(h.id("lens", next))?.focus({ preventScroll: true })
              return { _tag: "Select", lens: next }
            },
            { preventDefault: true },
          )
          .children(String(i + 1) + ". " + labels[lens]),
      ),
    )
}

function row(h: UI, label: string, ...content: Content[]) {
  return h.div
    .class("ro-row")
    .children(h.div.class("ro-label").children(label), h.div.class("ro-value").children(...content))
}

function status(frame: Live["frame"]) {
  return frame._tag + " · #" + frame.seq + " " + frame.configuration.at(-1)
}
function result(frame: Live["frame"]) {
  return frame._tag === "Done" ? " (value: " + JSON.stringify(frame.value) + ")" : ""
}

function register(h: UI, live: Live | undefined) {
  const frame = live?.frame
  return [
    row(h, "Registration", h.code("TicketChart.toLayer()"), " → ", h.code("StatechartEngine.layerMemory")),
    row(h, "Address", h.code('Statechart.id("42")')),
    row(h, "Lifecycle status", frame ? frame._tag + result(frame) : "NotStarted"),
    row(
      h,
      "Active path",
      frame ? frame.configuration.map((path) => path || "Ticket").join(" → ") : "Unborn",
    ),
  ]
}

function recover(h: UI, { frame, timeline, duties }: Live) {
  const head = "#" + frame.seq
  const snapshot = timeline.entries.at(-1)!.snapshot
  return h.div.class("ro-split").children(
    h.div.children(
      h.strong("Encoded timeline snapshot (" + head + ")"),
      h.pre
        .class("ro-checkpoint")
        .attrs({ tabindex: "0", "aria-label": "Encoded timeline snapshot" })
        .children(JSON.stringify(snapshot, null, 2)),
    ),
    h.div.children(
      h.strong("Planned emit"),
      duties.length
        ? duties.map(({ address, origin, event }) =>
            h.div
              .class("ro-duty")
              .children(
                h.code(head + " · Emit " + address),
                h.code(JSON.stringify({ assignee: event.assignee })),
                h.div("Origin: ", origin.statePath, " · microstep " + origin.microstep),
              ),
          )
        : h.div.class("ro-duty").children("None on this step"),
      h.div(
        "Durable engines commit emit deliveries to the outbox in the same transaction when a destination handler or parent subscription is wired.",
      ),
      h.strong("Memory"),
      h.div("State at " + head + " and in-flight work disappear when Scope closes."),
      h.strong("Cluster + SQL / Browser Worker + IDB"),
      h.div(
        "Head " +
          head +
          " and wired outbox duties recover together after restart without replaying #1.." +
          head +
          ".",
      ),
    ),
  )
}

function option(value: Option.Option<string>) {
  return Option.isSome(value) ? "Option.some(" + JSON.stringify(value.value) + ")" : "Option.none()"
}
const EventTag = Schema.Struct({ _tag: Schema.String })

function read(h: UI, { trusted, publicOwner, timeline, after }: Live) {
  const details = Option.isSome(trusted)
    ? "Option.some({ assignee: " +
      JSON.stringify(trusted.value.assignee) +
      ", note: " +
      option(trusted.value.note) +
      " })"
    : "Option.none()"
  return [
    h.div
      .class("ro-split")
      .children(
        h.div.children(
          h.strong("Trusted selection"),
          h.code("Selection.option(details, frame)"),
          h.samp(details),
        ),
        h.div.children(
          h.strong("Scoped View"),
          h.code('View.client(surface, "42")'),
          h.samp("position: #" + publicOwner.position.seq + " · value: " + option(publicOwner.value)),
          h.code(
            after
              ? 'view.read("owner", { after, positioned: true })'
              : 'view.read("owner", { positioned: true })',
          ),
          h.div(
            "The private note is excluded from the View result and never leaves the server over ViewRpc.",
          ),
        ),
      ),
    row(
      h,
      "Retained timeline",
      h.code("client.timeline()"),
      h.div
        .class("ro-events")
        .children(
          timeline.entries.map(({ seq, event }) =>
            h.span
              .key(String(seq))
              .children("#" + seq + " " + Schema.decodeUnknownSync(EventTag)(event)._tag),
          ),
        ),
    ),
  ]
}

function rehearse(h: UI, { frame, fork }: Live) {
  const active = fork.snapshot._tag === "Running"
  const last = fork.trace.at(-1)
  return [
    h.div
      .class("ro-buttons")
      .children(
        button(h, "Fork: Resolve", { _tag: "Fork", command: "Resolve" }, active),
        button(h, "Fork: Add note", { _tag: "Fork", command: "AddNote" }, active),
        button(
          h,
          "Fork: Try Assign" + (fork.snapshot.configuration.includes("Assigned") ? " (refused)" : ""),
          { _tag: "Fork", command: "Assign" },
          active,
        ),
        button(h, "Reset fork", { _tag: "Reset", target: "fork" }, !!last),
      ),
    h.div
      .class("ro-split")
      .children(
        h.div.children(h.strong("Live engine (Ticket/42)"), h.samp(status(frame) + result(frame))),
        h.div.children(
          h.strong("Simulator fork (from #" + frame.seq + ")"),
          h.samp(status(fork.snapshot) + result(fork.snapshot)),
        ),
      ),
    row(
      h,
      "Fork trace entries",
      String(fork.trace.length),
      last
        ? " · " +
            last.outcome +
            (last.outcome === "Unhandled" ? " · " + last.step?.outcome : "") +
            " · committed: " +
            String(last.step?.committed)
        : "",
      " · 0 emit handlers ran",
    ),
  ]
}

function panel(h: UI, lens: typeof Lens.Type, { live, outcome }: Evaluation) {
  const last =
    outcome === "Handled" && live?.after
      ? outcome + " · position #" + live.after.seq
      : outcome === "Refused"
        ? "Refused (seq unchanged)"
        : outcome
  return h.div
    .class("ro-panel")
    .attrs({ id: h.id("panel"), role: "tabpanel", "aria-labelledby": h.id("lens", lens), tabindex: "0" })
    .children(
      h.div.attr("role", "status").children(
        lens === "run"
          ? register(h, live)
          : !live
            ? row(h, "Ticket/42", "Unborn")
            : lens === "recover"
              ? recover(h, live)
              : lens === "read"
                ? read(h, live)
                : rehearse(h, live),
        h.div
          .class("ro-result")
          .attr("data-outcome", outcome)
          .children(row(h, lens === "rehearse" ? "Last live command result" : "Last command result", last)),
      ),
    )
}

const Lifecycle = Html.component({
  name: "TicketLifecycle",
  props: Schema.Struct({}),
  model: TicketLifecycle,
  message: Message,
  restore: false,
}).make({
  init: initialTicketLifecycle,
  update({ model }, message) {
    switch (message._tag) {
      case "Select":
        return { ...model, lens: message.lens }
      case "Live":
        return { ...model, commands: [...model.commands, message.command], forkCommands: [] }
      case "Fork":
        return { ...model, forkCommands: [...model.forkCommands, message.command] }
      case "Reset":
        return {
          lens: model.lens,
          commands:
            message.target === "fork"
              ? model.commands
              : message.target === "assigned"
                ? initialTicketLifecycle().commands
                : [],
          forkCommands: [],
        }
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, model) {
    const evaluation = evaluate(model)
    const frame = evaluation.live?.frame
    return h.div
      .class("ro-ticket")
      .attrs({ "data-explorable": "ticket-lifecycle", role: "group", "aria-label": title })
      .children(
        h.div.class("ro-head").children(
          h.h3(
            "Ticket/42",
            h.span
              .class("ro-status")
              .attr("data-state", frame?._tag)
              .children(frame ? status(frame) : "Unborn"),
          ),
          h.div
            .class("ro-resets")
            .children(
              button(h, "Reset unborn", { _tag: "Reset", target: "unborn" }),
              button(h, "Reset assigned", { _tag: "Reset", target: "assigned" }),
            ),
        ),
        h.div
          .class("ro-buttons")
          .children(
            button(h, "Start", { _tag: "Live", command: "Start" }, !frame),
            button(h, "Assign Mina", { _tag: "Live", command: "Assign" }, frame?._tag !== "Done"),
            button(h, "Add private note", { _tag: "Live", command: "AddNote" }, frame?._tag === "Running"),
            button(h, "Resolve", { _tag: "Live", command: "Resolve" }),
          ),
        tabs(h, model.lens),
        panel(h, model.lens, evaluation),
      )
  },
})

export const explorables = {
  "ticket-lifecycle": {
    title,
    render: (h, key) => Lifecycle(h, { key, props: {} }),
  },
} satisfies Record<string, Pick<Explorable, "title" | "render">>
