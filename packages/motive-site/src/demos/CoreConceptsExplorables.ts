import { type Option, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  active,
  advancePair,
  checkQuery,
  controls,
  hierarchy,
  type Read,
  sendTicket,
  startTicket,
} from "./coreConcepts/ticket.js"
import { topology } from "./coreConcepts/topology.js"
import { race } from "./coreConcepts/history.js"
import { decisions, review, vote } from "./coreConcepts/review.js"
import { draft, initialSubmission, submit } from "./coreConcepts/submission.js"
import { advances, advanceWork, startWork, type Owner } from "./coreConcepts/work.js"
import { crash } from "./coreConcepts/send.js"
import { styles } from "./coreConcepts/styles.js"

type UI = SiteView<string>
type Content = View.Content<string> | string | false | undefined | ReadonlyArray<View.Content<string>>

// Each mounted instrument owns one simulator cursor. The server draws the
// same first frame, without serializing executable charts into the document.
function instrument<S>(
  id: string,
  title: string,
  start: () => S,
  step: (state: S, event: string) => S,
  draw: (h: UI, state: S) => Content,
  resetState = start,
): Pick<Explorable, "title" | "render"> {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/" + id)({}) {
    current = start()
  }
  const Panel = Html.component({
    name: "CoreConcepts-" + id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, event) => {
      cursor.current = event === "Reset" ? resetState() : step(cursor.current, event)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "hierarchy" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("cc-instrument")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(draw(h, cursor.current))
    },
  })
  return { title, render: (h, key) => Panel(h, { key, props: {} }) }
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
const bar = (h: UI, ...items: Content[]) => h.div.class("cc-bar").children(...items)
const actions = (h: UI, ...items: Content[]) => h.div.class("cc-actions").children(...items)
const label = (h: UI, text: string) => h.span.class("cc-label").children(text)
const status = (h: UI, ...items: Content[]) =>
  h.div
    .class("cc-status")
    .attr("role", "status")
    .children(...items)
const options = (h: UI, ...items: Content[]) => h.div.class("cc-options").children(...items)
const tone = (h: UI, kind: string, text: string) => h.span.attr("data-ink", kind).children(text)
const reset = (h: UI) => button(h, "Reset")
const mono = (h: UI, ...items: Content[]) => h.div.class("cc-mono").children(...items)
const body = (h: UI, ...items: Content[]) => h.div.class("cc-body").children(...items)

const compare = instrument(
  "hierarchy",
  "Flat vs. Nested",
  () => ({ nested: false, runs: hierarchy() }),
  (state, event) =>
    event === "flat" || event === "nested"
      ? { ...state, nested: event === "nested" }
      : { ...state, runs: advancePair(state.runs, event) },
  (h, { nested, runs }) => {
    const { snapshot, trace } = nested ? runs.nested : runs.flat
    const nodes = snapshot.program.nodes
    const compounds = nodes.slice(1).filter((node) => node.kind === "Compound")
    const leaves = nodes.filter((node) => node.kind === "Atomic" || node.kind === "Done")
    const edges = nodes.flatMap((node) => Object.values(node.dispatch).flat())
    const rules = edges.filter((edge) => edge.triggers.includes("e:Pause")).length
    const last = trace.at(-1)?.step?.trace?.[0]
    const source = last?.winners[0]?.source
    return [
      bar(
        h,
        options(
          h,
          button(h, "flat", "Flat machine", true, !nested),
          button(h, "nested", "Compound tree (Working)", true, nested),
        ),
        h.strong
          .class("cc-metrics")
          .children(
            compounds.length > 0 && h.span(compounds.length + " compound"),
            h.span(leaves.length + " leaf states"),
            h.span(edges.length + " edges"),
            h.span(rules + (rules === 1 ? " Pause rule" : " Pause rules")),
          ),
      ),
      h.div.class("cc-drawing").children(topology(h, runs, nested, false), topology(h, runs, nested, true)),
      bar(
        h,
        actions(h, ...controls(snapshot).map((a) => button(h, a.id, a.id, a.enabled)), reset(h)),
        status(
          h,
          mono(h, ["Ticket", ...active(snapshot).slice(1)].join(" → ")),
          source !== undefined && h.small(nodes[source]!.tag + " handled " + last!.trigger.slice(2)),
        ),
      ),
    ]
  },
)

