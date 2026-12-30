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
import { inspectInput } from "./boundary.js"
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
  let withdrawn = false
  let tooLarge = false
  let exclusive = false
  let blocked = false
  let input = yield* inspectInput("matching")
  let probe = ""
  return Effect.fnUntraced(function* (action: string) {
    const before = book.requests.find((r) => r.status === "Waiting")
    const capacity = resizeTo(action)
    if (capacity !== undefined) yield* client.send.Resize({ capacity })
    if (action === "matching" || action === "conflict" || action === "distinct")
      input = yield* inspectInput(action)
    if (action === "queue" && !before) {
      yield* client.send.Queue()
      withdrawn = false
      blocked = false
    }
    if (action === "cancel" && before) yield* client.send.Cancel()
    if (action === "large" || action === "same" || action === "other") {
      const key = action === "same" ? "gpu-a" : "gpu-b"
      const permits = action === "large" ? 3 : 1
      probe = key + " · " + permits + "p"
      const starts = runs
      yield* client.send.Try({ key, permits })
      if (before) yield* client.awaitPresent(chart.at(Parked))
      else yield* client.awaitPresent(chart.at(Idle))
      if (starts !== runs) yield* Queue.take(cleanup)
    }
    book = yield* read
    const snapshot = yield* client.snapshot
    const { result } = Option.getOrThrow(snapshot.at(RenderStudio))
    const waiting = book.requests.filter((r) => r.status === "Waiting")
    const held = book.requests.reduce((sum, r) => sum + (r.status === "Granted" ? r.permits : 0), 0)
    if (action === "cancel" && before)
      withdrawn =
        !book.requests.some((row) => row.grant.id === before.grant.id) && Option.isNone(snapshot.at(Queued))
    if (action === "large" && book.group.capacity === 2 && result === "ExceedsCapacity") tooLarge = true
    if (action === "same" && !before && book.group.capacity === 4 && result === "Busy") exclusive = true
    if (action === "other" && before && waiting.length && book.group.capacity === 4 && result === "Busy")
      blocked = true
    const complete =
      tooLarge && exclusive && blocked && withdrawn && !waiting.length && runs === 0 && released === 0
    return {
      book,
      waiting: waiting.map((row) => String(row.key)),
      held,
      result,
      probe,
      runs,
      released,
      withdrawn,
      complete,
      input,
    }
  })
})
