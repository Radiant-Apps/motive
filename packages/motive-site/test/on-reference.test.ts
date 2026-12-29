import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
import { HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { inspectVault, sendVault, startVault } from "../src/demos/on/vaultChart.js"
import { on as reference } from "../src/lessons/wave2b/on.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

it("refuses inactive listeners without advancing or replacing the sealed snapshot", () => {
  const start = startVault()
  for (const command of ["Lock", "Ping", "EmergencySeal"]) {
    const refused = sendVault(start, command)
    expect(refused.snapshot).toBe(start.snapshot)
    expect(inspectVault(refused)).toMatchObject({
      command,
      outcome: "Refused",
      before: 1,
      after: 1,
      exits: [],
      entries: [],
      declined: false,
    })
  }
})

it("distinguishes a retained parent update from fresh self-entry", () => {
  const open = sendVault(startVault(), "Unlock")
  expect(inspectVault(open)).toMatchObject({
    outcome: "Handled",
    before: 1,
    after: 2,
    exits: ["Sealed"],
    entries: ["Open"],
    winner: { source: "Sealed", form: "Single target + producer" },
  })
  expect(open.snapshot.states[1]).toMatchObject({ _tag: "Open", badge: "Ada", unlocks: 1 })
  const ping = sendVault(open, "Ping")
  expect(inspectVault(ping)).toMatchObject({
    outcome: "Handled",
    before: 2,
    after: 3,
    exits: [],
    entries: [],
    winner: { source: "Open", form: "Targetless on(E)", status: "matched" },
  })
  expect(ping.snapshot.states[0]).toMatchObject({ _tag: "Vault", pings: 1 })
  expect(ping.snapshot.states[1]).toBe(open.snapshot.states[1])
  const fresh = sendVault(ping, "Unlock")
  expect(inspectVault(fresh)).toMatchObject({
    outcome: "Handled",
    before: 3,
    after: 4,
    exits: ["Open"],
    entries: ["Open"],
    winner: { source: "Open", form: "Self-target .reenter()" },
  })
  expect(fresh.snapshot.states[1]).toMatchObject({ badge: "Sam", unlocks: 2 })
  expect(sendVault(fresh, "Unlock").snapshot.states[1]).toMatchObject({ badge: "Ada", unlocks: 3 })
  for (const [command, note] of [
    ["Lock", "locked"],
    ["EmergencySeal", "alarm"],
  ] as const) {
    const locked = sendVault(fresh, command)
    expect(locked.snapshot.states[1]).toMatchObject({ _tag: "Sealed", note })
    expect(inspectVault(locked)).toMatchObject({
      outcome: "Handled",
      exits: ["Open"],
      entries: ["Sealed"],
      winner: { form: "Tuple on([Lock, EmergencySeal])" },
    })
  }
})

it("enters both inspection regions and excludes Unlock even when its guard declines", () => {
  const audit = sendVault(startVault(), "Audit")
  expect(audit.snapshot.states).toMatchObject([
    { _tag: "Vault", pings: 0 },
    { _tag: "Inspecting", inspector: "Lin" },
    { _tag: "DoorCheck", bolt: "checked" },
    { _tag: "SensorCheck", seal: "armed" },
  ])
  expect(inspectVault(audit)).toMatchObject({
    outcome: "Handled",
    exits: ["Sealed"],
    entries: ["Inspecting", "DoorCheck", "SensorCheck"],
    winner: { form: "Parallel multi-target pair list" },
    rules: [{ status: undefined }, { status: undefined }],
  })
  const refused = sendVault(audit, "Unlock")
  expect(refused.snapshot).toBe(audit.snapshot)
  expect(inspectVault(refused)).toMatchObject({
    outcome: "Refused",
    declined: true,
    rules: [
      { code: "on(Unlock).when(() => false)", status: "declined" },
      { code: "on(AllVaultEvents, Sealed).except([Unlock], …)", status: "excluded" },
    ],
    before: 2,
    after: 2,
    winner: undefined,
  })
  for (const command of ["Ping", "Lock", "EmergencySeal", "Audit"]) {
    const result = sendVault(refused, command)
    expect(inspectVault(result)).toMatchObject({
      outcome: "Handled",
      before: 2,
      after: 3,
      winner: { form: "Complement .except([Unlock])" },
      exits: ["SensorCheck", "DoorCheck", "Inspecting"],
      entries: ["Sealed"],
    })
    expect(result.snapshot.states[1]).toMatchObject({ _tag: "Sealed", note: "complement:" + command })
  }
})

const A = Schema.TaggedStruct("A", {})
const B = Schema.TaggedStruct("B", {})
const C = Schema.TaggedStruct("C", {})
const All = Schema.Union([A, B])

it("checks complements against the whole alphabet and exact sibling set at assembly", () => {
  const wide = Rules.of<typeof Wider>()
  class Wider extends State.Atomic<Wider>()("Wider") {
    static rules = wide(this, ({ on }) => [on(A), on(All).except([A]), on(C)])
  }
  expect(() => Statechart.make(Wider)).toThrow("UnionMustCoverAlphabet")
  const wrong = Rules.of<typeof Siblings>()
  class Siblings extends State.Atomic<Siblings>()("Siblings") {
    static rules = wrong(this, ({ on }) => [on(A), on(All).except([B])])
  }
  expect(() => Statechart.make(Siblings)).toThrow("UnionExclusionsMustMatchSiblings")
  const repeated = Rules.of<typeof Repeated>()
  class Repeated extends State.Atomic<Repeated>()("Repeated") {
    static rules = repeated(this, ({ on }) => [on(A), on(All).except([A]), on(All).except([A])])
  }
  expect(() => Statechart.make(Repeated)).toThrow("OneUnionPerTransitionList")
})

it("also checks missing producers at assembly if the type error is bypassed", () => {
  const rules = Rules.of<typeof Safe>()
  class Safe extends State.Compound<Safe>()("Safe") {
    static states = States.make(() => [Closed, Open])
  }
  class Closed extends State.Atomic<Closed>()("Closed") {
    static rules = rules(this, ({ on }) => [
      // @ts-expect-error EnteredStatesNeedProducers
      on(A, Open),
    ])
  }
  class Open extends State.Atomic<Open>()("Open", { badge: Schema.String }) {}
  expect(() => Statechart.make(Safe)).toThrow("TargetOfFieldedStateNeedsProducer")
})

// The rule callbacks are lazy. Only typecheck these intentionally invalid edges.
const rules = Rules.of<typeof Panel>()
class Panel extends State.Compound<Panel>()("Panel") {
  static states = States.make(() => [Idle, Busy, Pair])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    // @ts-expect-error TransitionPropsTargetMustBeEntered
    on(A, Busy, [
      [Busy, () => ({ n: 1 })],
      [Panel, () => ({})],
    ]),
    // @ts-expect-error ParallelTargetsNeedProducerPairs
    on(A, [Left, Right], () => ({})),
    // @ts-expect-error UnionEdgeProducerBelongsToExcept
    on(All, Busy, () => ({ n: 1 })),
    // @ts-expect-error ReentryNeedsTarget
    on(A).reenter(),
    // @ts-expect-error ReentryMustTargetSourceOrDescendant
    on(A, Pair).reenter(),
    on(A)
      .when(() => true)
      .emit(B)
      // @ts-expect-error GuardMayAppearOnce
      .when(() => false),
  ])
}
class Busy extends State.Atomic<Busy>()("Busy", { n: Schema.Int }) {
  static rules = rules(this, ({ on }) => [
    // @ts-expect-error ReentryNeedsProducer
    on(A, Busy).reenter(),
  ])
}
class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Left, Right])
}
class Left extends State.Atomic<Left>()("Left") {}
class Right extends State.Atomic<Right>()("Right") {}

