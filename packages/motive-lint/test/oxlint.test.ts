import { expect, it, vi } from "vitest"
import plugin from "../src/oxlint.js"
import * as Style from "../src/style.js"

type Rules = typeof plugin.rules
type RuleName = keyof Rules
type Context = Parameters<Rules[RuleName]["create"]>[0]
type Report = Parameters<Context["report"]>[0]

const run = (key: RuleName, text: string, filename = "chart.ts"): Report[] => {
  const reports: Report[] = []
  plugin.rules[key]
    .create({
      filename,
      sourceCode: { text },
      report: (report) => reports.push(report),
    })
    .Program()
  return reports
}

const leaf = 'class Leaf extends State.Atomic<Leaf>()("Leaf") {}'
const parent =
  'class App extends State.Compound<App>()("App") { static states = States.make(() => [Leaf]) }'
const late = 'export const Toggle = Schema.TaggedStruct("Toggle", {})'
const combined = ["// 🚀", leaf, parent, late].join("\r\n")

it("registers nine independently selectable Motive rules", () => {
  expect(plugin.meta).toEqual({ name: "motive" })
  expect(Object.keys(plugin.rules).sort()).toEqual([
    "chart-group-order",
    "component-definition-form",
    "no-redundant-readonly-statics",
    "no-root-region-suffix",
    "no-shadowed-handlers",
    "no-unconditional-self-loops",
    "no-unsourced-listeners",
    "state-class-tag-identity",
    "state-topology-order",
  ])
})

const reports: ReadonlyArray<readonly [RuleName, string, string]> = [
  ["chart-group-order", combined, late],
  ["state-topology-order", combined, leaf],
  [
    "component-definition-form",
    "const Widget = Component.make(builder)",
    "const Widget = Component.make(builder)",
  ],
  [
    "state-class-tag-identity",
    '/* é🔥 */ class Opened extends State.Atomic<Opened>()("Open") {}',
    "Opened",
  ],
  ["no-root-region-suffix", 'class PlayRoot extends Player.as<PlayRoot>()("PlayRoot") {}', "PlayRoot"],
]

for (const [rule, text, blame] of reports) {
  it(`reports the exact range for ${rule} without granting a local fix`, () => {
    const start = text.indexOf(blame)
    const found = run(rule, text)
    expect(found).toHaveLength(1)
    expect(found[0]?.node.range).toEqual([start, start + blame.length])
    expect(found[0]?.message.length).toBeGreaterThan(0)
    expect(found[0]).not.toHaveProperty("fix")
    expect(plugin.rules[rule].meta).not.toHaveProperty("fixable")
  })
}

it("shares a parse between visitors, then invalidates it when the same filename changes", () => {
  const spy = vi.spyOn(Style, "analyzeChartStyleSource")
  const advisories = vi.spyOn(Style, "analyzeChartSource")
  try {
    const path = "cached.mts"
    const groups = run("chart-group-order", combined, path)
    const topology = run("state-topology-order", combined, path)
    expect(groups).toHaveLength(1)
    expect(topology).toHaveLength(1)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(run("chart-group-order", [late, parent, leaf].join("\n"), path)).toEqual([])
    expect(spy).toHaveBeenCalledTimes(2)
    expect(advisories).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
    advisories.mockRestore()
  }
})

it("shares one parse with the selected advisories even when style rules register first", () => {
  const source =
    'class Idle extends State.Atomic<Idle>()("Idle") { static readonly rules = rules(this, ({ always }) => [always(Idle)]) }'
  const filename = "mixed.ts"
  const reports: Report[] = []
  const context = { filename, sourceCode: { text: source }, report: (d: Report) => reports.push(d) }
  const style = vi.spyOn(Style, "analyzeChartStyleSource")
  const analyze = vi.spyOn(Style, "analyzeChartSource")
  try {
    const visitors = [
      plugin.rules["no-redundant-readonly-statics"].create(context),
      plugin.rules["no-unconditional-self-loops"].create(context),
      plugin.rules["no-shadowed-handlers"].create(context),
    ]
    for (const visitor of visitors) visitor.Program()
    expect(style).not.toHaveBeenCalled()
    expect(analyze).toHaveBeenCalledExactlyOnceWith(filename, source, {
      unconditionalSelfLoops: true,
      shadowedHandlers: true,
    })
    expect(reports).toHaveLength(2)
    expect(run("no-unconditional-self-loops", source, filename)).toHaveLength(1)
    expect(analyze).toHaveBeenCalledTimes(1)
  } finally {
    analyze.mockRestore()
    style.mockRestore()
  }
})

it("keeps late events visible with topology disabled and vice versa", () => {
  expect(run("chart-group-order", [parent, leaf, late].join("\n"))).toHaveLength(1)
  expect(run("state-topology-order", [parent, leaf, late].join("\n"))).toEqual([])
  expect(run("state-topology-order", [leaf, parent].join("\n"))).toHaveLength(1)
  expect(run("chart-group-order", [leaf, parent].join("\n"))).toEqual([])
})

it("grants removeRange only for the redundant modifier and trailing spaces or tabs", () => {
  const key = "no-redundant-readonly-statics"
  const text = `// 🚀é\r\nclass Recall extends State.DeepHistory()("Recall") {
  static /* readonly 🔥 */ readonly \t default = HistoryDefault.make(this, () => Ready)
}`
  const start = text.indexOf("readonly \t ")
  const range = [start, start + "readonly \t ".length]
  const found = run(key, text, "history.cts")
  expect(plugin.rules[key].meta.fixable).toBe("code")
  expect(found).toHaveLength(1)
  expect(found[0]?.node.range).toEqual(range)
  const removeRange = vi.fn<(range: readonly [number, number]) => string>(
    ([a, b]) => text.slice(0, a) + text.slice(b),
  )
  const fixed = found[0]?.fix?.({ removeRange })
  expect(removeRange).toHaveBeenCalledExactlyOnceWith(range)
  expect(fixed).toBe(text.replace("readonly \t default", "default"))
  expect(run(key, text.replace("readonly \t default", "default"), "history.cts")).toEqual([])
})

it("does not parse untyped, declaration or unrelated files", () => {
  const spy = vi.spyOn(Style, "analyzeChartStyleSource")
  try {
    for (const file of [
      "chart.js",
      "chart.jsx",
      "chart.d.ts",
      "chart.d.cts",
      "chart.d.mts",
      "chart.json",
    ]) {
      expect(run("chart-group-order", combined, file)).toEqual([])
    }
    expect(run("chart-group-order", "const plain = 42", "module.ts")).toEqual([])
    expect(spy).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
  }
})

it("admits chart markers even in files with no state declarations", () => {
  const spy = vi.spyOn(Style, "analyzeChartStyleSource")
  try {
    const markers = [
      "const h = Statechart.contract({})",
      "const run = Rules.of<typeof App>()",
      "class Chart { static rules = run(this, () => []) }",
      "const panel = Component.make(builder)",
      "const chart = Statechart.make(App)",
      "class Legal extends Review.as<Legal>()('Legal') {}",
      "const history = HistoryDefault.make(Last, () => Idle)",
    ]
    for (const source of markers) run("chart-group-order", source, "prefilter.tsx")
    expect(spy).toHaveBeenCalledTimes(markers.length)
  } finally {
    spy.mockRestore()
  }
})
