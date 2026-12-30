import { Simulator } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../contracts.js"
import { InboxChart, Select, Watches } from "../lessons/wave2f/charts/cohort.js"
import { hubSourceFold } from "./hubSourceFold.js"

const title = "Dynamic watcher reconciliation (Watch.each)"
const keys = ["a", "b", "c"]
const commands = Schema.Literals(["change", "late", "clear", "reset"])

// Keep the simulator local to this mount. Only the revision needs to participate
// in rendering, and hydration can reproduce the same two initial watchers.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("RecipesCursor")({}) {
  sim = Effect.runSync(Simulator.make(InboxChart))
  readonly initialA = this.sim.snapshot.activities.find((member) => member.key === "a")!
  readonly initialB = this.sim.snapshot.activities.find((member) => member.key === "b")!
  // Give each distinct incarnation a short, stable label in order of appearance.
  readonly refs = new Map([
    [this.initialA.ref, 1],
    [this.initialB.ref, 2],
  ])
  trace = ["#" + this.sim.snapshot.seq + " Init"]

  apply(command: Exclude<typeof commands.Type, "reset">) {
    const selection = command === "change" ? ["b", "c"] : []
    const late = command === "late"
    this.sim = Result.getOrThrow(
      late
        ? this.sim.resolve(Watches, undefined, { key: "a", ref: this.initialA.ref })
        : this.sim.send(Select.make({ keys: selection })),
    )
    for (const { ref } of this.sim.snapshot.activities) {
      if (!this.refs.has(ref)) this.refs.set(ref, this.refs.size + 1)
    }
    const label = late ? "Deliver old a" : selection.length ? 'Select(["b", "c"])' : "Select([])"
    this.trace = [...this.trace.slice(-2), "#" + this.sim.snapshot.seq + " " + label + " · " + this.outcome]
  }

  get outcome() {
    const last = this.sim.trace.at(-1)!
    return last.op === "make" ? "Init" : (last.step?.outcome ?? last.outcome)
  }
}

const Panel = Html.component({
  name: "DynamicWatchers",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: commands,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    if (command === "reset") return { cursor: new Cursor(), revision: revision + 1 }
    cursor.apply(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const { sim, initialB, refs, outcome } = cursor
    const members = new Map(sim.snapshot.activities.map((member) => [member.key, member]))
    const mounted = keys.filter((key) => members.has(key)).join(", ")
    const initial = members.has("a")
    const retained = members.get("b")?.ref === initialB.ref
    const selected = members.has("b") && members.has("c") && !initial
    const verified = outcome === "Stale" && retained && selected
    const primary = initial ? "change" : verified ? undefined : "late"
    function button(command: typeof commands.Type, label: string, disabled = false) {
      return h.button
        .class("ms-button")
        .attrs({
          type: "button",
          "data-command": command,
          "data-variant": command === primary ? "primary" : undefined,
        })
        .disabled(disabled)
        .on("click", command)
        .children(label)
    }
    function slot(key: string) {
      const member = members.get(key)
      const original = member?.ref === initialB.ref
      const state = !member
        ? key === "c" && refs.size === 2
          ? "Not mounted"
          : "Cancelled"
        : initial
          ? "Running"
          : original
            ? "Retained"
            : "Started"
      return h.div
        .key(key)
        .attrs({ "data-key": key, "data-state": state })
        .children(
          h.div.children(
            h.strong(key),
            member &&
              h.span
                .attrs({ "data-ref": member.ref, title: member.ref })
                .children("#" + refs.get(member.ref)),
          ),
          h.span(
            state,
            state === "Retained" && " · original ref",
            key === "a" && outcome === "Stale" && " · late #1 stale",
          ),
        )
    }
    function readout(label: string, value: string) {
      return h.div.children(h.dt(label), h.dd.attr("data-outcome", value).children(value))
    }
    return h.div
      .class("rw-lab")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "dynamic-watchers" })
      .children(
        h.div.class("rw-header").children(h.h3(title), button("reset", "Reset")),
        h.div
          .class("rw-actions")
          .children(
            button("change", "Select b and c", selected),
            button("late", "Deliver old a", initial),
            button("clear", "Clear selection", members.size === 0),
          ),
        h.div.class("rw-roster").children(keys.map(slot)),
        h.div
          .attr("role", "status")
          .children(
            h.dl.children(
              readout("Mounted", mounted || "empty"),
              readout("Original b", initial ? "active (#2)" : retained ? "retained" : "retired"),
              readout("Last attempt", outcome),
            ),
            h.div
              .class("rw-proof")
              .children(
                h.div.class("rw-trace").children(cursor.trace.map((line) => h.div(line))),
                verified && h.strong("Verified: b retained, late a rejected as Stale"),
              ),
          ),
      )
  },
})

export const DynamicWatchersExplorable: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Watch.each cancels removed a, keeps b running under its original ref, starts c, and rejects a late a reply as Stale.",
  render: (h, key) => Panel(h, { key, props: {} }),
}

