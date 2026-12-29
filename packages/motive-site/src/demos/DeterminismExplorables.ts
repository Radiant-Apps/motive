import type { View } from "effect/ui"
import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { inspectScenario, scenarios, type Scenario } from "./determinism/identity.js"
import { runReceipts, type Action, type Birth } from "./determinism/receipts.js"
import { styles } from "./determinism/styles.js"

type UI = SiteView<string>
function instrument<S>(
  id: string,
  title: string,
  start: () => S,
  step: (state: S, event: string) => S,
  draw: (h: UI, state: S) => View.Content<string>,
): Pick<Explorable, "title" | "render"> {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/" + id)({}) {
    current = start()
  }
  const Panel = Html.component({
    name: "Determinism-" + id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, event) => {
      cursor.current = step(cursor.current, event)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "canonical-receipts" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      return h.div
        .class("dt-instrument")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(draw(h, cursor.current))
    },
  })
  return { title, render: (h, key) => Panel(h, { key, props: {} }) }
}
function button(h: UI, event: string, label: string, pressed?: boolean, enabled = true) {
  return h.button
    .attrs({
      type: "button",
      "data-command": event,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", event)
    .children(label)
}
const badge = (h: UI, label: string, tone: string) =>
  h.span.class("dt-badge").attr("data-tone", tone).children(label)
const mono = (h: UI, text: string) => h.span.class("dt-mono").children(text)
const digest = (h: UI, value: string) =>
  h.span.class("dt-mono dt-hash").children(h.strong(value.slice(0, 16)), h.wbr, value.slice(16))

function json(h: UI, text: string) {
  return h.span.class("dt-mono").children(text.split(/(?<=,)/u).map((part) => h.span(part, h.wbr)))
}

function payload(h: UI, data: ReturnType<typeof runReceipts>["birth"]["payload"], label: string) {
  const tone = { ORIGINAL: "muted", TOMBSTONED: "warn", MATCH: "ok", DIFF: "error" }
  return h.div
    .class("dt-payload")
    .children(
      h.div(h.strong("Raw JSON sent"), json(h, data.raw)),
      h.div(h.strong("ResourceProtocol.canonical"), json(h, data.canonical)),
      h.div
        .class("dt-digest")
        .children(
          h.div
            .class("dt-line")
            .children(h.strong(label + " · SHA-256"), badge(h, data.comparison, tone[data.comparison])),
          digest(h, data.digest),
          data.comparison === "DIFF" &&
            data.baseline &&
            h.div.class("dt-original").children("Original ", digest(h, data.baseline)),
        ),
    )
}

const starts: Record<Birth, string> = {
  start: "Start (original keys)",
  reorder: "Retry (reordered object keys)",
  swap: "Retry (reordered array)",
}
const sends: Record<Action, string> = {
  legal: "Legal/Approve (rev 4)",
  replay: "Replay reordered keys (rev 4)",
  edit: "Resend edited (rev 5)",
  editorial: "Editorial/Approve (same key)",
  advance: "Advance clock +61s",
}
const initial = () => {
  const fresh = runReceipts("start")
  return { keyed: false, birth: "start" as Birth, input: fresh, commands: fresh }
}
function receiptPanel(h: UI, { keyed, birth, input, commands }: ReturnType<typeof initial>) {
  const { last, now, ledger, seq, leaves } = commands
  const outcome = last?.outcome ?? (now ? "Clock advanced" : commands.birth.outcome)
  const ready = ledger[0]!.status !== "Empty"
  return h.div(
    h.div
      .class("dt-bar")
      .children(
        h.div
          .class("dt-modes")
          .children(
            button(h, "birth", "Birth input", !keyed),
            button(h, "commands", "Keyed commands", keyed),
          ),
        keyed && button(h, "reset-commands", "Reset"),
      ),
    keyed
      ? h.div.class("dt-commands").children(
          h.div
            .class("dt-actions")
            .children(
              Object.entries(sends).map(([event, text]) =>
                button(
                  h,
                  event,
                  text,
                  undefined,
                  event === "advance"
                    ? ledger.some((slot) => slot.status === "Live")
                    : event === "legal" || ready,
                ),
              ),
            ),
          h.div
            .class("dt-result")
            .attr("role", "status")
            .children(
              badge(
                h,
                outcome,
                outcome === "Conflict" ? "error" : outcome === "ReceiptExpired" ? "warn" : "ok",
              ),
              last?.replay && h.strong("CommandReceipt replay · #" + last.position),
              outcome === "Handled" && !last?.replay && h.span("Recorded CommandReceipt."),
              outcome === "Conflict" && h.span("The content differs from the recorded send."),
              outcome === "ReceiptExpired" && h.span("Tombstone retained. Late retry rejected."),
              !last &&
                h.span(
                  now
                    ? "Retry Legal/Approve to check the expired key."
                    : "Send Legal/Approve to record the first receipt.",
                ),
              mono(h, "seq #" + seq + " · " + now / 1000 + "s"),
            ),
          h.div
            .class("dt-ledger")
            .children(
              ledger.map((slot, i) =>
                h.div
                  .class("dt-slot")
                  .children(
                    mono(h, slot.address + " · " + slot.key),
                    h.div
                      .class("dt-line")
                      .children(
                        badge(
                          h,
                          slot.status,
                          slot.status === "Live" ? "ok" : slot.status === "Empty" ? "muted" : "warn",
                        ),
                        slot.status === "Live" &&
                          h.span(
                            "#" +
                              slot.receipt.position.seq +
                              " · expires at " +
                              slot.receipt.expiresAt! / 1000 +
                              "s",
                          ),
                      ),
                    mono(h, leaves[i]!),
                  ),
              ),
            ),
          last && payload(h, last.payload, "contentDigest"),
        )
      : h.div(
          h.div
            .class("dt-actions")
            .children(
              Object.entries(starts).map(([event, text]) => button(h, event, text, birth === event)),
            ),
          h.div
            .class("dt-result")
            .attr("role", "status")
            .children(
              badge(h, input.birth.outcome, input.birth.outcome === "InputMismatch" ? "error" : "ok"),
              h.span(
                input.birth.outcome === "Started"
                  ? "Saved the original birth digest."
                  : input.birth.outcome === "AlreadyStarted"
                    ? "Same input as the first start."
                    : "The array order changed.",
              ),
              mono(h, "seq #" + input.seq),
            ),
          payload(h, input.birth.payload, "birthDigest"),
        ),
  )
}
const canonicalReceipts = instrument(
  "canonical-receipts",
  "Canonical JSON, Birth Digests, and Keyed Receipts",
  initial,
  (state, event) => {
    if (event === "birth" || event === "commands") return { ...state, keyed: event === "commands" }
    if (event === "reset-commands") return { ...state, commands: runReceipts("start") }
    if (Object.hasOwn(starts, event)) {
      const birth = event as Birth
      return { ...state, birth, input: runReceipts(birth) }
    }
    if (!Object.hasOwn(sends, event)) return state
    return { ...state, commands: runReceipts("start", [...state.commands.committed, event as Action]) }
  },
  receiptPanel,
)

function identifier(h: UI, text: string) {
  return h.span.class("dt-mono").children(text.split(/(?<=[:/.])/u).map((part) => h.span(part, h.wbr)))
}
function value(h: UI, text: string, label: string, previews: Record<string, string>) {
  if (text.length <= 32) return identifier(h, text)
  const preview = previews[text] ?? text.slice(0, 16) + "…"
  return h.details
    .class("dt-value")
    .children(
      h.summary.attr("aria-label", label + " · " + preview).children(identifier(h, preview)),
      identifier(h, text),
    )
}
const identityManifest = instrument(
  "identity-manifest",
  "Durable Identity, Manifest Diff, and Runner Compatibility",
  () => inspectScenario("baseline"),
  (current, event) => (Object.hasOwn(scenarios, event) ? inspectScenario(event as Scenario) : current),
  (h, { id, rows, verdict, original, selected }) => {
    const count = rows.filter((row) => !row.same).length
    const tone = verdict.startsWith("CheckpointIncompatible") ? "error" : count ? "warn" : "ok"
    return h.div(
      h.div
        .class("dt-actions dt-presets")
        .children(Object.entries(scenarios).map(([event, label]) => button(h, event, label, event === id))),
      h.div
        .class("dt-result")
        .attr("role", "status")
        .children(
          h.strong.attr("data-tone", tone).children(verdict),
          mono(h, count + " of " + rows.length + " changed"),
          original.approved !== selected.approved &&
            h.span(
              "Legal/Approve leaves the baseline in ",
              mono(h, original.approved),
              " and the selected build in ",
              mono(h, selected.approved),
              ".",
            ),
        ),
      h.div.class("dt-diff").children(
        h.div
          .class("dt-row dt-header")
          .children(h.span("Identity"), h.span("Baseline"), h.span("Selected"), h.span("Status")),
        rows.map(({ name, before, after, same }) =>
          h.div
            .class("dt-row")
            .attr("data-same", String(same))
            .children(
              h.strong(name),
              h.div
                .class("dt-before")
                .children(h.small("Baseline"), value(h, before, "Baseline " + name, original.previews)),
              h.div
                .class("dt-after")
                .children(h.small("Selected"), value(h, after, "Selected " + name, selected.previews)),
              badge(h, same ? "SAME" : "CHANGED", same ? "muted" : "warn"),
            ),
        ),
      ),
      h.details
        .class("dt-json")
        .children(h.summary("Inspect the selected canonical manifest"), mono(h, selected.canonical)),
    )
  },
)
export const determinismExplorables = { canonicalReceipts, identityManifest }
