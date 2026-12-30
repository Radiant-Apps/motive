import { Cause, Effect, Schema } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  assemble,
  claim,
  claimants,
  pools,
  policies,
  placements,
  targets,
  Placement,
  ClaimOptions,
} from "./engine.js"
import { styles } from "./styles.js"

const Options = Schema.Union([Placement, ClaimOptions])
const Report = Schema.Struct({
  rows: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  outcome: Schema.String,
  details: Schema.optionalKey(Schema.String),
  invalid: Schema.optionalKey(Schema.Boolean),
  failed: Schema.optionalKey(Schema.Boolean),
})
type Report = typeof Report.Type
const Model = Schema.Struct({ options: Options, report: Schema.NullOr(Report), busy: Schema.Boolean })
const Message = Schema.Union([Schema.String, Report])
type UI = SiteView<typeof Message.Type>
class Run extends Command.Service<Run>()("@radiantops/motive-site/ProviderClosure", {
  args: { options: Options },
  success: Report,
  mode: "switch",
}) {}

function execute(options: typeof Options.Type): Effect.Effect<Report> {
  return Effect.gen(function* () {
    if ("placement" in options) {
      const lab = assemble(options)
      if (!lab.run)
        return {
          rows: [["context", JSON.stringify(lab.context, null, 2)]] as const,
          outcome: lab.assembly,
          invalid: true,
        }
      const run = yield* lab.run
      const assembly: Report["rows"] = [
        ["Statechart.make", lab.assembly],
        ["chart.resourceRequirements", JSON.stringify(lab.requirements, null, 2)],
        ...(lab.route ? [[".using(slot) → .bind()", lab.route] as const] : []),
        ["register", "Succeeded"],
      ]
      if ("error" in run && run.error) {
        const { chartName, instanceId, requirements } = run.error
        return {
          rows: assembly,
          outcome: run.start,
          details: JSON.stringify({ chartName, instanceId, requirements }, null, 2),
        }
      }
      return {
        rows: [...assembly, ["client.start()", run.start]] as const,
        outcome: "Done (served by " + run.served + ")",
      }
    }
    const { calls, mount, outcome } = yield* claim(options)
    return {
      rows: [
        ["Provider mount", mount],
        ["Pools.authorize · Called", calls.length ? "Yes" : "No"],
        ...calls.flatMap(
          ({ consumerRoot, claimant, key, permits, decision }) =>
            [
              ["consumerRoot", consumerRoot],
              ["claimant", claimant],
              ["key", JSON.stringify(key)],
              ["permits", String(permits)],
              ["Policy returned", String(decision)],
            ] as const,
        ),
        ...(calls.length === 0 ? [["Policy returned", "Omitted → deny"] as const] : []),
      ] as const,
      outcome,
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.succeed({ rows: [], outcome: String(Cause.squash(cause)), failed: true }),
    ),
  )
}
function select(
  h: UI,
  label: string,
  choices: readonly string[],
  selected: string,
): View.Content<typeof Message.Type> {
  return h.div
    .class("pc-select")
    .attrs({ role: "group", "aria-label": label })
    .children(
      h.strong(label),
      h.div.children(
        choices.map((value) =>
          h.button
            .key(value)
            .attrs({
              type: "button",
              "aria-pressed": value === selected ? "true" : "false",
              "data-command": value,
            })
            .on("click", value)
            .children(value),
        ),
      ),
    )
}
function tree(h: UI, { placement, local, ancestor }: Placement): View.Content<typeof Message.Type> {
  const branch = (name: string, ...sites: string[]) =>
    h.div.class("pc-node").children(
      h.strong(name),
      sites.map((site) =>
        h.code(site === "provide(ExclusiveSibling)" ? ["provide(", h.wbr, "ExclusiveSibling)"] : site),
      ),
    )
  const prompt = "CompletePrompt"
  const primary = "provide(Primary)"
  const fallback = "provide(Fallback)"
  const root = (...nodes: ReturnType<typeof branch>[]) =>
    h.div
      .class("pc-tree")
      .attrs({ role: "group", "aria-label": "Topology" })
      .children(nodes[0], h.div.class("pc-branches").children(nodes.slice(1)))
  switch (placement) {
    case "Same state":
      return root(branch("PromptWorker", ...(local ? [primary] : []), prompt))
    case "Parallel peer":
      return root(branch("Workspace · Parallel"), branch("Runtime", primary), branch("Execution", prompt))
    case "Explicit binding":
      return root(
        branch("Host · Compound", primary, fallback),
        branch("Working", "Relay → PromptWorker", prompt),
        branch("Standby", "provide(ExclusiveSibling)"),
      )
    default:
      return root(
        branch(
          "Service · Compound",
          ...(placement === "Two providers"
            ? [primary, fallback]
            : placement === "Ancestor" || ancestor
              ? [primary]
              : []),
        ),
        branch("Working", prompt),
        branch("Standby", ...(placement === "Exclusive sibling" ? [fallback] : [])),
      )
  }
}
function field(h: UI, label: string, value: string): View.Content<typeof Message.Type> {
  return h.div
    .class("pc-field")
    .attr("data-field", label)
    .children(h.dt(label), h.dd(h.code(value)))
}
function choose(options: typeof Options.Type, message: string) {
  if ("placement" in options) {
    const placement = placements.find((x) => x === message) ?? options.placement
    const target = targets.find((x) => x === message) ?? options.target
    return {
      ...options,
      placement,
      target,
      local: message === "No provider" ? false : message === "provide(Primary)" ? true : options.local,
      ancestor:
        message === "Also provide Primary on Service"
          ? true
          : message === "Sibling only"
            ? false
            : options.ancestor,
    }
  }
  return {
    claimant: claimants.find((x) => x === message) ?? options.claimant,
    pool: pools.find((x) => x === message) ?? options.pool,
    policy: policies.find((x) => x === message) ?? options.policy,
  }
}

const titles = {
  placement: "Provider Placement & Closure Workbench",
  claim: "Cross-Root Claimant & Unauthorized vs. Closed Gate",
}
function panel(id: keyof typeof titles, initial: typeof Options.Type, outcome: string): Explorable {
  const title = titles[id]
  const Panel = Component.provide(
    Html.component({
      name: "ProviderClosure-" + id,
      props: Schema.Struct({}),
      model: Model,
      message: Message,
      restore: false,
    }).make({
      init: ($) =>
        $.set({ options: initial, report: null, busy: true }).run(Run.make({ options: initial })),
      head: () => (id === "placement" ? [HtmlHead.style(styles)] : []),
      update($, message) {
        if (typeof message !== "string") return { ...$.model, report: message, busy: false }
        const options = choose($.model.options, message)
        return $.set({ options, report: null, busy: true }).run(Run.make({ options }))
      },
      view(h: UI, { options, report, busy }: typeof Model.Type): View.Content<typeof Message.Type> {
        const invalid = report?.invalid
        const tone =
          invalid || report?.failed || report?.outcome.startsWith("Resource")
            ? "error"
            : busy
              ? "pending"
              : "ok"
        return h.section
          .class("pc-lab")
          .attrs({
            "data-explorable": "provider-" + id,
            "aria-label": title,
            "aria-busy": busy ? "true" : "false",
          })
          .children(
            h.h3(title),
            h.div
              .class("pc-controls")
              .children(
                "placement" in options
                  ? [
                      select(h, "Placement", placements, options.placement),
                      options.placement === "Explicit binding" &&
                        select(h, "Bind target", targets, options.target),
                      options.placement === "Same state" &&
                        select(
                          h,
                          "PromptWorker",
                          ["provide(Primary)", "No provider"],
                          options.local ? "provide(Primary)" : "No provider",
                        ),
                      options.placement === "Exclusive sibling" &&
                        select(
                          h,
                          "Standby",
                          ["Sibling only", "Also provide Primary on Service"],
                          options.ancestor ? "Also provide Primary on Service" : "Sibling only",
                        ),
                    ]
                  : [
                      select(h, "Claimant", claimants, options.claimant),
                      select(h, "Pool root state", pools, options.pool),
                      select(h, "Access policy", policies, options.policy),
                    ],
              ),
            h.div
              .class("pc-read")
              .attr("role", "status")
              .children(
                "placement" in options && tree(h, options),
                h.dl.children(report?.rows.map(([label, value]) => field(h, label, value))),
              ),
            h.div.class("pc-action").children(
              h.button
                .attrs({ type: "button", "data-command": "run" })
                .disabled(!!invalid)
                .on("click", "run")
                .children(id === "placement" ? "Try client.start() on Memory Engine" : "Run claim"),
              h.div
                .attrs({ "data-tone": tone, role: "status" })
                .children(
                  h.span(
                    invalid ? "Statechart.make" : report?.details ? "client.start()" : "CompletePrompt",
                  ),
                  h.strong(report?.outcome ?? "Running…"),
                ),
            ),
            report?.details && h.details.children(h.summary("requirements"), h.code(report.details)),
          )
      },
    }),
    Run.toLayer(({ options }) => execute(options)),
  )
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

export const placementLab = panel(
  "placement",
  { placement: "Ancestor", target: "Primary", local: true, ancestor: false },
  "Motive checks which providers are guaranteed active whenever an Activity or child state machine needs one, fails assembly if two guaranteed providers compete, lets open requirements bubble up until a parent or cross-root slot closes them, and blocks starting a root until every requirement has a route.",
)
export const claimLab = panel(
  "claim",
  { claimant: "Sandbox", pool: "Draining", policy: "Allow Job, deny Sandbox" },
  "When a cross-root request arrives, Motive runs `Pools.authorize` *before* checking whether the provider mount is currently open.",
)
