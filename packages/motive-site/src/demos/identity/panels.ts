import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { baselineTree, compare, presets, type Preset } from "./model.js"
import { assemble, faults, type Fault } from "./collisions.js"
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

// Wrap at path separators and call arguments without changing copied text.
const identifier = (h: UI, value: string) =>
  value
    .split(/(?<=[:/]|%2f)(?=[A-Za-z])|(?<=\()(?=["A-Za-z])/u)
    .flatMap((part, i) => (i ? [h.wbr, part] : [part]))

// Keep canonical key order and give each array item its own line. Inserting a
// state should not mark every subsequent state as changed.
const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown))
function jsonView(h: UI, value: string, other: string, change: "remove" | "add") {
  const fields: Record<string, unknown> = JSON.parse(value)
  const peer: Record<string, unknown> = JSON.parse(other)
  const entries = Object.entries(fields)
  const field = (item: unknown, changed: boolean) => {
    const text = JSON.stringify(item, null, 2).replaceAll("\n", "\n    ")
    return h.span.attr("data-change", changed ? change : undefined).children(identifier(h, text))
  }
  return h.pre.children(
    "{\n",
    entries.flatMap(([key, item], i) => {
      const previous = peer[key]
      const prefix = '  "' + key + '": '
      const end = i === entries.length - 1 ? "\n" : ",\n"
      if (key === "lineage" && isRecord(item) && isRecord(previous)) {
        const parts = Object.entries(item)
        return [
          prefix,
          "{\n",
          ...parts.flatMap(([name, value], j) => {
            return [
              '    "' + name + '": ',
              field(value, JSON.stringify(value) !== JSON.stringify(previous[name])),
              j === parts.length - 1 ? "\n" : ",\n",
            ]
          }),
          "  }",
          end,
        ]
      }
      if (Array.isArray(item) && item.length && Array.isArray(previous)) {
        const known = new Set(previous.map((x) => JSON.stringify(x)))
        return [
          prefix,
          "[\n",
          ...item.flatMap((x, j) => {
            return ["    ", field(x, !known.has(JSON.stringify(x))), j === item.length - 1 ? "\n" : ",\n"]
          }),
          "  ]",
          end,
        ]
      }
      return [prefix, field(item, JSON.stringify(item) !== JSON.stringify(previous)), end]
    }),
    "}",
  )
}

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
    const same = (value: boolean) => (value ? "Yes" : "No")
    const label = (build: typeof baseline) => {
      const { release, build: id } = build.manifest.lineage
      return "v" + release + " · " + id
    }
    const column = (build: typeof baseline, before: boolean) => {
      const other = before ? candidate : baseline
      const { manifest } = build
      const change = (value: string, changed: boolean) =>
        h.code
          .attr("data-change", changed ? (before ? "remove" : "add") : undefined)
          .children(changed && (before ? "− " : "+ "), identifier(h, value))
      const compatible = before ? result.reverse : result.forward
      return h.div.class("gi-build").children(
        h.strong(before ? "Baseline build" : "Candidate build"),
        change(label(build), label(build) !== label(other)),
        change("ruleDigest · " + build.digest, build.digest !== other.digest),
        h.div
          .class("gi-lineage")
          .attr(
            "data-change",
            result.forward === result.reverse ? undefined : compatible ? "add" : "remove",
          )
          .children(
            h.strong("Declared lineage compatibility"),
            h.div(
              before ? "Reads Candidate messages: " : "Reads Baseline messages: ",
              h.b(same(compatible)),
            ),
          ),
        h.span("State IDs"),
        h.div
          .class("gi-ids")
          .children(
            manifest.states.map((s) => change(s.id, !other.manifest.states.some((o) => o.id === s.id))),
          ),
        h.span("Mount IDs"),
        h.div
          .class("gi-mounts")
          .children(
            manifest.mounts.map((m) => change(m.id, !other.manifest.mounts.some((o) => o.id === m.id))),
          ),
        h.span("Accepted events"),
        h.div
          .class("gi-events")
          .children(manifest.accepts.map((addr) => change(addr, !other.manifest.accepts.includes(addr)))),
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
            h.strong(result.sameManifest ? "Canonical manifests match" : "Canonical manifests differ"),
            h.span(
              !result.sameManifest
                ? "Cluster would refuse direct activation with CheckpointIncompatible (ManifestMismatch)."
                : !result.sameDigest
                  ? "The rule order changed. Use the original digest to interpret old traces."
                  : "The classes are new. The saved state paths and work IDs still match.",
            ),
          ),
        h.div.class("gi-facts").children(
          [
            ["Same JS root", same(result.sameRoot)],
            ["Same manifest", same(result.sameManifest)],
            ["Same ruleDigest", same(result.sameDigest)],
          ].map(([name, value]) => h.div(h.span(name), h.strong(value))),
        ),
        h.div.class("gi-pair").children(column(baseline, true), column(candidate, false)),
        h.details.children(
          h.summary("Canonical JSON"),
          h.div
            .class("gi-pair")
            .children(
              h.div(h.strong("Baseline"), jsonView(h, baseline.canonical, candidate.canonical, "remove")),
              h.div(h.strong("Candidate"), jsonView(h, candidate.canonical, baseline.canonical, "add")),
            ),
        ),
      )
  },
})

