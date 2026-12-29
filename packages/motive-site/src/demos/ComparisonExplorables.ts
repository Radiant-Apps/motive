import type { Frame } from "@radiantops/motive"
import { Cause, Effect, Queue, Schema, Stream } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { CodeFrame } from "../components/CodeFrame.js"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { contextBench } from "./comparison/context.js"
import { active, growthBench } from "./comparison/growth.js"
import { procedureBench } from "./comparison/procedure.js"
import { sources } from "./comparison/sources.js"
import { styles } from "./comparison/styles.js"

const Act = Schema.TaggedStruct("Act", { id: Schema.String })
const Settled = Schema.TaggedStruct("Settled", { error: Schema.NullOr(Schema.String) })
const Message = Schema.Union([Act, Settled])
type UI = SiteView<typeof Message.Type>
type Content = View.Content<typeof Message.Type> | undefined | false | string
interface Bench<T, E> {
  read(): T
  step(id: string): Effect.Effect<void, E>
  dispose(): Effect.Effect<void>
}

// The first interaction opens one command stream per mounted comparison.
// Its scope owns the engines, actors and waiting fibers through navigation.
function instrument<T, E>(
  id: string,
  title: string,
  start: () => Bench<T, E>,
  draw: (h: UI, value: T, expanded: readonly string[]) => Content[],
): Pick<Explorable, "title" | "render"> {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Comparison/" + id)({}) {
    readonly bench = start()
    readonly queue = Effect.runSync(Queue.bounded<string>(1))
  }
  class Run extends Command.Service<Run>()("motive-site/comparison/" + id, {
    args: { cursor: Cursor },
    stream: true,
    success: Settled,
  }) {}
  const live = Run.toLayer(({ cursor }) =>
    Stream.fromQueue(cursor.queue).pipe(
      Stream.mapEffect((event) =>
        Effect.suspend(() => cursor.bench.step(event)).pipe(
          Effect.matchCause({
            onFailure: (cause) => Settled.make({ error: Cause.pretty(cause) }),
            onSuccess: () => Settled.make({ error: null }),
          }),
        ),
      ),
      Stream.ensuring(Effect.suspend(() => cursor.bench.dispose())),
    ),
  )
  const Panel = Component.provide(
    Html.component({
      name: "Comparison-" + id,
      props: Schema.Struct({}),
      model: Schema.Struct({
        cursor: Cursor,
        running: Schema.Boolean,
        busy: Schema.Boolean,
        error: Schema.NullOr(Schema.String),
        expanded: Schema.Array(Schema.String),
      }),
      message: Message,
      restore: false,
    }).make({
      init: () => ({ cursor: new Cursor(), running: false, busy: false, error: null, expanded: [] }),
      update: ($, event) => {
        const { model } = $
        const { cursor, expanded } = model
        if (event._tag === "Settled") return { ...model, busy: false, error: event.error }
        if (event.id.startsWith("Code"))
          return {
            ...model,
            expanded: expanded.includes(event.id)
              ? expanded.filter((v) => v !== event.id)
              : [...expanded, event.id],
          }
        if (model.busy) return model
        Queue.offerUnsafe(cursor.queue, event.id)
        const next = { ...model, busy: true, error: null, running: true }
        return model.running ? next : $.set(next).run(Run.make({ cursor }))
      },
      head: () => (id === "growth" ? [HtmlHead.style(styles)] : []),
      view(h, { cursor, busy, error, expanded }) {
        return h.div
          .class("hc-panel")
          .attrs({
            "data-explorable": id,
            role: "group",
            "aria-label": title,
            "aria-busy": busy ? "true" : "false",
          })
          .children(
            h.h3(title),
            ...draw(h, cursor.bench.read(), expanded),
            error && h.pre.attr("role", "alert").children(error),
          )
      },
    }),
    live,
  )
  return { title, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, id: string, label = id, enabled = true, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled || pressed === true)
    .on("click", Act.make({ id }))
    .children(label)
}
const options = (h: UI, name: string, ...buttons: Content[]) =>
  h.div
    .class("hc-options")
    .attrs({ role: "group", "aria-label": name })
    .children(...buttons)
