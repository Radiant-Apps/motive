import { Identity, type Decision } from "@radiantops/motive/driver"
import { Cause, Effect, Layer, Schema } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { generation } from "../../lessons/wave2d/recursion.js"
import { freeze } from "../../lessons/wave2d/restart.js"
import {
  Branch,
  Damage,
  HandleResult,
  boot,
  compare,
  deliver,
  probe,
  replay,
  start,
  tamper,
  type Comparison,
} from "./engine.js"
import { styles } from "./styles.js"

const title = "Which child gets the next command?"
const branches = { recover: "Recover runner", retry: "Modeled retry", replace: "Remove & re-add" }
const damages = {
  seq: "Zero seq",
  ordinal: "Mutate ref ordinal",
  through: "Impossible childThrough",
  journal: "Drop retryJournal",
}
const short = (id: string) => id.slice(0, 10) + "…" + id.slice(-4)
const FileInput = Schema.Struct({ file: Schema.String })
const Copied = Schema.Struct({ index: Schema.String, id: Schema.String, answer: Schema.String })
const Failure = Schema.Struct({ branch: Branch, error: Schema.String })
const Reply = Schema.Union([HandleResult, Failure])
const Message = Schema.Union([Schema.String, Reply, Copied])
type UI = SiteView<typeof Message.Type>

class Send extends Command.Service<Send>()("motive-site/ProbeChild", {
  args: { branch: Branch },
  success: Reply,
  mode: "switch",
}) {}
class Copy extends Command.Service<Copy>()("motive-site/CopyChild", {
  args: { index: Schema.String, id: Schema.String },
  success: Copied,
  mode: "switch",
}) {}

function button(h: UI, id: string, label: string, pressed?: boolean, disabled = false) {
  return h.button
    .key(id)
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", id)
    .children(label)
}

class Bench extends Schema.Class<Bench, { readonly brand: unique symbol }>("ChildLifecycle")({
  branch: Branch,
}) {
  readonly comparison = compare(this.branch)
  parent?: ReturnType<typeof start>
  child?: ReturnType<typeof boot>
  mail?: Decision
  fault?: ReturnType<typeof tamper>
  inspected = false
  field = "ref"
  copied = ""
  busy = false
  result?: typeof Reply.Type
}

function walk(h: UI, bench: Bench) {
  const { parent, child } = bench
  if (!parent) return
  const m = parent.snapshot.children[0]!
  const predicted = Identity.child(m)
  return h.div
    .class("cl-walk")
    .children(
      h.div
        .attr("role", "status")
        .children(
          h.strong("Parent #" + parent.snapshot.seq),
          " · Predicted ",
          h.code.attr("title", predicted).children(short(predicted)),
          child &&
            h.div.children(
              "Child #" + child.snapshot.seq + " · ",
              h.code(short(child.snapshot.instanceId)),
              child.snapshot.instanceId === predicted && " matches",
            ),
          h.div("childThrough = " + m.childThrough),
        ),
      !child
        ? button(h, "boot", "Start alpha")
        : !m.childThrough
          ? button(h, "ready", "Deliver Ready (n = 1)")
          : button(h, "close", "Back to comparison"),
    )
}

