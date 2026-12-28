import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  analyzeChartStyleIntents,
  analyzeChartStyleSource,
  ChartStyleDiagnostic,
  ChartStyleRule,
  checkChartStyle,
  discoverSourceFiles,
  type ChartStyleAnalysis,
} from "../src/index.js"

const analyze = (text: string) => analyzeChartStyleIntents("chart.ts", text)
const issues = (text: string) =>
  analyzeChartStyleSource("chart.ts", text).map(({ rule, declaration, fixable }) => [
    rule,
    declaration,
    fixable,
  ])
const orderOf = (analysis: ChartStyleAnalysis) =>
  analysis.intents.reorders.map(({ order }) =>
    order.map((group) => group.map((node) => analysis.sourceText.slice(node.start, node.end)).join("\n")),
  )
const state = (name: string, tag = name) => `class ${name} extends State.Atomic<${name}>()("${tag}") {}`
const parent = (name: string, children: string) =>
  `class ${name} extends State.Compound<${name}>()("${name}") { static states = States.make(() => [${children}]) }`
const app = parent("App", "Leaf")
const leaf = state("Leaf")
const rules = "const rules = Rules.of<typeof App>()"
const event = 'export const Ping = Schema.TaggedStruct("Ping", {})'
const make = "export const chart = Statechart.make(App)"

