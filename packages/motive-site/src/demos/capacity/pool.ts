import {
  Activity,
  Resource,
  type ResourceLedger,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
} from "@radiantops/motive"
import { Effect, Layer, Option, Queue, Schema } from "effect"
import { resizeTo } from "./disciplines.js"

const request = { key: Schema.String, permits: Schema.Int }
const Try = Schema.TaggedStruct("Try", request)
const Enqueue = Schema.TaggedStruct("Queue", {})
const Cancel = Schema.TaggedStruct("Cancel", {})
const Resize = Schema.TaggedStruct("Resize", { capacity: Resource.Capacity })
const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String })
const HoldNode = Activity.make("HoldNode", {
  input: Schema.Struct({ slot: RenderPool.Input }),
  success: Schema.Never,
})
const FailFast = Activity.make("FailFast", {
  input: Schema.Struct({ slot: RenderPool.Input }),
  success: Schema.Void,
})
const WhileQueued = FailFast.as("WhileQueued")
const Wait = Activity.make("Wait", {
  input: Schema.Struct({ slot: RenderPool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const rules = Rules.of<typeof RenderStudio>()
class RenderStudio extends State.Compound<RenderStudio>()("RenderStudio", {
  capacity: Resource.Capacity,
  result: Schema.String,
}) {
  static states = States.make(() => [Idle, Trying, Queued])
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(RenderPool, { capacity: ({ state }) => state.capacity, exclusive: true }),
    invoke(HoldNode, () => ({ slot: RenderPool.acquire("gpu-a", { permits: 2 }) })),
    on(HoldNode.Error),
    on(Resize).update(RenderStudio, ({ event }) => ({ capacity: event.capacity })),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Try, Trying, ({ event }) => ({ key: event.key, permits: event.permits })),
    on(Enqueue, Queued),
  ])
}
class Trying extends State.Atomic<Trying>()("Trying", request) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(FailFast, ({ state }) => ({ slot: RenderPool.acquire(state.key, { permits: state.permits }) })),
    on(FailFast.Done, Idle).update(RenderStudio, () => ({ result: "Granted" })),
    on(FailFast.Error, Idle).update(RenderStudio, ({ event }) => ({ result: event.error.reason })),
  ])
}
// Trying another key must not exit Queued and silently withdraw its claim.
class Queued extends State.Compound<Queued>()("Queued") {
  static states = States.make(() => [Parked, Probing])
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Wait, () => ({ slot: RenderPool.acquire("gpu-a") })),
    on([Wait.Done, Wait.Error, Cancel], Idle),
  ])
}
class Parked extends State.Atomic<Parked>()("Parked") {
  static rules = rules(this, ({ on }) => [
    on(Try, Probing, ({ event }) => ({ key: event.key, permits: event.permits })),
  ])
}
class Probing extends State.Atomic<Probing>()("Probing", request) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(WhileQueued, ({ state }) => ({
      slot: RenderPool.acquire(state.key, { permits: state.permits }),
    })),
    on(WhileQueued.Done, Parked).update(RenderStudio, () => ({ result: "Granted" })),
    on(WhileQueued.Error, Parked).update(RenderStudio, ({ event }) => ({ result: event.error.reason })),
  ])
}
const chart = Statechart.make(RenderStudio, {
  accepts: [Try, Enqueue, Cancel, Resize],
  input: Resource.Capacity,
  init: ({ input }) => [new RenderStudio({ capacity: input, result: "Pending" })],
})
const ledger = chart.resource(RenderPool).ledger

function claim({ key, permits }: ResourceLedger.Projection["requests"][number]) {
  return { key: String(key), permits }
}

function explain(result: string, key: string, permits: number, book: ResourceLedger.Projection) {
  const { capacity, exclusive } = book.group
  if (result === "ExceedsCapacity") return "ExceedsCapacity: " + permits + "p > cap " + capacity
  if (result === "Granted") return "Granted: probe acquired and immediately released " + key
  if (result !== "Busy") return result
  if (capacity === 0) return "Busy: pool paused at 0"
  const head = book.requests.find((r) => r.status === "Waiting")
  if (head) return "Busy: blocked behind " + String(head.key) + " waiter"
  if (exclusive && book.requests.some((r) => r.key === key)) return "Busy: " + key + " held exclusively"
  const used = book.requests.reduce((sum, row) => sum + row.permits, 0)
  return "Busy: " + permits + "p requested, " + (capacity - used) + "p free"
}

export const openPool = Effect.gen(function* () {
  let runs = 0
  let released = 0
  const cleanup = yield* Queue.bounded<void>(1)
  const hooks = RenderPool.toLayer({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () =>
      Effect.sync(() => {
        released++
        Queue.offerUnsafe(cleanup, undefined)
      }),
  })
  const layer = chart
    .toLayer({
      activities: {
        HoldNode: () => Effect.never,
        FailFast: () =>
          Effect.sync(() => {
            runs++
          }),
        Wait: () => Effect.void,
      },
    })
    .pipe(Layer.provide(hooks), Layer.provideMerge(StatechartEngine.layerMemory))
  const context = yield* Layer.build(layer)
  const client = (yield* chart.client.pipe(Effect.provideContext(context)))(Statechart.id("studio"))
  yield* client.start(2)
  const read = Effect.map(client.read(ledger), Option.getOrThrow)
  let book: ResourceLedger.Projection = yield* read
  return Effect.fnUntraced(function* (action: string) {
    const before = book.requests.find((r) => r.status === "Waiting")
    const capacity = resizeTo(action)
    let outcome = ""
    let decision: string | undefined
    let probe = ""
    if (capacity !== undefined) yield* client.send.Resize({ capacity })
    if (action === "queue" && !before) yield* client.send.Queue()
    if (action === "cancel" && before) yield* client.send.Cancel()
    if (action === "large" || action === "same" || action === "other") {
      const key = action === "same" ? "gpu-a" : "gpu-b"
      const permits = action === "large" ? 3 : 1
      probe = permits + "p on " + key
      const starts = runs
      yield* client.send.Try({ key, permits })
      if (before) yield* client.awaitPresent(chart.at(Parked))
      else yield* client.awaitPresent(chart.at(Idle))
      if (starts !== runs) yield* Queue.take(cleanup)
      const { result } = Option.getOrThrow((yield* client.snapshot).at(RenderStudio))
      decision = result
      outcome = explain(result, key, permits, book)
    }
    book = yield* read
    const waiter = book.requests.find((r) => r.status === "Waiting")
    const holder = book.requests.find((r) => r.status === "Granted")!
    if (action === "cancel" && before && !waiter)
      outcome = "Waiter withdrawn: never granted, so no release hook runs"
    return {
      book,
      waiter: waiter && claim(waiter),
      holder: claim(holder),
      decision,
      outcome,
      probe,
      runs,
      released,
    }
  })
})
