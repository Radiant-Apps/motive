import { Simulator } from "@radiantops/motive"
import { application, migration, recommended } from "@radiantops/motive-lint/config"
import { Effect, Option, Result } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import { Permit, Revision, chart as revision } from "./charts/authority.js"
import { chart } from "./charts/style.js"
import { simulation } from "./lab.js"
import { sources } from "./sources.js"

const presets = { recommended, application, migration }
const rules = {
  CS1: ["motive/chart-group-order", "Declare `Pay` before the component and rules."],
  CS2: ["motive/state-topology-order", "Move `Paid` after `Pending` to match the child tuple."],
  CS3: ["motive/component-definition-form", "Name the component after its returned local root, `Stamp`."],
  CS4: ["motive/state-class-tag-identity", "Match the `Pending` class and its literal tag."],
  CS5: ["motive/no-root-region-suffix", "Drop the structural suffix from `InvoiceRoot`."],
  CS6: ["motive/no-redundant-readonly-statics", "Remove `readonly` from `static states`."],
} as const
type Code = keyof typeof rules
export const codes = Object.keys(rules) as Code[]

// The eager lesson cannot load the editor compiler or the native CLI parser.
// Only these six independent edits are available. The test compares all 64
// combinations against the Playground AST analyzer and the package analyzer.
export function specimen(faults: readonly Code[]) {
  let source: string = sources.style
  if (faults.includes("CS1"))
    source = source.replace(/(const Pay = .*\n)([\s\S]*?)(export class Invoice)/u, "$2$1$3")
  if (faults.includes("CS2"))
    source = source.replace(/(class Pending [\s\S]*?\n\}\n)(class Paid .*\n)/u, "$2$1")
  if (faults.includes("CS3")) source = source.replace("const Stamp =", "const Marker =")
  if (faults.includes("CS4")) source = source.replace('"Pending"', '"Waiting"')
  if (faults.includes("CS5")) source = source.replaceAll("Invoice", "InvoiceRoot")
  if (faults.includes("CS6")) source = source.replace("static states", "static readonly states")
  return source
}

export function inspectInvoice(source: string) {
  const lines = source.split("\n")
  const line = (token: string) => lines.findIndex((s) => s.includes(token))
  const findings = {
    CS1: line("const Pay") > line("Rules.of") ? line("const Pay") : -1,
    CS2: line("class Paid") < line("class Pending") ? line("class Paid") : -1,
    CS3: line("const Marker = Component.make"),
    CS4: line('Pending>()("Waiting")'),
    CS5: line("class InvoiceRoot "),
    CS6: line("static readonly states"),
  }
  return codes.flatMap((code) => {
    const index = findings[code]
    return index < 0 ? [] : [{ code, line: index + 1, source: lines[index]!.trim() }]
  })
}
const style = experiment(
  () => ({
    run: Effect.runSync(Simulator.make(chart)),
    faults: codes,
    preset: "application" as keyof typeof presets,
  }),
  ({ run, faults, preset }) => {
    const findings = inspectInvoice(specimen(faults))
    const policy = presets[preset].rules
    return evidence(
      run,
      [
        ...Object.keys(presets).map((key) => ({
          ...action(key, key, "preset"),
          active: key === preset,
          group: "Presets",
        })),
        ...codes.map((code) => ({
          ...action(code, (faults.includes(code) ? "Repair " : "Break ") + code, "preset"),
          group: "Rule repairs",
        })),
        { ...action("clean", "Apply clean source", "preset", faults.length > 0), group: "Rule repairs" },
        {
          ...action(
            "pay",
            "Pay invoice",
            "send",
            faults.length === 0 && run.snapshot.configuration.includes("Pending"),
          ),
          group: "Chart event",
        },
      ],
      [
        readout("Preset", preset),
        readout("Diagnostics", findings.length),
        ...findings.map(({ code, line, source }) =>
          readout(code + " · " + (policy[rules[code][0]] ?? "off"), "L" + line + " · " + source),
        ),
      ],
    )
  },
  (state, id) => {
    if (id === "pay") return { ...state, run: Result.getOrThrow(state.run.send({ _tag: "Pay" })) }
    if (id === "clean") return { ...state, faults: [] }
    const code = codes.find((c) => c === id)
    if (!code) return { ...state, preset: id as keyof typeof presets }
    return {
      ...state,
      faults: state.faults.includes(code)
        ? state.faults.filter((c) => c !== code)
        : [...state.faults, code],
    }
  },
)

const access = simulation(
  Simulator.make(revision),
  () => [
    action("source", "Source only"),
    action("api", "Allow API changes"),
    action("identity", "Allow identity changes"),
    action("both", "Allow both"),
  ],
  (run, id) =>
    run.send(
      Permit.make({ api: id === "api" || id === "both", identity: id === "identity" || id === "both" }),
    ),
  (run) => {
    const { api, identity } = Option.getOrThrow(run.snapshot.at(Revision))
    return [
      readout("Exported binding", api ? "change" : "preserve"),
      readout("Durable tag", identity ? "change" : "preserve"),
      readout(
        "Command",
        "motive-lint --fix" +
          (api ? " --allow-api-changes" : "") +
          (identity ? " --allow-identity-changes" : ""),
      ),
      readout("Stored checkpoints changed", 0),
    ]
  },
)

