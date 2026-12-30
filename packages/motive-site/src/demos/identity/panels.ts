import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { assemble, cases, compare, edits, presets, type Case, type Preset } from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
function controls(
  h: UI,
  options: Record<string, string>,
  current: string,
  label: string,
): View.Content<string> {
  return h.div
    .class("gi-options")
    .attrs({ role: "group", "aria-label": label })
    .children(
      Object.entries(options).map(([key, text]) =>
        h.button
          .key(key)
          .attrs({
            type: "button",
            "data-command": key,
            "aria-pressed": key === current ? "true" : "false",
          })
          .on("click", key)
          .children(text),
      ),
    )
}

// Offer line breaks at path boundaries without changing the copied identifier.
const identifier = (h: UI, value: string) =>
  value.split(/(?<=[./]|%2f)/u).flatMap((part, i) => (i ? [h.wbr, part] : [part]))

const PresetName = Schema.Literals(Object.keys(presets) as Preset[])
const Inspector = Html.component({
  name: "DeploymentInspector",
  props: Schema.Struct({}),
  model: PresetName,
  message: Schema.String,
  restore: false,
}).make({
  init: () => "fresh",
  update: (_, choice) => Schema.decodeUnknownSync(PresetName)(choice),
  head: () => [HtmlHead.style(styles)],
  view(h: UI, choice): View.Content<string> {
    const result = compare(choice)
    const { baseline, candidate } = result
    const same = (value?: boolean) => (value === undefined ? "Unavailable" : value ? "Yes" : "No")
    const label = (build: typeof baseline) => {
      const { release, build: id } = build.manifest.lineage
      return "v" + release + " · " + id
    }
    const column = (build: typeof baseline | undefined, before: boolean) => {
      const other = before ? candidate : baseline
      const { manifest } = build ?? baseline
      const ids = other?.manifest.states.map((s) => s.id)
      const change = (value: string, changed: boolean) =>
        h.code
          .attr("data-change", changed ? (before ? "remove" : "add") : undefined)
          .children(changed && (before ? "− " : "+ "), identifier(h, value))
      return h.div
        .class("gi-build")
        .children(
          h.strong(before ? "Baseline build" : "Candidate build"),
          build
            ? [
                change(label(build), !!other && label(build) !== label(other)),
                change("ruleDigest · " + build.digest, !!other && build.digest !== other.digest),
                h.span("State IDs"),
                h.div
                  .class("gi-ids")
                  .children(manifest.states.map((s) => change(s.id, !!ids && !ids.includes(s.id)))),
                h.span("Mount IDs"),
                h.div
                  .class("gi-mounts")
                  .children(
                    manifest.mounts.map((m) =>
                      change(m.id, !!other && !other.manifest.mounts.some((o) => o.id === m.id)),
                    ),
                  ),
                h.span("Accepted events"),
                h.div
                  .class("gi-events")
                  .children(
                    manifest.accepts.map((addr) =>
                      change(addr, !!other && !other.manifest.accepts.includes(addr)),
                    ),
                  ),
                h.span("Reads messages from " + (before ? "candidate" : "baseline")),
                h.code(same(before ? result.reverse : result.forward)),
                h.span("Reads other releases"),
                h.code(
                  manifest.lineage.readsMessagesFrom
                    .map((s) => "v" + s.release + " · " + s.build)
                    .join(", ") || "None",
                ),
              ]
            : [
                h.code.class("gi-failure").children(result.detail),
                h.span("Try this change"),
                h.div(
                  choice === "urgent"
                    ? 'Choose "standard" or "escalated". The mode schema rejected this value before it could create any classes.'
                    : choice === "self"
                      ? "Remove gate-1 from its own readsMessagesFrom list. A release already reads its own messages."
                      : "Remove the missing provider key. RecordSignoff is an Activity, so this deployment has no provider mount to version.",
                ),
                h.span("Candidate manifest"),
                h.div(
                  "No stamped manifest to compare. Choose Fresh rebuild to compare the same release again.",
                ),
              ],
        )
    }
    return h.section
      .class("gi-lab")
      .attrs({ "data-explorable": "deployment", "aria-label": "Compare Deployment builds" })
      .children(
        h.h3("Compare Deployment builds"),
        controls(h, presets, choice, "Candidate build"),
        h.div
          .class("gi-verdict")
          .attrs({ role: "status", "data-failed": result.sameManifest ? "false" : "true" })
          .children(
            h.strong(
              result.issue ??
                (result.sameManifest ? "Canonical manifests match" : "Canonical manifests differ"),
            ),
            h.span(
              result.issue
                ? choice === "urgent"
                  ? "Input rejected before assembly."
                  : "Candidate rejected by Migration.versioned."
                : !result.sameManifest
                  ? "Cluster would refuse direct activation with CheckpointIncompatible (ManifestMismatch)."
                  : !result.sameDigest
                    ? "The manifest check passes. The rule order changed, so the old trace uses a different digest."
                    : "The manifest check passes. The runner still has to decode the saved checkpoint.",
            ),
          ),
        h.div.class("gi-facts").children(
          [
            ["Same JS root", same(result.sameRoot)],
            ["Same manifest", same(result.sameManifest)],
            ["Same ruleDigest", same(result.sameDigest)],
            ["Format version", String(baseline.manifest.formatVersion)],
          ].map(([name, value]) => h.div(h.span(name), h.strong(value))),
        ),
        h.div.class("gi-pair").children(column(baseline, true), column(candidate, false)),
        h.details.children(
          h.summary("Canonical JSON"),
          h.strong("Baseline"),
          h.pre(baseline.canonical),
          candidate && [h.strong("Candidate"), h.pre(candidate.canonical)],
        ),
      )
  },
})

