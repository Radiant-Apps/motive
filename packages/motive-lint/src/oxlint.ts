import { analyzeChartStyleSource, type ChartStyleDiagnostic, type ChartStyleRule } from "./style.js"

// Keep the runtime plugin independent of Oxlint's development-only type declarations.
interface RuleContext {
  readonly filename: string
  readonly sourceCode: { readonly text: string }
  readonly report: (diagnostic: {
    readonly node: { readonly range: [number, number] }
    readonly message: string
    readonly fix?: (fixer: {
      readonly removeRange: (range: readonly [number, number]) => unknown
    }) => unknown
  }) => void
}

interface Rule {
  readonly meta: {
    readonly type: "problem"
    readonly docs: { readonly description: string }
    readonly fixable?: "code"
  }
  readonly create: (context: RuleContext) => { readonly Program: () => void }
}

const chartShaped =
  /\b(?:Component\s*\.\s*make|Statechart\s*\.\s*(?:make|contract)|Rules\s*\.\s*(?:of|extension)|HistoryDefault\s*\.\s*make|static\s+(?:readonly\s+)?(?:rules|states))\b|\bextends\s+State\s*\.|\.\s*as\s*</
const typedSource = /\.(?:c|m)?tsx?$/
const declarationSource = /\.d\.(?:c|m)?ts$/

// The visitors share one parse per file. Keep only the latest file to avoid unbounded growth.
let last:
  | {
      readonly filename: string
      readonly text: string
      readonly diagnostics: ReadonlyArray<ChartStyleDiagnostic>
    }
  | undefined

const diagnosticsFor = (filename: string, text: string): ReadonlyArray<ChartStyleDiagnostic> => {
  if (!typedSource.test(filename) || declarationSource.test(filename) || !chartShaped.test(text)) return []
  if (last?.filename === filename && last.text === text) return last.diagnostics
  const diagnostics = analyzeChartStyleSource(filename, text)
  last = { filename, text, diagnostics }
  return diagnostics
}

const ruleFor = (rule: ChartStyleRule, description: string): Rule => ({
  meta: {
    type: "problem",
    docs: { description },
    ...(rule === "CS6" ? { fixable: "code" } : {}),
  },
  create(context) {
    return {
      Program() {
        for (const diagnostic of diagnosticsFor(context.filename, context.sourceCode.text)) {
          if (diagnostic.rule !== rule) continue
          const range: [number, number] = [diagnostic.start, diagnostic.end]
          const report = { node: { range }, message: diagnostic.message }
          if (rule === "CS6" && diagnostic.fixable) {
            context.report({ ...report, fix: (fixer) => fixer.removeRange(range) })
          } else {
            context.report(report)
          }
        }
      },
    }
  },
})

export default {
  meta: { name: "motive" },
  rules: {
    "chart-group-order": ruleFor(
      "CS1",
      "Keep the alphabet first, followed by each chart's citizens, states and assembly",
    ),
    "state-topology-order": ruleFor("CS2", "Declare state classes in root-first topology preorder"),
    "component-definition-form": ruleFor(
      "CS3",
      "Return a local namesake root from a Component.make block arrow",
    ),
    "state-class-tag-identity": ruleFor("CS4", "Name a state class after its tag where that name is free"),
    "no-root-region-suffix": ruleFor("CS5", "Omit Root and Region suffixes from state names and tags"),
    "no-redundant-readonly-statics": ruleFor("CS6", "Omit redundant readonly on state declaration statics"),
  },
}
