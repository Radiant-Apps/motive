import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"
import {
  analyzeChartStyleSource,
  fixChartStyle,
  migrationFixAuthority,
  sourceFixAuthority,
  type ChartStyleFixAuthority,
  type WorkspacePackage,
} from "../src/index.js"

const apiOnly: ChartStyleFixAuthority = { ...sourceFixAuthority, publicApi: "change" }
const identityOnly: ChartStyleFixAuthority = { ...sourceFixAuthority, durableIdentity: "change" }
const state = (name: string, tag = name) => `class ${name} extends State.Atomic<${name}>()("${tag}") {}`
const parent = (name: string, children: string) =>
  `class ${name} extends State.Compound<${name}>()("${name}") { static states = States.make(() => [${children}]) }`
const lines = (...declarations: string[]) => declarations.join("\n") + "\n"
const one = (text: string, authority = sourceFixAuthority) =>
  fixChartStyle(new Map([["a.ts", text]]), [], authority)
const app = parent("App", "Leaf")
const leaf = state("Leaf")
const late = 'const Ping = Schema.TaggedStruct("Ping", {})'
const chart = "const chart = Statechart.make(App)"
const foo = state("Foo", "Bar")
const exported = "export " + foo
const component = "const WidgetComponent = Component.make(({ namespace }) => Widget)"

it("removes static readonly rules with exact Unicode offsets", () => {
  const input = [
    "// 🚀🔥é",
    'class Café extends State.Compound<Café>()("Café") {',
    "  static /* 🚀 */ readonly \t states = States.make(() => [Idle])",
    "  static /* 🔥 */ readonly\trules = rules(this, () => [])",
    "  static readonly /* é */ default = HistoryDefault.make(this, () => Idle)",
    '  static readonly metadata = "readonly"',
    "  readonly rules = 3",
    "}",
    'class Idle extends State.Atomic<Idle>()("Idle") {',
    "  static readonly/* keep */ rules = rules(this, () => [])",
    "}",
    "",
  ].join("\r\n")
  const result = one(input)
  expect(result.files.get("a.ts"), "CS6 missed static readonly rules").toBe(
    input
      .replace("readonly \t ", "")
      .replace("readonly\t", "")
      .replace("readonly /*", "/*")
      .replace("readonly/*", "/*"),
  )
  expect(result.applied).toBe(4)
  expect(result.remaining).toEqual([])
})

it("pins a late event to CS1 and keeps its documentation through the reorder", () => {
  const input = lines(app, leaf, "// 🔥 Ping", late, chart)
  expect(
    analyzeChartStyleSource("a.ts", input).map((d) => [d.rule, d.declaration]),
    "late event lost CS1",
  ).toEqual([["CS1", "Ping"]])
  expect(one(input).files.get("a.ts")).toBe(lines("// 🔥 Ping", late, app, leaf, chart))
})

it("honors an immediate @ts-expect-error witness during a rename", () => {
  const input = lines("// @ts-expect-error deliberate mismatch", foo)
  expect(one(input).files.get("a.ts"), "witness was renamed").toBe(input)
  expect(one(input.replace("mismatch", "mismatch\n")).files.get("a.ts")).toContain(state("Bar"))
})

it("moves Statechart.contract ahead of the root and closes it only after the children", () => {
  const contract = 'const Self = Statechart.contract({ name: "App" })'
  const close = "const chart = Self.make(App)"
  const result = one(lines(app, contract, close, leaf))
  expect(result.files.get("a.ts"), "contract or closure misplaced").toBe(lines(contract, app, leaf, close))
  expect(result.remaining).toEqual([])
})

it("refuses an exported state without API authority", () => {
  const result = one(exported)
  expect(result.changed, "exported class changed without API authority").toEqual([])
  expect(result.refusals).toEqual([
    { path: "a.ts", declaration: "Foo", reason: expect.stringContaining("public API change authority") },
  ])
  expect(result.remaining.map((d) => d.rule)).toEqual(["CS4"])
  expect(result.apiChanges).toEqual([])
})

