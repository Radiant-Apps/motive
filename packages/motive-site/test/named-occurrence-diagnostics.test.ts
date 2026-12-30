import { Activity, Resource, Rules, State, Statechart, States, Timer, Violation } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"
import { expect, it } from "vitest"
import { RenderAsset, Thumbnail } from "../src/demos/namedOccurrences/release.js"

const AssetPool = Resource.make("AssetPool", { key: Schema.String, resource: Schema.String })
const FastPool = AssetPool.as("Fast")
const Deadline = Timer.relative("Deadline")
class ReviewTask extends State.Atomic<ReviewTask>()("ReviewTask") {}
const ReviewChart = Statechart.make(ReviewTask)
const input = () => ({ variant: "hero", width: 1600 })

function activity(site: ReturnType<typeof RenderAsset.as>) {
  class Demo extends State.Atomic<Demo>()("Demo") {
    static rules = Rules.of<typeof Demo>()(this, ({ invoke, on }) => [
      invoke(site, input),
      on(site.Done),
      on(site.Error),
    ])
  }
  return Statechart.make(Demo)
}

function provider(site: typeof FastPool) {
  class Demo extends State.Atomic<Demo>()("Demo") {
    static rules = Rules.of<typeof Demo>()(this, ({ provide }) => [provide(site)])
  }
  return Statechart.make(Demo)
}

function sameState(kind: "Child" | "Timer" | "Resource") {
  const Audit = RenderAsset.as("Audit")
  const child = ReviewChart.as("Audit")
  const timer = Deadline.as("Audit")
  const pool = AssetPool.as("Audit")
  class Working extends State.Atomic<Working>()("Working") {
    static rules = Rules.of<typeof Working>()(this, ({ invoke, spawn, arm, provide, on }) => [
      invoke(Audit, input),
      on(Audit.Done),
      on(Audit.Error),
      ...(kind === "Child"
        ? [spawn(child)]
        : kind === "Timer"
          ? [arm(timer), on(timer.Done)]
          : [provide(pool)]),
    ])
  }
  return Statechart.make(Working)
}

// An outcome listener would have to resolve the duplicate object first,
// producing AmbiguousInjection before the placement check runs.
function reuseSite() {
  const WatchAsset = Activity.make("WatchAsset", { success: Schema.Never })
  const thumbnail = WatchAsset.as("Thumbnail")
  const rules = Rules.of<typeof Demo>()
  class Demo extends State.Compound<Demo>()("Demo") {
    static states = States.make(() => [Draft, Review])
  }
  class Draft extends State.Atomic<Draft>()("Draft") {
    static rules = rules(this, ({ invoke }) => [invoke(thumbnail)])
  }
  class Review extends State.Atomic<Review>()("Review") {
    static rules = rules(this, ({ invoke }) => [invoke(thumbnail)])
  }
  return Statechart.make(Demo)
}

function checks(shared: boolean) {
  const draft = RenderAsset.as("Check")
  const review = shared ? draft : RenderAsset.as("Check")
  const rules = Rules.of<typeof Demo>()
  class Demo extends State.Compound<Demo>()("Demo") {
    static states = States.make(() => [Draft, Review])
  }
  class Draft extends State.Atomic<Draft>()("Draft") {
    static rules = rules(this, ({ invoke, on }) => [invoke(draft, input), on(draft.Done), on(draft.Error)])
  }
  class Review extends State.Atomic<Review>()("Review") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(review, input),
      on(review.Done),
      on(review.Error),
    ])
  }
  return Statechart.make(Demo)
}

function violation(run: () => unknown) {
  try {
    run()
  } catch (error) {
    if (!(error instanceof Violation)) throw error
    return error
  }
  throw new Error("Expected a violation")
}

it("rejects reserved and invalid dynamic names at .as()", () => {
  const alias = (name: string) => RenderAsset.as(name)
  const pool = (name: string) => AssetPool.as(name)
  for (const [tag, run] of [
    ["OccurrenceNameReserved", () => alias("RenderAsset")],
    ["InvalidOccurrenceName", () => alias("")],
    ["InvalidOccurrenceName", () => alias("hero.v2")],
    ["ResourceNameReserved", () => pool("AssetPool")],
    ["InvalidResourceName", () => pool("fast.pool")],
  ] as const) {
    expect(violation(run)).toMatchObject({ _tag: tag, message: expect.stringContaining(tag) })
  }
})

it("rejects namespace collisions, reused handles and spread copies at Statechart.make", () => {
  for (const [tag, run] of [
    ["DuplicateOccurrence", () => sameState("Child")],
    ["OccurrenceMountsAtMostOnce", reuseSite],
    ["AmbiguousInjection", () => checks(true)],
    ["InvalidOccurrence", () => activity({ ...Thumbnail })],
    ["ResourceSiteRequired", () => provider({ ...FastPool })],
  ] as const) {
    expect(violation(run)).toMatchObject({ _tag: tag, message: expect.stringContaining(tag) })
  }
})

it("distinguishes mounts by state and namespace", () => {
  for (const [chart, paths] of [
    [activity(RenderAsset.as("Hero")), ["/Activity/Hero"]],
    [sameState("Timer"), ["/Activity/Audit", "/Timer/Audit"]],
    [sameState("Resource"), ["/Activity/Audit", "/Provider/Audit"]],
    [checks(false), ["Draft/Activity/Check", "Review/Activity/Check"]],
  ] as const) {
    const ids = compile(chart).mounts.map((mount) => decodeURIComponent(mount.id))
    expect(ids).toHaveLength(paths.length)
    expect(new Set(ids).size).toBe(paths.length)
    for (const path of paths)
      expect(ids.some((id) => id.startsWith("mount:state:") && id.endsWith(path))).toBe(true)
  }
})
