import { Rules, Simulator, State, Statechart, States, Violation } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { available, inspect, send, start } from "../src/demos/dataAndFacets/lifetime.js"
import * as startup from "../src/demos/dataAndFacets/startup.js"
import {
  Canary,
  Deployment,
  Full,
  Live,
  Preflight,
  RolledBack,
  Rollout,
  Telemetry,
  Traffic,
  read,
} from "../src/lessons/wave2a/charts/deployment.js"
import { dataAndFacets } from "../src/lessons/wave2a/data-and-facets.js"

it("preserves published fragments and two labs on the reference page", () => {
  const { lesson } = dataAndFacets
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.beats).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "state-scoped-data",
    "state-owns-the-lifetime",
    "schemas-defaults-and-types",
    "initialization-covers-the-active-path",
    "supplying-data-on-transitions",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(lesson.proseSections.find((s) => s.headingAlias === "beat-1")?.id).toBe("state-owns-the-lifetime")
  expect(blocks.filter((b) => b._tag === "Subheading" && b.id)).toMatchObject([
    { id: "state-scoped-lifetimes", headingAlias: "beat-2" },
    { id: "startup-seeding", headingAlias: "beat-3" },
  ])
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  expect(blocks.filter((b) => b._tag === "Table").map((b) => b.rows.length)).toEqual([2, 7, 5])
  expect(JSON.stringify(blocks)).not.toContain("—")
  const listings = blocks.filter((b) => b._tag === "Code")
  expect(listings).toHaveLength(7)
  for (const { code } of listings) expect(code).not.toMatch(/from "\.|\bdeclare\b|@ts-|\bas any\b/u)
})

it.each(["data-and-facets-01", "data-and-facets-02", "data-and-facets-03"])(
  "loads the standalone PackingList program for a cold visit to %s",
  async (example) => {
    const browser = createBrowserCatalog()
    const route = SiteRoute.Playground({ search: { example } })
    await browser.loader(route)?.()
    const program = browser.catalog.getPlaygroundExample(example)!
    expect(program.lessonId).toBe(dataAndFacets.lesson.id)
    expect(program.beatId).toBeUndefined()
    expect(program.sourceCode).toContain("export const PackingListChart")
    expect(program.sourceCode).toContain(
      example.endsWith("03")
        ? "new Collecting({ items: input.initialItems })"
        : "Schema.withConstructorDefault",
    )
    expect(program.sourceCode.includes("export const finish")).toBe(example.endsWith("02"))
  },
)

