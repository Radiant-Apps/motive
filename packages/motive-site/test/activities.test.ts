import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Fiber, Logger, Queue, Schema } from "effect"
import { WatchBuild } from "../src/lessons/charts/watchBuild.js"
import { expect, it } from "vitest"
import {
  captureInput,
  compareCompletion,
  compareKeys,
  coverage,
} from "../src/demos/activities/experiments.js"
import {
  Flight,
  outcomes,
  recordFlight,
  runLive,
  simulate,
  simulateStep,
} from "../src/demos/activities/flight.js"
import { declined, late, paid } from "../src/lessons/charts/chargeSimulation.js"

it("forks the published order example before the reply", () => {
  expect(paid.snapshot.states.at(-1)).toMatchObject({ _tag: "Charged", receiptId: "rcpt-9" })
  expect(declined.snapshot.states.at(-1)).toMatchObject({ _tag: "Declined", reason: "insufficient funds" })
  expect(late.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "NotArmed" })
  expect(late.snapshot.seq).toBe(3)
})

it("restores the cartridge at commit 2 and resolves the pending charge at commit 3", () => {
  const run = simulate()
  const restored = simulateStep(run, "crash")
  const resolved = simulateStep(restored, "resolve")
  expect([run, restored, resolved].map(({ snapshot }) => snapshot.seq)).toEqual([2, 2, 3])
  expect(restored.snapshot.activities).toEqual(run.snapshot.activities)
  expect(resolved.trace.map(({ op }) => op)).toEqual(["resolve"])
  expect(resolved.snapshot.configuration).toContain("Charged")
  const rejected = simulateStep(restored, "reject")
  expect(rejected.snapshot.seq).toBe(3)
  expect(rejected.snapshot.configuration).toContain("Declined")
})

it("routes all four exits through the memory engine and the supplied gateway", async () => {
  expect(
    await Effect.runPromise(
      Effect.forEach(outcomes, (outcome) => runLive(outcome)).pipe(Effect.provide(Logger.layer([]))),
    ),
  ).toEqual([
    "ChargeCard.Done → Charged · rcpt-9",
    "ChargeCard.Error → Declined · insufficient funds",
    "ChargeCard.Defect → Failed · Gateway unavailable",
    "ChargeCard.Defect → Failed · ActivityInterruptedWithoutCancellation",
  ])
})

it("checks the retired ref against the live head, releases sockets and leaves the rail still", async () => {
  const flight = new Flight()
  flight.paused = true
  await Effect.runPromise(
    Effect.gen(function* () {
      const signals = yield* Queue.bounded<void>(4)
      const fiber = yield* Effect.forkChild(
        recordFlight(flight, () => {
          Queue.offerUnsafe(signals, undefined)
        }),
      )
      const step = (id: string) => {
        flight.send!(id)
        return Queue.take(signals)
      }
      yield* Queue.take(signals)
      yield* step("submit")
      const first = flight.active!
      expect(first.open).toBe(true)
      expect(first.key).toBeTruthy()
      expect(first.ref).toBe(flight.head!.snapshot.activities[0]!.ref)
      expect(flight.head!.plan.map((intent) => intent._tag)).toEqual(["Start"])
      yield* step("cancel")
      expect(first.open).toBe(false)
      expect(flight.head!.plan.map((intent) => intent._tag)).toEqual(["Stop"])
      yield* step("late")
      expect(flight.stale).toBe("NotArmed")
      expect(flight.head!.snapshot.seq).toBe(3)
      yield* step("submit")
      expect(flight.active!.key).not.toBe(first.key)
      yield* step("late")
      expect(flight.stale).toBe("Superseded")
      expect(flight.head!.snapshot.seq).toBe(4)
      const second = flight.active!
      yield* step("retry")
      expect(second.open).toBe(false)
      expect(flight.head!.plan.map((intent) => intent._tag)).toEqual(["Stop", "Start"])
      yield* step("late")
      expect(flight.stale).toBe("Superseded")
      expect(flight.head!.snapshot.seq).toBe(5)
      yield* step("finish")
      expect(flight.head!.snapshot.configuration).toContain("Charged")
      expect(flight.commits.map((item) => item.snapshot.seq)).toEqual([1, 2, 3, 4, 5, 6])
      yield* Fiber.interrupt(fiber)
    }).pipe(Effect.timeout("3 seconds")),
  )
})