const actions = (h: UI, ...buttons: Content[]) => h.div.class("hc-actions").children(...buttons)
const split = (h: UI, ...parts: Content[]) =>
  h.div
    .class("hc-split")
    .attrs({ "aria-live": "polite" })
    .children(...parts)
const field = (h: UI, name: string, value: Content, tone?: string) =>
  h.div.class("hc-field").attr("data-tone", tone).children(h.span(name), h.div(value))
const code = (h: UI, value: string) => h.code.children(value)
const json = (h: UI, value: unknown) => h.pre.attr("tabindex", "0").children(JSON.stringify(value, null, 2))
const some = (name: string | undefined) => (name === undefined ? "None" : 'Some("' + name + '")')
const duration = (deadline: number, now: number) => Math.round((deadline - now) / 60000) + "m 00s"

function pane(name: string, source: Record<string, string>, ...items: Content[]) {
  return { name, source, items }
}
function comparison(
  h: UI,
  panel: string,
  expanded: readonly string[],
  ...panes: ReturnType<typeof pane>[]
) {
  const columns = panes.flatMap(({ name, source, items }, i) => {
    const files = Object.entries(source)
    const lines = files.reduce((count, [, code]) => count + code.split("\n").length, 0)
    const id = "Code" + name
    const drawer = panel + "-source-" + i
    const open = expanded.includes(id)
    const label = open ? "Hide live code" : "View live code"
    const card = h.div
      .key(id)
      .class("hc-pane")
      .children(
        h.h4(name),
        ...items,
        h.button
          .class("hc-source")
          .attrs({
            type: "button",
            "aria-expanded": open ? "true" : "false",
            "aria-controls": open ? drawer : undefined,
            "aria-label": label + " for " + name + ", " + lines + " lines",
            "data-command": id,
          })
          .on("click", Act.make({ id }))
          .children(h.span(label), h.span(lines + " lines")),
      )
    if (!open) return [card]
    return [
      card,
      h.div
        .key(drawer)
        .class("hc-drawer")
        .attr("id", drawer)
        .children(
          files.map(([filename, code]) => CodeFrame(h, { key: drawer + filename, filename, code })),
        ),
    ]
  })
  return split(h, ...columns)
}
function path(h: UI, frame: Frame) {
  const names = active(frame)
  const branches = names.includes("Reviewing")
  const paths = branches ? [names.slice(0, 2), names.slice(2, 4), names.slice(4)] : [names]
  return h.div
    .class("hc-paths")
    .children(
      paths.map((row, i) =>
        h.div.children(
          row.map((name, j) =>
            h.span.children((j > 0 || i > 0) && h.span.attr("aria-hidden", "true").children(" → "), name),
          ),
        ),
      ),
    )
}
function data(h: UI, frame: Frame) {
  const fields = frame.states.flatMap((state, i) =>
    Object.entries(state)
      .filter(([key]) => key !== "_tag")
      .map(([key, value]) => field(h, active(frame)[i] + "." + key, code(h, JSON.stringify(value)), "ok")),
  )
  return h.div.class("hc-data").children(path(h, frame), ...fields)
}
function timer(h: UI, { frame, now, reminder }: { frame: Frame; now: number; reminder: string }) {
  const due = frame.timers[0]?.deadline
  return field(
    h,
    "SlaReminder",
    due === undefined ? reminder : duration(due, now) + " remaining",
    reminder === "Fired" ? "ok" : due !== undefined ? "active" : undefined,
  )
}
const rungs = [
  "1. Flat States",
  "2. Pause + Deep History + SLA Timer",
  "3. Parallel Legal & Editorial Review",
  "4. Process Crash / Tab Reload",
]
export const growth = instrument(
  "growth",
  "The Requirement Growth Ladder",
  growthBench,
  (h, state, expanded) => {
    const { rung, frame, left } = state
    const names = active(frame)
    const paused = names.includes("Paused")
    const assigned = names.includes("Assigned")
    const controls =
      rung === 3
        ? [
            button(h, "ApproveLegal", "Approve Legal", names.includes("LegalPending")),
            button(h, "RejectEditorial", "Reject Editorial", names.includes("EditorialPending")),
          ]
        : [button(h, "Assign", 'Assign("Ada")', names.includes("Unassigned"))]
    if (rung === 2 || rung === 3)
      controls.push(
        button(h, "Pause", rung === 2 ? 'Pause("waiting")' : "Pause", !paused),
        button(h, "Resume", "Resume", paused),
      )
    if (rung === 2) controls.push(button(h, "Advance5", "Advance +5m", frame.timers.length > 0))
    if (rung === 4)
      controls.push(
        button(h, "Advance2", "Advance +2m", assigned && state.now === 0),
        button(h, "Crash", "Restart (IndexedDB)", assigned && !state.restarted && frame.timers.length > 0),
        button(h, "Advance3", "Advance +3m", assigned && frame.timers.length > 0 && state.now === 120_000),
      )
    const timed = "manual" in state
    return [
      options(
        h,
        "Requirements",
        ...rungs.map((label, i) => button(h, "Rung" + (i + 1), label, true, i + 1 === rung)),
      ),
      actions(h, ...controls, button(h, "Reset", "Reset", frame.seq > 1)),
      comparison(
        h,
        "growth",
        expanded,
        pane(
          "Plain Effect",
          state.plain,
          json(h, left),
          rung === 3 && field(h, "Review", state.variants + " variants"),
          timed &&
            field(
              h,
              "manualTimers",
              state.restarted
                ? "In-memory timer lost on restart"
                : state.manual.deadline !== undefined
                  ? "Map(1) · " + duration(state.manual.deadline, state.now)
                  : state.manual.fired
                    ? "Map(0) · Fired"
                    : "Map(0)",
              state.restarted ? "warn" : undefined,
            ),
        ),
        pane(
          "Motive",
          state.chart,
          data(h, frame),
          timed && timer(h, state),
          rung === 4 &&
            field(
              h,
              "Checkpoint",
              "#" +
                state.head.seq +
                " · +" +
                state.now / 60000 +
                "m" +
                (state.restarted && frame.timers.length ? " · Restored" : ""),
              "active",
            ),
        ),
      ),
    ]
  },
)

