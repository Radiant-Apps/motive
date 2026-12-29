import { expect, it } from "@effect/vitest"
import { Cause, Effect, Result, Schema } from "effect"
import {
  Activity,
  Retry,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
} from "@radiantops/motive"

for (const flag of [false, true]) {
  it.effect(`delivers the numeric failure to the selected retry policy (flag=${flag})`, () =>
    Effect.gen(function* () {
      const Backoff = Retry.make("Backoff")
      const Other = Retry.make("Other")
      const Read = Activity.make("Read", { success: Schema.Never, error: Schema.String })
      const Copy = Read.as("Copy")
      const Count = Activity.make("Count", { success: Schema.Never, error: Schema.Int })
      const rules = Rules.of<typeof Job>()
      class Job extends State.Compound<Job>()("Job") {
        static states = States.make(() => [Running, Failed])
      }
      class Running extends State.Atomic<Running>()("Running") {
        static rules = rules(this, ({ invoke, on }) => [
          invoke(Read).retry(Backoff),
          invoke(Copy).retry(Other),
          invoke(Count).retry(flag ? Backoff : Other),
          on([Read.Error, Copy.Error]),
          on(Count.Error, Failed, ({ event }) => event.error),
        ])
      }
      class Failed extends State.Done<Failed>()("Failed", Schema.Int) {}
      const job = Statechart.make(Job)
      const calls: [string, string | number][] = []
      const record = (policy: string, error: string | number) => {
        calls.push([policy, error])
        return { times: 0 }
      }
      yield* job.register({
        activities: { Read: () => Effect.never, Count: () => Effect.fail(42) },
        retries: {
          Backoff: ({ error }) => record("Backoff", error),
          Other: ({ error }) => record("Other", error),
        },
      })
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(job.name, "one")
      expect((yield* engine.awaitTerminal(job.name, "one")).value).toBe(42)
      expect(calls).toEqual([[flag ? "Backoff" : "Other", 42]])
    }).pipe(Effect.provide(Engine.layerMemory)),
  )
}

it("a runtime tag choice leaves the other label available to the fallback", () => {
  const Fault = Schema.Struct({ _tag: Schema.Literals(["Offline", "Declined"]), code: Schema.Int })
  const Closed = Schema.TaggedStruct("Closed", { reason: Schema.String })
  const Pay = Activity.make("Pay", { success: Schema.Never, error: Schema.Union([Fault, Closed]) })
  const run = (choice: "Offline" | "Declined") => {
    const rules = Rules.of<typeof Order>()
    class Order extends State.Compound<Order>()("Order") {
      static states = States.make(() => [Paying, Finished])
    }
    class Paying extends State.Atomic<Paying>()("Paying") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Pay),
        on(Pay.Error, ({ match }) =>
          match
            .tag(choice, (then) => then(Finished, ({ event }) => event.error.code))
            .orElse((then) =>
              then(Finished, ({ event }) =>
                event.error._tag === "Closed" ? event.error.reason.length : -event.error.code,
              ),
            ),
        ),
      ])
    }
    class Finished extends State.Done<Finished>()("Finished", Schema.Int) {}
    const sim = Effect.runSync(Simulator.make(Statechart.make(Order)))
    const fail = (error: typeof Fault.Type | typeof Closed.Type) =>
      Result.getOrThrow(sim.reject(Pay, Cause.fail(error))).snapshot.value
    expect(fail({ _tag: choice, code: 1 })).toBe(1)
    expect(fail({ _tag: choice === "Offline" ? "Declined" : "Offline", code: 2 })).toBe(-2)
    expect(fail(Closed.make({ reason: "end" }))).toBe(3)
  }
  run("Offline")
  run("Declined")
})

it("checks overwritten array entries before starting an Activity", () => {
  const Undo = Activity.make("Undo", { input: Schema.Array(Schema.String), success: Schema.Never })
  const rules = Rules.of<typeof Editing>()
  class Editing extends State.Atomic<Editing>()("Editing") {
    static rules = rules(this, ({ invoke }) => [
      // @ts-expect-error A boolean at index zero would fail the input schema.
      invoke(Undo, () => Object.assign(["ok"], { "0": true })),
    ])
  }
  const error = Effect.runSync(Effect.flip(Simulator.make(Statechart.make(Editing))))
  expect(error).toMatchObject({ _tag: "SimulatorDefect", detail: "Error: Schema validation failed" })
})