function ledger(h: UI, bench: Bench, wire: ReturnType<typeof selectedWire>) {
  const { before, after, captured, branch } = bench.comparison
  const a = before.parent.children[0]!,
    b = after.parent.children[0]!
  const ref = (m: typeof a) => "[…," + [m.revision, m.microstep, m.ordinal].join(",") + "]"
  const journal = (m: typeof a) =>
    m.retryJournal
      ? m.retryJournal.policy + " " + m.retryJournal.version + " · due " + m.retryJournal.deadline
      : "None"
  function row(
    key: string,
    label: string,
    left: string,
    right: string,
    change = "Changed",
    full?: readonly [string, string],
  ) {
    const changed = full ? full[0] !== full[1] : left !== right
    return [
      h.tr
        .key(key)
        .attrs({ "data-field": key, "data-change": String(changed) })
        .children(
          h.th.attr("scope", "row").children(button(h, "inspect-" + key, label, bench.field === key)),
          h.td.attr("title", full?.[0]).children(left),
          h.td.attr("title", full?.[1]).children(h.strong(right), h.small(changed ? change : "Same")),
        ),
      bench.inspected &&
        bench.field === key &&
        h.tr
          .key(key + "-wire")
          .class("cl-inline")
          .children(h.td.attr("colspan", "3").children(focusField(h, wire))),
    ]
  }
  const idA = Identity.child(a),
    idB = Identity.child(b)
  return h.div.class("cl-ledger").children(
    h.table
      .attrs({ "aria-label": "Before and after " + branches[branch] })
      .children(
        h.thead(
          h.tr(["Jobs · alpha", "Before", "After"].map((t) => h.th.attr("scope", "col").children(t))),
        ),
        h.tbody(
          row("id", "Child ID", short(idA), short(idB), "Fresh", [idA, idB]),
          row("ref", "Parent ref", ref(a), ref(b), "Fresh", [a.ref, b.ref]),
          row("attempt", "Attempt", String(a.attempt), String(b.attempt), "Next"),
          row("generation", "Generation", generation(a), generation(b), "Fresh"),
          row("seq", "Parent seq", String(before.parent.seq), String(after.parent.seq)),
          row("childThrough", "childThrough", String(a.childThrough), String(b.childThrough), "Reset"),
          row(
            "input",
            "Input",
            Schema.decodeUnknownSync(FileInput)(a.input).file,
            Schema.decodeUnknownSync(FileInput)(b.input).file,
            "Fresh",
          ),
          row("retryJournal", "Retry journal", journal(a), journal(b), "Saved"),
          row("status", "alphaV1", before.child._tag, captured._tag, "Ended"),
        ),
      ),
    h.div
      .class("cl-formula")
      .children(h.code('"child-" + sha256(JSON.stringify(["Child/v1", ref, attempt]))')),
    h.details.class("cl-full").children(
      h.summary("Full IDs and references"),
      ([a, b] as const).map((member, i) =>
        h.div.children(
          h.strong(i ? "After" : "Before"),
          h.code(Identity.child(member)),
          h.code(member.ref),
          button(
            h,
            "copy-" + i,
            bench.copied.startsWith(i + "-") ? bench.copied.slice(2) : "Copy child ID",
          ),
        ),
      ),
    ),
  )
}

function plans(h: UI, { steps, after }: Comparison) {
  return h.div
    .class("cl-plans")
    .children(
      steps.length === 0
        ? h.div("Restored both frames · Child #" + after.child.seq + " · No start intents")
        : steps.map(({ label, decision }) =>
            h.div.children(
              h.strong("#" + decision.snapshot.seq + " " + label),
              " · ",
              decision.plan
                .map((i) =>
                  i._tag === "Start" || i._tag === "Stop" ? i._tag + " " + i.member.status : i._tag,
                )
                .join(" → "),
            ),
          ),
    )
}

function checks(h: UI, bench: Bench) {
  const { comparison, mail, result, busy } = bench
  const member = comparison.after.parent.children[0]!
  const why =
    member.ref !== comparison.packet.ref
      ? "ref changed"
      : member.attempt !== comparison.packet.attempt
        ? "attempt changed"
        : "already delivered"
  return h.div
    .class("cl-checks")
    .children(
      plans(h, comparison),
      h.div.children(
        button(h, "replay", "Replay attempt-1 Ready (n = 1)"),
        h.div
          .attr("role", "status")
          .children(
            mail && [
              h.strong(mail.outcome),
              " · ",
              why,
              " · ",
              mail.committed ? "Committed" : "No commit",
              " · Start: ",
              String(mail.plan.filter((i) => i._tag === "Start").length),
            ],
          ),
      ),
      h.div.children(
        button(h, "probe", "Send Fail to captured alphaV1", undefined, busy),
        h.div
          .attr("role", "status")
          .children(
            busy
              ? "Sending…"
              : result &&
                  ("error" in result
                    ? result.error
                    : [
                        h.strong(result.outcome),
                        " · ",
                        short(result.original),
                        " · ",
                        result.status,
                        " #",
                        String(result.seq),
                        h.div("Fresh lookup before send · " + short(result.current) + " · " + result.fresh),
                      ]),
          ),
      ),
      h.small(
        "The handle probe runs separately in Memory. On recovery it also sends Fail to the decoded child and compares the two results.",
      ),
    )
}