const CaseName = Schema.Literals(Object.keys(faults) as Fault[])
const cases = Object.fromEntries(Object.entries(faults).map(([key, value]) => [key, value.label]))
const Bench = Html.component({
  name: "RolloutBench",
  props: Schema.Struct({}),
  model: Schema.Struct({ choice: CaseName, repaired: Schema.Boolean }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ choice: "sibling", repaired: false }),
  update: ({ model }, command) =>
    command === "toggle"
      ? { choice: model.choice, repaired: !model.repaired }
      : { choice: Schema.decodeUnknownSync(CaseName)(command), repaired: false },
  view(h: UI, { choice, repaired }): View.Content<string> {
    const result = assemble(choice, repaired)
    const current = result.manifest ?? baselineTree
    const edit = faults[choice]
    const conflict = result.issue ? choice : undefined
    const locus = (value: string, fault?: Fault) =>
      h.code.attr("data-conflict", fault === conflict ? conflict : undefined).children(identifier(h, value))
    const row = (fixed: boolean) => {
      const active = repaired === fixed
      return h.div
        .attrs({
          "data-change": fixed ? "add" : "remove",
          "aria-current": active ? "true" : "false",
        })
        .children(
          h.strong(fixed ? "+ Fixed" : "− Broken"),
          h.code(identifier(h, fixed ? edit.fixed : edit.broken)),
          active && h.b("Active"),
        )
    }
    return h.section
      .class("gi-lab")
      .attrs({ "data-explorable": "rollout", "aria-label": "Test a Rollout placement" })
      .children(
        h.h3("Test a Rollout placement"),
        controls(h, cases, choice, "Rollout construction"),
        h.div.class("gi-operation").children(
          h.div.class("gi-diff").children(row(false), row(true)),
          h.button
            .attrs({ type: "button", "data-command": "toggle", "data-action": repaired ? "inject" : "fix" })
            .on("click", "toggle")
            .children(repaired ? "Inject fault" : "Apply fix"),
        ),
        h.div
          .class("gi-verdict")
          .attrs({ role: "status", "data-failed": result.issue ? "true" : "false" })
          .children(
            h.strong(
              result.issue ? result.issue.split(/(?=[A-Z])/u).flatMap((word) => [h.wbr, word]) : "Accepted",
            ),
            h.span(result.issue ? edit.reason : edit.accepted),
          ),
        h.div.class("gi-topology").children(
          h.strong(result.manifest ? "Assembled tree" : "Baseline tree"),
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
                        .map((s) =>
                          locus(
                            s.path,
                            s.path === region
                              ? "sibling"
                              : s.path === "Security.Pending"
                                ? "mount"
                                : undefined,
                          ),
                        ),
                    ),
                  h.span("Activity"),
                  locus(m.definition, "activity"),
                  h.span("Mount ID"),
                  h.code(identifier(h, m.id)),
                )
            }),
          ),
          h.span("Accepted events"),
          h.div
            .class("gi-events")
            .children(
              current.accepts.map((addr) => locus(addr, addr === "Platform/Approve" ? "event" : undefined)),
            ),
          h.span(conflict === "shadow" ? "Gate rule hidden by the host" : "Platform gate rule"),
          locus("Platform/Approve → Platform.Approved", "shadow"),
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
    "Repair each placement collision and compare the resulting paths, mount IDs and accepted addresses.",
  render: (h, key) => Bench(h, { key, props: {} }),
}
