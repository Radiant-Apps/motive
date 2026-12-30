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
type Tone = "ok" | "warn"
type Row = [string, string | number, (Tone | undefined)?]
function lane(h: UI, title: string, rows: Row[]) {
  return h.div
    .class("sd-lane")
    .children(
      h.h4(title),
      h.dl(
        rows.map(([name, value, tone]) =>
          h.div.children(
            h.dt(/^[a-z]/u.test(name) ? h.code(name) : name),
            h.dd.attr("data-tone", tone).children(String(value)),
          ),
        ),
      ),
    )
}

// Keep line numbers tied to the listing. Label callbacks by their parameters
// and omit the bodies of multi-line calls.
function lines(h: UI, file: keyof typeof sources, needles: [string, boolean, string?][]) {
  const source = sources[file].split("\n")
  return h.div.class("sd-file").children(
    h.strong(file + ".ts"),
    needles.map(([needle, active, label]) => {
      const index = source.findIndex((line) => line.includes(needle))
      if (index < 0) throw new Error("Missing source line for " + needle)
      const marker = label ?? source[index]!.trim().replace(/ =>$|,$/u, "")
      return h.div
        .attr("data-active", String(active))
        .children(
          h.span(String(index + 1)),
          h.code.children(marker.split(/(?<=[.(])/u).flatMap((part, i) => (i ? [h.wbr, part] : [part]))),
        )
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
function grantTone(disposition: string): Tone {
  return disposition === "Succeeded" ? "ok" : "warn"
}

function status(lab: Grants | Desk): [string, Tone?] {
  if (lab instanceof Grants) {
    if (lab.release) return [lab.release.disposition, grantTone(lab.release.disposition)]
    return lab.provider.handles.size ? ["Acquired", "ok"] : ["Admitted"]
  }
  if (lab.blocked) return ["Rejected", "warn"]
  if (lab.desk.latestKey) return ["Acknowledged", "ok"]
  return ["Publishing"]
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
          lost ? "warn" : handle || local ? "ok" : undefined,
        ],
        ["Release calls", provider.exits.length],
        ["Release exit", local ?? "None", local ? (local === "Success" ? "ok" : "warn") : undefined],
      ]),
      lane(h, "Durable grant", [
        ["Key", claim.key],
        ["Grant", release ? "Closed" : "Open", release ? "ok" : undefined],
        ["Commit", release ? "#" + release.commit.seq + "." + release.commit.actionIndex : "Pending"],
        ["Disposition", release?.disposition ?? "Pending", release && grantTone(release.disposition)],
        ["Replays ignored", provider.replays],
      ]),
      h.div
        .class("sd-id")
        .children(
          h.span("Attempt " + grant.attempt),
          h.code("grant.id"),
          h.code.attr("title", grant.id).children(grant.id.slice(0, 8) + "…" + grant.id.slice(-7)),
        ),
    ]
  }
  const { provider, desk, blocked } = lab
  const cell = provider.cells.get("rev-1")
  return [
    lane(h, "Revision store", [
      ["Staged entries", provider.staged.size],
      ["Published cells", provider.cells.size],
      [
        "rev-1",
        cell ? (blocked ? "Rejected" : "Published") + " · order " + cell.order : "None",
        cell ? (blocked ? "warn" : "ok") : undefined,
      ],
      ["Stale replays ignored", provider.ignored],
    ]),
    lane(h, "Draft store", [
      ...Array.from(["draft-42", "draft-43"], (key): Row =>
        lab.drafts.has(key) ? [key, "Present"] : [key, "Erased by Acknowledge", "ok"],
      ),
      ["headRevision", desk.headRevision],
      ["latestKey", desk.latestKey ?? "None"],
      ["rejectionKey", blocked?.rejectionKey ?? "None"],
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
      ["Resource.orderedSettlement", settled, "Resource.orderedSettlement(current, operation, …)"],
    ]),
    lines(h, "acknowledgeDraftStep", [
      ["on(PublishDraft.Done", lastAction === "publish"],
      [".acknowledge(", lastAction === "publish", ".acknowledge(DraftFiles, …)"],
      ["on(PublishDraft.Error", lastAction === "reject", "on(PublishDraft.Error, Blocked, …)"],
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
      const [label, tone] = status(lab)
      const finished = !lab.actions.some(
        ([key, , enabled]) => enabled && key !== "replay" && key !== "stale",
      )
      return h.section
        .class("sd-lab")
        .attrs({ "data-explorable": name, "aria-label": title, "data-finished": String(finished) })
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
              h.div
                .class("sd-path")
                .children(
                  h.strong(path),
                  h.span.attr("data-tone", tone).children(label + " · #" + frame.seq),
                ),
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
            .attrs({ role: "region", "aria-label": "Source lines for " + title })
            .children(source(h, lab)),
          lab instanceof Grants &&
            h.footer
              .class("sd-note")
              .children(
                "This lab simulates a crash by skipping local release and interrupting the recovered machine.",
              ),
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