function diary(h: UI, rows: readonly { seq: number; state: string }[]) {
  return h.ol
    .class("hc-diary")
    .children(rows.map(({ seq, state }) => h.li.children(h.span("#" + seq), code(h, state))))
}
export const procedure = instrument(
  "procedure",
  "Procedure vs. Event Loop",
  procedureBench,
  (h, { ticket, result, mode, runs }, expanded) => {
    const done = ticket?.status === "Complete"
    const paused = ticket?.state === "Paused"
    const assigned = ticket?.state === "Working.Assigned"
    return [
      options(
        h,
        "Scenario",
        button(h, "Linear", "Linear Fulfillment", true, !ticket),
        button(h, "Ticket", "Open-Ended Ticket", true, Boolean(ticket)),
      ),
      ticket
        ? actions(
            h,
            button(h, "Ada", 'Assign("Ada")', !paused && !done && ticket.owner !== "Ada"),
            button(h, "Pause", "Pause", !paused && !done),
            button(h, "Resume", "Resume", paused),
            button(h, "Ben", 'Assign("Ben")', !paused && !done && ticket.owner !== "Ben"),
            button(h, "Resolve", 'Resolve("done")', assigned),
            button(h, "Illegal", "Try Illegal Resolve (while Paused)", paused),
            button(h, "Reset", "Reset", ticket.token !== "ticket-cmd-1"),
          )
        : actions(
            h,
            button(h, "Run", "Run Workflow / Machine"),
            button(h, "Fail", "Fail Reserve & Compensate"),
            button(h, "Replay", "Suspend & resume after Step 1"),
            button(h, "Reset", "Reset", Boolean(result)),
          ),
      ticket
        ? comparison(
            h,
            "procedure",
            expanded,
            pane(
              "effect/workflow",
              { "eventLoop.ts": sources.eventLoop },
              field(h, "Ticket.poll(executionId)", code(h, "Some(" + ticket.status + ")"), "active"),
              ticket.token !== undefined && field(h, "DurableDeferred", code(h, ticket.token)),
              ticket.ignored && field(h, "Resolve", "Ignored while paused", "warn"),
              field(h, "External read status", "No built-in state query; requires custom read store"),
            ),
            pane(
              "Motive",
              { "ticket.ts": sources.ticket },
              field(h, 'view.read("owner")', code(h, some(ticket.owner)), "active"),
              field(
                h,
                ticket.command ? ticket.command + " · seq " + ticket.seq : "seq " + ticket.seq,
                code(h, ticket.outcome),
                ticket.outcome === "Refused" ? "warn" : "ok",
              ),
              diary(h, ticket.diary),
            ),
          )
        : comparison(
            h,
            "procedure",
            expanded,
            pane(
              "effect/workflow",
              { "workflow.ts": sources.workflow },
              h.pre
                .attr("tabindex", "0")
                .children(
                  "yield* Workflow.withCompensation(\n  charge,\n  refund,\n)\nyield* reserve\nyield* notify",
                ),
              result
                ? h.ol
                    .class("hc-diary")
                    .children(
                      result.workflow.map((line, i) => h.li.children(h.span(String(i + 1)), code(h, line))),
                    )
                : field(h, "Activity", "Charge → Reserve → Notify"),
              result &&
                field(h, "Exit · Run " + runs, result.exit, result.exit === "Failure" ? "warn" : "ok"),
            ),
            pane(
              "Motive",
              { "fulfill.ts": sources.fulfill },
              result
                ? diary(h, result.diary)
                : h.div
                    .class("hc-paths")
                    .children(
                      h.div("Charging → Reserving → Notifying → Done"),
                      h.div("Reserving → Compensating → Refunded"),
                    ),
              result?.resumed &&
                field(
                  h,
                  "Live wait (memory engine)",
                  "Continued active handler at #" +
                    result.resumed.seq +
                    " " +
                    result.resumed.state +
                    ". For crash recovery across restarts, see Rung 4 (IndexedDB) above.",
                  "active",
                ),
              mode &&
                field(
                  h,
                  "Order · Run " + runs,
                  result?.diary.at(-1)?.state,
                  mode === "Fail" ? "warn" : "ok",
                ),
            ),
          ),
    ]
  },
)

