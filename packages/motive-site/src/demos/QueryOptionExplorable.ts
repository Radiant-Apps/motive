import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../components/CodeFrame.js"
import type { Explorable } from "../contracts.js"
import { absenceCase, readouts, ticketTrace } from "./queryOption/absenceLab.js"
import { styles } from "./queryOption/styles.js"

// These expressions also appear in the compiler-checked, copyable examples.
export const examples = {
  optionalAssignee: `TicketChart.at(Working).select(
  Query.gen(function* () {
    const assigned =
      yield* Query.option(Assigned)
    return Option.map(
      assigned,
      (s) => s.assignee,
    )
  }),
)`,
  workingHeader: `TicketChart.at(Working).select(
  Query.gen(function* () {
    const id =
      (yield* Ticket).ticketId
    const assignee = Option.map(
      yield* Query.option(Assigned),
      (s) => s.assignee,
    )
    return { id, assignee }
  }),
)`,
  assignedBanner: `TicketChart.at(Assigned).select(
  Query.gen(function* () {
    const id =
      (yield* Ticket).ticketId
    const assignee =
      (yield* Assigned).assignee
    return { id, assignee }
  }),
)`,
  rejected: `TicketChart.at(Assigned).select(
  Query.gen(function* () {
    const paused = yield* Paused
    return paused.reason
  }),
)`,
}

const lenses = [
  ["optionalAssignee", "Nested Option"],
  ["workingHeader", "Mixed read"],
  ["assignedBanner", "Strict leaf"],
  ["rejected", "Rejected sibling"],
] as const

const cases = [
  ["some-none", "Some(None)", "Working without Assigned"],
  ["some-some", 'Some(Some("Sam"))', "Working with Assigned"],
  ["none", "None", "Outside Working"],
] as const

type Lens = keyof typeof examples
type Case = ReturnType<typeof absenceCase>

function explain(lens: Lens, result: Case) {
  if (lens === "rejected") return "Use Query.option(Paused) or anchor at TicketChart.at(Paused)."
  if (lens === "assignedBanner")
    return result === "some-some"
      ? "Assigned proves both reads. The name is a string."
      : "Assigned is inactive, so the banner query never runs."
  if (result === "none") return "Working is inactive. The outer None means the query never ran."
  if (lens === "workingHeader")
    return result === "some-none"
      ? "Ticket supplies the ID even when Assigned is absent."
      : "Ticket supplies the ID. Assigned supplies the optional name."
  return result === "some-none"
    ? "Working is active, so the query ran. The inner None means Assigned is absent."
    : "Working is active and Assigned holds Sam. Both layers return Some."
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("QueryOptionCursor")({}) {
  readonly steps = ticketTrace()
  current = this.steps[0]!
  lens: Lens = "optionalAssignee"
  readonly seen = new Set<Case>([absenceCase(this.current.snapshot)])
}

function formatField(value: unknown): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value)
  const fields = Object.entries(value).map(([key, field]) => key + ": " + JSON.stringify(field))
  return "{ " + fields.join(", ") + " }"
}

const title = "Strict and optional reads on TicketChart"
const Panel = Html.component({
  name: "QueryOptionLab",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, id) => {
    if (id === "Reset") return { cursor: new Cursor(), revision: revision + 1 }
    const lens = lenses.find(([key]) => key === id)
    if (lens) cursor.lens = lens[0]
    const step = cursor.steps.find((s) => s.id === id)
    if (step) {
      cursor.current = step
      cursor.seen.add(absenceCase(step.snapshot))
    }
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const { current, lens, steps, seen } = cursor
    const { snapshot } = current
    const result = absenceCase(snapshot)
    const values = readouts(snapshot)
    const rejected = lens === "rejected"
    const button = (id: string, label: string, pressed?: boolean) =>
      h.button
        .attrs({
          type: "button",
          "data-command": id,
          "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
        })
        .on("click", id)
        .children(label)
    return h.div
      .class("qo-lab")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "absence-lab" })
      .children(
        h.div.class("qo-bar").children(
          h.h3("Ticket #42"),
          h.div
            .class("qo-steps")
            .attrs({ role: "group", "aria-label": "Replay TicketChart through this step" })
            .children(steps.map((step) => button(step.id, step.label, step === current))),
          button("Reset", "Reset"),
        ),
        h.ul
          .class("qo-cases")
          .attr("aria-label", "Nested Option results")
          .children(
            cases.map(([id, value, description]) =>
              h.li
                .attrs({
                  "data-case": id,
                  "data-case-active": String(result === id),
                  "aria-current": result === id ? "true" : undefined,
                })
                .children(
                  h.span.class("qo-symbol").attr("aria-hidden", "true").children(h.span()),
                  h.div.children(h.strong(value), h.span(description)),
                  seen.has(id) && h.small(result === id ? "Now" : "✓ Seen"),
                ),
            ),
          ),
        h.div.class("qo-pair").children(
          h.div.class("qo-live").children(
            h.h3.children(
              "Snapshot #" + snapshot.seq,
              h.span.attr("data-status", snapshot._tag).children(snapshot._tag),
            ),
            h.ul
              .class("qo-tree")
              .attr("aria-label", "Active path")
              .children(
                snapshot.states.map((state, i) => {
                  const tag = snapshot.program.nodes[snapshot.active[i]!]!.tag
                  return h.li.key(tag).children(
                    h.strong(tag),
                    Object.entries(state)
                      .filter(([key]) => key !== "_tag")
                      .map(([key, value]) => h.span(key + ": " + formatField(value))),
                  )
                }),
              ),
            h.h3("Selection.option"),
            h.ul.class("qo-results").children(
              Object.entries(values).map(([key, value]) =>
                h.li.children(
                  h.button
                    .attrs({
                      type: "button",
                      "data-read": key,
                      "aria-pressed": key === lens ? "true" : "false",
                    })
                    .on("click", key)
                    .children(h.span(key), h.code(value)),
                ),
              ),
            ),
          ),
          h.div.class("qo-query").children(
            h.div
              .class("qo-lenses")
              .attrs({ role: "group", "aria-label": "Query to inspect" })
              .children(lenses.map(([id, label]) => button(id, label, lens === id))),
            h.pre.children(
              h.code.class("ms-source").children(
                tokenizeTypeScript(examples[lens]).map((tokens, i) =>
                  h.span
                    .class("qo-line")
                    .attr(
                      "data-read-kind",
                      tokens.some(({ text }) => text === "yield")
                        ? rejected
                          ? "invalid"
                          : "valid"
                        : undefined,
                    )
                    .children(
                      i ? "\n" : "",
                      tokens.map(({ kind, text }) => h.span.attr("data-token", kind).children(text)),
                    ),
                ),
              ),
            ),
            h.div
              .class("qo-verdict")
              .attrs({ role: "status", "aria-atomic": "true", "data-rejected": String(rejected) })
              .children(
                h.strong(
                  rejected
                    ? "× Not evaluated (rejected before runtime)"
                    : "✓ Compiles · Snapshot #" + snapshot.seq,
                ),
                rejected
                  ? h.code.children("StrictReadMustBeProvablyActive", h.wbr, '<"Paused", "perspective">')
                  : h.code(values[lens]),
                h.span(explain(lens, result)),
              ),
          ),
        ),
      )
  },
})

export const queryOptionExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
