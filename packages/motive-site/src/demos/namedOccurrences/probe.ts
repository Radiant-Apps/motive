import { Activity, Resource, Rules, State, Statechart, States, Timer, Violation } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"
import { RenderAsset, Thumbnail } from "./release.js"

const AssetPool = Resource.make("AssetPool", { key: Schema.String, resource: Schema.String })
const FastPool = AssetPool.as("Fast")
const Deadline = Timer.relative("Deadline")
class ReviewTask extends State.Atomic<ReviewTask>()("ReviewTask") {}
const ReviewChart = Statechart.make(ReviewTask)
const input = () => ({ variant: "hero", width: 1600 })

// Dynamically supplied strings exercise the declaration-time guards. The
// corresponding literal calls are type-checked in docs-compile.test.ts.
function activity(name: string, copy = false) {
  const site = copy ? { ...Thumbnail } : RenderAsset.as(name)
  class Demo extends State.Atomic<Demo>()("Demo") {
    static rules = Rules.of<typeof Demo>()(this, ({ invoke, on }) => [
      invoke(site, input),
      on(site.Done),
      on(site.Error),
    ])
  }
  return Statechart.make(Demo)
}

function provider(name: string, copy = false) {
  const site = copy ? { ...FastPool } : AssetPool.as(name)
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

type Preset = readonly [string, string, () => Statechart.AnyStatechart]
interface Group {
  readonly label: string
  readonly presets: readonly [Preset, ...Preset[]]
}
export const groups: readonly Group[] = [
  {
    label: "Alias Naming",
    presets: [
      ["hero", 'RenderAsset.as("Hero")', () => activity("Hero")],
      ["reserved", 'RenderAsset.as("RenderAsset")', () => activity("RenderAsset")],
      ["empty", 'RenderAsset.as("")', () => activity("")],
      ["dotted", 'RenderAsset.as("hero.v2")', () => activity("hero.v2")],
      ["pool", 'AssetPool.as("AssetPool")', () => provider("AssetPool")],
      ["poolDot", 'AssetPool.as("fast.pool")', () => provider("fast.pool")],
    ],
  },
  {
    label: "Same-State Namespaces",
    presets: [
      ["child", '+ ReviewChart.as("Audit")', () => sameState("Child")],
      ["timer", '+ Deadline.as("Audit")', () => sameState("Timer")],
      ["resource", '+ AssetPool.as("Audit")', () => sameState("Resource")],
    ],
  },
  {
    label: "Object Identity & Reuse",
    presets: [
      ["reuse", "Draft + Review · same Thumbnail", reuseSite],
      ["listener", "Same Check + on(Check.Done)", () => checks(true)],
      ["distinct", 'Draft + Review · two .as("Check") calls', () => checks(false)],
      ["spread", "{ ...Thumbnail }", () => activity(Thumbnail.name, true)],
      ["spreadPool", "{ ...FastPool }", () => provider(FastPool.name, true)],
    ],
  },
] as const

// The compiler escapes the slash between chart and state when nesting a
// state ID in a mount ID. A root has an empty state path.
function readablePath(text: string) {
  return text.replace(/%2f(?=\/)/gu, "").replaceAll("%2f", "/")
}

export function probe(id: string) {
  const group = groups.find(({ presets }) => presets.some(([key]) => key === id))!
  const [, label, assemble] = group.presets.find(([key]) => key === id)!
  try {
    const mounts = compile(assemble()).mounts.map((mount) => readablePath(mount.id))
    return { id, group, label, ok: true, mounts } as const
  } catch (error) {
    if (!(error instanceof Violation)) throw error
    const stage = group === groups[0] ? "Runtime" : "Assembly"
    const literal = error._tag === "OccurrenceNameReserved" || error._tag === "InvalidOccurrenceName"
    return {
      id,
      group,
      label,
      ok: false,
      stage,
      literal,
      tag: error._tag,
      message: readablePath(error.message),
    } as const
  }
}
