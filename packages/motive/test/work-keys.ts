import { expect } from "vitest"
import { Effect, Layer, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Resource, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Billed = Schema.TaggedStruct("Billed", {})
const Pay = Activity.make("Pay", { success: Schema.Void, error: Schema.String })
const Backoff = Retry.make("Backoff", { version: "one" })
const billRules = Rules.of<typeof Bill>()
class Bill extends State.Compound<Bill>()("Bill") {
  static states = States.make(() => [Due, Settled])
}
class Due extends State.Atomic<Due>()("Due") {
  static rules = billRules(this, ({ entry, invoke, on }) => [
    entry().emit(Billed),
    invoke(Pay).retry(Backoff),
    on(Pay.Done, Settled),
    on(Pay.Error),
  ])
}
class Settled extends State.Done<Settled>()("Settled") {}
const bill = Statechart.make(Bill)
/** Keep the payment that is running. */
export const move = Migration.make({
  from: bill,
  to: bill,
  migrationId: "keep-payment",
  rejection: Schema.Never,
  migrate: (s) =>
    bill.restore({
      _tag: "Running",
      configuration: [new Bill(), new Due()],
      dispositions: [Migration.retain(Option.getOrThrow(s.activity(Pay)), Pay)],
    }),
})

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Use = Activity.make("Use", {
  input: Schema.Struct({ permit: Pool.Input }),
  success: Schema.Void,
})
const loanRules = Rules.of<typeof Loan>()
class Loan extends State.Compound<Loan>()("Loan") {
  static states = States.make(() => [Lent, Returned])
}
class Lent extends State.Atomic<Lent>()("Lent") {
  static rules = loanRules(this, ({ provide, invoke, on }) => [
    provide(Pool, { capacity: 1 }),
    invoke(Use, () => ({ permit: Pool.acquire("only") })),
    on(Use.Done, Returned),
    on(Use.Error),
  ])
}
class Returned extends State.Done<Returned>()("Returned") {}
const loan = Statechart.make(Loan)

const until = (done: () => boolean) =>
  Effect.suspend(() => (done() ? Effect.void : Effect.fail("waiting" as const))).pipe(
    Effect.retry(Schedule.spaced(5)),
    Effect.orDie,
    Effect.timeout("8 seconds"),
  )
export const target = (chartName: "Bill" | "Loan") => ({ chartName, instanceId: "same" })

type Registration = Layer.Layer<never, never, Engine.StatechartEngine>
type Host<P, E, R> = (registration: Registration) => Layer.Layer<Engine.StatechartEngine | P, E, R>
type Owner = ReturnType<typeof target>

/** Everything that an outside system can use to recognize repeated work. Each
 * list holds one value for every time that the work ran. */
export function run<P, E, R, A, F, M extends P | R, G, S>(
  host: Host<P, E, R>,
  migrate: Effect.Effect<A, F, M>,
  duties: (owner: Owner) => Effect.Effect<readonly unknown[], G, S>,
) {
  const seen = {
    payment: [] as string[],
    notice: [] as string[],
    grant: [] as string[],
    release: [] as string[],
  }
  const note = (kind: keyof typeof seen, value: string) =>
    Effect.sync(() => {
      seen[kind].push(value)
    })
  const billing = (pay: Effect.Effect<void, string>, tell: Effect.Effect<void>) =>
    host(
      bill
        .toLayer({
          activities: { Pay: ({ idempotencyKey }) => Effect.andThen(note("payment", idempotencyKey), pay) },
          emits: { Billed: ({ idempotencyKey }) => Effect.andThen(note("notice", idempotencyKey), tell) },
          retries: { Backoff: () => ({ times: 3, schedule: Schedule.spaced(1) }) },
        })
        .pipe(Layer.orDie),
    )
  const lending = (release: Effect.Effect<void>) =>
    host(
      loan.toLayer({ activities: { Use: () => Effect.void } }).pipe(
        Layer.provide(
          Pool.toLayer(
            Pool.of({
              acquire: ({ key, grant }) => Effect.as(note("grant", grant.id), key),
              release: () => Effect.void,
              releaseGrant: ({ commit, grant }) =>
                Effect.andThen(Effect.all([note("grant", grant.id), note("release", commit.id)]), release),
            }),
          ),
        ),
        Layer.orDie,
      ),
    )
  const start = (name: "Bill" | "Loan") =>
    Effect.flatMap(Engine.StatechartEngine, (engine) => engine.start(name, "same"))
  const ended = (name: "Bill" | "Loan") =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      expect((yield* engine.awaitTerminal(name, "same"))._tag).toBe("Done")
      yield* duties(target(name)).pipe(Effect.repeat({ until: (owed) => !owed.length }))
    })
  return Effect.gen(function* () {
    // The first attempt fails. The second is running when the process stops.
    let failed = false
    const busyOnce = Effect.suspend(() => {
      if (failed) return Effect.never
      failed = true
      return Effect.fail("busy")
    })
    yield* Effect.andThen(
      start("Bill"),
      until(() => seen.payment.length === 2 && seen.notice.length === 1),
    ).pipe(Effect.provide(billing(busyOnce, Effect.never), { local: true }))
    // The next runner takes the machine over, and a migration keeps the work.
    yield* Effect.andThen(
      until(() => seen.payment.length === 3 && seen.notice.length === 2),
      migrate,
    ).pipe(Effect.provide(billing(Effect.never, Effect.never), { local: true }))
    yield* Effect.andThen(
      until(() => seen.payment.length === 4 && seen.notice.length === 3),
      ended("Bill"),
    ).pipe(Effect.provide(billing(Effect.void, Effect.void), { local: true }))

    yield* Effect.andThen(
      start("Loan"),
      until(() => seen.release.length === 1),
    ).pipe(Effect.provide(lending(Effect.never), { local: true }))
    yield* Effect.andThen(
      until(() => seen.release.length === 2),
      ended("Loan"),
    ).pipe(Effect.provide(lending(Effect.void), { local: true }))
    for (const values of Object.values(seen)) expect(new Set(values).size).toBe(1)
    return Object.values(seen).map((values) => values[0]!)
  })
}