function selectedWire({ field, comparison: { after, captured } }: Bench) {
  const parent = field !== "status" && field !== "ancestors"
  const frame = parent ? after.parent : field === "status" ? captured : after.child
  const { wire } = freeze(frame)
  const selected =
    field === "generation"
      ? ["revision", "microstep", "ordinal"]
      : field === "id"
        ? ["ref", "attempt"]
        : [field]
  const pretty = JSON.stringify(
    wire,
    (k, v: unknown) =>
      (k === "headJson" || k === "memberJson") && typeof v === "string" ? JSON.parse(v) : v,
    2,
  )
  const source: Record<string, unknown> = !parent
    ? JSON.parse(wire.headJson)
    : field === "seq"
      ? { seq: wire.seq }
      : JSON.parse(wire.members[0]!.memberJson)
  const focus = Object.fromEntries(
    selected.filter((k) => Object.hasOwn(source, k)).map((k) => [k, source[k]]),
  )
  const path = !parent ? "headJson" : field === "seq" ? "Envelope" : "members[0].memberJson"
  const value = Object.keys(focus).length ? JSON.stringify(focus, null, 2) : field + " is absent"
  return { path, value, parent, frame, selected, pretty }
}

function focusField(h: UI, { path, value }: ReturnType<typeof selectedWire>) {
  return h.div
    .class("cl-focus")
    .attr("role", "status")
    .children(h.strong(path), h.pre.class("cl-json").children(value))
}

function inspector(h: UI, bench: Bench, wire: ReturnType<typeof selectedWire>) {
  const {
    field,
    fault,
    comparison: { branch, after },
  } = bench
  const { parent, frame, selected, pretty } = wire
  const lines = pretty.split("\n")
  const highlight = (line: string) => selected.some((key) => line.trimStart().startsWith('"' + key + '":'))
  return h.div.class("cl-wire").children(
    h.div
      .class("cl-tabs")
      .attrs({ role: "group", "aria-label": "Wire checkpoint" })
      .children(
        button(h, "parent", "Parent #" + after.parent.seq, parent),
        button(h, "child", "Child #" + after.child.seq, !parent && field !== "status"),
      ),
    h.div
      .class("cl-caption")
      .children(
        h.strong(
          field === "status"
            ? "Captured alphaV1 #" + frame.seq
            : parent
              ? "Parent wire checkpoint"
              : "Child wire checkpoint",
        ),
        " · JSON strings expanded",
      ),
    parent &&
      h.div.class("cl-damage").children(
        h.strong("Test a damaged copy"),
        Object.entries(damages).map(([key, label]) =>
          key !== "journal" || branch === "retry" ? button(h, key, label) : undefined,
        ),
      ),
    h.div
      .attr("role", "status")
      .children(
        fault &&
          h.div
            .class("cl-fault")
            .children(
              h.strong(fault.fault._tag),
              h.div(fault.fault.artifact + " · " + fault.fault.phase + " · seq " + fault.fault.seq),
              h.code(JSON.stringify(fault.fault.evidence)),
              h.div("Snapshot.validate on the same edit"),
              h.code(fault.law),
            ),
      ),
    fault && h.strong("Original checkpoint"),
    focusField(h, wire),
    h.details.class("cl-full").children(
      h.summary("Full wire checkpoint"),
      h.pre.class("cl-json").children(
        lines.map((line, i) =>
          h.span
            .key(String(i))
            .attr("data-match", String(highlight(line)))
            .children(line + "\n"),
        ),
      ),
    ),
  )
}

