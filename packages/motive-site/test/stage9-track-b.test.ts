import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import ts from "typescript-ts6"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { analyzeBrowserChartStyle } from "../src/playground/diagnostics.js"
import { createSandboxSession } from "../src/playground/sandboxWorker.js"
import { playgroundStorage } from "../src/playground/PlaygroundPage.js"
import { builtInPlaygroundExamples } from "../src/playground/PlaygroundExamples.js"

const requireBrowser = createRequire(new URL("../../motive-browser/package.json", import.meta.url))
const { IDBFactory } = requireBrowser("fake-indexeddb") as { IDBFactory: new () => IDBFactory }
const emit = (source: string) =>
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText

it("leaves the origin free of playground databases on Memory visits and resets", async () => {
  const factory = new IDBFactory()
  const storage = playgroundStorage(factory)
  expect(await storage.read("call")).toBeUndefined()
  await storage.clear("call")
  expect(await factory.databases()).toEqual([])
})
const call = builtInPlaygroundExamples.find((e) => e.id === "call")!.sourceCode
it("persists edited source and command history by example, replays and isolates forks", async () => {
  const storage = playgroundStorage(new IDBFactory())
  const sourceCode = call.replaceAll("Call", "Edited")
  const record = {
    runtimeMode: "indexeddb",
    exampleId: "call",
    sourceCode,
    instanceId: "unique",
    chartName: "Edited",
    sourceRevision: 3,
    commands: [{ type: "send", tag: "Connect" }],
    updatedAt: 42,
  } as const
  await storage.write(record)
  expect(await storage.read("ticket")).toBeUndefined()
  const stored = (await storage.read("call"))!
  expect(stored).toEqual(record)
  const run = createSandboxSession()
  const initial = run({ type: "load", javascript: emit(stored.sourceCode), instanceId: stored.instanceId })
  expect(initial).toMatchObject({ chartName: "Edited", instanceId: "unique", liveSeq: 1 })
  const live = run(stored.commands[0]!)
  expect(live.inspection?.diff).toContain("Idle")
  expect(live.inspection?.now).toContain("Connected")
  expect(live.inspection?.json).toContain("Connected")
  expect(live.inspection?.facts).toMatchObject({
    now: { Status: "Running", "Accepted events": "HangUp · Mute" },
    diff: {
      Trigger: "Connect",
      Entered: "Connected · Live",
      Exited: "Idle",
      "Facet changes": "None",
    },
  })
  expect(run({ type: "selectStep", seq: 1 })).toMatchObject({
    selectedSeq: 1,
    liveSeq: 2,
    pinned: { activePaths: ["", "Idle"] },
    inspection: { facts: { diff: { "Facet changes": "No previous step" } } },
  })
  run({ type: "forkAt", seq: 1 })
  run({ type: "forkSend", tag: "Connect" })
  const branch = run({ type: "forkSend", tag: "HangUp" })
  expect(branch).toMatchObject({ liveSeq: 2, fork: { seq: 3, baseSeq: 1 } })
  expect(branch.fork?.activePaths.at(-1)).toContain("Idle")
  expect(branch.inspection?.facts.diff).toMatchObject({
    Trigger: "HangUp",
    Entered: "Idle",
    Exited: "Live · Connected",
  })
  expect(branch.activePaths).toEqual(live.activePaths)
  expect(run({ type: "closeFork" })).toEqual(live)
  expect(run({ type: "reset" })).toEqual(initial)
  await storage.clear("call")
  expect(await storage.read("call")).toBeUndefined()
})

