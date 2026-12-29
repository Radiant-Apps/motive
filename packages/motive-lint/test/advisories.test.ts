import { Activity, Component, Rules, State, Statechart, States, check, issues } from "@radiantops/motive"
import { Schema } from "effect"
import { expect, it } from "vitest"
import { analyzeChartSource, analyzeChartStyleSource, type ChartAdvisories } from "../src/index.js"
import { analyzeChart } from "../src/graph.js"

const all = { unsourcedListeners: true, shadowedHandlers: true, unconditionalSelfLoops: true }
const sample = `// 📦
const Pay = Schema.TaggedStruct("Pay", {})
const rules = Rules.of<typeof Invoice>()
class Invoice extends State.Atomic<Invoice>()("Invoice") {
  static rules = rules(this, ({ on, always }) => [
    on(Pay).when(() => true),
    on(Pay),
    on(Pay).when(() => false),
    always(Invoice).when(() => false),
    always(Invoice),
  ])
}
export const chart = Statechart.make(Invoice)`

const analyze = (source: string, options: ChartAdvisories = all) =>
  analyzeChartSource("shop.ts", source, options)

it("keeps every advisory optional and pins it to its unfixable rule", () => {
  expect(analyzeChartStyleSource("shop.ts", sample)).toEqual([])
  expect(analyzeChartSource("shop.ts", sample)).toEqual([])
  expect(analyze(sample, {})).toEqual([])
  const expected = [
    ["ListenerMustHaveSource", 6, "on(Pay)"],
    ["ShadowedHandler", 8, "on(Pay)"],
    ["UnconditionalSelfLoop", 10, "always(Invoice)"],
  ]
  const found = analyze(sample)
  expect(
    found.map(({ rule, line, start, end }) => [rule, line, sample.slice(start, end)]),
    "missing or misplaced advisory",
  ).toEqual(expected)
  for (const [index, key] of Object.keys(all).entries()) {
    expect(analyze(sample, { [key]: true })).toEqual([found[index]])
    expect(found[index]).toMatchObject({
      path: "shop.ts",
      column: 5,
      declaration: "Invoice",
      fixable: false,
    })
  }
  expect(analyze(sample + "\nconst = 1").every((d) => d.rule === "syntax")).toBe(true)
})

it("credits commands, internal raises and mounted sends across states, never emits or unmounted activities", () => {
  const source = `const Start = Schema.TaggedStruct("Start", {})
const Tick = Schema.TaggedStruct("Tick", {})
const Ready = Schema.TaggedStruct("Ready", {})
const Ghost = Schema.TaggedStruct("Ghost", {})
const Watch = Activity.make("Watch", { success: Schema.Never, sends: [Tick] })
const Idle = Activity.make("Idle", { success: Schema.Never, sends: [Ghost] })
const rules = Rules.of<typeof Clock>()
class Clock extends State.Compound<Clock>()("Clock") {
  static states = States.make(() => [Running])
  static rules = rules(this, ({ on, invoke }) => [invoke(Watch), on(Start).raise(Ready).emit(Ghost)])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = rules(this, ({ on }) => [on([Tick, Ready]), on(Ghost)])
}
const clock = Statechart.make(Clock, { accepts: [Start] })`
  expect(analyze(source)).toMatchObject([
    { rule: "ListenerMustHaveSource", declaration: "Running", message: expect.stringContaining("Ghost") },
  ])
  expect(analyze(source.replace("accepts: [Start]", "accepts: [Start, Ghost]"))).toEqual([])
  for (const opaque of ["accepts: open", "accepts: [...events]", "...options"])
    expect(analyze(source.replace("accepts: [Start]", opaque))).toEqual([])
  expect(analyze(source.replace("invoke(Watch)", "invoke(Imported)"))).toEqual([])
  expect(analyze(source.replace("[Running]", "[Running, Imported]"))).toEqual([])
  expect(
    analyze('import * as N from "./other.js"\n' + source.replace("[Running]", "[Running, N.Other]")),
  ).toEqual([])
  expect(analyze(source + "\nconst other = Statechart.make(Clock, { accepts: [Start] })")).toEqual(
    analyze(source),
  )
})

it("keeps priority local, treats a match as one rule and ignores guarded and eventful self targets", () => {
  const text = `const rules = Rules.of<typeof Clock>()
class Clock extends State.Compound<Clock>()("Clock") {
  static states = States.make(() => [Running])
  static rules = rules(this, ({ on }) => [on(Tick.Done)])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = rules(this, ({ on: listen, always }) => [
    listen(Tick.Done, Running).when(() => true),
    listen(Tick.Done, ({ match }) => match.when(() => false).orElse()),
    listen(Tick.Done, ({ match }) => match.when(() => true).orElse()),
    always(Running).when(isDone),
    always(Clock),
  ])
}`
  expect(analyze(text)).toMatchObject([
    {
      rule: "ShadowedHandler",
      declaration: "Running",
      message: "Tick.Done in rule 3 is already handled by rule 2",
    },
  ])
})

