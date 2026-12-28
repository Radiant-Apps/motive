import { expect } from "vitest"
import { Deferred, Effect, Schedule, Schema, type Scope } from "effect"
import { Rules, State, Statechart } from "@radiantops/motive"
import type { Engine } from "@radiantops/motive/driver"
import { journal } from "./author-errors.js"

/** The first name is also the one of the step that interrupts a machine. */
const Cancel = Schema.TaggedStruct("Cancel", {})
const Sold = Schema.TaggedStruct("Sold", {})
const Closed = Schema.TaggedStruct("Closed", {})
class Kiosk extends State.Atomic<Kiosk>()("Kiosk") {
  static rules = Rules.of<typeof Kiosk>()(this, ({ on, exit }) => [
    on(Cancel).emit(Sold),
    exit().emit(Closed),
  ])
}
const kiosk = Statechart.make(Kiosk, { accepts: [Cancel] })
export const machine = { chartName: kiosk.name, instanceId: "one" }

/** An engine on the saved state that the one before it left. */
export interface Opened {
  readonly engine: Engine.StatechartEngine["Service"]
  readonly ops: Engine.StatechartOps["Service"]
  /** The kind, step and claims of the work that the machine still owes. */
  readonly exhausted: Effect.Effect<readonly { id: string; destination: string }[]>
  readonly owed: Effect.Effect<readonly (readonly [string, number, number])[]>
  /** What a server says when it is asked to purge the machine. */
  readonly purge?: Effect.Effect<string>
}
/** `idle` makes an engine that stops before it claims any work. */
export type Open = (idle?: boolean) => Effect.Effect<Opened, never, Scope.Scope>
interface Story {
  readonly title: string
  /** What emits the event: the interrupt, or a rule in the step before it. */
  readonly by: "interrupt" | "rule"
  /** What becomes of the event before the release without a handler opens. */
  readonly before: "never claimed" | "handler runs" | "setup hangs" | "handler fails"
  /** How many steps the store keeps. */
  readonly kept: number
  /** The next release has the handler, too. */
  readonly handled?: true
  readonly ends: "dropped" | "kept" | "delivered"
}
/** An event may only be dropped if no handler can have seen it, and if it is
 * certain that the machine ended with it. Each engine has its own copy of that
 * rule, so all of them run these. */