it("lets a fork independently fire or advance a live timer", () => {
  const run = createSandboxSession()
  const source = builtInPlaygroundExamples.find((e) => e.id === "keypad-guard")!.sourceCode
  run({ type: "load", javascript: emit(source) })
  const wrong = { type: "send", tag: "Enter", fields: { code: "wrong" } } as const
  run(wrong)
  run(wrong)
  const live = run(wrong)
  expect(live.runningTimers).toHaveLength(1)
  for (const action of [
    { type: "forkAdvance", milliseconds: 1000 },
    { type: "forkFireTimer", ref: live.runningTimers[0]!.ref },
  ] as const) {
    run({ type: "forkAt", seq: live.liveSeq })
    const fork = run(action)
    expect(fork.fork?.runningTimers).toEqual([])
    expect(fork.fork?.seq).toBe(live.liveSeq + 1)
    expect(run({ type: "closeFork" })).toEqual(live)
  }
})

const state = (name: string, tag = name, body = "") =>
  "class " + name + " extends State.Atomic<" + name + '>()("' + tag + '") {' + body + "}"
const parent = (name: string, children: string) =>
  "class " +
  name +
  " extends State.Compound<" +
  name +
  '>()("' +
  name +
  '"){ static states = States.make(() => [' +
  children +
  "]) }"
