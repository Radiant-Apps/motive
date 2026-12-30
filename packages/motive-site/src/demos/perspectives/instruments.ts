import { Effect, Option } from "effect"
import type { Explorable } from "../../contracts.js"
import { button, instruments, type UI, type Draw } from "../scopedInstrument.js"
import { deliveries, lenses, openTicket, type Reading } from "./model.js"
import { styles } from "./styles.js"

const instrument = instruments("Perspectives", "sp", "perspective", styles)
const quote = (text: string) => JSON.stringify(text)
function show<A>(value: Option.Option<A>, format: (a: A) => string) {
  return Option.isSome(value) ? "Some(" + format(value.value) + ")" : "None"
}

function row(h: UI, name: string, value: string, failed = false) {
  return h.div.attr("data-failed", String(failed)).children(h.dt(name), h.dd(value))
}

function commands(h: UI, s: Reading) {
  const { frame, direct } = s
  const assigned = direct !== undefined
  return h.div
    .class("sp-commands")
    .children(
      h.div
        .class("sp-path")
        .children(
          h.strong(
            frame.configuration.map((path) => path || frame.chartName + "/" + frame.instanceId).join(" → "),
          ),
          h.span(frame._tag + " #" + frame.seq),
        ),
      h.div
        .class("sp-actions")
        .children(
          button(h, "assign", "Assign Mina", !assigned && frame._tag === "Running"),
          button(h, "note", "Add note", assigned && Option.isNone(Option.flatten(s.note))),
          button(h, "resolve", "Resolve", assigned),
        ),
    )
}

function choices(h: UI, label: string, items: Record<string, string>, selected: string) {
  return h.div
    .class("sp-choices")
    .attrs({ role: "group", "aria-label": label })
    .children(Object.entries(items).map(([key, text]) => button(h, key, text, true, key === selected)))
}

function meter(h: UI, { note }: Reading) {
  const matched = Option.isSome(note)
  const flat = Option.flatten(note)
  return h.div
    .class("sp-meter")
    .children(
      h.div
        .class("sp-result")
        .children(
          h.span("Selection.option(note, frame)"),
          h.strong(show(note, (field) => show(field, quote))),
        ),
      h.div
        .class("sp-levels")
        .children(
          h.div
            .attr("data-some", String(matched))
            .children(
              h.span("Outer · Assigned"),
              h.strong(matched ? "Some" : "None"),
              h.small(matched ? "Query ran" : "Query skipped"),
            ),
          h.div
            .attr("data-some", String(Option.isSome(flat)))
            .children(
              h.span("Inner · note"),
              h.strong(matched ? note.value._tag : "No field"),
              h.small(!matched ? "Outside Assigned" : Option.isNone(flat) ? "Empty note" : flat.value),
            ),
        ),
      h.div
        .class("sp-flat")
        .children(
          h.strong("Option.flatten → " + show(flat, quote)),
          Option.isNone(flat) && h.span("An empty note and no assignment both give None."),
        ),
    )
}

function proof(h: UI, s: Reading) {
  switch (s.lens) {
    case "assigned":
      return h.div.children(
        h.strong("assignment.isPresent(frame) → " + String(s.direct !== undefined)),
        h.span(
          s.direct === undefined
            ? "Wait for Assigned before calling owner(frame)."
            : "owner(frame) → " + quote(s.direct),
        ),
      )
    case "root":
      return h.div.children(
        h.strong("TicketChart.select() → " + s.structure.state.subject + " · " + s.structure.substate._tag),
        h.span(
          "Query.option(Assigned) in the root selection → " +
            show(s.optional, (field) => show(field, (state) => state._tag)),
        ),
      )
    case "guarded":
      return h.div.children(
        h.strong("Guard.and(Guard.active(Assigned), Guard.inactive(Resolved))"),
        h.span("Selection.option(onDuty, frame) → " + show(s.onDuty, quote)),
      )
    case "closed":
      return h.div.children(
        h.strong("TicketChart.at(Resolved).select()"),
        h.span(
          "Selection.option(closedBy, frame) → " +
            show(s.closed, (state) => `Resolved { value: ${quote(state.value)} }`),
        ),
      )
    case "sibling":
      return h.div.children(
        h.strong('StrictReadMustBeProvablyActive<"Resolved", "perspective">'),
        h.span(
          "TypeScript rejects yield* Resolved at Assigned. Use Query.option(Resolved) or move the read to Resolved.",
        ),
      )
    case "impossible":
      return h.div.children(
        h.strong(s.failure),
        h.span(
          "TicketChart.when(Guard.and(Guard.active(Assigned), Guard.active(Resolved))) throws. Ticket can only have one active child.",
        ),
      )
  }
}

