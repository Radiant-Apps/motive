import { Effect, Option, Schema } from "effect"
import { Mount } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { DeployGate } from "../lessons/wave2f/charts/deployGate.js"
import {
  Command,
  createGateLab,
  dispatchGateLab,
  disposeGateLab,
  type GateLab,
} from "./deployGate/runtime.js"
import { styles } from "./deployGate/styles.js"

type UI = SiteView<Command>
type Card = "saved" | "billing" | "search"
const names = { saved: "Saved billing", billing: "Billing", search: "Search" }

function arrow(h: UI) {
  return h.span.class("dg-arrow").children("→")
}

function button(
  h: UI,
  command: Command,
  label: string,
  options: { disabled?: boolean; suggested?: boolean } = {},
) {
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "data-suggested": options.suggested ? "true" : undefined,
    })
    .disabled(options.disabled ?? false)
    .on("click", command)
    .children(label)
}

function ackText(ack: GateLab["billingAck"]) {
  if (!("_tag" in ack)) return "StartAck: " + ack.outcome
  return "SendResult: " + ack.outcome + (ack.outcome === "Handled" ? " (#" + ack.position.seq + ")" : "")
}

function card(h: UI, lab: GateLab, name: Card) {
  const saved = name === "saved"
  const snapshot = saved ? lab.savedBilling : name === "billing" ? lab.billingCurrent : lab.searchCurrent
  const read = snapshot.at(DeployGate)
  const gate = Option.getOrThrow(read)
  const same = lab.savedBilling === lab.billingCurrent
  const changed =
    name === "billing" && gate.mode !== Option.getOrThrow(lab.savedBilling.at(DeployGate)).mode
  return h.section
    .class("dg-card")
    .attrs({ "aria-label": names[name], "data-gate": name })
    .children(
      h.div
        .class("dg-title")
        .children(
          h.h3(names[name]),
          h.span.class("dg-badge").children(`#${snapshot.seq} · ${snapshot._tag}`),
        ),
      h.div
        .class("dg-cue")
        .children(saved ? "yield* billing.snapshot" : `Statechart.id("${snapshot.instanceId}")`),
      h.div.class("dg-read").children(
        h.div.children("snapshot.at(DeployGate) ", arrow(h), " ", h.strong(read._tag)),
        h.div.children(
          "mode",
          h.strong
            .class("dg-mode")
            .attrs({ "data-mode": gate.mode, "data-changed": String(changed) })
            .children(JSON.stringify(gate.mode)),
        ),
        h.div.children("reason", h.span(JSON.stringify(gate.reason))),
      ),
      saved
        ? h.div
            .class("dg-check")
            .attr("data-same", String(same))
            .children("saved === billingNow ", arrow(h), " ", h.strong(String(same)))
        : h.div.class("dg-ack").children(ackText(name === "billing" ? lab.billingAck : lab.searchAck)),
      h.div
        .class("dg-actions")
        .children(
          saved
            ? button(h, "billing:pin", "Pin current billing", { disabled: same })
            : [
                button(h, `${name}:start`, `Start ${name} again`),
                button(h, `${name}:canary`, name === "billing" ? "Canary (10%)" : "Canary (25%)"),
                name === "billing" &&
                  button(h, "billing:frozen", "Freeze (#412)", { suggested: gate.mode === "open" }),
                button(h, `${name}:open`, "Open (All clear)"),
              ],
        ),
    )
}

function summary(h: UI, name: string, snapshot: GateLab["savedBilling"]) {
  const { mode } = Option.getOrThrow(snapshot.at(DeployGate))
  return h.span.class("dg-summary-item").children(`${name} #${snapshot.seq} (${mode})`)
}

function receipt(h: UI, lab: GateLab) {
  const { call, result } = lab.log[0]!
  const position = "position" in result ? result.position : undefined
  const fields = JSON.stringify({ outcome: result.outcome, position }, null, 1)
    .replace(/\n\s*(?=\})/gu, "")
    .replace(/\n\s*/gu, " ")
  return h.div
    .class("dg-receipt")
    .attrs({ role: "status", "aria-label": "Engine calls" })
    .children(
      h.div.children(h.strong(call), " ", arrow(h), " ", fields),
      h.div
        .class("dg-summary")
        .children(
          summary(h, "Saved", lab.savedBilling),
          " · ",
          summary(h, "Billing", lab.billingCurrent),
          " · ",
          summary(h, "Search", lab.searchCurrent),
        ),
    )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("DeployGateCursor")({}) {
  #lab = createGateLab()
  get current() {
    return this.#lab
  }
  dispatch(command: Command) {
    this.#lab = dispatchGateLab(this.#lab, command)
  }
}
const Lifetime = Mount.make(
  "DeployGateLifetime",
  { args: { cursor: Cursor } },
  (_node: HTMLElement, { cursor }) =>
    Effect.callback<never>(() => Effect.sync(() => disposeGateLab(cursor.current))),
)
const title = "Two instances, idempotent start, and immutable snapshots"
const Panel = Html.component({
  name: "DeployGateExplorable",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Command,
  restore: false,
}).make({
  init: () => {
    const cursor = new Cursor()
    // Static rendering only needs the boot snapshots and never runs Mount.
    if (typeof document === "undefined") disposeGateLab(cursor.current)
    return { cursor, revision: 0 }
  },
  update: ({ model: { cursor, revision } }, command) => {
    cursor.dispatch(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const lab = cursor.current
    const { manifest } = lab.billingCurrent.program
    return h.div
      .class("dg-panel")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "deployGate" })
      .onMount(Lifetime({ cursor }))
      .children(
        h.div
          .class("dg-bar")
          .children(
            h.span.children(
              "Definition: ",
              h.strong(manifest.name),
              ` (State.${manifest.states[0]!.kind})`,
            ),
            h.span.children("Accepts: ", h.strong(manifest.accepts.join(", "))),
            h.span.children("Engine: ", h.strong("StatechartEngine.layerMemory")),
            button(h, "reset", "Reset"),
          ),
        h.div
          .class("dg-grid")
          .children(card(h, lab, "saved"), card(h, lab, "billing"), card(h, lab, "search")),
        receipt(h, lab),
      )
  },
})

export const deployGateExplorable: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    'Freezing `"billing"` advances `"billing"` to `#2` while `"search"` stays `"open"` at `#1`, and moving `"search"` to `"canary"` leaves `"billing"` untouched.',
  render: (h, key) => Panel(h, { key, props: {} }),
}