it("renames Rules.of type queries, Self, children, history defaults and both forms of assembly", () => {
  const source = lines(
    'const Self = Statechart.contract({ name: "Desk" })',
    "const rules = Rules.of<typeof Old>()",
    'class Old extends State.Compound<Old>()("Desk") {',
    "  static rules = rules(this, ({on}) => [on(Ping, Old)])",
    "  static states = States.make(() => [Wrong, Previous])",
    "}",
    'class Wrong extends View.as<Wrong>()("Ready") {}',
    'class Previous extends State.DeepHistory()("Previous") { static default = HistoryDefault.make(this, () => Wrong) }',
    "const contract = Self.make(Old)",
    "const chart = Statechart.make(Old)",
  )
  const result = one(source)
  expect(result.files.get("a.ts")).toBe(source.replaceAll("Old", "Desk").replaceAll("Wrong", "Ready"))
  expect(result.applied).toBe(2)
  expect(result.remaining).toEqual([])
  expect(one(result.files.get("a.ts") ?? "").applied).toBe(0)
})

it("changes shorthand values while preserving property names, labels, literals and shadowed bindings", () => {
  const source = lines(
    foo,
    'observe({ Foo, FooKey: Foo, FooLabel: "Foo", [Foo]: obj.Foo })',
    "function inside(Foo: string) { return {Foo} }",
    "const destructure = ({ Foo }: Input) => Foo",
    "const id = <Foo>(x: Foo) => x",
    "type Data = { Foo: Foo; nested: typeof Foo }",
    "Foo: for (;;) { break Foo }",
    "// Foo 🚀🔥é",
  )
  const expected = source
    .replace(foo, state("Bar"))
    .replace("{ Foo, FooKey: Foo", "{ Foo: Bar, FooKey: Bar")
    .replace("[Foo]", "[Bar]")
    .replace("Foo: Foo; nested: typeof Foo", "Foo: Bar; nested: typeof Bar")
  expect(one(source).files.get("a.ts")).toBe(expected)
})

it("renames JSX references and keeps attributes and other receivers unchanged", () => {
  const result = fixChartStyle(new Map([["ui.tsx", lines(foo, "render(<Foo Foo={Foo}><UI.Foo /></Foo>)")]]))
  expect(result.files.get("ui.tsx")).toContain("<Bar Foo={Bar}><UI.Foo /></Bar>")
})

it("renames a local binding listed as an export only with explicit API authority", () => {
  const input = lines(foo, "export { Foo }")
  expect(one(input).applied).toBe(0)
  expect(one(input, apiOnly).files.get("a.ts")).toBe(lines(state("Bar"), "export { Bar }"))
  expect(one(lines(foo, "export { Foo as Public }")).files.get("a.ts")).toContain(
    "export { Bar as Public }",
  )
})

for (const ext of ["js", "jsx", "mjs", "cjs"]) {
  it(`resolves extensionless imports of .${ext} files and directory indexes`, () => {
    const files = new Map([
      ["chart." + ext, 'export class Foo extends State.Atomic()("Bar") {}'],
      ["barrel/index." + ext, 'export { Foo } from "../chart"'],
      ["view.jsx", 'import { Foo } from "./barrel"\nuse(Foo)'],
    ])
    const result = fixChartStyle(files, [], apiOnly)
    expect(result.files.get("barrel/index." + ext)).toBe('export { Bar } from "../chart"')
    expect(result.files.get("view.jsx")).toBe('import { Bar } from "./barrel"\nuse(Bar)')
  })
}

for (const [script, source] of [
  ["js", "ts"],
  ["js", "tsx"],
  ["jsx", "tsx"],
  ["jsx", "ts"],
  ["mjs", "mts"],
  ["cjs", "cts"],
] as const) {
  it(`prefers .${source} for NodeNext .${script} imports and keeps exact JavaScript imports`, () => {
    const consumer = `import { Foo } from "./chart.${script}"\nuse(Foo)`
    const files = new Map([
      ["chart." + source, exported],
      ["chart." + script, "export class Foo {}"],
      ["view." + source, consumer],
      ["view." + script, consumer],
    ])
    const result = fixChartStyle(files, [], apiOnly)
    expect(result.files.get("view." + source)).toBe(consumer.replaceAll("Foo", "Bar"))
    expect(result.files.get("view." + script)).toBe(consumer)
  })
}

