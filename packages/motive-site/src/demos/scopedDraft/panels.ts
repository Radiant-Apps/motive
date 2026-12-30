import { Effect, Schema } from "effect"
import { Mount } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { sources } from "../../lessons/sources/resources.js"
import { Grants } from "./grants.js"
import { Desk } from "./desk.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
function lane(h: UI, title: string, rows: [string, string | number][]) {
  return h.div
    .class("sd-lane")
    .children(
      h.h4(title),
      h.dl(rows.map(([name, value]) => h.div.children(h.dt(name), h.dd(String(value))))),
    )
}

// Match the actual lines in the copyable modules, including after formatting.
function lines(h: UI, file: keyof typeof sources, needles: [string, boolean][]) {
  const source = sources[file].split("\n")
  return h.div.class("sd-file").children(
    h.strong(file + ".ts"),
    needles.map(([needle, active]) => {
      const index = source.findIndex((line) => line.includes(needle))
      if (index < 0) throw new Error("Missing source line for " + needle)
      return h.div
        .attr("data-active", String(active))
        .children(h.span(String(index + 1)), h.code(source[index]!.trim()))
    }),
  )
}
function button(h: UI, id: string, label: string, enabled = true) {
  return h.button
    .attrs({ type: "button", "data-command": id })
    .disabled(!enabled)
    .on("click", id)
    .children(label)
}
function evidence(h: UI, lab: Grants | Desk) {
  if (lab instanceof Grants) {
    const { provider, claim, release, lost } = lab
    const { grant } = claim
    const local = provider.exits[0]
    const handle = Array.from(provider.handles)[0]
    return [
      lane(h, "Process-local scope", [
        [
          "Handle",
          lost ? "Lost on crash" : handle ? "Acquired · " + handle : local ? "Released" : "Absent",
        ],
        ["release calls", provider.exits.length],
        ["Release exit", local ?? "None"],
        ["Open requirements", lab.requirements],
      ]),
      lane(h, "Durable grant", [
        ["Key", claim.key],
        ["Grant", release ? "Closed" : "Open"],
        ["Commit", release ? "#" + release.commit.seq + "." + release.commit.actionIndex : "Pending"],
        ["Disposition", release?.disposition ?? "Pending"],
        ["Replays ignored", provider.replays],
      ]),
      h.div
        .class("sd-id")
        .children(h.span("Attempt " + grant.attempt), h.span("grant.id "), h.code(grant.id)),
    ]
  }
  const { provider, desk, blocked } = lab
  const cell = provider.cells.get("rev-1")
  return [
    lane(h, "Revision store", [
      ["Staged entries", provider.staged.size],
      ["Published cells", provider.cells.size],
      ["rev-1", cell ? cell._tag + " · order " + cell.order : "None"],
      ["Stale replays ignored", provider.ignored],
    ]),
    lane(h, "Draft store", [
      ...Array.from(["draft-42", "draft-43"], (key): [string, string] => [
        key,
        lab.drafts.has(key) ? "Present" : "Erased by Acknowledge",
      ]),
      ["headRevision", desk.headRevision],
      [blocked ? "rejectionKey" : "latestKey", blocked?.rejectionKey ?? desk.latestKey ?? "None"],
    ]),
  ]
}
function source(h: UI, lab: Grants | Desk) {
  if (lab instanceof Grants) {
    const outcome = lab.release?.disposition
    return [
      lines(h, "draftProvider", [
        ["acquire:", !!lab.trace.length],
        ["release:", !!lab.provider.exits.length],
        ["releaseGrant:", !!outcome],
      ]),
      lines(h, "draftReview", [
        ["on(CheckDraft.Done", outcome === "Succeeded"],
        ["on(CheckDraft.Error", outcome === "Failed"],
        ["on(Cancel", outcome === "Cancelled"],
      ]),
    ]
  }
  const { lastAction } = lab
  const settled = lastAction === "publish" || lastAction === "reject" || lastAction === "stale"
  return [
    lines(h, "revisionProvider", [
      ["prepare:", !!lastAction && lastAction !== "stale"],
      ["abandon:", lastAction === "stage"],
      ["settle: (operation)", settled],
      ["Resource.orderedSettlement", settled],
    ]),
    lines(h, "acknowledgeDraftStep", [
      ["on(PublishDraft.Done", lastAction === "publish"],
      [".acknowledge(", lastAction === "publish"],
      ["on(PublishDraft.Error", lastAction === "reject"],
    ]),
  ]
}

function instrument(name: string, title: string, outcome: string, start: () => Grants | Desk): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(name + "Cursor")({}) {
    current = start()
    dispose() {
      if (this.current instanceof Grants) this.current.dispose()
    }
  }
  const Lifetime = Mount.make(
    name + "Lifetime",
    { args: { cursor: Cursor } },
    (_node: HTMLElement, { cursor }) => Effect.callback<never>(() => Effect.sync(() => cursor.dispose())),
  )
  const Panel = Html.component({
    name,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, id) => {
      if (id === "reset") {
        cursor.dispose()
        cursor.current = start()
      } else cursor.current.dispatch(id)
      return { cursor, revision: revision + 1 }
    },
    head: () => (name === "DraftGrants" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor }) {
      const lab = cursor.current
      const frame = lab.run.snapshot
      const path = frame.active.map((i) => frame.program.nodes[i]!.tag).join(" → ")
      return h.section
        .class("sd-lab")
        .attrs({ "data-explorable": name, "aria-label": title })
        .onMount(Lifetime({ cursor }))
        .children(
          h.div.class("sd-header").children(h.h3(title), button(h, "reset", "Reset")),
          h.div
            .class("sd-actions")
            .children(lab.actions.map(([key, label, enabled]) => button(h, key, label, enabled))),
          h.div
            .class("sd-result")
            .attr("role", "status")
            .children(
              h.div.class("sd-path").children(h.strong(path), h.span(frame._tag + " · #" + frame.seq)),
              h.div.class("sd-lanes").children(evidence(h, lab)),
              h.div
                .class("sd-trace")
                .children(
                  lab.trace.join(" → ") ||
                    (lab instanceof Grants
                      ? "Grant admitted. Acquire the draft or try a missing file."
                      : "draft-42 is active. draft-43 is waiting."),
                ),
            ),
          h.div
            .class("sd-source")
            .attrs({ role: "region", tabindex: "0", "aria-label": "Source lines for " + title })
            .children(source(h, lab)),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}
export const grants = instrument(
  "DraftGrants",
  "Checking draft-42",
  "Cancel interrupts the local scope and releases a Cancelled grant. A simulated crash skips the local release. Recovery interrupts the state machine and a second delivery closes nothing twice.",
  () => new Grants(),
)
export const publication = instrument(
  "DraftPublication",
  "Publishing draft-42",
  "A confirmed rejection keeps both drafts. A confirmed revision advances the head and acknowledges draft-42 alone. An older settlement cannot overwrite it.",
  () => new Desk(),
)