it("does not infer a missing sender through a named match or a static getter", () => {
  const children = "static states = States.make(() => [Running])"
  const rules = (edge: string) => `static rules = rules(this, ({ on }) => [${edge}])`
  function missing(table: string, states = children) {
    const source = `const Start = Schema.TaggedStruct("Start", {})
const Ready = Schema.TaggedStruct("Ready", {})
function choose({ match }) {
  return match.when(() => true, then => then.raise(Ready)).orElse()
}
const rules = Rules.of<typeof Clock>()
class Clock extends State.Compound<Clock>()("Clock") {
  ${states}
  static rules = rules(this, ({ on }) => [on(Ready)])
}
class Running extends State.Atomic<Running>()("Running") {
  ${table}
}
const clock = Statechart.make(Clock, { accepts: [Start] })`
    const findings = analyze(source, { unsourcedListeners: true })
    expect(findings.some((d) => d.rule === "syntax")).toBe(false)
    return findings.filter((d) => d.rule === "ListenerMustHaveSource")
  }

  expect(missing(rules("on(Start, Running)"))).toMatchObject([
    { declaration: "Clock", message: expect.stringContaining("Ready") },
  ])
  expect(missing(rules("on(Start, choose)"))).toEqual([])
  expect(missing(rules("on(Start, handlers.choose)"))).toEqual([])
  expect(
    missing("static get rules() { return rules(this, ({ on }) => [on(Start).raise(Ready)]) }"),
  ).toEqual([])
  expect(
    missing(rules("on(Start).raise(Ready)"), "static get states() { return States.make(() => [Running]) }"),
  ).toEqual([])
})

it("preserves all three graph diagnostics and the 0.1.x throwing API without sampling guards", () => {
  const Pay = Schema.TaggedStruct("Pay", {})
  const rules = Rules.of<typeof Invoice>()
  class Invoice extends State.Atomic<Invoice>()("Invoice") {
    static rules = rules(this, ({ on, always }) => [
      on(Pay).when((): boolean => {
        throw new Error("sampled")
      }),
      on(Pay),
      on(Pay, ({ match }) => match.when(() => true).orElse()),
      always(Invoice).when(() => false),
      always(Invoice),
    ])
  }
  const chart = Statechart.make(Invoice)
  expect(analyzeChart(chart)).toEqual([])
  expect(analyzeChart(chart, {})).toEqual([])
  const findings = analyzeChart(chart, all)
  expect(findings).toEqual([
    { _tag: "ShadowedHandler", path: "", detail: "Pay in rule 3 is already handled by rule 2" },
    {
      _tag: "UnconditionalSelfLoop",
      path: "",
      detail: "always targets Invoice. Add a guard or wait for an event.",
    },
    { _tag: "ListenerMustHaveSource", path: "", detail: "Pay" },
  ])
  for (const options of [
    all,
    { unsourcedListeners: true },
    { shadowedHandlers: true },
    { unconditionalSelfLoops: true },
  ])
    expect(analyzeChart(chart, options)).toEqual(issues(chart, options))
  expect(check(chart).chart).toBe(chart)
  expect(() => check(chart, all)).toThrow(expect.objectContaining({ context: findings }))
})

it("resolves qualified senders and keeps identical placement events separate", () => {
  const Review = Component.make(({ namespace }) => {
    const events = namespace(
      Schema.Union([
        Schema.TaggedStruct("Approve", {}),
        Schema.TaggedStruct("Ready", {}),
        Schema.TaggedStruct("Start", {}),
      ]),
    )
    const Watch = Activity.make("Watch", { success: Schema.Never, sends: [events.Start] })
    const rules = Rules.of<typeof Review>()
    class Review extends State.Atomic<Review>()("Review") {
      static rules = rules(this, ({ on, invoke }) => [
        invoke(Watch),
        on(events.Start).raise(events.Ready, () => ({})),
        on(events.Ready),
        on(events.Approve),
      ])
    }
    return Review
  })
  class Desk extends State.Parallel<Desk>()("Desk") {
    static states = States.make(() => [Legal, Editorial])
  }
  class Legal extends Review.as<Legal>()("Legal") {}
  class Editorial extends Review.as<Editorial>()("Editorial") {}
  const desk = Statechart.make(Desk, { accepts: [Legal.events.Approve] })
  expect(analyzeChart(desk, all)).toEqual([
    { _tag: "ListenerMustHaveSource", path: "Editorial", detail: "Editorial/Approve" },
  ])
})
