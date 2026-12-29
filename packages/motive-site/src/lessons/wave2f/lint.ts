import { renderLint } from "../../demos/LintExplorable.js"
import { rules, severity } from "../../demos/lint/presets.js"
import { defineLesson } from "../authoring.js"

function styleRow(code: keyof typeof rules, check: string) {
  return [
    code,
    "`" + rules[code] + "`",
    check,
    severity(code, "recommended"),
    severity(code, "application"),
    severity(code, "migration"),
  ]
}

export const lint = defineLesson({
  id: "lint/overview",
  title: "Chart Style & Linting",
  pageLayout: "hub",
  examplePrefix: "lint",
  deck: "Keep state machine files readable with @radiantops/motive-lint and Oxlint presets, while keeping safe source autofixes separate from export renames and durable tag migrations.",
  summary:
    "Enforce root-first state machine layout and naming with CS1-CS6, compare Oxlint presets, run optional listener and rule advisories, and control motive-lint --fix authority flags.",
  keywords: [
    "Oxlint",
    "motive-lint",
    "recommended",
    "application",
    "migration",
    "sourceFixAuthority",
    "migrationFixAuthority",
    "analyzeChart",
    "fixChartStyle",
  ],
  symbols: [
    "analyzeChartSource",
    "analyzeChartStyleSource",
    "analyzeChartStyleIntents",
    "checkChartStyle",
    "fixChartStyle",
    "sourceFixAuthority",
    "migrationFixAuthority",
    "recommended",
    "application",
    "migration",
    "analyzeChart",
    "Statechart.make",
    ...Object.values(rules),
  ],
  diagnostics: [
    "CS1",
    "CS2",
    "CS3",
    "CS4",
    "CS5",
    "CS6",
    "ListenerMustHaveSource",
    "ShadowedHandler",
    "UnconditionalSelfLoop",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "style-rules",
      heading: "Why chart style rules exist",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript already checks your state reads, event payloads, and transition targets, and `Statechart.make` checks the whole graph when you assemble the state machine. `@radiantops/motive-lint` checks the conventions that help a teammate read a 200-line state machine top to bottom and refactor it safely months later.",
        },
        {
          _tag: "Paragraph",
          text: 'Because `States.make(() => [Draft, Pending, Paid])` is lazy, TypeScript lets you put child states above their parent, scatter event schemas at the bottom of the file, or name a class `Waiting` while its persisted tag is `"Pending"`. Once a state machine has a dozen states and production logs start printing `"Pending"`, every mismatch between source layout, class names, and string tags turns into mental translation.',
        },
        {
          _tag: "Table",
          headers: ["Code", "Oxlint rule", "What it checks", "recommended", "application", "migration"],
          rows: [
            styleRow(
              "CS1",
              "Events and schemas first, then citizens (`Rules.of`, activities, timers, resources, components, `Statechart.contract`), then states, then `Statechart.make`.",
            ),
            styleRow(
              "CS2",
              "Parents before children, in the exact order listed in each `States.make` tuple.",
            ),
            styleRow(
              "CS3",
              "`Component.make` uses a block arrow that declares its root state locally and returns it under the component's own binding name.",
            ),
            styleRow(
              "CS4",
              "State class name matches its literal string tag whenever that identifier is free. Branded states and lines after `// @ts-expect-error` are exempt.",
            ),
            styleRow("CS5", "State class names and tags omit trailing `Root` and `Region` suffixes."),
            styleRow(
              "CS6",
              "`static states`, `static rules`, and `static default` omit redundant `readonly`. Only rule autofixed inside Oxlint.",
            ),
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Branded states are exempt from `CS4`. When two branches share a tag like `"Waiting"`, the second type argument (`State.Atomic<LegalWaiting, Brand.Brand<"Legal">>()("Waiting")`) tells both TypeScript and the linter that the class name is meant to differ from the tag. The linter also recognizes `State`, `Component`, and other Motive identifiers as written, skipping state machines that import them under an alias.',
        },
      ],
    },
    {
      id: "analyzer-explorable",
      heading: "Inspect diagnostics and fix authority",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Switch Oxlint presets below to see which rules report on a failing `invoice.ts` file, then compare what `motive-lint --fix` rewrites under default `sourceFixAuthority`, with `--allow-api-changes`, with `--allow-identity-changes`, and with both (`migrationFixAuthority`). The preset changes which diagnostics Oxlint reports. The CLI always checks all six rules. The diagnostics, edits to both files, refusals, and tag migration manifest come from `@radiantops/motive-lint` 0.1.3.",
        },
        {
          _tag: "Explorable",
          render: renderLint,
          title: "Live motive-lint preset and fix-authority inspector",
          outcome:
            "On invoice.ts and its consumer billing.ts, default motive-lint --fix (sourceFixAuthority) removes redundant readonly from static states (CS6), renames private Waiting to Pending (CS4), renames private StampMaker to Stamp (CS3), and reorders events and states (CS1, CS2) while refusing exported DraftState, private PaidRegion, and exported InvoiceRoot. Adding --allow-api-changes renames exported DraftState to Draft across both files without changing durable tags. Adding --allow-identity-changes strips Region from private PaidRegion and emits a StateTag migration manifest. Both flags together (migrationFixAuthority) additionally rename InvoiceRoot to Invoice across both files and emit its StateTag migration entry while leaving stored checkpoints untouched.",
        },
      ],
    },
    {
      id: "oxlint-and-cli",
      heading: "Oxlint presets and the motive-lint CLI",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Install `@radiantops/motive-lint` as a dev dependency alongside `effect` (`~4.2.1`) and `oxlint`. The `recommended` preset turns on `CS3`, `CS4`, and `CS6` as errors for libraries and gradual adoption. `application` adds `CS1`, `CS2`, and `CS5` as errors for full app repos. `migration` enables all six as warnings while you bring an existing codebase into line.",
        },
        {
          _tag: "Code",
          language: "bash",
          code: `pnpm add -D @radiantops/motive-lint@0.1.3 effect@~4.2.1 oxlint
pnpm exec motive-lint src/charts`,
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "lint-config.ts",
          code: `import { application, type Config } from "@radiantops/motive-lint/config"

export const oxlintConfig: Config = {
  jsPlugins: application.jsPlugins,
  rules: {
    ...application.rules,
    "motive/no-unsourced-listeners": "warn",
    "motive/no-shadowed-handlers": "error",
  },
}`,
        },
        {
          _tag: "Paragraph",
          text: 'In `.oxlintrc.json`, add `"jsPlugins": ["@radiantops/motive-lint/oxlint"]` and copy the rule severities from `@radiantops/motive-lint/config`. Oxlint autofixes only `CS6`. Structural reorders and multi-file renames run through `motive-lint --fix`, which always applies all six style rules. Without path arguments, `motive-lint` scans TypeScript files in `src`, `test`, `tests`, `examples`, and `scripts` at the project root plus `src`, `test`, `tests`, and `examples` under `packages` and `apps`, skipping hidden directories, `node_modules`, `dist`, and symbolic links unless you name a file explicitly.',
        },
        {
          _tag: "Table",
          headers: ["Exit code", "Meaning"],
          rows: [
            ["`0`", "Every file parsed and no active rule reported a finding."],
            ["`1`", "At least one rule reported a finding, a fix was refused, or a file failed to parse."],
            [
              "`2`",
              "No source files were found, or `--allow-api-changes` / `--allow-identity-changes` was passed without `--fix`.",
            ],
          ],
        },
      ],
    },
    {
      id: "fix-authority",
      heading: "Safe autofixes vs. API and identity changes",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Running `motive-lint --fix` without extra flags uses `sourceFixAuthority`. It restructures source only where doing so cannot break an external import or change a persisted state tag. Reordering declarations, stripping redundant `readonly`, folding a private component, or renaming a private class `Waiting` whose tag is already `"Pending"` are all safe here. If any file in the run fails to parse, or if the rewritten output would not parse, `fixChartStyle` discards every edit and leaves all files untouched.',
        },
        {
          _tag: "Paragraph",
          text: "Public exports and durable string tags are separate decisions, so they have separate flags.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`--allow-api-changes`",
              detail:
                "Lets `--fix` rename exported state classes and component bindings, rewriting imports across every file read in that run (both the paths you passed and discovered workspace files). Pass any extra consumer directories on the command line so their imports update in the same pass, and run your typecheck afterwards.",
            },
            {
              lead: "`--allow-identity-changes`",
              detail:
                "Lets `--fix` rewrite literal state tags (for example stripping `Root` or `Region` from a tag) and prints an `identity migration:` manifest line for each change. This flag alone still refuses to rename exported symbols.",
            },
            {
              lead: "Both flags together (`migrationFixAuthority`)",
              detail:
                'Required when a single repair changes both an exported binding and its durable tag, such as renaming `export class InvoiceRoot` tagged `"InvoiceRoot"` to `Invoice`.',
            },
          ],
        },
        {
          _tag: "Code",
          language: "bash",
          code: `# Safe source-only cleanup (preserves exports and persisted tags)
pnpm exec motive-lint --fix src/charts/invoice.ts

# Rename exported classes and update consumers in the same run
pnpm exec motive-lint --fix --allow-api-changes src/charts/invoice.ts e2e/billing.ts

# Authorize both export renames and durable tag rewrites (prints identity migration lines)
pnpm exec motive-lint --fix --allow-api-changes --allow-identity-changes src/charts/invoice.ts`,
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Codemods never migrate stored checkpoints",
          text: 'Rewriting `"InvoiceRoot"` to `"Invoice"` in source updates only future code. Any live instance already stored in SQLite, PostgreSQL, or IndexedDB still carries `"InvoiceRoot"` in its checkpoint. Keep the previous release decoder and deploy a `Migration.make` upgrade before retiring the old tag. See [Migrations](/docs/versioning-and-migrations/migrations).',
        },
      ],
    },
    {
      id: "advisories",
      heading: "Optional checks for listeners and rules",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A private listener is valid in Motive because an internal `.raise()` or a mounted Activity can fire it without exposing a public command. Still, forgetting to add an event to `accepts` is an easy mistake. Three optional checks catch common footguns like that. All three stay off in every preset and never autofix.",
        },
        {
          _tag: "Table",
          headers: ["CLI flag", "Oxlint rule", "Diagnostic", "What it catches"],
          rows: [
            [
              "`--unsourced-listeners`",
              "`motive/no-unsourced-listeners`",
              "`ListenerMustHaveSource`",
              "A listener with no accepted command, internal `.raise()`, or mounted Activity `sends`. Outward `.emit()` does not count.",
            ],
            [
              "`--shadowed-handlers`",
              "`motive/no-shadowed-handlers`",
              "`ShadowedHandler`",
              "A trigger already handled unconditionally by an earlier rule on the same state.",
            ],
            [
              "`--unconditional-self-loops`",
              "`motive/no-unconditional-self-loops`",
              "`UnconditionalSelfLoop`",
              "An unguarded `always` rule targeting its own state.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because the CLI, Oxlint, and `analyzeChartSource` inspect one file at a time without executing it, they conservatively skip `ListenerMustHaveSource` whenever imported states, component placements, or extensions hide the full tree or event sources. When your state machine spans multiple files, import `analyzeChart` from `@radiantops/motive-lint/graph` in a test to inspect the assembled graph directly without running any guards or producers.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "lint-advisories.ts",
          code: `import { Rules, State, Statechart } from "@radiantops/motive"
import { analyzeChart } from "@radiantops/motive-lint/graph"
import { Schema } from "effect"

const Pay = Schema.TaggedStruct("Pay", {})
const rules = Rules.of<typeof Pending>()

class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [on(Pay)])
}

const invoice = Statechart.make(Pending)

export const findings = analyzeChart(invoice, {
  unsourcedListeners: true,
  shadowedHandlers: true,
  unconditionalSelfLoops: true,
})`,
        },
      ],
    },
    {
      id: "programmatic-api",
      heading: "Programmatic analysis and custom codemods",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When you want to run lint checks inside a repo check script or inspect the tag migration manifest as structured data, use the Node entry points from `@radiantops/motive-lint`. `analyzeChartStyleSource` returns `CS1` through `CS6` diagnostics with UTF-16 offsets. `analyzeChartStyleIntents` adds the planned renames, component folds, and reorders. `analyzeChartSource` adds optional advisories, and `fixChartStyle` returns rewritten file strings alongside `refusals`, `apiChanges`, and `identityChanges`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "lint-fix-script.ts",
          code: `import {
  analyzeChartStyleSource,
  fixChartStyle,
  migrationFixAuthority,
  sourceFixAuthority,
} from "@radiantops/motive-lint"

export function planStyleFixes(files: ReadonlyMap<string, string>) {
  const initial = analyzeChartStyleSource("invoice.ts", files.get("invoice.ts") ?? "")
  const safeRun = fixChartStyle(files, [], sourceFixAuthority)
  const migrationRun = fixChartStyle(files, [], migrationFixAuthority)

  return {
    initialDiagnostics: initial,
    safeChangedFiles: safeRun.changed,
    safeRefusals: safeRun.refusals,
    apiChanges: migrationRun.apiChanges,
    tagManifest: migrationRun.identityChanges,
  }
}`,
        },
      ],
    },
  ],
})
