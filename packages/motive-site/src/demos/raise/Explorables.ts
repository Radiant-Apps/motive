import { Predicate, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../../components/CodeFrame.js"
import { breakIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { checkout, listenerOf, type CheckoutRun, type Variant } from "./model.js"
import { listener, submission } from "./programs.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const modes = ["Two public sends", "Single .raise()", "Chained FIFO raises"]
const anchors = modes.map((_, i) => "beat-" + (i + 1))
const single: Variant = { mode: "single" }
const variants: readonly Variant[] = [
  { mode: "public" },
  single,
  { mode: "fifo", reverse: false, listener: "active" },
]

class Session {
  readonly machine: ReturnType<typeof checkout>
  result?: CheckoutRun
  probe?: CheckoutRun["error"]
  focus = 0
  constructor(readonly variant: Variant) {
    this.machine = checkout(variant)
  }
  act(command: string): Session {
    const v = this.variant
    if (anchors.includes(command)) return new Session(variants[anchors.indexOf(command)]!)
    if (command === "reset") return new Session(v)
    if (command.startsWith("step-")) {
      this.focus = Number(command.slice(5))
      return this
    }
    if (command === "probe") {
      this.focus = 0
      this.probe = this.machine.record(this.result?.run).error
      return this
    }
    if (command === "submit" || command === "record") {
      this.focus = 0
      this.probe = undefined
      this.result =
        command === "record" && this.result ? this.machine.record(this.result.run) : this.machine.submit()
      return this
    }
    let next: Variant = v
    if (v.mode === "fifo") {
      if (command === "primary" || command === "audit") next = { ...v, reverse: command === "audit" }
      if (command === "active" || command === "departed" || command === "guarded")
        next = { ...v, listener: command }
    } else if (v.mode === "priority") {
      next = {
        mode: "priority",
        listener: command === "loop" || command === "Validating" ? command : "Submitted",
      }
    } else if (command === "emit" || command === "single") next = { mode: command }
    return new Session(next).act("submit")
  }
}

function button(h: UI, command: string, label: string, pressed?: boolean, disabled = false) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      id: anchors.includes(command) ? command : undefined,
    })
    .attr("aria-pressed", pressed === undefined ? undefined : pressed ? "true" : "false")
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function controls(h: UI, s: Session, split: boolean) {
  const v = s.variant
  if (split)
    return h.div
      .class("rq-modes")
      .children(
        button(h, "single", ".raise()", v.mode === "single"),
        button(h, "emit", ".emit()", v.mode === "emit"),
      )
  if (v.mode === "priority")
    return [
      h.div
        .class("rq-modes")
        .children(
          button(h, "normal", "Normal drain", v.listener !== "loop"),
          button(h, "loop", "Self-raising loop", v.listener === "loop"),
        ),
      v.listener !== "loop" &&
        h.div
          .class("rq-options")
          .children(
            button(h, "Submitted", "Listen on Submitted", v.listener === "Submitted"),
            button(h, "Validating", "Listen on Validating", v.listener === "Validating"),
          ),
    ]
  return [
    h.div
      .class("rq-modes")
      .children(modes.map((name, i) => button(h, anchors[i]!, name, v.mode === variants[i]!.mode))),
    v.mode === "fifo" &&
      h.div
        .class("rq-options")
        .children(
          h.div.children(
            h.strong("Queue order"),
            button(h, "primary", "Primary → Audit", !v.reverse),
            button(h, "audit", "Audit → Primary", v.reverse),
          ),
          h.div.children(
            h.strong("Listener"),
            button(h, "active", "Submitted", v.listener === "active"),
            button(h, "departed", "Editing", v.listener === "departed"),
            button(h, "guarded", "Guarded", v.listener === "guarded"),
          ),
        ),
  ]
}