function lens(h: UI, s: Reading) {
  return h.div.children(
    commands(h, s),
    meter(h, s),
    h.div.class("sp-panel").children(
      h.div
        .class("sp-key")
        .children(
          h.h4("What does this perspective prove?"),
          h.small("Underlined states are active now. Look for yield* where a strict read is safe."),
        ),
      choices(h, "Perspective or diagnostic", lenses, s.lens),
      h.div
        .class("sp-tree")
        .children(
          s.nodes.map(({ name, proof, active }) =>
            h.div
              .attrs({ "data-proof": proof, "data-active": String(active) })
              .children(
                h.strong(name),
                h.span(proof === "strict" ? "yield*" : proof === "optional" ? "Query.option" : proof),
              ),
          ),
        ),
      h.div
        .class("sp-verdict")
        .attr("data-failed", String(!!s.failure || s.lens === "sibling"))
        .children(proof(h, s)),
    ),
    h.dl.class("sp-reads").children(
      row(h, "Selection.option(owner, frame)", show(s.owner, quote)),
      row(
        h,
        "Selection.option(structure, frame)",
        `Some · state.subject = ${quote(s.structure.state.subject)} · substate._tag = ${quote(s.structure.substate._tag)}`,
      ),
      row(
        h,
        "Selection.option(closedBy, frame)",
        show(s.closed, (v) => `Resolved { value: ${quote(v.value)} }`),
      ),
    ),
    h.div
      .class("sp-announcement")
      .attr("role", "status")
      .children(
        s.structure.substate._tag + ". Note: " + show(s.note, (field) => show(field, quote)) + ". ",
        proof(h, s),
      ),
  )
}

function display(h: UI, s: Reading) {
  const { rendered } = s
  return h.div.children(
    commands(h, s),
    h.div.class("sp-panel").children(
      h.div
        .class("sp-actions")
        .children(button(h, "await", "Await Assigned", !s.pending), button(h, "send", "Send Resolve")),
      h.dl
        .class("sp-reads")
        .attr("aria-live", "polite")
        .children(
          row(
            h,
            "Last client.awaitPresent(assignment)",
            s.pending ? "Waiting for Assigned…" : s.waited || "Not called",
            !s.pending && s.waited.startsWith("Ended"),
          ),
          row(h, "client.read(closedBy) · value", show(s.closing, quote)),
          row(h, "Last client.send.Resolve()", s.sent || "Not sent", s.sent.startsWith("InstanceEnded")),
        ),
    ),
    h.div.class("sp-panel").children(
      h.h4("Simulate delivery to the note editor"),
      choices(h, "Delivery condition", deliveries, rendered.mode),
      h.div
        .class("sp-card")
        .attrs({ role: "status", "data-failed": String(rendered.branch === "failure") })
        .children(
          h.span("ChartUI.render(result, noteCases)"),
          h.strong(rendered.text),
          h.div.children(
            h.b(rendered.branch),
            h.span("waiting: " + String(rendered.waiting)),
            rendered.hidden && h.span("previousSuccess hidden"),
          ),
        ),
    ),
  )
}

function panel(
  id: string,
  title: string,
  outcome: string,
  view: (h: UI, state: Reading) => ReturnType<typeof lens>,
): Explorable {
  const open = Effect.map(
    openTicket,
    (dispatch) => (command: string) =>
      Effect.map(
        dispatch(command),
        (reading): Draw =>
          (h) =>
            view(h, reading),
      ),
  )
  return {
    _tag: "Explorable",
    outcome,
    ...instrument(
      id,
      title,
      () => Effect.runSync(Effect.scoped(Effect.flatMap(open, (dispatch) => dispatch("start")))),
      () => open,
    ),
  }
}
export const perspective = panel(
  "perspective",
  "Read one ticket",
  "Assign Mina to see None become Some(None), then compare the strict reads each perspective allows.",
  lens,
)
export const delivery = panel(
  "delivery",
  "Wait for an assignment",
  "Resolve the ticket and compare the last snapshot with a new wait and a fresh send. Switch delivery conditions to test the note editor.",
  display,
)