const CaseName = Schema.Literals(Object.keys(cases) as Case[])
const Bench = Html.component({
  name: "RolloutBench",
  props: Schema.Struct({}),
  model: Schema.Struct({ choice: CaseName, repaired: Schema.Boolean, last: CaseName }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ choice: "reuse", repaired: false, last: "reuse" }),
  update: ({ model }, command) => {
    const choice = command === "toggle" ? model.choice : Schema.decodeUnknownSync(CaseName)(command)
    const repaired = command === "toggle" && !model.repaired
    const last =
      model.repaired || model.choice === "reuse" || model.choice === "fresh" ? model.choice : model.last
    return { choice, repaired, last }
  },
  view(h: UI, { choice, repaired, last }): View.Content<string> {
    const result = assemble(choice, repaired)
    const current = result.manifest ?? assemble(last, true).manifest
    if (!current) throw new Error("Missing accepted rollout")
    const edit = choice === "reuse" || choice === "fresh" ? undefined : edits[choice]
    return h.section
      .class("gi-lab")
      .attrs({ "data-explorable": "rollout", "aria-label": "Test a Rollout placement" })
      .children(
        h.h3("Test a Rollout placement"),
        controls(h, cases, choice, "Rollout construction"),
        h.div.class("gi-operation").children(
          h.div
            .class("gi-diff")
            .children(
              edit
                ? [
                    h.code.attr("data-change", "remove").children("− ", edit[0]),
                    h.code.attr("data-change", "add").children("+ ", edit[1]),
                  ]
                : h.code(
                    choice === "reuse" ? "const second = first" : "const second = gate(RecordSignoff)",
                  ),
            ),
          h.button
            .attrs({ type: "button", "data-command": "toggle" })
            .disabled(!edit)
            .on("click", "toggle")
            .children(repaired ? "Inject fault" : "Apply fix"),
        ),
        h.div
          .class("gi-verdict")
          .attrs({ role: "status", "data-failed": result.issue ? "true" : "false" })
          .children(
            h.strong(result.issue ?? "Accepted"),
            h.span(
              result.detail ??
                (current.accepts.includes("Approve")
                  ? "Both regions listen to the same bare Approve command."
                  : "Security and Platform each have their own Approve address."),
            ),
          ),
        h.div.class("gi-topology").children(
          h.strong(result.manifest ? "Assembled tree" : "Last accepted tree"),
          h.code(current.name + " · " + current.states[0]!.kind),
          h.div.class("gi-pair").children(
            current.mounts.map((m) => {
              const owner = current.states.find((s) => s.id === m.owner)!
              const region = owner.path.split(".")[0]!
              return h.div
                .class("gi-branch")
                .children(
                  h.div
                    .class("gi-paths")
                    .children(
                      current.states
                        .filter((s) => s.path === region || s.path.startsWith(region + "."))
                        .map((s) => h.code(s.path)),
                    ),
                  h.span("Mount ID"),
                  h.code(identifier(h, m.id)),
                )
            }),
          ),
          h.span("Accepted events"),
          h.div.class("gi-events").children(current.accepts.map((addr) => h.code(addr))),
        ),
      )
  },
})

export const inspector: Explorable = {
  _tag: "Explorable",
  title: "Compare Deployment builds",
  outcome:
    "A fresh root preserves the canonical manifest. Rule order changes the trace digest. An escalated release changes the topology and declares which senders it can read.",
  render: (h, key) => Inspector(h, { key, props: {} }),
}
export const bench: Explorable = {
  _tag: "Explorable",
  title: "Test a Rollout placement",
  outcome:
    "Reusing one gate and calling the factory twice both work. Repair each of five collisions and compare the resulting paths, mount IDs and accepted addresses.",
  render: (h, key) => Bench(h, { key, props: {} }),
}