it("keeps the same key across a simulated restart and splits only a fresh attempt", () => {
  for (const include of [false, true])
    for (const retry of [false, true]) {
      const result = compareKeys(include, retry)
      expect(result.keys).toHaveLength(2)
      expect(new Set(result.keys).size).toBe(include && retry ? 2 : 1)
      expect(result.summary).toBe(
        include && retry ? "2 calls · 2 distinct keys" : "2 calls · 1 distinct key",
      )
    }
})

it("checks both broken declarations, then executes the fixed handlers", () => {
  expect(coverage(false, false)).toBe("WorkOutcomeNeedsHandler")
  expect(coverage(true, false)).toBe("WorkOutcomeNeedsHandler")
  expect(coverage(false, true)).toBe("Declined")
  expect(coverage(true, true)).toBe("CheckReceipt")
})

it("compares re-entry with targetless completion and retains the captured input through restart", () => {
  expect(compareCompletion(false)).toEqual([
    { count: 1, ref: 1 },
    { count: 1, ref: 1 },
  ])
  expect(compareCompletion(true)).toEqual([
    { count: 0, ref: undefined },
    { count: 1, ref: 2 },
  ])
  expect(captureInput(false, false)).toEqual({ cents: 4900, input: 4900 })
  expect(captureInput(true, false)).toEqual({ cents: 9900, input: 4900 })
  expect(captureInput(true, true)).toEqual({ cents: 9900, input: 4900 })
})

it("releases an in-flight gateway when the recorder is removed", async () => {
  const flight = new Flight()
  flight.paused = true
  await Effect.runPromise(
    Effect.gen(function* () {
      const signals = yield* Queue.bounded<void>(2)
      const fiber = yield* Effect.forkChild(
        recordFlight(flight, () => {
          Queue.offerUnsafe(signals, undefined)
        }),
      )
      yield* Queue.take(signals)
      flight.send!("submit")
      yield* Queue.take(signals)
      const running = flight.active!
      expect(running.open).toBe(true)
      yield* Fiber.interrupt(fiber)
      expect(running.open).toBe(false)
      expect(flight.commits).toHaveLength(2)
    }).pipe(Effect.timeout("3 seconds")),
  )
})

it("reports the documented errors for invalid observer declarations", () => {
  class MissingListener extends State.Atomic<MissingListener>()("MissingListener") {
    static rules = Rules.of<typeof MissingListener>()(this, ({ invoke }) => [
      invoke(WatchBuild, () => ({ buildId: "build-42" })),
    ])
  }
  // @ts-expect-error WatchBuild can send Progress, which needs a listener.
  expect(() => Statechart.make(MissingListener)).toThrow(/ActivitySendNeedsListener/u)

  const Ping = Activity.make("Ping", { success: Schema.Never })
  class Inputless extends State.Atomic<Inputless>()("Inputless") {
    static rules = Rules.of<typeof Inputless>()(this, ({ invoke }) => [
      // @ts-expect-error A producer is illegal when Ping takes no input.
      invoke(Ping, () => ({})),
    ])
  }
  expect(() => Statechart.make(Inputless)).toThrow(/InputlessMountCannotTakeProducer/u)
})

it("distinguishes a duplicate mount from a conflicting definition and accepts a named occurrence", () => {
  const Ping = Activity.make("Ping", { success: Schema.Never })
  const Other = Activity.make("Ping", { success: Schema.Never })
  const Second = Ping.as("Second")
  function mount(site: typeof Ping | typeof Second) {
    class Waiting extends State.Compound<Waiting>()("Waiting") {
      static states = States.make(() => [First, Next])
    }
    const rules = Rules.of<typeof Waiting>()
    class First extends State.Atomic<First>()("First") {
      static rules = rules(this, ({ invoke }) => [invoke(Ping)])
    }
    class Next extends State.Atomic<Next>()("Next") {
      static rules = rules(this, ({ invoke }) => [invoke(site)])
    }
    return Statechart.make(Waiting)
  }
  expect(() => mount(Ping)).toThrow(/OccurrenceMountsAtMostOnce/u)
  expect(() => mount(Other)).toThrow(/ConflictingDefinition/u)
  expect(mount(Second).name).toBe("Waiting")
})