function readout(query: Option.Option<{ id: string; who: string | Option.Option<string> }>) {
  if (query._tag === "None") return "Option.none()"
  const { id, who } = query.value
  const value =
    typeof who === "string"
      ? JSON.stringify(who)
      : who._tag === "None"
        ? "Option.none()"
        : "Option.some(" + JSON.stringify(who.value) + ")"
  return "Option.some({ id: " + JSON.stringify(id) + ", who: " + value + " })"
}

const scope = instrument(
  "typestate",
  "Fields Alive Right Now",
  () => ({ run: startTicket(), read: "strict" as Read }),
  (state, event) => {
    if (event === "strict" || event === "rejected" || event === "optional")
      return { ...state, read: event } as const
    return { ...state, run: sendTicket(state.run, event) }
  },
  (h, { run: { snapshot }, read }) => {
    const query = checkQuery(snapshot, read)
    const anchor = read === "optional" ? "Working" : "Assigned"
    const names = active(snapshot)
    const labels = ['Assign("Sam")', 'Pause("waiting")', "Resume", 'Resolve("done")']
    return [
      bar(
        h,
        actions(h, ...controls(snapshot).map((a, i) => button(h, a.id, labels[i], a.enabled)), reset(h)),
        mono(h, "Snapshot #" + snapshot.seq),
      ),
      h.div.class("cc-pair").children(
        body(
          h,
          label(h, "Fields Alive Right Now"),
          status(
            h,
            h.div.class("cc-tree").children(
              snapshot.states.map((state, i) => {
                const values = Object.entries(state).filter(([k]) => k !== "_tag")
                return h.div
                  .class("cc-branch")
                  .key(names[i]!)
                  .children(
                    h.strong(names[i]),
                    values.map(([key, value]) =>
                      h.div
                        .class("cc-field")
                        .children(
                          key === "value"
                            ? Object.entries(value).map(([k, v]) => mono(h, k + ": " + JSON.stringify(v)))
                            : mono(h, key + ": " + JSON.stringify(value)),
                        ),
                    ),
                  )
              }),
            ),
          ),
        ),
        body(
          h,
          options(
            h,
            button(h, "strict", "Strict: Assigned", true, read === "strict"),
            button(h, "rejected", "Invalid: Paused", true, read === "rejected"),
            button(h, "optional", "Optional: Working", true, read === "optional"),
          ),
          h.div
            .class("cc-code cc-mono")
            .children(
              "TicketChart.at(" + anchor + ").select(",
              h.div("Query.gen(function* () {"),
              h.div("const id = ", h.span("(yield* Ticket).ticketId")),
              read === "optional"
                ? [
                    h.div
                      .attr("data-ink", "ok")
                      .children("const a = ", h.span("yield* Query.option(Assigned)")),
                    h.div("const who = Option.map(a, ", h.span("(s) => s.assignee)")),
                  ]
                : h.div
                    .attr("data-ink", query ? "ok" : "error")
                    .children(
                      read === "strict" ? "const who = " : "const reason = ",
                      h.span(read === "strict" ? "(yield* Assigned).assignee" : "(yield* Paused).reason"),
                    ),
              h.div(read === "rejected" ? "return { id, reason }" : "return { id, who }"),
              h.div("}))"),
            ),
          status(
            h,
            label(h, "TypeScript"),
            query
              ? tone(h, "ok", "✓ Type checks")
              : h.span
                  .class("cc-diagnostic")
                  .attr("data-ink", "error")
                  .children(
                    "StrictReadMustBeProvablyActive<",
                    h.wbr,
                    '"Paused", ',
                    h.wbr,
                    '"perspective">',
                  ),
            label(h, "Live snapshot #" + snapshot.seq),
            mono(h, query ? readout(query) : "Not evaluated"),
          ),
        ),
      ),
    ]
  },
)