const Panel = Component.provide(
  Html.component({
    name: "ChildLifecycle",
    props: Schema.Struct({}),
    model: Schema.Struct({ bench: Bench, revision: Schema.Int }),
    message: Message,
    restore: false,
  }).make({
    init: () => ({ bench: new Bench({ branch: "recover" }), revision: 0 }),
    head: () => [HtmlHead.style(styles)],
    update($, command) {
      const { bench, revision } = $.model
      const next = { bench, revision: revision + 1 }
      if (typeof command !== "string") {
        if ("answer" in command) {
          if (
            command.id ===
            (command.index === "0" ? bench.comparison.before : bench.comparison.after).child.instanceId
          )
            bench.copied = command.index + "-" + command.answer
        } else if (command.branch === bench.comparison.branch) {
          bench.result = command
          bench.busy = false
        }
      } else if (Schema.is(Branch)(command)) {
        return { ...next, bench: new Bench({ branch: command }) }
      } else if (command === "probe") {
        bench.busy = true
        return $.set(next).run(Send.make({ branch: bench.comparison.branch }))
      } else if (command.startsWith("copy-")) {
        const { before, after } = bench.comparison
        return $.set(next).run(
          Copy.make({
            index: command.slice(5),
            id: (command === "copy-0" ? before : after).child.instanceId,
          }),
        )
      } else if (command === "replay") bench.mail = replay(bench.comparison)
      else if (command === "birth" || command === "close") {
        if (bench.parent) delete bench.parent
        else bench.parent = start()
        delete bench.child
      } else if (command === "boot") bench.child = boot(bench.parent!.snapshot)
      else if (command === "ready") deliver(bench.parent!, bench.child!)
      else if (Schema.is(Damage)(command)) {
        bench.inspected = false
        bench.fault = tamper(bench.comparison.after.parent, command)
        bench.field =
          command === "ordinal"
            ? "ref"
            : command === "through"
              ? "childThrough"
              : command === "journal"
                ? "retryJournal"
                : "seq"
      } else {
        delete bench.fault
        bench.field = command === "child" ? "ancestors" : command === "parent" ? "ref" : command.slice(8)
        bench.inspected = command.startsWith("inspect-")
      }
      return next
    },
    view(h: UI, { bench }): View.Content<typeof Message.Type> {
      const { branch, after } = bench.comparison
      const wire = selectedWire(bench)
      return h.div
        .class("cl-bench")
        .attrs({ "data-explorable": "child-lifecycle", role: "group", "aria-label": title })
        .children(
          h.h3(title),
          h.div
            .class("cl-switch")
            .attrs({ role: "group", "aria-label": "Compare with the same parent checkpoint" })
            .children(
              Object.entries(branches).map(([key, label]) =>
                button(h, key, label, !bench.parent && key === branch),
              ),
            ),
          h.div
            .class("cl-intro")
            .children(
              h.span
                .attrs({ role: "status", "aria-atomic": "true" })
                .children(
                  bench.parent
                    ? "Follow alpha from the parent’s first commit"
                    : branches[branch] +
                        " · Parent #" +
                        after.parent.seq +
                        " · Child #" +
                        after.child.seq +
                        " · Attempt " +
                        after.parent.children[0]!.attempt,
                ),
              button(h, "birth", bench.parent ? "Close walkthrough" : "Step from birth", !!bench.parent),
            ),
          walk(h, bench),
          !bench.parent &&
            h.div
              .class("cl-split")
              .children(ledger(h, bench, wire), inspector(h, bench, wire), checks(h, bench)),
        )
    },
  }),
  Layer.mergeAll(
    Send.toLayer(({ branch }) =>
      probe(branch).pipe(
        Effect.catchCause((cause) =>
          Effect.succeed({
            branch,
            error: String(Cause.squash(cause)),
          }),
        ),
      ),
    ),
    Copy.toLayer(({ id, index }) =>
      Effect.tryPromise(() => navigator.clipboard.writeText(id)).pipe(
        Effect.match({
          onSuccess: () => ({ index, id, answer: "Copied" }),
          onFailure: () => ({ index, id, answer: "Copy unavailable" }),
        }),
      ),
    ),
  ),
)
export const ledgerLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Compare the same child before and after cold recovery, retry and replacement. Replay Ready, test the captured client and validate damaged checkpoint copies.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
