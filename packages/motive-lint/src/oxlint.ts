import type { ChartAdvisories } from "./advisories.js"
import { analyzeChartSource, analyzeChartStyleSource, type ChartDiagnostic } from "./style.js"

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

// Oxlint creates the active visitors before walking the program. Collect their
// options here so the first Program visitor can do one parse for all of them.
interface Analysis {
  readonly filename: string
  readonly text: string
  options: ChartAdvisories | undefined
  diagnostics: ReadonlyArray<ChartDiagnostic> | undefined
}
let last: Analysis | undefined

function register(filename: string, text: string, advisory?: keyof ChartAdvisories) {
  if (last?.filename !== filename || last.text !== text) {
    if (!typedSource.test(filename) || declarationSource.test(filename) || !chartShaped.test(text)) return
    last = { filename, text, options: undefined, diagnostics: undefined }
  }
  if (advisory && !last.options?.[advisory]) {
    last.options = { ...last.options, [advisory]: true }
    last.diagnostics = undefined
  }
  return last
}

const ruleFor = (
  rule: ChartDiagnostic["rule"],
  description: string,
  advisory?: keyof ChartAdvisories,
): Rule => ({
  meta: {
    type: "problem",
    docs: { description },
    ...(rule === "CS6" ? { fixable: "code" } : {}),
  },
  create(context) {
    const file = register(context.filename, context.sourceCode.text, advisory)
    return {
      Program() {
        if (!file) return
        file.diagnostics ??= file.options
          ? analyzeChartSource(file.filename, file.text, file.options)
          : analyzeChartStyleSource(file.filename, file.text)
        for (const diagnostic of file.diagnostics) {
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
    "no-unsourced-listeners": ruleFor(
      "ListenerMustHaveSource",
      "Identify private event listeners with no sender",
      "unsourcedListeners",
    ),
    "no-shadowed-handlers": ruleFor(
      "ShadowedHandler",
      "Identify handlers hidden by an earlier unconditional rule",
      "shadowedHandlers",
    ),
    "no-unconditional-self-loops": ruleFor(
      "UnconditionalSelfLoop",
      "Guard eventless transitions back to the same state",
      "unconditionalSelfLoops",
    ),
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