describe("group order and topology", () => {
  it("reports a late event at its own export under CS1 alone", () => {
    const source = [app, leaf, event].join("\n")
    const result = analyze(source)
    expect(result.diagnostics).toEqual([
      {
        path: "chart.ts",
        line: 3,
        column: 1,
        start: source.indexOf(event),
        end: source.length,
        rule: "CS1",
        declaration: "Ping",
        fixable: true,
        message: expect.stringContaining("required order: Ping, App, Leaf"),
      },
    ])
    expect(orderOf(result)).toEqual([[event, app, leaf]])
    expect(Schema.is(ChartStyleDiagnostic)(result.diagnostics[0])).toBe(true)
    expect(Schema.is(ChartStyleRule)("CS7")).toBe(false)
  })

  it("keeps CS1 and CS2 independent and emits one unified rewrite with a neutral slot", () => {
    const source = [rules, leaf, "type Marker = number", app, event, make].join("\n")
    const result = analyze(source)
    expect(issues(source)).toEqual([
      ["CS2", "Leaf", true],
      ["CS1", "Ping", true],
    ])
    expect(result.diagnostics.map((d) => source.slice(d.start, d.end))).toEqual([leaf, event])
    expect(orderOf(result)).toEqual([[event, rules, app, leaf, make]])
    expect(result.intents.reorders[0]?.slots).toHaveLength(6)
    expect(result.intents.reorders[0]?.feasible).toBe(true)
    expect(result.intents.reorders[0]?.slots[2]?.[0]).toBe(result.program.body[2])
    expect(result.sourceFile).toBe(result.program)
    expect(result.sourceText).toBe(source)
  })

  it("orders parents, descendants and siblings by the first mount in each lazy tuple", () => {
    const tree = [
      parent("Machine", "Left, Right"),
      parent("Left", "Shared"),
      parent("Right", "Shared"),
      state("Shared"),
    ]
    const result = analyze(tree.join("\n"))
    expect(result.diagnostics).toMatchObject([{ rule: "CS2", declaration: "Right", fixable: true }])
    expect(orderOf(result)).toEqual([[tree[0], tree[1], tree[3], tree[2]]])
    expect(
      issues([parent("Machine", "First, Second"), state("Second"), state("First")].join("\n")),
    ).toEqual([["CS2", "Second", true]])
  })

  it("reports interleaved trees as a group issue even with both preorders intact", () => {
    const other = state("Other")
    const source = [app, other, leaf, make].join("\n")
    const result = analyze(source)
    expect(issues(source)).toEqual([["CS1", "Other", true]])
    expect(orderOf(result)).toEqual([[app, leaf, make, other]])
  })

  it("blames an early assembly even when a different chart interrupts its state tree", () => {
    const second = [
      "const other = Rules.of<typeof Peer>()",
      state("Peer"),
      "const next = Statechart.make(Peer)",
    ]
    const result = analyze([rules, app, make, ...second, leaf].join("\n"))
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ rule: "CS1", declaration: "chart", fixable: true }),
    )
    expect(result.diagnostics.every((d) => d.rule === "CS1" && d.declaration !== "next")).toBe(true)
    expect(orderOf(result)).toEqual([[rules, app, leaf, make, ...second]])
  })

  it("binds an unused Rules.of type query to its own tree instead of the first tree", () => {
    const first = [state("First"), "const first = Statechart.make(First)"]
    const ordered = [...first, rules, app, leaf, make]
    expect(issues(ordered.join("\n"))).toEqual([])
    const source = [...first, app, leaf, make, rules].join("\n")
    expect(issues(source)).toEqual([["CS1", "rules", true]])
    expect(orderOf(analyze(source))).toEqual([ordered])
  })

  it("recognizes the same rule binding inside a component with a contextual namespace", () => {
    const inner = `const Pane = Component.make(({ namespace }) => {
      const alphabet = namespace(Schema.TaggedStruct("Refresh", {}))
      ${state("Helper")}
      class Pane extends State.Atomic<Pane>()("Pane") {
        static rules = run(this, ({ on }) => [on(alphabet.Refresh)])
      }
      const run = Rules.of<typeof Pane>()
      return Pane
    })`
    const result = analyze(inner)
    expect(result.diagnostics).toMatchObject([{ rule: "CS1", declaration: "run", fixable: true }])
    expect(orderOf(result)[0]).toEqual([
      expect.stringContaining("const alphabet = namespace("),
      state("Helper"),
      "const run = Rules.of<typeof Pane>()",
      expect.stringContaining("class Pane"),
    ])
  })

  for (const citizen of [
    'const Work = Activity.make("Work", { success: Schema.Void })',
    'const Work = Timer.relative("Deadline")',
    'const Work = Timer.absolute("Deadline")',
    'const Work = Retry.make("Plan")',
    'const Work = Resource.make("Lease", {})',
    'const Work = Port.make("Gateway", {})',
    'const Work = Rules.extension("Named", () => ({ edges: [], exports: {} }))',
    "const Work = Query.of(true)",
    'const Work = Statechart.contract({ name: "App" })',
  ]) {
    it(`places ${citizen} before its state tree`, () => {
      expect(issues([event, citizen, rules, app, leaf, make].join("\n"))).toEqual([])
      expect(issues([event, rules, app, leaf, make, citizen].join("\n"))).toEqual([["CS1", "Work", true]])
    })
  }

  for (const alphabet of [
    'class Signal extends Schema.TaggedClass<Signal, { readonly brand: unique symbol }>()("Signal", {}) {}',
    'class Signal extends Schema.TaggedError<Signal, { readonly brand: unique symbol }>()("Signal", {}) {}',
    'const Signal = Schema.TaggedStruct("Signal", {})',
    "const Signal = Schema.Struct({ id: Schema.String })",
    "const Signal = Schema.Union([Go, Stop])",
    'const Signal = Namespace.make("Signal", [Ping])',
  ]) {
    it(`places ${alphabet} before all citizens`, () => {
      expect(issues([alphabet, rules, app, leaf, make].join("\n"))).toEqual([])
      expect(issues([rules, alphabet, app, leaf, make].join("\n"))).toEqual([["CS1", "Signal", true]])
    })
  }

  it("orders forward contract closure after the named root and all descendants", () => {
    const handle = 'const Planner = Statechart.contract({ name: "Planner", output: Schema.Never })'
    const rule = "const plan = Rules.of<typeof Plan>()"
    const root = parent("Plan", "HandOff")
    const child = state("HandOff")
    const close = "const chart = Planner.make(Plan)"
    const next = state("Next")
    expect(issues([handle, rule, root, child, close, next].join("\n"))).toEqual([])
    const source = [handle, rule, root, close, child, next].join("\n")
    expect(issues(source)).toEqual([["CS1", "chart", true]])
    expect(orderOf(analyze(source))).toEqual([[handle, rule, root, child, close, next]])
  })

  it("treats a recursive group as one construction that must follow both complete trees", () => {
    const group = `const pair = Statechart.contract({recursive: {maximumDepth: 3}, members: {App, Peer}},
      (handles) => ({ App: handles.App.make(App), Peer: handles.Peer.make(Peer) }))`
    const peer = state("Peer")
    expect(issues([app, leaf, peer, group].join("\n"))).toEqual([])
    const source = [app, group, leaf, peer].join("\n")
    expect(issues(source)).toEqual([["CS1", "pair", true]])
    expect(orderOf(analyze(source))).toEqual([[app, leaf, peer, group]])
  })

  it("tracks member handles in a nested closure without classifying unrelated .make calls", () => {
    const source = `const group = Statechart.contract({ recursive, members }, (handles) => {
      const close = () => {
        ${app}
        const chart = handles.App.make(App)
        ${leaf}
        return chart
      }
      return { App: close() }
    })`
    expect(issues(source)).toEqual([["CS1", "chart", true]])
    expect(issues(source.replace("handles.App.make", "ordinary.make"))).toEqual([["CS1", "App", false]])
  })

  it("keeps a recursive contract open until its descendant rules are declared", () => {
    const handle = 'const Self = Statechart.contract({ name: "App", recursive: { maximumDepth: 3 } })'
    const child =
      'class Leaf extends State.Atomic<Leaf>()("Leaf") { static rules = rules(this, ({ on }) => [on(Ping)]) }'
    const close = "const chart = Self.make(App)"
    expect(issues([event, handle, rules, app, child, close].join("\n"))).toEqual([])
    expect(issues([event, handle, rules, app, close, child].join("\n"))).toEqual([["CS1", "chart", true]])
  })

  it("orders an activity batch and a direct state read before the tree", () => {
    const activity = 'const Work = Activity.make("Work", { success: Schema.Void })'
    const batch = 'const Jobs = Work.batch("Jobs")'
    const read = "const current = Query.gen(function* () { return yield* App })"
    expect(issues([activity, batch, read, app, leaf, make].join("\n"))).toEqual([])
    const unrelated = 'const rows = cursor.batch("Jobs", items)'
    expect(issues([app, leaf, make, unrelated].join("\n"))).toEqual([])
    for (const [entry, name] of [
      [batch, "Jobs"],
      [read, "current"],
    ] as const)
      expect(issues([activity, app, leaf, make, entry].join("\n"))).toEqual([["CS1", name, true]])
  })
})