it("propagates a selected rename through named, namespace, aliased and wildcard imports across packages", () => {
  const path = "packages/app/src/item.ts"
  const files = new Map([
    [path, exported],
    ["packages/app/src/index.ts", 'export { Foo } from "./item.js"'],
    ["packages/app/src/barrel.ts", 'export * from "./index"'],
    ["packages/app/src/forward.ts", 'import { Foo } from "./barrel"\nexport { Foo }'],
    ["app.ts", 'import { Foo } from "@x/app/forward"\nread(Foo)\n' + state("Other", "Unrelated")],
    ["other.ts", 'import { Foo as Local } from "@x/app"\nread(Local)'],
    ["alias.ts", 'export { Foo as Stable } from "@x/app/item"'],
    ["client.ts", 'import { Stable } from "./alias"\nread(Stable)'],
    [
      "ns.ts",
      'import * as A from "@x/app"\nread(A.Foo)\ntype T = A.Foo\nfunction f(A: Data) { return A.Foo }',
    ],
  ])
  const packages: WorkspacePackage[] = [
    { name: "@x/app", directory: "packages/app", exports: { ".": "./src/index.ts", "./*": "./src/*.ts" } },
  ]
  const result = fixChartStyle(files, packages, apiOnly, new Set([path]))
  expect(result.changed).toEqual([
    "alias.ts",
    "app.ts",
    "ns.ts",
    "other.ts",
    "packages/app/src/forward.ts",
    "packages/app/src/index.ts",
    path,
  ])
  expect(result.apiChanges).toEqual([
    { path, declaration: "Foo", from: "Foo", to: "Bar", files: result.changed },
  ])
  expect(result.files.get("app.ts")).toBe(
    'import { Bar } from "@x/app/forward"\nread(Bar)\n' + state("Other", "Unrelated"),
  )
  expect(result.files.get("other.ts")).toContain("{ Bar as Local }")
  expect(result.files.get("alias.ts")).toContain("{ Bar as Stable }")
  expect(result.files.get("packages/app/src/forward.ts")).toBe(
    'import { Bar } from "./barrel"\nexport { Bar }',
  )
  expect(result.files.get("ns.ts")).toBe(
    'import * as A from "@x/app"\nread(A.Bar)\ntype T = A.Bar\nfunction f(A: Data) { return A.Foo }',
  )
  expect(result.remaining).toEqual([])
  expect(files.get(path)).toBe(exported)
})

for (const [name, source] of [
  ["dynamic import", 'const item = import("./a")'],
  ["namespace escape", 'import * as All from "./a"; use(All)'],
  ["dynamic member", 'import * as All from "./a"; use(All[key])'],
  ["shadowed target", 'import { Foo } from "./a"; function read(Bar: string) { return Foo }'],
  ["occupied target", 'import { Foo } from "./a"; const Bar = 1'],
  ["capture", 'import { Foo } from "./a"; use(Bar,Foo)'],
] as const) {
  it(`refuses the whole API unit for a ${name} in a consumer`, () => {
    const files = new Map([
      ["a.ts", exported],
      ["b.ts", 'import { Foo } from "./a"'],
      ["c.ts", source],
    ])
    const result = fixChartStyle(files, [], apiOnly, new Set(["a.ts"]))
    expect(result.files).toEqual(files)
    expect(result.apiChanges).toEqual([])
    expect(result.refusals[0]?.reason).toContain("c.ts")
  })
}

