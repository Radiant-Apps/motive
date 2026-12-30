import { Activity, ModelCheck, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { type Effect, Exit, Schema } from "effect"

const Cache = Resource.make("Cache", { key: Schema.String, resource: Schema.Int })
const Pool = Cache.slot("Pool")
const LocalPool = Cache.as("LocalPool")
const Read = Activity.make("Read", {
  input: Schema.Struct({ entry: Cache.Input }),
  success: Schema.Int,
})
const input = () => ({ entry: Cache.acquire("item-1") })

function stranded() {
  class Failed extends State.Atomic<Failed>()("Failed", { reason: Resource.UnavailableReason }) {}
  return Failed
}

function defineCacheReader(binding: "open" | "local", fixed: boolean) {
  const rules = Rules.of<typeof CacheReader>()
  class CacheReader extends State.Compound<CacheReader>()("CacheReader") {
    static states = States.make(() => [Reading, Finished, fixed ? Failed : Stuck])
    static rules =
      binding === "local" ? rules(this, ({ provide }) => [provide(LocalPool, { capacity: 1 })]) : undefined
  }
  class Reading extends State.Atomic<Reading>()("Reading") {
    static rules = rules(this, ({ invoke, on }) => [
      binding === "open" ? invoke(Read, input).using(Pool) : invoke(Read, input),
      on(Read.Done, Finished, ({ event }) => event.value),
      fixed
        ? on(Read.Error, Failed, ({ event }) => event.error.reason)
        : on(Read.Error, Stuck, ({ event }) => ({ reason: event.error.reason })),
    ])
  }
  class Finished extends State.Done<Finished>()("Finished", Schema.Int) {}
  class Failed extends State.Error<Failed>()("Failed", Resource.UnavailableReason) {}
  const Stuck = stranded()
  return Statechart.make(CacheReader)
}

const CacheReaderChart = defineCacheReader("open", true)
const ClosedCacheReaderChart = defineCacheReader("local", true)
const StuckReaderChart = defineCacheReader("local", false)
const unavailable = Resource.Unavailable(Cache).make({
  resource: "Cache",
  key: "item-1",
  path: ["entry"],
  permits: 1,
  reason: "Busy",
})
const readerModel = {
  activities: { Read: [Exit.succeed(42), Exit.fail(unavailable)] },
  deadlocks: true,
}

function defineHarness(fixed: boolean) {
  const rules = Rules.of<typeof Harness>()
  class Harness extends State.Compound<Harness>()("Harness") {
    static states = States.make(() => [Running, Complete, fixed ? Unavailable : Degraded])
    static rules = rules(this, ({ provide }) => [provide(LocalPool, { capacity: 1 })])
  }
  class Running extends State.Atomic<Running>()("Running") {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(CacheReaderChart).bind(CacheReaderChart.Pool, LocalPool),
      on(CacheReaderChart.Done, Complete),
      fixed ? on(CacheReaderChart.Error, Unavailable) : on(CacheReaderChart.Error, Degraded),
    ])
  }
  class Complete extends State.Done<Complete>()("Complete") {}
  class Unavailable extends State.Done<Unavailable>()("Unavailable") {}
  class Degraded extends State.Atomic<Degraded>()("Degraded") {}
  return Statechart.make(Harness)
}

const HarnessChart = defineHarness(false)
const FixedHarnessChart = defineHarness(true)
const parentModel = {
  children: { CacheReader: [Exit.succeed(42), Exit.fail("Busy")] },
  deadlocks: true,
} satisfies ModelCheck.Options<typeof HarnessChart>

type Search = Effect.Effect<
  ModelCheck.Report<Statechart.AnyStatechart>,
  ModelCheck.Error | ModelCheck.ModelCheckFailure
>
export const checkParent: Search = ModelCheck.explore(HarnessChart, parentModel)
export const checkReader: Search = ModelCheck.explore(StuckReaderChart, readerModel)
export const verifyReader: Search = ModelCheck.verify(ClosedCacheReaderChart, readerModel)
export const verifyOpenSlot: Search = ModelCheck.verify(FixedHarnessChart, parentModel)

// Compare those checks with the same rules and only a successful outcome.
export const requirements = CacheReaderChart.resourceRequirements

export function experiment(
  mode: "open" | "child" | "parent",
  fixed: boolean,
  both: boolean,
): {
  machine: Statechart.AnyStatechart
  search: Search
} {
  if (mode === "open")
    return {
      machine: CacheReaderChart,
      search: ModelCheck.explore(CacheReaderChart, readerModel),
    }
  if (mode === "child") {
    const machine = fixed ? ClosedCacheReaderChart : StuckReaderChart
    const success = { activities: { Read: [Exit.succeed(42)] }, deadlocks: true }
    return {
      machine,
      search: both ? (fixed ? verifyReader : checkReader) : ModelCheck.explore(machine, success),
    }
  }
  const machine = fixed ? FixedHarnessChart : HarnessChart
  const success = { children: { CacheReader: [Exit.succeed(42)] }, deadlocks: true }
  return {
    machine,
    search: both ? (fixed ? verifyOpenSlot : checkParent) : ModelCheck.explore(machine, success),
  }
}
