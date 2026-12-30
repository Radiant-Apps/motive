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
  served: Schema.optionalKey(Schema.String),
  mount: Schema.optionalKey(Schema.String),
  denied: Schema.optionalKey(Schema.Boolean),
  detail: Schema.optionalKey(Schema.String),
  failed: Schema.optionalKey(Schema.Boolean),
})
type Report = typeof Report.Type
const Issues = Schema.Array(Schema.Struct({ path: Schema.String, detail: Schema.String }))
const Model = Schema.Struct({ options: Options, report: Schema.NullOr(Report), busy: Schema.Boolean })
const Message = Schema.Union([Schema.String, Report])
type UI = SiteView<typeof Message.Type>
class Run extends Command.Service<Run>()("@radiantops/motive-site/ProviderClosure", {
  args: { options: Options },
  success: Report,
  mode: "switch",
}) {}

function placementRows(
  make: string,
  requirements: string,
  register: string,
  start: string,
): Report["rows"] {
  return [
    ["Statechart.make()", make],
    ["chart.resourceRequirements", requirements],
    ["register()", register],
    ["client.start()", start],
  ]
}
const pending = placementRows("…", "…", "…", "…")

function execute(options: typeof Options.Type): Effect.Effect<Report> {
  return Effect.gen(function* () {
    if ("placement" in options) {
      const lab = assemble(options)
      if (!lab.run) {
        const issues = yield* Schema.decodeUnknownEffect(Issues)(lab.context)
        return {
          rows: placementRows("Failed", "Unavailable", "Not run", "Not run"),
          detail: issues
            .map(
              ({ path, detail }) =>
                path +
                (lab.assembly === "AmbiguousResourceProvider" ? " · candidates" : "") +
                ": " +
                detail,
            )
            .join(", "),
          outcome: lab.assembly,
        }
      }
      const run = yield* lab.run
      const summary = lab.requirements.map(({ path, reason }) => path + " (" + reason + ")")
      const rows = placementRows(
        lab.assembly,
        summary.length ? summary.length + " open" : "[] · Closed",
        "Succeeded",
        run.start === "ResourceRequirementsNotClosed" ? "Failed" : run.start,
      )
      if ("error" in run && run.error) return { rows, detail: summary.join(", "), outcome: run.start }
      return {
        rows,
        ...(lab.route ? { detail: lab.route } : {}),
        served: run.served,
        outcome: "Done (served by " + run.served + ")",
      }
    }
    const { calls, mount, outcome } = yield* claim(options)
    return {
      rows: [
        ["Called", calls.length ? "Yes" : "No"],
        ...calls.flatMap(
          ({ consumerRoot, claimant, key, permits, decision }) =>
            [
              ["consumerRoot", consumerRoot],
              ["claimant", claimant],
              [
                "Claim",
                "key " + JSON.stringify(key) + ", " + permits + (permits === 1 ? " permit" : " permits"),
              ],
              ["Policy returned", String(decision)],
            ] as const,
        ),
        ...(calls.length === 0 ? [["Policy returned", "Omitted → deny"] as const] : []),
      ] as const,
      mount,
      denied: !calls[0]?.decision,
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
function route(h: UI, text: string) {
  return text
    .split(" → ")
    .flatMap((part, i) => (i ? [" ", h.span.class("pc-arrow").children("→"), " ", part] : [part]))
}
function tree(
  h: UI,
  { placement, local, ancestor }: Placement,
  report: Report | null,
): View.Content<typeof Message.Type> {
  const branch = (name: string, ...sites: (View.Content<typeof Message.Type> | false)[]) =>
    h.div.class("pc-node").children(h.strong(name), sites)
  const provider = (name: string) =>
    report?.served === name
      ? h.code
          .class("pc-winner")
          .children("✓ " + name, h.span(placement === "Explicit binding" ? "Bound" : "Selected"))
      : h.code(name)
  const standby = (site?: string) =>
    h.div
      .class("pc-node", "pc-inactive")
      .children(h.strong("Standby"), site && h.code(site), h.span("Inactive"))
  const issue =
    report?.outcome === "AmbiguousResourceProvider"
      ? "Ambiguous"
      : report?.outcome === "ResourceRequirementsNotClosed"
        ? "Unresolved"
        : report?.outcome === "BoundProviderMustBeActive"
          ? "Invalid binding"
          : undefined
  const prompt = h.code
    .class("pc-consumer")
    .attr("data-issue", issue)
    .children("CompletePrompt", issue && h.span(issue))
  const primary = provider("Primary")
  const fallback = provider("Fallback")
  const root = (...nodes: ReturnType<typeof branch>[]) =>
    h.div
      .class("pc-tree")
      .attrs({ role: "group", "aria-label": "Topology" })
      .children(nodes[0], nodes.length > 1 && h.div.class("pc-branches").children(nodes.slice(1)))
  switch (placement) {
    case "Same state":
      return root(branch("PromptWorker", local && primary, prompt))
    case "Ancestor":
      return root(branch("Service · Compound", primary), branch("Working", prompt))
    case "Parallel peer":
      return root(branch("Workspace · Parallel"), branch("Runtime", primary), branch("Execution", prompt))
    case "Explicit binding":
      return root(
        branch("Host · Compound", primary, fallback),
        branch("Working", h.code.children(h.span.children(route(h, "Relay → PromptWorker"))), prompt),
        standby("Backup"),
      )
    default:
      return root(
        branch(
          "Service · Compound",
          (placement !== "Exclusive sibling" || ancestor) && primary,
          placement === "Two providers" && fallback,
        ),
        branch("Working", prompt),
        standby(placement === "Two providers" ? undefined : "Fallback"),
      )
  }
}
function gates(h: UI, report: Report, mount: string): View.Content<typeof Message.Type> {
  const open = mount === "Pool.Open"
  return h.div.class("pc-gates").children(
    h.div
      .class("pc-gate")
      .children(
        h.h4(h.span("Gate 1"), h.code("Pools.authorize")),
        h.dl.children(report.rows.map(([label, value]) => field(h, label, value))),
      ),
    h.div
      .class("pc-gate")
      .attr("data-skipped", report.denied ? "true" : undefined)
      .children(
        h.h4(h.span("Gate 2"), "Provider mount"),
        report.denied
          ? h.span("Not reached (denied at Gate 1)")
          : h.dl
              .attr("data-open", String(open))
              .children(field(h, "Mount state", mount), field(h, "Result", open ? "Open" : "Closed")),
      ),
  )
}
function field(h: UI, label: string, value: string): View.Content<typeof Message.Type> {
  return h.div
    .class("pc-field")
    .attr("data-field", label)
    .attr("data-result", value)
    .children(
      h.dt(label === "consumerRoot" || label === "claimant" ? h.code(label) : label),
      h.dd(h.code(value)),
    )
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
  placement: "Which provider serves CompletePrompt?",
  claim: "Which check stops the claim?",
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
        const stopped = "placement" in options && report && !report.served
        const tone =
          stopped || report?.failed || report?.outcome.startsWith("Resource")
            ? "error"
            : busy
              ? "pending"
              : "ok"
        const controls = h.div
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
                      "Ancestor provider",
                      ["Sibling only", "Also provide Primary on Service"],
                      options.ancestor ? "Also provide Primary on Service" : "Sibling only",
                    ),
                ]
              : [
                  select(h, "Claimant", claimants, options.claimant),
                  select(h, "Pool root state", pools, options.pool),
                  select(h, "Access policy", policies, options.policy),
                ],
          )
        return h.section
          .class("pc-lab")
          .attrs({
            "data-explorable": "provider-" + id,
            "aria-label": title,
            "aria-busy": busy ? "true" : "false",
          })
          .children(
            h.h3(title),
            "placement" in options
              ? [
                  h.div
                    .class("pc-placement")
                    .children(
                      controls,
                      h.div
                        .class("pc-diagram")
                        .children(
                          tree(h, options, report),
                          report?.detail && h.code.class("pc-detail").children(route(h, report.detail)),
                        ),
                    ),
                  h.dl
                    .class("pc-read")
                    .children((report?.rows ?? pending).map(([label, value]) => field(h, label, value))),
                ]
              : [
                  controls,
                  h.div.class("pc-read").children(report?.mount && gates(h, report, report.mount)),
                ],
            h.div
              .class("pc-outcome")
              .attrs({ "data-tone": tone, role: "status" })
              .children(
                h.span(stopped ? "CompletePrompt · Not run" : "CompletePrompt"),
                h.strong(report?.outcome ?? "Running…"),
              ),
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
  "Only a guaranteed provider can close the requirement. Bind a slot to choose between two guaranteed providers.",
)
export const claimLab = panel(
  "claim",
  { claimant: "Sandbox", pool: "Draining", policy: "Allow Job, deny Sandbox" },
  "When a cross-root request arrives, Motive runs `Pools.authorize` *before* checking whether the provider mount is currently open.",
)