describe("component boundaries and state names", () => {
  it("derives a complete safe fold with the original nodes for a local tree and its rules", () => {
    const component = "const Widget = Component.make(() => App)"
    const body = 'class Leaf extends State.Atomic<Leaf>()("Leaf") { static rules = rules(this, () => []) }'
    const source = [component, rules, app, body].join("\n")
    const result = analyze(source)
    expect(issues(source)).toEqual([["CS3", "Widget", true]])
    const fold = result.intents.folds[0]
    expect(fold?.component.call.type).toBe("CallExpression")
    expect(fold?.component.nameNode.name).toBe("Widget")
    expect(fold?.rootName).toBe("App")
    expect(fold?.members.map((member) => member.name)).toEqual(["App", "Leaf"])
    expect(fold?.citizens).toEqual([result.program.body[1]])
    expect(result.intents.reorders).toEqual([])
  })

  it("renames the outer binding to match a returned local class", () => {
    const source = `const Widget = Component.make(() => { ${state("Panel")}; return Panel })`
    const result = analyze(source)
    expect(issues(source)).toEqual([["CS3", "Widget", true]])
    expect(result.intents.bindingRenames).toMatchObject([
      { component: { name: "Widget" }, target: "Panel" },
    ])
    expect(issues(source.replace("const Widget", "const Panel"))).toEqual([])
  })

  for (const [value, reason] of [
    ["builder", "arrow function"],
    ["() => build()", "plain state identifier"],
    ["() => {}", "end with a return"],
    ["() => { return create() }", "return the root state by name"],
    ["() => { return }", "must return the root state"],
    ["() => { return External }", "not a state class declared"],
    ["() => External", "does not head a local state tree"],
    [`() => { ${app}; ${leaf}; return Leaf }`, "child of another local state"],
  ] as const) {
    it(`refuses an unsafe component body (${value})`, () => {
      const result = analyze(`const Widget = Component.make(${value})`)
      expect(result.diagnostics).toMatchObject([
        { rule: "CS3", fixable: false, message: expect.stringContaining(reason) },
      ])
      expect(result.intents.folds).toEqual([])
    })
  }

  it("refuses to move a member or a referenced citizen used outside the proposed component", () => {
    const source = ["const Widget = Component.make(() => App)", rules, app, leaf].join("\n")
    for (const escaping of [
      "export { Leaf }",
      "const copy = Leaf",
      "type External = typeof Leaf",
      "const external = rules",
    ]) {
      const result = analyze(`${source}\n${escaping}`)
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          rule: "CS3",
          fixable: false,
          message: expect.stringContaining("referenced outside the folded tree"),
        }),
      )
      expect(result.intents.folds).toEqual([])
    }
    const shadow = `${source}\nfunction unrelated(Leaf: string) { return { Leaf } }`
    expect(analyze(shadow).intents.folds).toHaveLength(1)
  })

  it("refuses parameter collisions, captured outer names and exported members", () => {
    const source = ["const Widget = Component.make(({ Leaf }) => App)", app, leaf].join("\n")
    expect(analyze(source).diagnostics).toMatchObject([
      { rule: "CS3", fixable: false, message: expect.stringContaining("collides") },
    ])
    const captured = `const Widget = Component.make(({ schema }) => Panel)
      class Panel extends State.Atomic<Panel>()("Panel", schema) {}`
    expect(analyze(captured).diagnostics).toMatchObject([
      { rule: "CS3", fixable: false, message: expect.stringContaining("capture") },
    ])
    const exposed = `const Widget = Component.make(() => Panel)\nexport ${state("Panel")}`
    expect(analyze(exposed).diagnostics).toMatchObject([
      { rule: "CS3", fixable: false, message: expect.stringContaining("exported") },
    ])
  })

  it("refuses a fold across a side effect or before an eagerly read child", () => {
    const component = "const Widget = Component.make(() => App)"
    const eager = app.replace(" }", "; static key = Leaf.name }")
    for (const [source, reason] of [
      [[component, "register()", app, leaf], "evaluation barrier"],
      [[component, leaf, eager], "eagerly reads 'Leaf'"],
    ] as const) {
      const result = analyze(source.join("\n"))
      expect(result.diagnostics).toMatchObject([
        { rule: "CS3", fixable: false, message: expect.stringContaining(reason) },
      ])
      expect(result.intents.folds).toEqual([])
    }
  })

  it("keeps dynamic state tags outside the naming rules", () => {
    expect(issues("class Local extends State.Atomic<Local>()(tag) {}")).toEqual([])
  })

  it("renames a class to its tag unless an event or outer binding owns that name", () => {
    const mismatch = state("Opened", "Open")
    const result = analyze(mismatch)
    expect(result.intents.renames).toMatchObject([
      { state: { name: "Opened", tag: "Open" }, target: "Open" },
    ])
    expect(result.diagnostics).toMatchObject([{ rule: "CS4", column: 7 }])
    const nested = `const Open = Schema.TaggedStruct("Open", {})
      function door() { ${mismatch}; return Opened }`
    const collision = analyze(nested)
    expect(collision.intents.renames).toEqual([])
    expect(collision.diagnostics).toEqual([])
  })

  it("accepts branded states and tags that cannot be class names", () => {
    const branded =
      'class LegalWaiting extends State.Atomic<LegalWaiting, Brand.Brand<"Legal">>()("Waiting") {}'
    expect(issues(branded)).toEqual([])
    expect(issues(state("MissingProbe", "missing-probe"))).toEqual([])
  })

  it("does not rename a state to a name or tag that another state has", () => {
    const shared = [state("First", "Open"), state("Second", "Open")].join("\n")
    expect(issues(shared)).toEqual([])
    const occupied = [state("Opened", "Open"), state("Open", "Closed")].join("\n")
    expect(analyze(occupied).intents.renames).toMatchObject([{ state: { name: "Open" }, target: "Closed" }])
  })

  it("strips repeated suffixes from classes and tags and refuses a bare suffix", () => {
    const result = analyze([state("BoardRootRegion"), state("PanelRegion"), state("Root")].join("\n"))
    expect(result.intents.renames.map((intent) => intent.target)).toEqual(["Board", "Panel"])
    expect(result.diagnostics).toMatchObject([
      { rule: "CS5", fixable: true },
      { rule: "CS5", fixable: true },
      { rule: "CS5", fixable: false },
    ])
  })

  it("exempts only immediately adjacent single-line negative witnesses from naming", () => {
    const bad = `export ${state("ThingRoot", "Elsewhere")}`
    expect(issues(`  // @ts-expect-error deliberate mismatch\r\n${bad}`)).toEqual([])
    for (const prefix of [
      "// @ts-expect-error\n\n",
      "/* @ts-expect-error */\n",
      "/** @ts-expect-error */\n",
      "// mention @ts-expect-error\n",
      "const flag = 1 // @ts-expect-error\n",
      "// @ts-expect-error\nconst flag = 1; ",
      "// @ts-expect-error-other\n",
    ]) {
      expect(issues(prefix + bad)).toEqual([
        ["CS4", "ThingRoot", true],
        ["CS5", "ThingRoot", true],
      ])
    }
    const protectedClass =
      '// @ts-expect-error\nclass ThingRoot extends State.Atomic<ThingRoot>()("Wrong") { static readonly rules = run() }'
    expect(issues(protectedClass)).toEqual([["CS6", "ThingRoot", true]])
  })
})