const history = instrument(
  "history",
  "Resume all 3",
  () => race(false),
  () => race(true),
  (h, lanes) => {
    const paused = lanes[0]!.reason !== undefined
    return [
      bar(
        h,
        actions(h, button(h, "resume", "Resume all 3", paused), button(h, "Reset", "Reset to Paused")),
        h.div
          .class("cc-heading")
          .children(
            mono(h, 'Before Pause · Ticket → Working → Dispatch → Assigned("Sam")'),
            h.small("Initial child of Working: Intake"),
          ),
      ),
      h.div
        .class("cc-lanes")
        .attr("role", "status")
        .children(
          lanes.map(({ depth, path, assignee, bookmarks, reason }) =>
            body(
              h,
              h.strong({ none: "No history", shallow: "Shallow history", deep: "Deep history" }[depth]),
              h.div.class("cc-tree").children(
                path.map((tag, j) =>
                  h.div
                    .class("cc-branch")
                    .attr("data-active", String(tag === path.at(-1)))
                    .children(
                      h.strong(tag),
                      reason && j === 1 && mono(h, "reason: " + JSON.stringify(reason)),
                      assignee &&
                        tag === "Assigned" &&
                        h.div.class("cc-field").children(mono(h, "assignee: " + JSON.stringify(assignee))),
                    ),
                ),
              ),
              paused
                ? [label(h, "Bookmark"), mono(h, bookmarks[0]?.slice(1).join(" → ") || "None")]
                : [
                    label(h, "Assignee"),
                    assignee ? tone(h, "ok", "✓ " + assignee + " preserved") : tone(h, "warn", "× Lost"),
                  ],
            ),
          ),
        ),
    ]
  },
)

const parallel = instrument(
  "parallel",
  "Parallel review",
  review,
  (run, event) => {
    const region = event.startsWith("Legal") ? "Legal" : "Editorial"
    return vote(run, region, event.endsWith("Approve") ? "Approve" : "Reject")
  },
  (h, run) => {
    const { lanes, settled, result } = decisions(run)
    return [
      bar(h, h.strong("Reviewing ", h.span("(Legal || Editorial)")), reset(h)),
      h.div
        .class("cc-pair")
        .children(
          lanes.map(({ region, status: verdict }) =>
            body(
              h,
              bar(
                h,
                h.strong(region),
                verdict === "Waiting"
                  ? mono(h, "○ Waiting")
                  : verdict === "Approved"
                    ? tone(h, "ok", "✓ Approved · Done")
                    : tone(h, "error", "× Rejected · Error"),
              ),
              actions(
                h,
                ...["Approve", "Reject"].map((answer) =>
                  button(
                    h,
                    region + answer,
                    answer,
                    verdict === "Waiting",
                    undefined,
                    region + ": " + answer,
                  ),
                ),
              ),
            ),
          ),
        ),
      h.div
        .class("cc-join")
        .attr("data-complete", String(!!result))
        .attr("role", "status")
        .children(
          lanes.map(({ region, status }) =>
            h.div
              .attrs({ "data-verdict": status, "aria-hidden": "true" })
              .children(
                h.span(h.b(region + " "), status === "Waiting" ? "○" : status === "Approved" ? "✓" : "×"),
              ),
          ),
          h.strong(
            "Join barrier: " +
              settled +
              " / 2 settled" +
              (result ? " → Reviewing.Done" : settled ? " (waiting on peer)" : ""),
          ),
          h.div.class("cc-exits").children(
            label(h, result ? "Decided · Exit map" : "Exit map"),
            result
              ? mono(
                  h,
                  "{",
                  lanes.map(({ region, status, text }, i) =>
                    h.div
                      .attr("data-ink", status === "Approved" ? "ok" : "error")
                      .children(region + ": ", h.span(text + (i ? "" : ","))),
                  ),
                  "}",
                )
              : mono(
                  h,
                  "Waiting for " +
                    lanes
                      .filter((l) => l.status === "Waiting")
                      .map((l) => l.region)
                      .join(" and "),
                ),
          ),
        ),
    ]
  },
)

