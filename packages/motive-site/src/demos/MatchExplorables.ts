import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { failures, startPublisher } from "./match/errorArms.js"
import { startGate } from "./match/parallelJoin.js"
import { styles } from "./match/styles.js"

type UI = SiteView<string>
type Content = View.Content<string>
function instrument<S extends { step: (id: string) => S }>(
  id: string,
  title: string,
  outcome: string,
  start: () => S,
  draw: (h: UI, state: S) => Content[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/" + id)({}) {
    current = start()
  }
  const Panel = Html.component({
    name: "Match-" + id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, action) => {
      cursor.current = action === "Reset" ? start() : cursor.current.step(action)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "error-arms" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("match-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": "match-" + id })
        .children(
          h.div.class("match-heading").children(h.h3(title), button(h, "Reset")),
          ...draw(h, cursor.current),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, id: string, label = id, enabled = true, pressed?: boolean, aria?: string) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
      "aria-label": aria,
    })
    .disabled(!enabled)
    .on("click", id)
    .children(label)
}
const controls = (h: UI, ...items: Content[]) => h.div.class("match-controls").children(...items)
const label = (h: UI, text: string) => h.span.class("match-label").children(text)
function ladder(
  h: UI,
  arms: readonly { syntax: string; target: string; remaining?: readonly string[] }[],
  branch?: number,
) {
  return h.div.class("match-ladder").children(
    arms.map(({ syntax, target, remaining }, index) => {
      const won = index === branch
      const evaluation =
        branch === undefined ? "" : index < branch ? "Skipped" : won ? "Winner" : "Short-circuited"
      return h.div
        .class("match-arm")
        .attrs({ "data-winner": won ? "true" : undefined, "data-branch": String(index) })
        .children(
          h.div.class("match-rule").children(h.code(syntax), h.strong("→ " + target)),
          h.div
            .class("match-verdict")
            .children(evaluation && h.strong(evaluation), h.span("branch #" + index)),
          remaining &&
            h.div
              .class("match-rest")
              .children(
                label(h, "Remaining"),
                h.strong(remaining.length ? String(remaining.length) : "never"),
                remaining.length > 0 && h.code(remaining.join(" | ")),
              ),
        )
    }),
  )
}

const errorArms = instrument(
  "error-arms",
  "Activity .Error: tag subtraction, Resource failures & arm order",
  "Publish.Error widens from two handler errors to six tags once Draft.Input and Archive.Output are attached. Switching Draft capacity to 0 triggers a real ResourceUnavailable (Busy) refusal on Begin; .tag() arms subtract matched tags down to .exhaustive(), while .when() predicates test the remaining union without subtracting tags before .orElse().",
  startPublisher,
  (h, { mode, draftCapacity, view }) => {
    const { running, path, winner, delivered, arms, seq, retained } = view
    const exhaustive = mode === "exhaustive"
    const group = (name: string, choices: typeof failures) =>
      h.div
        .class("match-group")
        .children(label(h, name), controls(h, ...choices.map(({ id }) => button(h, id, id, running))))
    return [
      h.div
        .class("match-options")
        .children(
          controls(
            h,
            button(h, "exhaustive", "Exhaustive .tag()", true, exhaustive),
            button(h, "guarded", ".tag() + .when() + .orElse()", true, !exhaustive),
          ),
          button(h, "lock", "Lock Draft capacity = 0", true, !draftCapacity),
        ),
      h.div
        .class("match-input")
        .children(
          draftCapacity
            ? [
                group("Handler errors", failures.slice(0, 3)),
                group("Resource errors", failures.slice(3)),
                controls(
                  h,
                  button(h, "Retry", "Retry", !running),
                  h.strong(running ? "Publish · Running" : path),
                ),
              ]
            : controls(
                h,
                button(h, "Begin", "Begin", path === "Idle"),
                h.code('Draft.acquire("draft-42")'),
              ),
        ),
      ladder(h, arms, winner?.branch),
      h.div
        .class("match-outcome")
        .attr("role", "status")
        .children(
          h.div
            .class("match-summary")
            .children(
              h.strong("Publisher → " + path),
              h.span("Snapshot #" + seq),
              exhaustive && h.code(".exhaustive()"),
            ),
          delivered &&
            h.div
              .class("match-evidence")
              .children(
                h.code("event.error = " + JSON.stringify(delivered.error, null, 1).replaceAll("\n", " ")),
                retained && h.strong("event.cause retained"),
              ),
        ),
    ]
  },
)
const parallelJoin = instrument(
  "parallel-join",
  "Parallel State.done: pinned outcome tuples & arm precedence",
  "Approving or rejecting Legal and Editorial independently keeps Reviewing active until both settle. On the second decision, State.done(Reviewing) evaluates pinned [Region, Outcome] tuples in order; swapping LegalHold and EditorialRework flips which partial-tuple arm wins when both regions reject.",
  startGate,
  (h, { order, view }) => {
    const { lanes, settled, winner, arms, destination, fields, seq } = view
    const selected = winner?.branch === undefined ? undefined : arms[winner.branch]
    const barrier =
      settled +
      " / 2 settled" +
      (settled === 1 ? " (waiting on peer)" : settled === 2 ? " → State.done(Reviewing)" : "")
    return [
      h.div
        .class("match-options")
        .children(
          controls(
            h,
            button(h, "legal-first", "LegalHold first", true, order === "legal-first"),
            button(h, "editorial-first", "EditorialRework first", true, order === "editorial-first"),
          ),
        ),
      h.div.class("match-lanes").children(
        lanes.map(({ region, status, kind }) => {
          const waiting = status === "Waiting"
          return h.div
            .class("match-lane")
            .children(
              h.div
                .class("match-summary")
                .children(
                  h.strong(region),
                  h.span.attr("data-kind", kind).children(waiting ? status : status + " · " + kind),
                ),
              controls(
                h,
                ...["Approve", "Reject"].map((action) =>
                  button(h, region + "." + action, action, waiting, undefined, action + " " + region),
                ),
              ),
            )
        }),
      ),
      h.div
        .class("match-barrier")
        .attr("role", "status")
        .children(h.strong(barrier), h.span("Snapshot #" + seq)),
      ladder(h, arms, winner?.branch),
      h.div
        .class("match-outcome")
        .attr("role", "status")
        .children(
          selected
            ? h.div.class("match-inspector").children(
                h.div.children(
                  label(h, "event.value"),
                  selected.types.map((t) => h.code(t)),
                ),
                h.div.children(h.strong(destination), h.code(JSON.stringify(fields))),
              )
            : h.strong("Reviewing"),
        ),
      h.div
        .class("match-note")
        .children(
          h.code("[Legal.Approved]"),
          " → ",
          h.code('OutcomeNeedsRegionPin<"Legal" | "Editorial">'),
        ),
    ]
  },
)
export const matchExplorables = { errorArms, parallelJoin }