describe("exact source coordinates", () => {
  it("reports readonly on states, rules and defaults, excluding comments, decorators and line breaks", () => {
    const lines = [
      "// 🚀🔥é — outer comment",
      'const label = "🚀é"',
      'export class Café extends State.Compound<Café>()("Café") {',
      "  static /* readonly 🚀 */ readonly \t states = States.make(() => [Outside])",
      "  static /* é🔥 */ readonly\trules = rules(this, () => [])",
      '  @mark("readonly") static readonly/* readonly */ default = HistoryDefault.make(this, () => Outside)',
      "  static readonly",
      "    rules = separateInstanceField()",
      "  static readonly unrelated = true",
      "  readonly rules = 1",
      "}",
      "class Plain { static readonly states = [] }",
    ]
    for (const newline of ["\r\n", "\n"]) {
      const text = lines.join(newline)
      const result = analyze(text)
      expect(result.diagnostics).toHaveLength(3)
      const slices = ["readonly \t ", "readonly\t", "readonly"]
      const prefixes = ["  static /* readonly 🚀 */ ", "  static /* é🔥 */ ", '  @mark("readonly") static ']
      for (const [index, diagnostic] of result.diagnostics.entries()) {
        const line = index + 4
        const prefix = lines.slice(0, line - 1).join(newline) + newline
        const column = (prefixes[index]?.length ?? 0) + 1
        const start = prefix.length + column - 1
        expect(diagnostic).toMatchObject({
          path: "chart.ts",
          line,
          column,
          start,
          end: start + (slices[index]?.length ?? 0),
          rule: "CS6",
          declaration: "Café",
          fixable: true,
        })
        expect(text.slice(diagnostic.start, diagnostic.end)).toBe(slices[index])
      }
      expect(result.comments.map(({ start, end }) => text.slice(start, end))).toContain("/* readonly 🚀 */")
    }
  })

  it("preserves UTF-16 coordinates after multibyte code on the same line", () => {
    const prefix = 'const café = "🚀🔥é—"; export class '
    const source = `${prefix}Wrong extends State.Atomic<Wrong>()("Right") {}`
    expect(analyze(source).diagnostics).toMatchObject([
      {
        rule: "CS4",
        start: prefix.length,
        end: prefix.length + "Wrong".length,
        column: prefix.length + 1,
        line: 1,
      },
    ])
  })
})