function source(h: UI, v: Variant, split: boolean) {
  function code(name: string, text: string) {
    return h.div.children(
      h.strong(name),
      h.code.class("ms-source").children(
        tokenizeTypeScript(text).map((line) =>
          h.span
            .class("rq-line")
            .attr(
              "data-change",
              /\.raise\(|\.emit\(|\.when\(|on\(RecordSubmission\)|always\(/u.test(
                line.map((t) => t.text).join(""),
              )
                ? ""
                : undefined,
            )
            .children(line.map((t) => h.span.attr("data-token", t.kind).children(t.text))),
        ),
      ),
    )
  }
  const submit = submission(v)
  return h.div
    .class("rq-source")
    .children(
      code(
        "Editing",
        split
          ? submit.replace("({ event })", "\n    ({ event })")
          : submit + (listenerOf(v) === "Editing" ? ",\n" + listener(v) : ""),
      ),
      v.mode === "priority" &&
        code(
          "Validating",
          "always(Submitted)" + (listenerOf(v) === "Validating" ? ",\n" + listener(v) : ""),
        ),
      !split && listenerOf(v) === "Submitted" && code("Submitted", listener(v)),
    )
}

function sendBar(h: UI, s: Session, split: boolean) {
  const v = s.variant
  const waiting = v.mode === "public" && !!s.result && s.result.snapshot.ids.length === 0
  return h.div
    .class("rq-send")
    .children(
      button(h, "submit", "Submit order-123", undefined, !!s.result?.decision),
      v.mode === "public" && button(h, "record", "RecordSubmission", undefined, !waiting),
      button(h, "reset", "Reset"),
      v.mode === "single" && !split && button(h, "probe", "Try external RecordSubmission"),
      !split &&
        h.div.children(
          h.code("accepts: " + s.machine.accepts.join(", ")),
          h.small.class("rq-ok").children("✓ Statechart.make: OK"),
        ),
    )
}

const ids = (values: readonly string[]) => JSON.stringify(values).replaceAll('","', '", "')
function observer(h: UI, s: Session) {
  const snapshot = (s.focus ? s.result?.before : s.result?.snapshot) ?? s.machine.initial
  const incomplete =
    s.variant.mode === "public" && snapshot.active.includes("Submitted") && !snapshot.ids.length
  return h.div
    .class("rq-observer")
    .children(
      h.strong("External observer"),
      s.focus !== 0 && h.small("waiting for commit"),
      h.code("seq " + snapshot.seq + " · " + snapshot.active.join(" → ")),
      h.code.class("rq-ids").children("recordedIds = " + ids(snapshot.ids)),
      incomplete &&
        h.strong
          .class("rq-warn")
          .children("Half-finished commit. If the caller disconnects now, recordedIds stays empty."),
    )
}

function frame(h: UI, s: Session) {
  const d = s.result?.decision
  const row = d?.rows.find((item) => item.index === s.focus)
  const cursor = row?.popped ?? d?.slots.length ?? 0
  const snapshot = s.result?.snapshot ?? s.machine.initial
  const context = s.result?.error?.context
  return h.div.class("rq-frame").children(
    d &&
      h.div
        .class("rq-title")
        .children(
          h.strong(row ? "Before commit" : "Commit · seq " + snapshot.seq),
          h.span(
            d.step.outcome +
              " · " +
              d.step.microsteps +
              (d.step.microsteps === 1 ? " microstep" : " microsteps"),
          ),
        ),
    d &&
      h.div.class("rq-rail").children(
        d.rows.map((r) =>
          button(
            h,
            "step-" + r.index,
            "m" +
              r.index +
              " · " +
              (r.popped ? "Pop #" + r.popped : r.trigger.replace(/^e:/u, "") || "always"),
            s.focus === r.index,
          ),
        ),
        button(h, "step-0", "Committed", !s.focus),
      ),
    d &&
      h.div.class("rq-inside").children(
        h.div.class("rq-flow").children(
          h.strong("Internal FIFO queue"),
          d.slots.length === 0 && h.code("[]"),
          d.slots.map(({ id, matched, declined }, i) => {
            const pending = i >= cursor
            return h.div
              .key(id)
              .class("rq-slot")
              .attr("data-state", pending ? "waiting" : matched ? "matched" : "skipped")
              .children(
                h.code(
                  "#" + (i + 1) + " RecordSubmission",
                  h.span.class("rq-payload").children("(" + JSON.stringify(id) + ")"),
                ),
                h.span(
                  pending
                    ? i === cursor
                      ? "→ Head"
                      : "Waiting"
                    : matched
                      ? "✓ Matched · " + d.rows.find((r) => r.index === matched)!.owner + " · m" + matched
                      : "Skipped silently (" +
                        (declined ? "guard false" : listenerOf(s.variant) + " inactive") +
                        ")",
                ),
              )
          }),
          d.slots.length > 0 &&
            h.small(
              cursor === d.slots.length
                ? "Queue empty"
                : row?.trigger === ""
                  ? "Queue waits for always"
                  : "Next up · #" + (cursor + 1),
            ),
        ),
        h.div.class("rq-read").children(
          h.strong(row ? "Inside m" + row.index + " · unpublished" : "Inside the fold"),
          (row ? [row] : d.rows).map((r) =>
            h.div
              .key(String(r.index))
              .children(
                h.code("m" + r.index + " · " + (r.trigger || "always")),
                r.left.length > 0 && h.span(r.left.join(", ") + " → " + r.active.at(-1)),
                r.write && h.code(ids(r.write.after)),
              ),
          ),
          h.small("Active · " + (row ?? snapshot).active.join(" → ")),
          row && h.code("Checkout.recordedIds = " + ids(row.ids)),
        ),
      ),
    s.result?.error &&
      h.div
        .class("rq-error")
        .children(
          h.strong(breakIdentifier(h, s.result.error.message, true)),
          Predicate.hasProperty(context, "limit") &&
            typeof context.limit === "number" &&
            h.span("Microstep " + (context.limit + 1) + " aborted. No commit."),
        ),
    observer(h, s),
    !row &&
      s.probe &&
      h.div
        .class("rq-error")
        .children(
          h.strong(breakIdentifier(h, s.probe._tag, true), " ", h.span("(" + s.probe.detail + ")")),
          h.span("Rejected before selection · seq " + snapshot.seq),
        ),
  )
}

function splitView(h: UI, s: Session) {
  const d = s.result?.decision
  const matched = d?.rows.find((r) => r.write)
  return h.div
    .class("rq-inside")
    .children(
      h.div
        .class("rq-read")
        .children(
          h.strong(matched ? "Internal FIFO queue (drained)" : "Internal FIFO queue"),
          h.code(matched ? "RecordSubmission · drained in m" + matched.index : "[]"),
          h.strong("Local Submitted listener"),
          h.span(
            matched
              ? "Ran · microstep " + matched.index
              : d
                ? "Not triggered · " + d.step.microsteps + " microstep"
                : "Awaiting Submit",
          ),
          h.strong("Checkout.recordedIds"),
          h.code(ids((s.result?.snapshot ?? s.machine.initial).ids)),
        ),
      h.div
        .class("rq-read")
        .children(h.strong("Outbound decision.plan"), h.code(JSON.stringify(d?.step.plan ?? [], null, 2))),
    )
}

function lab(
  id: string,
  title: string,
  outcome: string,
  initial: () => Variant,
  split = false,
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "Cursor")({}) {
    session = new Session(initial())
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      cursor.session = cursor.session.act(command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "raise-queue-workbench" ? [HtmlHead.style(styles)] : []),
    view: (h, { cursor: { session: s } }) =>
      h.div
        .class("rq-lab")
        .attrs({ "data-explorable": id, role: "group", "aria-label": title })
        .children(
          controls(h, s, split),
          split && source(h, s.variant, true),
          sendBar(h, s, split),
          h.div.attr("role", "status").children(split ? splitView(h, s) : frame(h, s)),
          !split && source(h, s.variant, false),
        ),
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

export const queue: Explorable = {
  ...lab(
    "raise-queue-workbench",
    "Macrostep queue",
    "Compare public sends with one or two internal raises.",
    () => {
      const hash = typeof window === "undefined" ? "" : window.location.hash.slice(1)
      return variants[anchors.indexOf(hash)] ?? single
    },
  ),
  anchors,
}
export const priority = lab(
  "raise-always-drain",
  "Drain priority",
  "Move the listener or try a self-raising loop.",
  () => ({ mode: "priority", listener: "Submitted" }),
)
export const tracks = lab(
  "raise-vs-emit",
  "Internal and outbound delivery",
  "Compare the local listener with the outbound plan.",
  () => ({ mode: "single" }),
  true,
)
