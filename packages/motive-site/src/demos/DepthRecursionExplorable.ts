import { Cause, Exit, Option, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  Ancestry,
  actions,
  inspect,
  pendingStart,
  start,
  step,
  type Session,
} from "./depthRecursion/engine.js"
import { styles } from "./depthRecursion/styles.js"

type UI = SiteView<string>
const title = "Live depth queries and refusal inspector"

function button(h: UI, command: string, label: string, pressed?: boolean, disabled = false) {
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function controls(h: UI, session: Session) {
  const { mode, rootKind } = session
  const { spawn, deliver, clear } = actions(session)
  return h.div.class("dq-controls").children(
    h.div
      .class("dq-options")
      .attrs({ role: "group", "aria-label": "Starting instance" })
      .children(
        button(h, "direct", "Direct root", rootKind === "direct"),
        button(h, "wrapper", "Outer Wrapper parent", rootKind === "wrapper"),
      ),
    h.div
      .class("dq-options")
      .attrs({ role: "group", "aria-label": "Spawn rule" })
      .children(
        button(h, "guarded", "Guarded base case (depth < 3)", mode === "guarded"),
        button(h, "batch", "Unguarded .batch (hit depth 4)", mode === "batch"),
        button(h, "each", "Unguarded .each (hit depth 4)", mode === "each"),
      ),
    h.div
      .class("dq-actions")
      .children(
        button(h, "spawn", "Spawn next hop", undefined, !spawn),
        deliver !== undefined && button(h, "deliver", "Deliver MemberDone"),
        clear && button(h, "clear", "Clear refused key"),
        button(h, "Reset", "Reset"),
      ),
  )
}

function stack(h: UI, session: Session) {
  const { chain, focus, mode } = session
  const refused = chain.at(-1)!.snapshot.children.find((member) => member.refusal)
  return h.div
    .class("dq-stack")
    .attrs({ role: "group", "aria-label": "Select an instance" })
    .children(
      chain.map(({ snapshot }, i) => {
        const { instanceId, ancestryDepth, optional } = inspect(snapshot, mode)
        return h.button
          .key(instanceId)
          .attrs({
            type: "button",
            "aria-pressed": i === focus ? "true" : "false",
            "data-frame": String(i),
          })
          .on("click", instanceId)
          .children(
            h.strong(snapshot.chartName),
            h.small(snapshot._tag),
            h.span
              .class("dq-id")
              .children(
                instanceId.length > 18 ? instanceId.slice(0, 9) + "…" + instanceId.slice(-6) : instanceId,
              ),
            h.span
              .class("dq-counts")
              .children(
                "Ancestry " + ancestryDepth,
                " · Group " + (Option.isSome(optional) ? optional.value : "None"),
              ),
          )
      }),
      refused && h.div.class("dq-refused").children(h.strong(refused.key), " (refused: no child instance)"),
    )
}

function field(h: UI, label: string, value: string | number, error = false) {
  // Keep copied values exact while letting long hashes wrap in eight-digit groups.
  const parts = String(value).split(/(?<=[,:/])|(?<=[a-z])(?=[A-Z])|(?<=[a-f0-9])(?=(?:[a-f0-9]{8})+\b)/u)
  return h.div.class("dq-field").children(
    h.span(label),
    h.strong.attr("data-error", String(error)).children(
      error && h.b.class("dq-error-label").children(label === "defect" ? "Refusal" : "Error"),
      parts.flatMap((part, index) => (index ? [h.wbr, part] : [part])),
    ),
  )
}

function inspector(h: UI, { chain, focus, mode }: Session) {
  const run = chain[focus]!
  const { snapshot } = run
  const q = inspect(snapshot, mode)
  const { refusal, row, signals, optional } = q
  const exit = row && Option.getOrUndefined(row.exit)
  const died = exit && Exit.isFailure(exit) && Cause.hasDies(exit.cause)
  const returned = snapshot._tag === "Done" ? Schema.decodeSync(Ancestry)(snapshot.value) : undefined
  const group = Option.getOrElse(optional, () => "None")
  const outcome = refusal ? (row ? "Refused " : "Cleared ") + refusal.key : "No refusal"
  return h.div
    .class("dq-inspector")
    .children(
      h.div
        .class("dq-summary")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(`${snapshot.chartName} · Ancestry ${q.ancestryDepth} · Group ${group} · ${outcome}`),
      h.div
        .class("dq-depths")
        .children(
          field(h, "Query.ancestryDepth", q.ancestryDepth),
          field(
            h,
            "Self.depth",
            typeof q.strict === "number" ? q.strict : "Throws " + q.strict,
            typeof q.strict !== "number",
          ),
        ),
      field(
        h,
        "Query.option(Self.depth)",
        Option.isNone(optional) ? "Option.none()" : "Option.some(" + optional.value + ")",
      ),
      field(h, "Query.instanceId", q.instanceId),
      field(h, "Query.rootInstanceId", q.rootInstanceId),
      field(h, "Query.ancestry", q.ancestry.map((a) => a.chartName).join(" → ")),
      returned &&
        h.div
          .class("dq-evidence")
          .children(
            h.strong("Done"),
            field(h, "Returned ancestry", returned.map((a) => a.chartName).join(" → ")),
            field(h, "Refusals", chain.flatMap((r) => r.snapshot.children).filter((m) => m.refusal).length),
          ),
      refusal &&
        h.div
          .class("dq-evidence")
          .children(
            h.strong("Delivered MemberDefect"),
            field(h, "key", refusal.key),
            field(h, "incident", JSON.stringify(refusal.incident, null, 2)),
            field(h, "defect", JSON.stringify(refusal.defect, null, 2), true),
            !refusal.eventHasRef && field(h, "ref", "(absent on event)"),
            h.strong(row ? "Retained member row (yield* Children)" : "Removed member"),
            field(h, "ref", row?.ref ?? refusal.ref),
            row && field(h, "exit", died ? "Option.some(Exit.die(…))" : JSON.stringify(row.exit)),
            field(h, "Start intent", pendingStart(run) ? "Start" : "None"),
            mode === "batch" &&
              field(h, "Aggregate Children.Done", q.aggregateDelivered ? "Delivered" : "Suppressed"),
            signals && field(h, "Observed signals", signals.join(" → ")),
            signals && field(h, "Settled", signals.includes("Settled") ? "Fired" : "Not fired"),
          ),
    )
}

// Only the cursor identity and revision belong to the UI model. The simulator
// lives on the mounted cursor, so SSR and hydration each start their own run.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/DepthRecursion")({}) {
  current = start()
}
const Panel = Html.component({
  name: "DepthRecursionExplorable",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.current = step(cursor.current, command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { current } }) {
    return h.div
      .class("dq-panel")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "depth-recursion" })
      .children(
        h.h3(title),
        controls(h, current),
        h.div.class("dq-pair").children(stack(h, current), inspector(h, current)),
      )
  },
})

export const depthRecursionExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