describe("safe dependency ordering", () => {
  for (const [declaration, ref] of [
    ['import { Outside } from "./outside.js"', "Outside"],
    ['import * as Ext from "./outside.js"', "Ext.Outside"],
  ]) {
    it(`leaves ${ref} to the imported module`, () => {
      const root = parent("App", `${ref}, Leaf`)
      expect(issues([declaration, root, leaf, make].join("\n"))).toEqual([])
      const result = analyze([declaration, leaf, root, make].join("\n"))
      expect(result.diagnostics).toMatchObject([{ rule: "CS2", declaration: "Leaf", fixable: true }])
      expect(orderOf(result)).toEqual([[root, leaf, make]])
    })
  }

  it("respects shadowing of a namespace import inside a chart factory", () => {
    const source = `import * as Ext from "./external.js"
      function build(Ext: External) {
        ${leaf}
        ${parent("App", "Ext.Outside, Leaf")}
      }`
    expect(analyze(source).diagnostics).toMatchObject([
      { rule: "CS2", fixable: false, message: expect.stringContaining("dynamic children") },
    ])
  })

  it("keeps declarations and adjacent merged namespaces in one slot at every nesting level", () => {
    const root = parent("Container", "Container.A, Container.B")
    const first = `export ${state("A")}\nexport namespace A {}`
    const second = `export ${state("B")}\nexport namespace B {}`
    const namespace = `namespace Container {\n${second}\n${first}\n}`
    const result = analyze([root, namespace, event].join("\n"))
    expect(result.diagnostics).toMatchObject([
      { rule: "CS2", declaration: "B" },
      { rule: "CS1", declaration: "Ping" },
    ])
    expect(orderOf(result)).toEqual([
      [event, `${root}\n${namespace}`],
      [first, second],
    ])
    expect(result.intents.reorders[0]?.slots[0]).toHaveLength(2)
  })

  it("never crosses a side effect or unrelated namespace between members", () => {
    for (const barrier of ["register()", "namespace Unrelated {}", "const x = arbitrary()"]) {
      const result = analyze([app, barrier, leaf].join("\n"))
      expect(result.diagnostics).toMatchObject([
        { rule: "CS1", fixable: false, message: expect.stringContaining("split") },
      ])
      expect(result.intents.reorders).toEqual([])
    }
  })

  it("preserves both rule findings when an evaluation barrier prevents the reorder", () => {
    const source = [leaf, "register()", app, event].join("\n")
    const result = analyze(source)
    expect(issues(source)).toEqual([
      ["CS2", "Leaf", false],
      ["CS1", "App", false],
      ["CS1", "Ping", false],
    ])
    expect(result.intents.reorders.some((intent) => intent.feasible)).toBe(false)
  })

  it("keeps a Symbol helper ahead of its eager reader and allows a forced child-first order", () => {
    const helper = "const Key = Symbol()"
    const root = app.replace(" }", "; static key = Key }")
    expect(orderOf(analyze([leaf, helper, root].join("\n")))).toEqual([[helper, root, leaf]])
    expect(issues([leaf, app.replace(" }", "; static key = Leaf.name }")].join("\n"))).toEqual([])
    expect(issues([app, helper, leaf].join("\n"))).toEqual([])
  })

  it("places an inline child-chart occurrence after the complete source chart", () => {
    const site = 'const Kid = Statechart.make(App).as("Kid")'
    const host =
      'class Host extends State.Atomic<Host>()("Host") { static rules = run(this, ({spawn}) => [spawn(Kid)]) }'
    const result = analyze([app, site, leaf, host].join("\n"))
    expect(result.diagnostics).toMatchObject([{ rule: "CS1", fixable: true }])
    expect(orderOf(result)).toEqual([[app, leaf, site, host]])
  })

  const widget = `const Widget = Component.make(() => {
    ${parent("Widget", "Content")}
    ${parent("Content", "Page")}
    return Widget
  })`
  const placement = 'class Placement extends Widget.as<Placement>()("Placement") {}'
  const page = state("Page")
  const chart = "const Chart = Statechart.make(Placement)"

  it("allows capture before an external page but schedules assembly after that page", () => {
    expect(issues([widget, placement, page, chart].join("\n"))).toEqual([])
    const source = [widget, placement, chart, page].join("\n")
    expect(issues(source)).toEqual([["CS1", "Chart", true]])
    expect(orderOf(analyze(source))).toEqual([[widget, placement, page, chart]])
  })

  for (const read of [
    "Placement.Content.Page",
    "Placement.events",
    "Widget.events",
    "Placement.activities",
  ]) {
    it(`requires discovery dependencies before reading ${read}`, () => {
      const reader = `const discovered = ${read}`
      const result = analyze([widget, placement, reader, page].join("\n"))
      expect(result.diagnostics).toMatchObject([{ rule: "CS1", declaration: "discovered", fixable: true }])
      expect(orderOf(result)).toEqual([[widget, placement, page, reader]])
    })
  }

  it("keeps placement schema statics and shadowed local children independent of outer pages", () => {
    expect(
      issues([widget, placement, "const Encoded = Schema.make(Placement.ast)", page, chart].join("\n")),
    ).toEqual([])
    const shadowed = widget.replace("return Widget", `${page}\nreturn Widget`)
    expect(issues([shadowed, placement, chart, page].join("\n"))).toEqual([])
  })

  it("follows discovery across multiple captured component placements", () => {
    const outer = `const Outer = Component.make(() => { ${parent("Outer", "Placement")}; return Outer })`
    const mounted = 'class Mounted extends Outer.as<Mounted>()("Mounted") {}'
    const close = "const Live = Statechart.make(Mounted)"
    const result = analyze([outer, mounted, widget, placement, close, page].join("\n"))
    expect(orderOf(result)).toEqual([[outer, mounted, widget, placement, page, close]])
  })
})