const app = parent("App", "Leaf")
const leaf = state("Leaf")
const other = state("Peer")
const tree = app + "\n" + leaf
const make = "const chart = Statechart.make(App)"
const contract = "const Handle = Statechart.contract({})"
const timer = 'const Alarm = Timer.relative("Alarm")'
const ticket = builtInPlaygroundExamples.find((e) => e.id === "ticket")!.sourceCode
const suite = [
  tree,
  app + "\nboot()\n" + leaf,
  leaf + "\nboot()\n" + app,
  leaf + "\n" + app,
  app + "\n" + make + "\n" + leaf,
  make + "\n" + tree,
  tree + "\n" + timer,
  tree + '\nconst Event = Schema.TaggedStruct("Event", {})',
  app + "\n" + other + "\n" + leaf,
  parent("App", "A,B") + "\n" + other + "\n" + state("B") + "\n" + state("A"),
  parent("App", "A,B") +
    "\n" +
    parent("Other", "C") +
    "\n" +
    state("A") +
    "\n" +
    state("C") +
    "\n" +
    state("B"),
  parent("Cycle", "Cycle"),
  parent("One", "Two") + "\n" + parent("Two", "One"),
  'const A = Activity.make("A",{}), B = 1\n' + tree,
  'export default class extends State.Atomic()("X") {}',
  'const X=class extends State.Atomic()("X") {}',
  'const T=Timer.relative("T",{input:B})\nconst B=Schema.Struct({a:T})\n' + tree,
  state("A", "A", "static rules=rules(this,()=>[SiteB])") +
    "\nconst AC=Statechart.make(A)\nconst SiteA=AC.as('a')\n" +
    state("B", "B", "static rules=rules(this,()=>[SiteA])") +
    "\nconst BC=Statechart.make(B)\nconst SiteB=BC.as('b')",
  parent("App", "App.Left,App.Right") +
    "\nnamespace App {export " +
    state("Right") +
    "\nexport " +
    state("Left") +
    "}",
  contract + "\n" + app + "\nconst result=Handle.make(App)\n" + leaf,
  app + "\nconst chart=Statechart.contract({}).make(App)\n" + leaf,
  app +
    "\nconst pair=Statechart.contract({}, h=>({a:h.A.make(App),b:h.B.make(Peer)}))\n" +
    leaf +
    "\n" +
    other,
  "const pair=Statechart.contract({}, ({A})=>{" +
    app +
    "\nconst result=A.make(App)\n" +
    leaf +
    "\nreturn {result}})",
  "export default Statechart.make(App)\n" + tree,
  app + "\nexport {App}\n" + leaf,
  app + "\nconst k={n:1}; function f(){return Leaf}\n" + leaf,
  app + "\nconst k=Leaf.ast\n" + leaf,
  tree + "\nconst rules=Rules.of<typeof App>()",
  tree + '\nconst Jobs=Activity.make("A",{}).each("Jobs")',
  tree + '\nconst Site=Statechart.make(App).as("Child")',
  tree + '\nconst Jobs=Child.batch("Jobs" as const)',
  "const Piece=Component.make(()=>Leaf)\n" + leaf,
  "const Piece=Component.make(()=>{" + tree + "\nreturn Leaf})",
  "const Wrong=Component.make(()=>{" + tree + "\nreturn App})",
  "const App=Component.make(()=>{" + tree + "\nreturn App})",
  "const Piece=Component.make(()=>{return missing})",
  "const Piece=Component.make(async ()=>{})",
  state("OneRootRegionRoot"),
  state("One", "TwoRegion"),
  state("Good", "class"),
  state("Root", "in-flight"),
  state("Ready", "in-flight"),
  state("Root", "Root"),
  "const Taken = 1\n" + state("Mine", "Taken"),
  parent("Outer", "Foo,Bar") + "\n" + state("Foo", "Same") + "\n" + state("Bar", "Same"),
  "// @ts-expect-error intentional\n" + state("Foo", "Bar"),
  "// @ts-expect-error\n\n" + state("Foo", "Bar"),
  "const x=1 // @ts-expect-error\n" + state("Foo", "Bar"),
  "/* @ts-expect-error */\n" + state("Foo", "Bar"),
  state("Test", "Test", "@log('readonly') static /* readonly */ readonly rules = run()"),
  state("Test", "Test", "static readonly states=States.make(()=>[]); static readonly default = x"),
  state("Test", "Test", "static /* readonly */ rules=x; readonly states=y"),
  "export " + state("Test", "Test", "static readonly rules=x"),
  tree + "\nconst rules=Rules.of()",
  tree + "\nconst rules=(Rules.of<typeof App>)()",
  leaf + "\nconst Piece=Component.make(()=>Leaf)\ntype External=typeof Leaf",
  "export " + tree + "\nconst Piece=Component.make(()=>App)",
  app + "\nrun()\n" + leaf + "\nconst Piece=Component.make(()=>App)",
  tree + "\nconst Piece=Component.make((Leaf)=>App)",
  "const pair=Statechart.contract({}, ((group)=>{" +
    app +
    "\nconst result=group.A.make(App)\n" +
    leaf +
    "\nreturn {result}}))",
  "const init=Schema.Struct({})\n" + tree + "\nconst bound=Statechart.contract({}).make(App).as('Nested')",
  "import * as External from './external'\n" + parent("App", "External.Foo, Leaf") + "\n" + leaf,
  state("Foo", "Bar", "@decorator('readonly') static /* readonly */ readonly default=1"),
  "// @ts-expect-error\r\nexport " + state("Foo", "Bar"),
  ticket,
  ticket.replace("(yield* Assigned).assignee", "(yield* Paused).reason"),
  ticket.replaceAll("static rules", "static readonly rules"),
  'const Door = Component.make(() => { class Door extends State.Atomic<Door, Brand.Brand<"Front">>()("Old") {} return Door })',
  'const Old = Component.make(() => { class Door extends State.Atomic<Door, Brand.Brand<"Front">>()("Old") {} return Door })',
  state("SquareRoot", "SquareRoot"),
  state("Open", "OpenRegion"),
  state("OldRoot", "NewRegion"),
  state("Idle", "string"),
  state("Reading", "eval"),
  state("Parsing", "arguments"),
  state("Locked", "readonly"),
  state("Idle", "require"),
  state("Idle", "exports"),
  state("Idle", "module"),
  state("Idle", "__dirname"),
  state("Idle", "__filename"),
  state("Idle", "__esModule"),
]
describe("CS1–CS6 browser parity", () => {
  it.each(suite)("matches native positions · %#", (code) => {
    const native = analyzeChartStyleSource("fixture.ts", code)
    expect(analyzeBrowserChartStyle(code).map((d) => [d.code, d.line, d.column])).toEqual(
      native.map((d) => [d.rule, d.line, d.column]),
    )
  })
})