const startSubmission = (attempt?: ReturnType<typeof submit>) => ({
  fail: false,
  index: 0,
  attempt,
})
const macrostep = instrument(
  "macrostep",
  "Microstep X-Ray",
  () => startSubmission(initialSubmission),
  (state, event) => {
    if (event === "inject" || event === "Submit") {
      const fail = event === "inject" ? !state.fail : state.fail
      if (event === "inject" && (!fail || !state.attempt)) return { ...startSubmission(), fail }
      const attempt = submit(fail)
      return { fail, index: attempt.error ? attempt.microsteps.length - 1 : 0, attempt }
    }
    return { ...state, index: Number(event) }
  },
  (h, { fail, index, attempt }) => {
    const { snapshot } = attempt?.run ?? draft
    const rows = attempt?.microsteps ?? []
    const row = rows[index]
    const error = attempt?.error
    const result = "Snapshot #" + snapshot.seq + " (" + active(snapshot).at(-1) + ")"
    return [
      bar(
        h,
        actions(
          h,
          button(h, "Submit", "Send Submit", snapshot === draft.snapshot),
          button(h, "inject", "Fail Verified guard", true, fail),
        ),
        reset(h),
      ),
      body(
        h,
        label(h, "What observers see"),
        status(
          h,
          error
            ? [mono(h, result), tone(h, "error", snapshot.seq - draft.snapshot.seq + " new snapshots")]
            : mono(h, attempt ? "Snapshot #1 (Draft) → " : "", result),
        ),
      ),
      h.div.class("cc-xray").children(
        bar(
          h,
          h.strong("Microstep X-Ray"),
          row ? mono(h, "Microstep " + (index + 1) + " / " + rows.length) : mono(h, "Awaiting Submit"),
        ),
        row
          ? [
              h.div.class("cc-scrub").children(
                button(h, String(index - 1), "Prev", index > 0),
                h.input
                  .attrs({
                    type: "range",
                    min: "0",
                    max: String(rows.length - 1),
                    step: "1",
                    "aria-label": "Microstep",
                    "aria-valuetext": "Microstep " + (index + 1) + " of " + rows.length,
                  })
                  .value(String(index))
                  .on("input", ({ value }) => value),
                button(h, String(index + 1), "Next", index < rows.length - 1),
              ),
              h.div
                .class("cc-microsteps")
                .attr("role", "status")
                .children(
                  rows.map((r, i) =>
                    h.button
                      .attrs({
                        type: "button",
                        "aria-current": index === i ? "step" : undefined,
                        "data-rollback": error ? (i === rows.length - 1 ? "guard" : "undone") : undefined,
                      })
                      .on("click", String(i))
                      .children(
                        label(h, i + 1 + " · " + r.trigger),
                        error && i === rows.length - 1
                          ? tone(h, "error", "× Guard threw")
                          : h.span
                              .class("cc-mono")
                              .children(r.exited.join(", "), " → ", r.entered.join(", ")),
                        error
                          ? i < rows.length - 1 && h.small("Rolled back")
                          : h.small("Queue · " + (r.queue.join(", ") || "empty")),
                      ),
                  ),
                ),
            ]
          : h.div.class("cc-idle").children("Submit → always → Verified"),
      ),
    ]
  },
  startSubmission,
)