it("requires the two independent permissions for a change to both name and identity", () => {
  const text = "export " + state("FooRoot")
  for (const authority of [sourceFixAuthority, apiOnly, identityOnly]) {
    const result = one(text, authority)
    expect(result.files.get("a.ts")).toBe(text)
    expect(result.refusals).toHaveLength(1)
    expect(result.apiChanges).toEqual([])
    expect(result.identityChanges).toEqual([])
  }
  const result = one(text, migrationFixAuthority)
  expect(result.files.get("a.ts")).toBe("export " + state("Foo"))
  expect(result.apiChanges).toEqual([
    { path: "a.ts", declaration: "FooRoot", from: "FooRoot", to: "Foo", files: ["a.ts"] },
  ])
  expect(result.identityChanges).toEqual([
    { path: "a.ts", kind: "StateTag", declaration: "FooRoot", from: "FooRoot", to: "Foo" },
  ])
})

it("preserves literal quotes and reports tag-only migrations without renaming an exported class", () => {
  const text = "export class Café extends State.Atomic<Café>()('CaféRegion') {}"
  expect(one(text, apiOnly).refusals[0]?.reason, "tag changed without identity authority").toContain(
    "durable identity",
  )
  const result = one(text, identityOnly)
  expect(result.files.get("a.ts")).toBe(text.replace("'CaféRegion'", "'Café'"))
  expect(result.apiChanges).toEqual([])
  expect(result.identityChanges).toEqual([
    { path: "a.ts", kind: "StateTag", declaration: "Café", from: "CaféRegion", to: "Café" },
  ])
})

it("frees the derived chart name before stripping a root suffix", () => {
  const source = lines(state("DeskRoot"), "const Desk = Statechart.make(DeskRoot)")
  expect(one(source, sourceFixAuthority).applied).toBe(0)
  const result = one(source, migrationFixAuthority)
  expect(result.applied).toBe(2)
  expect(result.files.get("a.ts")).toBe(lines(state("Desk"), "const DeskChart = Statechart.make(Desk)"))
})

it("settles a branded component in one run", () => {
  const component = (binding: string) =>
    lines(
      `const ${binding} = Component.make(() => {`,
      '  class Door extends State.Atomic<Door, Brand.Brand<"Front">>()("Old") {}',
      "  return Door",
      "})",
    )
  expect(analyzeChartStyleSource("a.ts", component("Door"))).toEqual([])
  const result = one(component("Old"))
  expect(result.files.get("a.ts")).toBe(component("Door"))
  expect(result.remaining).toEqual([])
  expect(one(component("Door")).changed).toEqual([])
})

const fixtures = fileURLToPath(new URL("../../motive/fixtures", import.meta.url))
const samples = readdirSync(fixtures).filter((file) => /\.tsx?$/u.test(file))

it("changes nothing when it runs a second time on any core fixture", () => {
  expect(samples.length).toBeGreaterThan(5)
  for (const file of samples) {
    const source = readFileSync(join(fixtures, file), "utf8")
    // Also start from class names that differ from their tags.
    const names = [...source.matchAll(/\bclass (\w+) extends State\./gu)].map((match) => match[1])
    const renamed = source.replace(new RegExp(`\\b(${names.join("|")})\\b(?!")`, "gu"), "$1X")
    for (const text of names.length > 0 ? [source, renamed] : [source]) {
      const first = one(text, apiOnly)
      const second = one(first.files.get("a.ts") ?? "", apiOnly)
      expect({ file, changed: second.changed }).toEqual({ file, changed: [] })
    }
  }
})

it("folds a full component, keeps its citizens and leading comments, then renames the binding and its uses", () => {
  const source = lines(
    component,
    "// local rules",
    "const rules = Rules.of<typeof Widget>()",
    parent("Widget", "Child"),
    "// 🚀 child",
    'class Child extends State.Atomic<Child>()("Child") { static readonly rules = rules(this, () => []) }',
    'class Host extends WidgetComponent.as<Host>()("Host") {}',
  )
  const result = one(source)
  const text = result.files.get("a.ts") ?? ""
  expect(text).toContain("const Widget = Component.make(({ namespace }) => {")
  expect(text.indexOf("Component.make")).toBeLessThan(text.indexOf("// local rules"))
  expect(text.indexOf("const rules")).toBeLessThan(text.indexOf("class Widget"))
  expect(text).toContain("// 🚀 child")
  expect(text.indexOf("class Child")).toBeLessThan(text.indexOf("return Widget"))
  expect(text).toContain("extends Widget.as<Host>()")
  expect(text).not.toContain("readonly")
  expect(result.applied).toBe(3)
  expect(result.remaining).toEqual([])
  expect(one(text).changed).toEqual([])
})