it("retains parent and peer instances across a child transition, then drops every exited facet", () => {
  const first = start()
  expect(first.snapshot.seq).toBe(1)
  const root = Option.getOrThrow(first.snapshot.at(Deployment))
  expect(root).toMatchObject({ deploymentId: "dep-204", service: "checkout-api", commitSha: "9f3a1c2" })
  expect(first.snapshot.at(Preflight)).toEqual(
    Option.some(new Preflight({ requestedBy: "maya", checksPassed: 0 })),
  )
  expect(read(first.snapshot).canary).toEqual(Option.none())
  expect(available(first)).toMatchObject({
    RecordCheck: true,
    StartRollout: true,
    Promote: false,
    Rollback: false,
  })
  const checked = send(first, "RecordCheck")
  expect(Option.getOrThrow(checked.snapshot.at(Preflight)).checksPassed).toBe(1)
  const entered = send(checked, "StartRollout")
  expect(entered.snapshot.at(Preflight)).toEqual(Option.none())
  expect(entered.snapshot.configuration).toEqual([
    "",
    "Rollout",
    "Rollout.Traffic",
    "Rollout.Traffic.Canary",
    "Rollout.Telemetry",
  ])
  expect(Option.getOrThrow(read(entered.snapshot).canary)).toMatchObject({
    minPercent: 10,
    maxPercent: 25,
    retries: 0,
    span: 15,
  })
  const bumped = send(entered, "BumpCanary")
  expect(Option.getOrThrow(bumped.snapshot.at(Canary))).toMatchObject({
    minPercent: 25,
    maxPercent: 50,
    retries: 1,
    span: 25,
  })
  const muted = send(bumped, "MuteAlerts")
  const promoted = send(muted, "Promote")
  expect(read(promoted.snapshot).canary).toEqual(Option.none())
  expect(promoted.snapshot.at(Full)).toEqual(Option.some(new Full({ promotedBy: "sam" })))
  expect(Option.getOrThrow(promoted.snapshot.at(Telemetry)).alertsMuted).toBe(true)
  for (const state of [Deployment, Rollout, Traffic, Telemetry] as const)
    expect(Option.getOrThrow(promoted.snapshot.at(state))).toBe(Option.getOrThrow(muted.snapshot.at(state)))
  expect(
    Object.fromEntries(inspect(promoted, muted.snapshot).map((row) => [row.name, row.badge])),
  ).toMatchObject({
    Deployment: "Survived",
    Rollout: "Survived",
    Telemetry: "Survived",
    Canary: "Exited → None",
    Full: "Entered fresh",
  })
  const live = send(promoted, "Complete")
  expect(live.snapshot.states).toEqual([root, new Live({ finishedBy: "sam" })])
  for (const run of [muted, promoted]) {
    const rolled = send(run, "Rollback")
    expect(rolled.snapshot.states).toEqual([root, new RolledBack({ reason: "p99 latency spike" })])
    for (const state of [Rollout, Traffic, Canary, Full, Telemetry] as const)
      expect(rolled.snapshot.at(state)).toEqual(Option.none())
    const retry = send(rolled, "RetryRollout")
    expect(Option.getOrThrow(read(retry.snapshot).deployment)).toBe(root)
    expect(read(retry.snapshot).rollback).toEqual(Option.none())
    expect(Option.getOrThrow(read(retry.snapshot).canary).retries).toBe(0)
    expect(Option.getOrThrow(retry.snapshot.at(Telemetry)).alertsMuted).toBe(false)
    expect(retry.snapshot.states).toEqual(entered.snapshot.states)
    expect(Option.getOrThrow(retry.snapshot.at(Rollout))).not.toBe(
      Option.getOrThrow(run.snapshot.at(Rollout)),
    )
  }
})

it("retains the final configuration and facets through interruption", () => {
  const running = send(start(), "StartRollout")
  const stopped = Result.getOrThrow(running.interrupt()).snapshot
  expect(stopped._tag).toBe("Interrupted")
  expect(stopped.configuration).toEqual(running.snapshot.configuration)
  expect(stopped.at(Canary)).toEqual(running.snapshot.at(Canary))
})

it.each(["api-v42", "billing-v19"] as const)(
  "seeds both regions of %s and encodes only the wire value",
  (name) => {
    const run = startup.start(name)
    const input = startup.presets[name]
    expect(run.snapshot.seq).toBe(1)
    expect(run.snapshot).not.toHaveProperty("input")
    expect(JSON.stringify(run.snapshot.states)).not.toContain(input.changeTicket)
    expect(run.snapshot.at(startup.Deployment)).toEqual(
      Option.some(
        new startup.Deployment({ deploymentId: name, service: input.service, commitSha: input.commitSha }),
      ),
    )
    expect(Option.getOrThrow(run.snapshot.at(Rollout)).channel).toBe(input.channel)
    expect(run.snapshot.at(Traffic)).toEqual(Option.some(new Traffic()))
    expect(Option.getOrThrow(run.snapshot.at(Telemetry)).dashboardUrl).toBe(input.dashboardUrl)
    const { props, facet, encoded } = startup.shapes(run, name)
    expect(props).toEqual({
      minPercent: input.minPercent,
      maxPercent: input.maxPercent,
      maxErrorBps: input.maxErrorBps,
    })
    expect(facet).toBeInstanceOf(Canary)
    expect(facet).toMatchObject({
      ...props,
      _tag: "Canary",
      retries: 0,
      span: input.maxPercent - input.minPercent,
    })
    expect(encoded).toEqual({
      ...props,
      _tag: "Canary",
      maxErrorBps: String(input.maxErrorBps),
      retries: 0,
    })
    expect(Schema.decodeSync(Canary)(encoded)).toEqual(facet)
    expect(() => Schema.decodeSync(Canary)({ ...encoded, maxPercent: 101 })).toThrow(/maxPercent/u)
  },
)