describe("refusals", () => {
  for (const expression of [
    "States.make(() => children)",
    "States.make(() => [...list])",
    "States.make(() => [lookup()])",
    "States.make(() => [Unknown.Child])",
    "States.make((Leaf) => [Leaf])",
    "States.make(async () => [Leaf])",
    "States.make(() => { return [Leaf] })",
    "buildChildren()",
  ]) {
    it(`refuses the whole reorder for ${expression}`, () => {
      const dynamic = `class App extends State.Compound<App>()("App") { static states = ${expression} }`
      const result = analyze([dynamic, event].join("\n"))
      expect(result.diagnostics).toMatchObject([
        {
          rule: "CS1",
          declaration: "Ping",
          fixable: false,
          message: expect.stringContaining("dynamic children"),
        },
      ])
      expect(result.intents.reorders).toMatchObject([{ feasible: false }])
    })
  }

  it("leaves opaque child calls pinned, even inside components", () => {
    const child = "const Leaf = Library.makeChild()"
    for (const source of [
      [child, app],
      ["const App = Component.make(() => {", child, app, "return App", "})"],
    ]) {
      const result = analyze(source.join("\n"))
      expect(result.diagnostics).toMatchObject([
        {
          rule: "CS2",
          declaration: "Leaf",
          fixable: false,
          message: expect.stringContaining("opaque call"),
        },
      ])
      expect(result.intents.reorders).toMatchObject([{ feasible: false }])
    }
    expect(issues([app, child].join("\n"))).toEqual([])
  })

  it("reports topology cycles as CS2 without generating an applicable reorder", () => {
    const result = analyze([parent("A", "B"), parent("B", "A"), event].join("\n"))
    expect(result.diagnostics).toMatchObject([
      { rule: "CS2", declaration: "A", fixable: false, message: expect.stringContaining("topology cycle") },
      { rule: "CS2", declaration: "B", fixable: false, message: expect.stringContaining("topology cycle") },
      { rule: "CS1", declaration: "Ping", fixable: false },
    ])
    expect(result.intents.reorders.some((intent) => intent.feasible)).toBe(false)
    expect(issues(parent("Loop", "Loop"))).toEqual([["CS2", "Loop", false]])
  })

  it("distinguishes an eager value cycle from a topology cycle", () => {
    const eager = [
      state("A").replace("{}", "{ static probe = B }"),
      state("B").replace("{}", "{ static probe = A }"),
    ]
    const result = analyze(eager.join("\n"))
    expect(result.diagnostics).toMatchObject([
      { rule: "CS1", fixable: false, message: expect.stringContaining("eager reference cycle") },
    ])
    expect(result.intents.reorders).toEqual([])
  })

  for (const declaration of [
    'export default class extends State.Atomic<Something>()("Anything") {}',
    'export default class extends Schema.TaggedClass<Something, { readonly brand: unique symbol }>()("Something", {}) {}',
    'const StateClass = class extends State.Atomic<Something>()("Something") {}',
    'const EventClass = class extends Schema.TaggedError<Something, { readonly brand: unique symbol }>()("Something", {}) {}',
    "const combined = Statechart.make(App), other = 1",
  ]) {
    it(`pins unclassifiable declarations such as ${declaration}`, () => {
      const result = analyze([leaf, app, declaration].join("\n"))
      expect(result.diagnostics).toMatchObject([
        { rule: "CS2", declaration: "Leaf", fixable: false },
        { rule: "CS1", fixable: false, message: expect.stringContaining("cannot be classified") },
      ])
      expect(result.intents.reorders).toMatchObject([{ feasible: false }])
    })
  }
})