it("renames an exported component and its consumers only under API authority", () => {
  const text =
    'export const Old = Component.make(() => { class View extends State.Atomic<View>()("View") {} return View })'
  const files = new Map([
    ["a.ts", text],
    ["b.ts", 'import { Old } from "./a"\nclass Page extends Old.as<Page>()("Page") {}'],
  ])
  expect(fixChartStyle(files).changed).toEqual([])
  const result = fixChartStyle(files, [], apiOnly)
  expect(result.files.get("a.ts")).toContain("export const View =")
  expect(result.files.get("b.ts")).toContain("extends View.as<Page>")
  expect(result.apiChanges[0]?.files).toEqual(["a.ts", "b.ts"])
})

for (const [reason, declarations] of [
  ["outside", [component, parent("Widget", "Leaf"), leaf, "consume(Leaf)"]],
  [
    "capture",
    [component, 'class Widget extends State.Atomic<Widget>()("Widget") { static key = namespace }'],
  ],
  ["collides", [component, parent("Widget", "namespace"), state("namespace")]],
  ["dynamic", [component, parent("Widget", "...items")]],
  ["opaque", [component, parent("Widget", "Leaf"), "const Leaf = build()"]],
  ["exported", [component, "export " + state("Widget")]],
] as const) {
  it(`refuses an unsafe component fold intact when the tree has a ${reason} constraint`, () => {
    const source = lines(...declarations)
    const result = one(source)
    expect(result.changed).toEqual([])
    expect(result.refusals.map((r) => r.reason).join("\n")).toContain(reason)
    expect(result.remaining.some((d) => d.rule === "CS3")).toBe(true)
  })
}

it("performs nested permutations in successive rounds while keeping merged namespaces and neutral slots intact", () => {
  const group = [
    parent("Tree", "Tree.Bad, Tree.Next"),
    "namespace Tree {",
    "  export " + state("Next"),
    "  export namespace Next {}",
    "  // é first",
    "  export " + state("Bad", "Good"),
    "  export namespace Bad {}",
    "}",
  ]
  const result = one(lines(...group, "type Marker = string", late, "read(Tree.Bad)"))
  expect(result.files.get("a.ts")).toBe(
    lines(
      late,
      "type Marker = string",
      parent("Tree", "Tree.Good, Tree.Next"),
      "namespace Tree {",
      "  // é first",
      "  export " + state("Good"),
      "  export namespace Good {}",
      "  export " + state("Next"),
      "  export namespace Next {}",
      "}",
      "read(Tree.Good)",
    ),
  )
  expect(result.applied).toBe(3)
  expect(result.remaining).toEqual([])
  expect(fixChartStyle(result.files).applied).toBe(0)
})

it("refuses an ambiguous namespace merge as a single unit", () => {
  const result = one(lines(foo, "namespace Foo {}", "namespace Foo {}"))
  expect(result.changed).toEqual([])
  expect(result.refusals[0]?.reason).toContain("class-plus-namespace")
})

for (const [reason, input] of [
  ["dynamic", lines(leaf, parent("App", "Leaf, ...items"))],
  ["opaque", lines("const Leaf = build()", app)],
  ["classified", lines(leaf, app, "const chart = Statechart.make(App), other = 1")],
  ["cycle", lines(parent("A", "B"), parent("B", "A"), late)],
  ["barrier", lines(leaf, "register()", app)],
] as const) {
  it(`keeps an infeasible ${reason} reorder intact`, () => {
    const result = one(input, apiOnly)
    expect(result.changed).toEqual([])
    expect(result.refusals.map((r) => r.reason).join("\n")).toContain(reason)
    expect(result.remaining.length).toBeGreaterThan(0)
  })
}

it("keeps an escaping component below its root when folding fails", () => {
  const source = lines(state("Widget"), component, "consume(Widget)")
  const result = one(source)
  expect(result.files.get("a.ts")).toBe(source)
  expect(result.refusals[0]?.reason).toContain("outside")
})