it("renders Sealed before hydration and publishes the lab, headings and diagnostics", async () => {
  const { lesson } = reference
  const path = "/docs/" + lesson.id
  const initialRoute = Option.getOrThrow(SiteRoute.parse(path))
  const catalog = createSiteCatalog()
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute }))
  expect(page.failures).toEqual([])
  expect(page.html).toContain('data-explorable="on"')
  expect(page.html).toContain(">Sealed<")
  expect(page.html).toContain("<h3>Rules on <code>Sealed</code></h3>")
  expect(page.html).not.toContain("data-primary=")
  expect(page.html).toContain("on(Unlock, Open, …)")
  expect(page.html).not.toMatch(/class="ms-eyebrow"|\*\*|—/u)
  const browser = createBrowserCatalog()
  await browser.loader(initialRoute)?.()
  expect(browser.catalog.getLesson(lesson.id)).toBe(lesson)
  const { records } = buildSearchIndex(catalog)
  const { summary, full } = generateLlmsTxt(catalog)
  expect(lesson.proseSections).toHaveLength(7)
  const signatures = lesson.proseSections
    .flatMap((section) => section.blocks)
    .find((block) => block._tag === "Code")!
  expect(signatures.code).toContain("export const ExtendedVaultChart")
  expect(signatures.code).toContain("on(AllVaultEvents, Sealed).except([Unlock]")
  expect(signatures.code.split("\n").filter((line) => line.length > 82)).toEqual([])
  for (const section of lesson.proseSections) {
    const href = path + "#" + section.id
    const record = records.find((item) => item.href === href)!
    expect(record.title).toBe(section.heading)
    expect(full).toContain("### " + section.heading)
  }
  const lab = lesson.proseSections.find((section) => section.id === "live-lab")!
  const block = lab.blocks.find((item) => item._tag === "Explorable")!
  const href = path + "#" + lab.id
  expect(records.find((item) => item.href === href)!.body).toContain(plainText(block.outcome))
  for (const text of [summary, full]) {
    expect(text).toContain("[" + block.title + "](" + href + ")")
    expect(text).toContain(block.outcome)
  }
  const entry = records.find((item) => item.href === path)!
  for (const diagnostic of lesson.diagnostics) {
    expect(entry.diagnostics).toContain(diagnostic)
    expect(records.find((item) => item.href === path + "#diagnostics")!.body).toContain(diagnostic)
    expect(full).toContain(diagnostic)
  }
})