const styles = `
@scope ([data-lesson="recipes/overview"]) {
  ${hubSourceFold}
  .ms-lesson-article { max-inline-size: 76rem; }
  .ms-lesson-intro .ms-deck { max-inline-size: 75ch; }
  @media (width <= 768px) {
    .ms-lesson-intro h1 { padding-block-start: 16px; }
  }
  .ms-prose { container: recipes / inline-size; }
  .ms-prose > section + section { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 26px; }
  .ms-prose :is(figure,.ms-source-fold) { max-inline-size: none; }
  .ms-prose h2 { max-inline-size: 42ch; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(a,.ms-inline-code) { overflow-wrap: normal; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; }
  .ms-table-scroll table { table-layout: fixed; font-size: 15px; }
  .ms-table-scroll :is(th,td) { min-inline-size: 0; padding: 14px 16px; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink-muted); padding-block: 10px; }
  .ms-table-scroll th:is(:first-child,:last-child) { width: 27%; }
  .ms-table-scroll td:first-child { text-wrap: balance; }
  #jobs td:last-child { display: flex; flex-wrap: wrap; gap: 8px 12px; border: 0; }
  #jobs td:last-child a { white-space: nowrap; padding-block: 3px; }
  @container recipes (width >= 780px) {
    #jobs tbody tr { border-block-end: 1px solid var(--ms-hairline); }
  }
  .ms-table-scroll td .ms-inline-code { font-size: .88em; }
  @container recipes (width < 780px) {
    .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
    .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .ms-table-scroll tr { border-block-start: 1px solid var(--ms-hairline); padding-block: 16px; }
    .ms-table-scroll td[data-column] { padding: 0; border: 0; font-size: 14px; }
    .ms-table-scroll td:first-child { font-size: 17px; }
    .ms-table-scroll td::before { display: none; }
    .ms-table-scroll td + td { margin-block-start: 9px; }
    #jobs td:last-child { padding-inline: 4px; }
  }
  .rw-lab {
    --pad: clamp(12px, 2.2cqi, 22px);
    margin-block: 24px 16px; padding: var(--pad); background: var(--ms-surface);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    box-shadow: var(--ms-shadow); font-size: 14px; line-height: 1.45;
  }
  .rw-header, .rw-actions, .rw-proof { display: flex; align-items: center; gap: 8px; }
  .rw-header, .rw-proof { justify-content: space-between; }
  .rw-header h3 { font-size: clamp(16px, 2.1cqi, 21px); margin: 0; }
  .rw-lab button { min-block-size: 42px; flex-shrink: 0; }
  .rw-lab button:disabled {
    color: var(--ms-ink-muted); background: var(--ms-well); border-color: var(--ms-hairline);
    opacity: .55; box-shadow: none;
  }
  .rw-actions { flex-wrap: wrap; margin-block: var(--pad); }
  .rw-roster, .rw-lab dl { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 10px; }
  .rw-roster > div {
    background: var(--ms-well); border-radius: var(--ms-inner); padding: 12px 14px;
    border: 1px solid var(--ms-hairline); color: var(--ms-ink-muted);
  }
  .rw-roster [data-state="Retained"] { background: var(--ms-ok-soft); color: var(--ms-ok); }
  .rw-roster [data-state="Started"] { background: var(--ms-accent-soft); color: var(--ms-accent); }
  .rw-roster [data-state="Cancelled"] { border-style: dashed; background: transparent; }
  .rw-roster > div > div { display: flex; gap: 10px; align-items: baseline; font: 13px/1.5 var(--ms-mono); }
  .rw-roster strong { font-size: 19px; color: var(--ms-ink); }
  .rw-roster [data-ref] { margin-inline-start: auto; }
  .rw-lab dl { margin-block: var(--pad); }
  .rw-lab dt { font-size: 13px; color: var(--ms-ink-muted); }
  .rw-lab dd { font: 600 15px/1.5 var(--ms-mono); }
  .rw-lab [data-outcome="Stale"] { color: var(--ms-warn); }
  .rw-proof { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 12px; flex-wrap: wrap; }
  .rw-trace { font: 13px/1.7 var(--ms-mono); color: var(--ms-ink-muted); }
  .rw-trace > :last-child { color: var(--ms-ink); }
  .rw-proof strong { background: var(--ms-ok-soft); color: var(--ms-ok); padding: 5px 10px; font-size: 13px; border-radius: var(--ms-inner); }
  @container recipes (width < 535px) {
    .rw-actions { display: grid; grid-template-columns: 1fr 1fr; }
    .rw-actions :first-child { grid-column: 1 / -1; }
    .rw-lab button { padding-inline: 6px; min-block-size: 44px; }
    .rw-roster { grid-template-columns: 1fr; gap: 6px; }
    .rw-roster > div { display: flex; align-items: center; gap: 12px; padding: 6px 10px; font-size: 13px; }
    .rw-roster > div > div { min-inline-size: 4em; }
    .rw-lab dl { gap: 4px; }
    .rw-lab dt, .rw-trace { font-size: 12px; }
    .rw-lab dd { font-size: 13px; }
    .ms-prose ol { padding-inline-start: 1.1em; }
  }
}
`