it("does not comment out a same-line sibling when moving a declaration with a trailing comment", () => {
  const result = one(leaf + " " + app + " // app\n")
  expect(result.files.get("a.ts")).toBe(app + " // app\n " + leaf + "\n")
  expect(result.remaining).toEqual([])
})

it("reserves new binding names across separate API changes in a shared consumer", () => {
  const files = new Map([
    ["a.ts", "export " + state("A", "Shared")],
    ["b.ts", "export " + state("B", "Shared")],
    ["c.ts", 'import { A } from "./a"; import { B } from "./b"; read(A,B)'],
  ])
  const result = fixChartStyle(files, [], apiOnly)
  expect(result.apiChanges).toHaveLength(1)
  expect(result.files.get("c.ts")).toBe(
    'import { Shared } from "./a"; import { B } from "./b"; read(Shared,B)',
  )
  expect(result.files.get("b.ts")).toBe(files.get("b.ts"))
  expect(result.refusals[0]?.reason).toContain("already bound")
})

it("rewrites quoted namespace members and refuses dynamic reads of the same namespace", () => {
  const source = lines(parent("App", "App.Bad"), "namespace App { export " + state("Bad", "Good") + " }")
  const result = one(source + 'read(App["Bad"])\n')
  expect(result.files.get("a.ts")).toBe(source.replaceAll("Bad", "Good") + 'read(App["Good"])\n')
  const dynamic = one(source + "read(App[key])\n")
  expect(dynamic.changed).toEqual([])
  expect(dynamic.refusals[0]?.reason).toContain("dynamic access")
})

it("leaves non-chart modules with value exports and schemas untouched", () => {
  const source = lines(
    'import * as Schema from "effect/Schema"',
    'export { defined } from "./Codec.js"',
    "const helper = 1",
    "export { helper }",
    'export const StartInput = Schema.TaggedStruct("Input", { input: Schema.Unknown })',
  )
  const result = one(source, apiOnly)
  expect(result.changed).toEqual([])
  expect(result.remaining).toEqual([])
  expect(result.files.get("a.ts")).toBe(source)
})

it("does not reorder exported enum or standalone namespace barriers below eager consumers", () => {
  const source = lines(
    'import { Schema } from "effect"',
    'import { State, Statechart } from "@radiantops/motive"',
    'export enum Status { Active = "Active" }',
    'export namespace Helpers { export const key = "k" }',
    'const Ping = Schema.TaggedStruct("Ping", { status: Schema.Literal(Status.Active) })',
    'class Idle extends State.Atomic<Idle>()("Idle") {}',
    "export const chart = Statechart.make(Idle, { accepts: [Ping] })",
  )
  const result = one(source, apiOnly)
  expect(result.changed).toEqual([])
  expect(result.remaining).toEqual([])
  expect(result.files.get("a.ts")).toBe(source)
})

it("keeps valid names when a tag would be illegal as a class name", () => {
  for (const tag of [
    "arguments",
    "eval",
    "string",
    "unknown",
    "number",
    "boolean",
    "any",
    "never",
    "object",
    "symbol",
    "undefined",
    "bigint",
    "infer",
    "intrinsic",
    "keyof",
    "readonly",
    "unique",
    "require",
    "exports",
    "module",
    "__dirname",
    "__filename",
    "__esModule",
  ]) {
    for (const source of [state("Idle", tag), "export " + state("Idle", tag)]) {
      const fixed = one(source, apiOnly)
      expect(fixed.changed).toEqual([])
      expect(fixed.remaining).toEqual([])
    }
  }
})