const assignedWork = () => advanceWork(startWork(), "Assign")
const lifespan = instrument(
  "work-and-resources",
  "State-scoped timers & activities",
  () => ({ owner: "Assigned" as Owner, runs: assignedWork() }),
  (state, event) => {
    if (event === "Ticket" || event === "Assigned") return { ...state, owner: event } as const
    return { ...state, runs: event === "restart" ? assignedWork() : advanceWork(state.runs, event) }
  },
  (h, { owner, runs }) => {
    const { now, remaining, elapsed, activity, cancelled, firedAt, path, timer, controls } =
      runs[owner].view
    const seconds = (ms: number) => (ms / 1000).toFixed(1) + "s"
    const off = (name: keyof typeof cancelled) =>
      cancelled[name] ? tone(h, "warn", "× Cancelled on exit") : h.span("○ Idle")
    return [
      bar(h, h.strong("State-scoped timers & activities"), button(h, "restart", "Reset")),
      body(
        h,
        options(
          h,
          ...(["Assigned", "Ticket"] as const).map((id) =>
            button(h, id, "Reminder on " + id, true, id === owner),
          ),
        ),
        bar(
          h,
          mono(h, "Ticket → " + path.at(-1)?.split(".").join(" → ")),
          h.span.class("cc-label").children("Virtual clock · ", h.span(seconds(now))),
        ),
        h.div
          .class("cc-work")
          .attr("role", "status")
          .children(
            h.strong("Enrich · Activity on Assigned"),
            h.div.children(activity ? tone(h, "ok", "● " + activity.status) : off("Enrich")),
            h.strong("Reminder · Timer on " + owner),
            h.div.children(
              firedAt !== undefined
                ? tone(h, "ok", "✓ Reminder.Done")
                : remaining !== undefined
                  ? tone(h, "active", "Armed · " + seconds(remaining) + " left")
                  : off("Reminder"),
              elapsed !== undefined &&
                h.div
                  .class("cc-ticks")
                  .attrs({ "aria-hidden": "true", "data-complete": String(firedAt !== undefined) })
                  .children(
                    Array.from({ length: 5 }, (_, i) =>
                      h.span.attr("data-on", String((i + 1) * 1000 <= elapsed)),
                    ),
                  ),
              firedAt !== undefined
                ? h.small("Fired at " + seconds(firedAt))
                : timer?.deadline !== undefined && h.small("Due at " + seconds(timer.deadline)),
            ),
          ),
        actions(
          h,
          ...controls.map((a) => button(h, a.id, a.id, a.enabled)),
          ...Array.from(advances.keys(), (name) => button(h, name, name, timer !== undefined)),
        ),
      ),
    ]
  },
)

const resource = instrument(
  "resource-crash",
  "Resource Crash Boundary",
  () => crash(2),
  (_, event) => {
    const stage = event === "crash1" ? 1 : event === "crash2" ? 2 : 3
    return crash(stage)
  },
  (h, { stage, key, grant, pending, prepared, recovery }) => [
    bar(
      h,
      h.div
        .class("cc-heading")
        .children(h.strong("Resource Crash Boundary"), h.small(key + " → revision-1")),
    ),
    h.div
      .class("cc-lanes")
      .children(
        ["Key in state", "Acquire & prepare", "Publish & erase"].map((name, i) =>
          body(
            h,
            h.strong(i + 1 + ". " + name),
            button(
              h,
              "crash" + (i + 1),
              "Crash runner here",
              true,
              stage === i + 1,
              "Crash runner here · " + name,
            ),
          ),
        ),
      ),
    h.div
      .class("cc-crash")
      .attr("role", "status")
      .children(
        h.div
          .class("cc-pair")
          .children(
            body(
              h,
              label(h, "Lost with process RAM"),
              stage === 1
                ? mono(h, "Nothing acquired yet")
                : stage === 2
                  ? mono(h, "Live read handle for " + key, h.div("Uncommitted " + prepared + " bytes"))
                  : mono(h, "Volatile process memory gone after commit"),
            ),
            body(
              h,
              label(h, "Survived in checkpoint"),
              pending
                ? mono(
                    h,
                    "Committed " + pending + " key",
                    h.div("Publication obligation pending"),
                    h.div("Erasure not yet authorized"),
                  )
                : mono(
                    h,
                    key + " key in state",
                    grant
                      ? [
                          h.div(
                            "Committed Grant " +
                              grant.id.slice(0, 8) +
                              "\u00a0· attempt\u00a0" +
                              grant.attempt,
                          ),
                          h.div("Prepared output uncommitted"),
                        ]
                      : h.div("Staged (before grant acquisition)"),
                  ),
            ),
          ),
        body(
          h,
          label(h, "Recovery on restart"),
          stage === 1
            ? mono(h, "Wait for the Begin command to acquire " + key + " and start Write")
            : stage === 2
              ? mono(
                  h,
                  "Reacquire " + key + " under the same grant",
                  h.div("Repeat prepare under the same identity"),
                )
              : mono(h, recovery.join(" → Commit Write.Done & acknowledge " + key + " → ")),
        ),
      ),
  ],
)

export const explorables = {
  hierarchy: compare,
  typestate: scope,
  history,
  parallel,
  macrostep,
  "work-and-resources": lifespan,
  "resource-crash": resource,
}