it("rejects the inverted window at maxPercent without publishing or changing the prior facet", () => {
  const run = Result.getOrThrow(startup.update(startup.start("billing-v19"), "10..50%"))
  const before = Option.getOrThrow(run.snapshot.at(Canary))
  expect(before).toMatchObject({ minPercent: 10, maxPercent: 50, maxErrorBps: 10, retries: 1 })
  const invalid = startup.update(run, "80..20%")
  if (Result.isSuccess(invalid)) throw new Error("Invalid update committed")
  expect(startup.validationIssues(invalid.failure)).toEqual([
    { path: ["maxPercent"], message: "must stay within 0..100 and be >= minPercent" },
  ])
  expect(run.snapshot.seq).toBe(2)
  expect(Option.getOrThrow(run.snapshot.at(Canary))).toBe(before)
  expect(Result.getOrThrow(startup.update(run, "10..50%")).snapshot.seq).toBe(3)
})

it("accepts a structurally identical seed in TypeScript but rejects its constructor at boot", () => {
  const fields = { channel: Schema.String }
  class Mounted extends State.Atomic<Mounted>()("Channel", fields) {}
  class Foreign extends State.Atomic<Foreign>()("Channel", fields) {}
  const chart = Statechart.make(Mounted, {
    input: Schema.Void,
    init: () => [new Foreign({ channel: "stable" })],
  })
  const boot = Effect.runSync(Effect.result(Simulator.make(chart, { input: undefined })))
  expect(Option.getOrThrow(Result.getFailure(boot))._tag).toBe("SeedMustBeInitiallyEntered")
})

it("detects an omitted init at assembly without calling it", () => {
  const { stage, tuple, error } = startup.probe("api-v42", "Omit init")
  expect(stage).toBe("Assembly")
  expect(tuple).toEqual([])
  expect(error._tag).toBe("InitiallyEnteredStatesNeedSeeds")
})

it("reports the actual boot failure when init omits Telemetry", () => {
  const { stage, tuple, error } = startup.probe("api-v42", "Drop Telemetry seed")
  expect(stage).toBe("Boot")
  expect(tuple).toEqual(["Deployment", "Rollout", "Canary"])
  expect(error._tag).toBe("SimulatorDefect")
  expect(startup.validationIssues(error)).toEqual([{ path: ["dashboardUrl"], message: "Missing key" }])
})

it.each([
  ["Seed RolledBack", "SeedMustBeInitiallyEntered"],
  ["Duplicate Canary", "DuplicateSeed"],
  ["Omit input schema", "InitRequiresInput"],
] as const)("rejects the %s probe with a real Violation", (fault, law) => {
  const { error } = startup.probe("billing-v19", fault)
  expect(error).toBeInstanceOf(Violation)
  expect(error._tag).toBe(law)
})

it("rejects a missing entry producer during assembly even from untyped callers", () => {
  const Promote = Schema.TaggedStruct("Promote", {})
  const rules = Rules.of<typeof Phase>()
  class Phase extends State.Compound<Phase>()("Phase") {
    static states = States.make(() => [Trial, Accepted])
  }
  class Trial extends State.Atomic<Trial>()("Trial") {
    static rules = rules(this, ({ on }) => [
      // @ts-expect-error EnteredStatesNeedProducers
      on(Promote, Accepted),
    ])
  }
  class Accepted extends State.Atomic<Accepted>()("Accepted", { promotedBy: Schema.String }) {}
  expect(() => Statechart.make(Phase)).toThrow(/TargetOfFieldedStateNeedsProducer/u)
})