it("discards every edit when the result would not parse", () => {
  // A class can be called async, but `for (async of` does not parse.
  const source = lines(state("Idle", "async"), "for (Idle of []) {}")
  const other = 'class Foo extends State.Atomic<Foo>()("Foo") { static readonly rules = [] }'
  const input = new Map([
    ["a.ts", source],
    ["b.ts", other],
  ])
  input.set("c.ts", "export " + state("DeskRoot"))
  const result = fixChartStyle(input, [], migrationFixAuthority)
  expect(result.identityChanges).toEqual([])
  expect(result.apiChanges).toEqual([])
  expect(result.files).toEqual(input)
  expect(result.changed).toEqual([])
  expect(result.applied).toBe(0)
  expect(result.refusals).toMatchObject([
    { path: "a.ts", reason: expect.stringContaining("would not parse") },
  ])
  expect(result.remaining.map(({ path, rule }) => [path, rule])).toEqual([
    ["a.ts", "CS4"],
    ["b.ts", "CS6"],
    ["c.ts", "CS5"],
  ])
})

it("keeps the chart binding and manifest untouched if the state rename fails in an importer", () => {
  const files = new Map([
    ["a.ts", lines("export " + state("DeskRoot"), "const Desk = Statechart.make(DeskRoot)")],
    ["b.ts", 'import { DeskRoot } from "./a.js"; const Desk = 1; use(DeskRoot)'],
  ])
  const result = fixChartStyle(files, [], migrationFixAuthority)
  expect(result.files).toEqual(files)
  expect(result.refusals[0]?.reason).toContain("b.ts")
  expect(result.apiChanges).toEqual([])
  expect(result.identityChanges).toEqual([])
})

it("never changes the tag of a branded twin, even with both permissions", () => {
  const source = lines(
    'class Legal extends State.Atomic<Legal, Brand.Brand<"Legal">>()("WaitingRegion") {}',
    'class Copy extends State.Atomic<Copy, Brand.Brand<"Copy">>()("WaitingRegion") {}',
  )
  const result = one(source, migrationFixAuthority)
  expect(result.changed).toEqual([])
  expect(result.remaining.map((item) => item.rule)).toEqual(["CS5", "CS5"])
  expect(result.identityChanges).toEqual([])
})

it("refuses competing targets, reserved identifiers and tags another state keeps", () => {
  for (const source of [
    lines(state("DeskRoot"), state("DeskRegion")),
    lines('const Desk = Schema.TaggedStruct("Desk", {})', state("DeskRoot")),
    lines("const Desk = 1", "function build() { " + state("DeskRoot") + " }"),
    lines(parent("Pair", "Twin, TwinRoot"), state("Twin"), state("TwinRoot")),
    lines(state("First", "Open"), state("Second", "Open"), state("OpenRoot")),
    state("requireRoot"),
    state("stringRegion"),
    state("classRoot"),
  ]) {
    const result = one(source, migrationFixAuthority)
    expect(result.changed).toEqual([])
    expect(result.identityChanges).toEqual([])
    expect(result.remaining).toContainEqual(expect.objectContaining({ rule: "CS5", fixable: false }))
  }
})

it("renames only the class when its tag already omits the suffix", () => {
  const result = one(state("DeskRoot", "Desk"))
  expect(result.files.get("a.ts")).toBe(state("Desk"))
  expect(result.identityChanges).toEqual([])
  expect(result.remaining).toEqual([])
})

it("updates consumers importing both the state and its companion in one migration", () => {
  const files = new Map([
    ["a.ts", lines("export " + state("DeskRoot"), "export const Desk = Statechart.make(DeskRoot)")],
    ["b.ts", 'import { Desk, DeskRoot } from "./a.js"; use(Desk, DeskRoot)'],
  ])
  const result = fixChartStyle(files, [], migrationFixAuthority)
  expect(result.files.get("a.ts")).toBe(
    lines("export " + state("Desk"), "export const DeskChart = Statechart.make(Desk)"),
  )
  expect(result.files.get("b.ts")).toBe('import { DeskChart, Desk } from "./a.js"; use(DeskChart, Desk)')
  expect(result.apiChanges.map(({ from, to }) => [from, to])).toEqual([
    ["Desk", "DeskChart"],
    ["DeskRoot", "Desk"],
  ])
  expect(result.identityChanges).toEqual([
    { path: "a.ts", declaration: "DeskRoot", kind: "StateTag", from: "DeskRoot", to: "Desk" },
  ])
  expect(result.remaining).toEqual([])
})