export const lint = defineLesson({
  id: "lint/overview",
  title: "Chart Style & Linting",
  examplePrefix: "lint",
  deck: "Enforce chart structure with motive-lint and Oxlint presets, while keeping automated source fixes separate from durable tag migrations.",
  summary:
    "Toggle and repair all six CS1–CS6 chart-style rules, compare Oxlint presets, and inspect motive-lint --fix authority flags.",
  keywords: ["Oxlint", "motive-lint", "recommended", "application", "migration", "CLI"],
  symbols: [
    "sourceFixAuthority",
    "migrationFixAuthority",
    "fixChartStyle",
    "Statechart.make",
    "analyzeChart",
    "analyzeChartSource",
    ...codes.map((c) => rules[c][0]),
  ],
  diagnostics: [...codes, "ListenerMustHaveSource", "ShadowedHandler", "UnconditionalSelfLoop"],
  beats: [
    {
      ...demonstration(chart, style),
      title: "Repair CS1–CS6 findings on InvoiceChart",
      source: sources.style,
      focus: ["static states", "const Stamp"],
      body: "Switch between `recommended`, `application`, and `migration` presets and toggle individual `CS1`–`CS6` fixes. Click `Apply clean source` and `Pay invoice` to run the cleaned chart.",
      note: "`Diagnostics` counts all remaining rule violations; check each row's severity to see how the active preset reports it.",
    },
    {
      ...demonstration(revision, access),
      title: "Control whether --fix may edit exports or durable tags",
      source: sources.authority,
      focus: ["on(Permit)", "Statechart.make(Revision"],
      body: "Toggle `Allow API changes` and `Allow identity changes` to inspect the exact `motive-lint --fix` flags. Renaming an exported symbol can preserve durable tags, whereas changing string tags requires an explicit migration plan.",
    },
  ],
  proseSections: [
    {
      id: "rules",
      heading: "CS1–CS6 rules and Oxlint presets",
      blocks: [
        {
          _tag: "Table",
          headers: ["Code", "Oxlint rule", "Repair", "Recommended", "Application", "Migration"],
          rows: codes.map((c) => {
            const [name, repair] = rules[c]
            return [
              c,
              name,
              repair,
              ...[recommended, application, migration].map((p) => p.rules[name] ?? "off"),
            ]
          }),
        },
        {
          _tag: "Paragraph",
          text: "Declare events and schemas first, followed by Activities/timers/resources, state classes in root-first preorder, and chart assembly. Inside `Component.make`, declare the subtree locally and return the root by name. Use the `migration` preset to report warnings while adopting conventions incrementally.",
        },
      ],
    },
    {
      id: "advisories",
      heading: "Optional checks for listeners and transitions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Statechart.make` validates the machine before returning it. A private listener is legal even if nothing sends its event. If you expected a sender, enable `--unsourced-listeners` to catch that omission.",
        },
        {
          _tag: "Table",
          headers: ["CLI flag", "Oxlint rule", "When it reports"],
          rows: [
            [
              "`--unsourced-listeners`",
              "`motive/no-unsourced-listeners`",
              "No accepted command, internal raise or mounted Activity send supplies the event.",
            ],
            [
              "`--shadowed-handlers`",
              "`motive/no-shadowed-handlers`",
              "An earlier rule on the same state always handles this trigger.",
            ],
            [
              "`--unconditional-self-loops`",
              "`motive/no-unconditional-self-loops`",
              "An unguarded `always` rule targets its own state.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Oxlint and the CLI read one source file at a time. They skip conclusions that depend on imported or dynamic declarations. For a complete machine, use `analyzeChart` in a test. This example reports `ListenerMustHaveSource` for `Pay`. If customers should be able to pay, add `{ accepts: [Pay] }` to `Statechart.make`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "advisories.ts",
          code: `import { Rules, State, Statechart } from "@radiantops/motive"
import { analyzeChart } from "@radiantops/motive-lint/graph"
import { Schema } from "effect"

const Pay = Schema.TaggedStruct("Pay", {})
const rules = Rules.of<typeof Pending>()
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [on(Pay)])
}
const invoice = Statechart.make(Pending)
export const advisories = analyzeChart(invoice, { unsourcedListeners: true })`,
        },
      ],
    },
    {
      id: "authority",
      heading: "Automated fix authority vs. checkpoint migrations",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Plain `motive-lint` reports findings without editing files. `motive-lint --fix` (`sourceFixAuthority`) preserves exported names and durable string tags. Opt into `--allow-api-changes` for exported renames or `--allow-identity-changes` for durable literal edits (both together equal `migrationFixAuthority`).",
        },
        {
          _tag: "Table",
          headers: ["Check", "Scope"],
          rows: [
            ["`CS1`–`CS6`", "Consistent chart declaration order and naming."],
            ["TypeScript", "Event payloads, state schemas, queries, and handler types."],
            ["`Statechart.make`", "Automatically checks the graph and required outcomes at construction."],
            ["Migration", "Decoding persisted checkpoints and migrating live instances to a new release."],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Source codemods never rewrite committed database checkpoints. Before renaming a persisted state tag in production, keep the prior decoder and deploy a `Migration.make` upgrade.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Apply clean source`, then `Pay invoice`.",
      expected: "`Diagnostics` is `0` and `Paid` is active.",
      check: (s) => valueOf(s, "Diagnostics") === "0" && s.activePaths.includes("Paid"),
    },
    {
      beatId: "beat-2",
      prompt: "Click `Allow API changes` so exports may rename while durable tags stay fixed.",
      expected: "`Exported binding` is `change` and `Durable tag` stays `preserve`.",
      check: (s) => valueOf(s, "Exported binding") === "change" && valueOf(s, "Durable tag") === "preserve",
    },
  ],
})