const proofPrompt = (at: string | undefined, resumedTarget: "Assigned" | "Unassigned") => {
  switch (at) {
    case "Assigned":
      return 'Live query proof for Assigned. Click Pause("waiting on vendor") or Resolve("fixed") above to watch the compile-time guarantee switch.'
    case "Paused":
      return `Live query proof for Paused. Click Resume above to restore ${resumedTarget} from DeepHistory, or toggle the XState context style.`
    case "Resolved":
      return "Live query proof for Resolved. Click Reset above to step through Unassigned, Assigned, and Paused again."
    default:
      return 'Live query proof for Unassigned. Click Assign("Ada") or Pause("waiting on vendor") above to watch the compile-time guarantee switch.'
  }
}

export const context = instrument(
  "context",
  "Shared Context vs. State-Scoped Data",
  contextBench,
  (h, state, expanded) => {
    const { at, frame, style } = state
    const paused = at === "Paused"
    const ended = frame._tag === "Done"
    const history = Object.values(frame.history)
      .flatMap((record) => Object.values(record))
      .filter((row) => row && "_tag" in row && row._tag !== "Working")
    const resumedTarget = history.some((row) => "_tag" in row && row._tag === "Assigned")
      ? "Assigned"
      : "Unassigned"
    return [
      options(
        h,
        "XState context style",
        button(h, "flat", "XState: Flat context bag", true, style === "flat"),
        button(h, "manual", "XState: Manual clear + backup slot", true, style === "manual"),
      ),
      actions(
        h,
        button(h, "Assign", 'Assign("Ada")', at === "Unassigned"),
        button(h, "Pause", 'Pause("waiting on vendor")', !ended && !paused),
        button(h, "Resume", "Resume", paused),
        button(h, "Advance", "Advance +5m", frame.timers.length > 0),
        button(h, "Resolve", 'Resolve("fixed")', at === "Assigned"),
        button(h, "Reset", "Reset", frame.seq > 1 || style === "manual"),
      ),
      comparison(
        h,
        "context",
        expanded,
        pane(
          "XState v5",
          { "actor.ts": sources.actor },
          field(h, "snapshot.value", code(h, JSON.stringify(state.value)), "active"),
          field(
            h,
            "snapshot.context",
            json(h, state.context),
            paused && state.context.assignee ? "warn" : undefined,
          ),
          style === "manual" &&
            field(
              h,
              "Pause · assign",
              h.pre.attr("tabindex", "0").children("savedAssignee: context.assignee,\nassignee: undefined"),
            ),
          field(h, "snapshot.historyValue", code(h, state.history.join(", ") || "{}")),
          field(
            h,
            "after (300000)",
            state.reminders === 0
              ? state.timer
              : state.timer === "Fired"
                ? "Fired (" + state.reminders + "×)"
                : state.timer + " (" + state.reminders + "× fired)",
          ),
        ),
        pane(
          "Motive",
          { "ticket.ts": sources.ticket },
          data(h, frame),
          field(h, "LastWorking", history.length ? json(h, history.at(-1)) : "None"),
          timer(h, state),
        ),
      ),
      h.div
        .class("hc-proof")
        .attrs({ role: "region", "aria-label": "Live assignee read proof" })
        .children(
          h.p.class("hc-proof-lead").children(proofPrompt(at, resumedTarget)),
          split(
            h,
            h.div
              .class("hc-pane")
              .children(
                h.h4("XState v5 · Live assignee read"),
                field(h, "Type of snapshot.context.assignee", code(h, "string | undefined")),
                field(
                  h,
                  paused && state.context.assignee
                    ? "Runtime value (still populated while Paused)"
                    : ended && state.context.assignee
                      ? "Runtime value (still populated after Resolved)"
                      : "Runtime value",
                  code(h, JSON.stringify(state.context.assignee) ?? "undefined"),
                  (paused || ended) && state.context.assignee ? "warn" : undefined,
                ),
              ),
            h.div
              .class("hc-pane")
              .children(
                h.h4("Motive · Live assignee read"),
                at === "Assigned"
                  ? [
                      field(
                        h,
                        "TicketChart.at(Assigned)",
                        code(h, "(yield* Assigned).assignee → string"),
                        "ok",
                      ),
                      field(h, "Selection.option(owner, snapshot)", code(h, some(state.who)), "ok"),
                    ]
                  : [
                      field(
                        h,
                        "TicketChart.at(" + (at ?? "Unassigned") + ") · strict read",
                        h.div.children(
                          code(h, "yield* Assigned"),
                          " → ",
                          h.code.class("hc-diagnostic").children("StrictReadMustBeProvablyActive"),
                        ),
                      ),
                      field(h, "Query.option(Assigned)", code(h, some(state.who)), "ok"),
                    ],
              ),
          ),
        ),
    ]
  },
)