describe("complete chart fixtures", () => {
  const fixture = (name: string) =>
    readFileSync(new URL(`../../motive/fixtures/${name}.ts`, import.meta.url), "utf8")

  for (const name of ["Ticket", "Desk", "AccountRouter", "Failures"]) {
    it(`accepts the complete ${name} chart with no diagnostics`, () => {
      const source = fixture(name)
      expect(source).toContain("Rules.of<typeof ")
      expect(analyzeChartStyleSource(`${name}.ts`, source)).toEqual([])
    })
  }

  it("accepts two branded states that share the Waiting tag", () => {
    const result = analyze(fixture("TwoWaitings"))
    expect(result.diagnostics).toEqual([])
    expect(result.intents.renames).toEqual([])
  })

  it("recognizes both the forward and recursive contracts in PlannerExecutor without a false topology cycle", () => {
    const result = analyze(fixture("PlannerExecutor"))
    expect(result.diagnostics.some((diagnostic) => diagnostic.rule === "CS2")).toBe(false)
    // Each contract already owns the name its implementation uses as a tag.
    expect(result.diagnostics.some((diagnostic) => diagnostic.rule === "CS4")).toBe(false)
  })
})

it("discovers only regular typed sources, supports explicit standalone files and sorts diagnostics", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "motive-lint-"))
  try {
    const files = [
      ["apps/example/test", "chart.tsx", state("Played", "Play")],
      ["packages/lib/src", "chart.cts", state("Foo", "Bar")],
      ["packages/lib/examples", "demo.mts", leaf],
      ["scripts", "helper.ts", "export {}"],
      ["src/charts", "app.ts", leaf],
      ["scripts", "types.d.ts", state("Skipped", "Skip")],
      ["scripts", "types.d.mts", state("Skipped", "Skip")],
      ["scripts", "helper.js", state("Skipped", "Skip")],
      ["", "standalone.ts", state("Alone", "Standalone")],
    ] as const
    for (const [dir, file, source] of files) {
      mkdirSync(join(cwd, dir), { recursive: true })
      writeFileSync(join(cwd, dir, file), source)
    }
    mkdirSync(join(cwd, "apps/example/test/screenshots.ts"))
    const fileList = [
      "apps/example/test/chart.tsx",
      "packages/lib/examples/demo.mts",
      "packages/lib/src/chart.cts",
      "scripts/helper.ts",
      "src/charts/app.ts",
    ]
    const checked = await Effect.runPromise(
      Effect.gen(function* () {
        const discovered = yield* discoverSourceFiles(cwd)
        const workspace = yield* checkChartStyle({ cwd, files: [] })
        const explicit = yield* checkChartStyle({
          cwd,
          files: ["standalone.ts", join(cwd, fileList[0] ?? "")],
        })
        return { discovered, workspace, explicit }
      }).pipe(Effect.provide(NodeServices.layer)),
    )
    expect(checked.discovered).toEqual(fileList.map((file) => join(cwd, file)))
    expect(checked.workspace.files).toEqual(fileList)
    expect(checked.workspace.diagnostics).toMatchObject([
      { path: "apps/example/test/chart.tsx", line: 1, column: 7, rule: "CS4" },
      { path: "packages/lib/src/chart.cts", line: 1, column: 7, rule: "CS4" },
    ])
    expect(checked.explicit.files).toEqual(["standalone.ts", "apps/example/test/chart.tsx"])
    expect(checked.explicit.diagnostics.map((d) => d.declaration)).toEqual(["Played", "Alone"])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

it("ignores bare exports, pass-through re-exports and non-chart multi-declarators outside charts", () => {
  const codecModule = [
    'import * as Schema from "effect/Schema"',
    'export { Evidence } from "./Evidence.js"',
    'export * from "./Errors.js"',
    "const helper = 1",
    "export { helper }",
    'export const StartInput = Schema.TaggedStruct("Input", { input: Schema.Unknown })',
  ].join("\n")
  expect(analyzeChartStyleSource("codec.ts", codecModule)).toEqual([])

  const nonChartFunction = [
    'import * as Schema from "effect/Schema"',
    "export function inspect(actual: { output: unknown; error: unknown }) {",
    "  const output = actual.output, error = actual.error, defectFailure = Schema.Defect()",
    "  return { output, error, defectFailure }",
    "}",
  ].join("\n")
  expect(analyzeChartStyleSource("helper.ts", nonChartFunction)).toEqual([])

  const chartWithReexport = [
    'import { Schema } from "effect"',
    'import { State, Statechart } from "@radiantops/motive"',
    'export { RowResolutionError } from "./WorkbenchFact.js"',
    'const Ping = Schema.TaggedStruct("Ping", {})',
    'class Idle extends State.Atomic<Idle>()("Idle") {}',
    "export const chart = Statechart.make(Idle, { accepts: [Ping] })",
  ].join("\n")
  expect(analyzeChartStyleSource("chart.ts", chartWithReexport)).toEqual([])
})

it("treats exported enum, standalone namespace and ambient declarations as evaluation barriers", () => {
  const withExportedEnum = [
    'import { Schema } from "effect"',
    'import { State, Statechart } from "@radiantops/motive"',
    'export enum Status { Active = "Active" }',
    'export namespace Helpers { export const key = "k" }',
    "export declare function helper(): void",
    'const Ping = Schema.TaggedStruct("Ping", { status: Schema.Literal(Status.Active) })',
    'class Idle extends State.Atomic<Idle>()("Idle") {}',
    "export const chart = Statechart.make(Idle, { accepts: [Ping] })",
  ].join("\n")
  expect(analyzeChartStyleSource("chart.ts", withExportedEnum)).toEqual([])

  for (const barrier of [
    'export enum Unrelated { Active = "Active" }',
    "export namespace Unrelated { export const x = 1 }",
  ]) {
    const result = analyze([app, barrier, leaf].join("\n"))
    expect(result.diagnostics).toMatchObject([
      { rule: "CS1", fixable: false, message: expect.stringContaining("split") },
    ])
    expect(result.intents.reorders).toEqual([])
  }
})

it("flags standalone unclassifiable chart anchors while still ignoring non-chart schemas", () => {
  expect(issues('export default class extends State.Atomic<Idle>()("Idle") {}')).toEqual([
    ["CS1", "(anonymous)", false],
  ])
  expect(issues('export default (class extends State.Atomic<Idle>()("Idle") {})')).toEqual([
    ["CS1", "(anonymous)", false],
  ])
  expect(issues('const Idle = class extends State.Atomic<Idle>()("Idle") {}')).toEqual([
    ["CS1", "Idle", false],
  ])
  expect(
    issues(
      ['import { Idle } from "./Idle.js"', "const chart = Statechart.make(Idle), extra = 1"].join("\n"),
    ),
  ).toEqual([["CS1", "chart, extra", false]])
})

it("unwraps default and TS export assignments for chart construction ordering", () => {
  for (const expr of [
    "export default (Statechart.make(App))",
    "export default Statechart.make(App) satisfies AnyStatechart",
    "export = Statechart.make(App)",
  ]) {
    const analysis = analyze([expr, app, leaf].join("\n"))
    expect(analysis.diagnostics.some((d) => d.rule === "CS1" && d.fixable)).toBe(true)
    expect(orderOf(analysis)).toEqual([[app, leaf, expr]])
  }
})

it("reports only the parser error for a file that does not parse", () => {
  const valid = '// 🚀\nclass Foo extends State.Atomic<Foo>()("Bar") {'
  const result = analyzeChartStyleIntents("chart.ts", valid)
  expect(result.diagnostics).toMatchObject([
    {
      rule: "syntax",
      line: 2,
      start: valid.length,
      fixable: false,
      message: expect.stringContaining("`}`"),
    },
  ])
  expect(result.intents.renames).toEqual([])
})