export const stories: readonly Story[] = [
  {
    title:
      "the last event of an interrupted machine is dropped if setup that hung turns out to have no handler",
    by: "interrupt",
    before: "setup hangs",
    kept: 100,
    ends: "dropped",
  },
  {
    title: "the same event is dropped if the store keeps no steps",
    by: "interrupt",
    before: "setup hangs",
    kept: 0,
    ends: "dropped",
  },
  {
    title:
      "the last event of an interrupted machine is dropped if nobody claimed it before the handler was removed",
    by: "interrupt",
    before: "never claimed",
    kept: 100,
    ends: "dropped",
  },
  {
    title: "the last event of an interrupted machine stays if its handler began before it was removed",
    by: "interrupt",
    before: "handler runs",
    kept: 100,
    ends: "kept",
  },
  {
    title:
      "a redrive keeps the last event of an interrupted machine if its handler failed before it was removed",
    by: "interrupt",
    before: "handler fails",
    kept: 100,
    ends: "kept",
  },
  {
    title:
      "a handler that was cut off gets the last event of an interrupted machine again, with the same key",
    by: "interrupt",
    before: "handler runs",
    kept: 100,
    handled: true,
    ends: "delivered",
  },
  {
    title: "an event of an earlier step stays, though nobody claimed it and the store keeps no steps",
    by: "rule",
    before: "never claimed",
    kept: 0,
    ends: "kept",
  },
  ...[0, 1, 100].map((kept): Story => ({
    title: `an event of an earlier step stays if its handler began before it was removed, with ${kept} steps kept`,
    by: "rule",
    before: "handler runs",
    kept,
    ends: "kept",
  })),
]
/** Everything here ends within a second or two. This only ends a test that fails. */
const soon = Effect.timeout("10 seconds")
export const tell = ({ by, before, handled, ends }: Story, open: Open) =>
  Effect.gen(function* () {
    const log = journal()
    const dropped = () =>
      log
        .about("has no handler for an event")
        .map(({ level, annotations }) => [level, annotations["event"]])
    const life = <A>(body: (opened: Opened) => Effect.Effect<A, Engine.Fault>, idle = false) =>
      Effect.flatMap(open(idle), body).pipe(Effect.scoped, soon, Effect.provide(log.logger))
    const keys: string[] = []
    const called = yield* Deferred.make<void>()
    const handler =
      (then: Effect.Effect<void>) =>
      ({ idempotencyKey }: { readonly idempotencyKey: string }) =>
        Effect.gen(function* () {
          keys.push(idempotencyKey)
          yield* Deferred.succeed(called, undefined)
          yield* then
        })
    const hangs = handler(Effect.never)
    const known = before === "never claimed" || before === "handler runs"
    const cancel = (engine: Opened["engine"]) => engine.interrupt(machine.chartName, machine.instanceId)

    yield* life(
      ({ engine, owed }) =>
        Effect.gen(function* () {
          yield* engine.register(yield* kiosk.registration({ emits: { Sold: hangs, Closed: hangs } }))
          yield* engine.start(machine.chartName, machine.instanceId)
          if (by === "rule") yield* engine.send(machine.chartName, machine.instanceId, Cancel.make({}))
          else if (known) yield* cancel(engine)
          if (before === "handler runs") yield* Deferred.await(called)
          if (before === "never claimed") expect(yield* owed).toEqual([["Emit", 2, 0]])
        }),
      before === "never claimed",
    )
    if (by === "rule" || !known)
      yield* life(({ engine, owed, purge }) =>
        Effect.gen(function* () {
          yield* engine.register(yield* kiosk.registration(Effect.never))
          yield* cancel(engine)
          yield* Effect.sleep("100 millis")
          expect(yield* owed).toHaveLength(by === "rule" ? 2 : 1)
          if (purge) expect(yield* purge).toBe("TreeHasPendingDuties")
        }),
      )
    if (before === "handler fails")
      yield* life(({ engine, ops, exhausted }) =>
        Effect.gen(function* () {
          const fails = handler(Effect.die(new Error("a mistake in the handler")))
          yield* engine.register(
            yield* kiosk.registration({ emits: { Closed: fails } }, { redelivery: { maxAttempts: 1 } }),
          )
          yield* exhausted.pipe(
            Effect.repeat({ until: (found) => found.length > 0, schedule: Schedule.spaced("20 millis") }),
          )
          expect(yield* ops.listParked(machine.chartName)).toEqual([])
        }),
      )
    yield* life(({ engine, ops, exhausted, owed, purge }) =>
      Effect.gen(function* () {
        const done = handler(Effect.void)
        yield* engine.register(
          yield* kiosk.registration(handled ? { emits: { Closed: done } } : {}, {
            redelivery: { maxAttempts: 1 },
          }),
        )
        if (before === "handler fails") {
          const [row] = yield* exhausted
          yield* ops.redriveOutbox(machine.chartName, machine.instanceId, [row!.id])
        }
        const failed = Effect.map(exhausted, (rows) => rows.map((row) => row.destination))
        const event = by === "rule" ? "Sold" : "Closed"
        if (ends === "kept") {
          yield* failed.pipe(
            Effect.repeat({ until: (found) => found.length > 0, schedule: Schedule.spaced("20 millis") }),
          )
          expect(yield* failed).toEqual([event])
          expect(dropped()).not.toContainEqual(["INFO", event])
          return
        }
        yield* owed.pipe(
          Effect.repeat({ until: (left) => !left.length, schedule: Schedule.spaced("20 millis") }),
        )
        yield* Effect.sleep("100 millis")
        expect(yield* failed).toEqual([])
        expect(dropped()).toEqual(ends === "dropped" ? [["INFO", event]] : [])
        expect(keys).toEqual(ends === "dropped" ? [] : [keys[0], keys[0]])
        if (purge) expect(yield* purge).toBe("purged")
      }),
    )
  })
