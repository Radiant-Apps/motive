import { expect, it } from "@effect/vitest"
import {
  Cause,
  Console,
  Deferred,
  Effect,
  Exit,
  Hash,
  Layer,
  Logger,
  Option,
  PrimaryKey,
  Schedule,
  Schema,
  SchemaGetter,
  Stream,
  Tracer,
} from "effect"
import {
  Activity,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
  View,
  Violation,
} from "@radiantops/motive"
import { Engine as Faults } from "@radiantops/motive/driver"

/** Every log entry, with the formatted cause a developer would read. */
export function journal() {
  const entries: ReturnType<typeof Logger.formatStructured.log>[] = []
  const logger = Logger.layer([
    Logger.map(Logger.formatStructured, (entry) => {
      entries.push(entry)
    }),
  ])
  const about = (secret: string) => entries.filter((entry) => JSON.stringify(entry).includes(secret))
  return { entries, logger, about }
}
type Journal = ReturnType<typeof journal>

/** The text of an error may hold private data, so only the log may have it. */
export const boom = (secret: string): never => {
  throw new Error(secret)
}
/** The same for a rule or a guard, whose type must name a value. */
const broken =
  <A>(secret: string, _value: A) =>
  (): A =>
    boom(secret)
const settled = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
  read.pipe(Effect.repeat({ until, schedule: Schedule.spaced("10 millis") }), Effect.timeout("4 seconds"))
/** The one entry about an error, once nothing more is due. */
export const only = (log: Journal, secret: string) =>
  Effect.gen(function* () {
    yield* settled(
      Effect.sync(() => log.about(secret)),
      (all) => all.length > 0,
    )
    yield* Effect.sleep(300)
    const all = log.about(secret)
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ level: "ERROR" })
    // A stack, not just the text.
    expect(all[0]!.cause).toMatch(new RegExp(secret + "[^]*\\n\\s+at "))
    return all[0]!
  })
const parked = (name: string) =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    const all = yield* settled(ops.listParked(name), (rows) => rows.length > 0)
    return all[0]!
  })

const Check = Schema.TaggedStruct("Check", {})
const Price = Schema.TaggedStruct("Price", {})
const Garbled = Schema.TaggedStruct("Garbled", {
  value: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform(() => boom("event-codec-secret")),
      encode: SchemaGetter.transform((value: string) => value),
    }),
  ),
})
class Labelled
  extends Schema.TaggedClass<Labelled, { readonly brand: unique symbol }>()("Labelled", {
    id: Schema.String,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol](): string {
    return boom("key-secret")
  }
}
/** Errors that throw, or never end, when something looks at them. */
const hostile = {
  stack: () => Object.defineProperty(new Error("hostile"), "stack", { get: () => boom("getter-secret") }),
  cause: () => Object.defineProperty(new Error("hostile"), "cause", { get: () => boom("getter-secret") }),
  message: () => Object.defineProperty(new Error(), "message", { get: () => boom("getter-secret") }),
  tag: () => Object.defineProperty(new Error("hostile"), "_tag", { get: () => boom("getter-secret") }),
  text: () => ({ toString: () => boom("getter-secret"), toJSON: () => boom("getter-secret") }),
  proxy: () =>
    new Proxy(
      {},
      {
        get: () => boom("getter-secret"),
        ownKeys: () => boom("getter-secret"),
      },
    ),
  has: () => new Proxy({}, { has: () => boom("getter-secret") }),
  prototype: () => new Proxy({}, { getPrototypeOf: () => boom("getter-secret") }),
  nested: () => new Violation("Broken", "hostile", new Proxy({}, { get: () => boom("getter-secret") })),
  wrapped: () => new Proxy(Cause.die(new Error("inner")), { get: () => boom("getter-secret") }),
  direct: () => Cause.die(new Error("inner")),
  revoked: () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    return proxy
  },
  cycle: () => {
    const error = new Error("hostile")
    error.cause = error
    return error
  },
  huge: () => new Error("hostile" + "x".repeat(5_000_000), { cause: new Error("y".repeat(5_000_000)) }),
}
const Hostile = Schema.TaggedStruct("Hostile", {
  kind: Schema.Literals([
    "stack",
    "cause",
    "message",
    "tag",
    "text",
    "proxy",
    "has",
    "prototype",
    "nested",
    "wrapped",
    "direct",
    "revoked",
    "cycle",
    "huge",
  ]),
})
const throwing = ({ event }: { readonly event: typeof Hostile.Type }): never => {
  throw hostile[event.kind]()
}
const orderRules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order", {
  total: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Open])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = orderRules(this, ({ on }) => [
    on(Check)
      .when(broken("guard-secret", true))
      .update(Order, () => ({ total: 1 })),
    on(Price).update(Order, broken("rule-secret", { total: 2 })),
    on(Garbled),
    on(Labelled),
    on(Hostile).update(Order, (read): { total: number } => throwing(read)),
  ])
}
const order = Statechart.make(Order, { accepts: [Check, Price, Garbled, Labelled, Hostile] })

const Charge = Activity.make("Charge", { success: Schema.Int })
const billRules = Rules.of<typeof Bill>()
class Bill extends State.Compound<Bill>()("Bill", {
  paid: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Charging])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = billRules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done).update(Bill, broken("outcome-rule-secret", { paid: 1 })),
  ])
}
const bill = Statechart.make(Bill)

const calmRules = Rules.of<typeof Calm>()
class Calm extends State.Atomic<Calm>()("Calm", {
  failed: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = calmRules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done),
    on(Charge.Defect).update(Calm, () => ({ failed: true })),
  ])
}
const calm = Statechart.make(Calm)

const Ring = Timer.relative("Ring")
const Leave = Schema.TaggedStruct("Leave", {})
const visitRules = Rules.of<typeof Visit>()
class Visit extends State.Compound<Visit>()("Visit") {
  static states = States.make(() => [Busy, Gone])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = visitRules(this, ({ invoke, on }) => [invoke(Charge), on(Charge.Done), on(Leave, Gone)])
}
class Gone extends State.Atomic<Gone>()("Gone") {
  static rules = visitRules(this, ({ arm, on }) => [arm(Ring), on(Ring.Done)])
}
const visit = Statechart.make(Visit, { accepts: [Leave] })

const strictRules = Rules.of<typeof Strict>()
class Strict extends State.Atomic<Strict>()("Strict") {
  static rules = strictRules(this, ({ invoke, on }) => [
    invoke(Charge),
    on(Charge.Done),
    on(Charge.Defect).when(broken("defect-rule-secret", true)),
  ])
}
const strict = Statechart.make(Strict)
const keeperRules = Rules.of<typeof Keeper>()
class Keeper extends State.Atomic<Keeper>()("Keeper") {
  static rules = keeperRules(this, ({ spawn }) => [spawn(strict)])
}
const keeper = Statechart.make(Keeper)

class Jam extends Schema.TaggedError<Jam, { readonly brand: unique symbol }>()("Jam", {
  message: Schema.String,
}) {}
const Box = Resource.make("Box", { key: Schema.String, resource: Schema.String })
const Pack = Activity.make("Pack", {
  success: Schema.Void,
  error: Schema.Struct({ failed: Box.Output }),
})
const crateRules = Rules.of<typeof Crate>()
class Crate extends State.Atomic<Crate>()("Crate") {
  static rules = crateRules(this, ({ provide, invoke, on }) => [
    provide(Box),
    invoke(Pack),
    on(Pack.Done),
    on(Pack.Error),
    on(Pack.Defect).when(broken("defect-rule-secret", true)),
  ])
}
const crate = Statechart.make(Crate)

const Ship = Activity.make("Ship", { success: Schema.Void })
const pairRules = Rules.of<typeof Pair>()
class Pair extends State.Atomic<Pair>()("Pair") {
  static rules = pairRules(this, ({ invoke, on }) => [
    invoke(Charge),
    invoke(Ship),
    on(Charge.Done),
    on(Ship.Done),
  ])
}
const pair = Statechart.make(Pair)

const Told = Schema.TaggedStruct("Told", {})
const tellRules = Rules.of<typeof Teller>()
class Teller extends State.Atomic<Teller>()("Teller") {
  static rules = tellRules(this, ({ entry }) => [entry().emit(Told)])
}
const teller = Statechart.make(Teller)

const alarmRules = Rules.of<typeof Alarm>()
class Alarm extends State.Atomic<Alarm>()("Alarm") {
  static rules = alarmRules(this, ({ arm, on }) => [arm(Ring), on(Ring.Done)])
}
const alarm = Statechart.make(Alarm)

const Desk = Resource.make("Desk", { key: Schema.String, resource: Schema.String })
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ desk: Desk.Input }),
  success: Schema.Void,
})
const officeRules = Rules.of<typeof Office>()
class Office extends State.Atomic<Office>()("Office") {
  static rules = officeRules(this, ({ provide, invoke, on }) => [
    provide(Desk),
    invoke(Sit, () => ({ desk: Desk.acquire("one") })),
    on(Sit.Done),
    on(Sit.Error),
    on(Hostile).when((read): boolean => throwing(read)),
  ])
}
const office = Statechart.make(Office, { accepts: [Hostile] })

const familyRules = Rules.of<typeof Family>()
class Family extends State.Atomic<Family>()("Family") {
  static rules = familyRules(this, ({ spawn }) => [spawn(bill)])
}
const family = Statechart.make(Family)

const surface = View.make(order)
  .withView(
    "picked",
    order.at(Order).select(
      Query.gen(function* () {
        const { total } = yield* Order
        return total < 0 ? "" : boom("selection-secret")
      }),
    ),
    { schema: Schema.String, error: Schema.Never },
  )
  .withView(
    "encoded",
    order.at(Order).select(
      Query.gen(function* () {
        return String((yield* Order).total)
      }),
    ),
    {
      schema: Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((value: string) => value),
          encode: SchemaGetter.transform(() => boom("view-codec-secret")),
        }),
      ),
      error: Schema.Never,
    },
  )

/** What a developer can find out when their own code throws. */
export function authorErrors<E>(
  name: string,
  layer: () => Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>,
) {
  const test = (
    title: string,
    body: (log: Journal) => Effect.Effect<void, object, Engine.StatechartEngine | Engine.StatechartOps>,
  ) =>
    it.live(name + ": " + title, () =>
      Effect.suspend(() => {
        const log = journal()
        return body(log).pipe(Effect.provide(layer().pipe(Layer.provideMerge(log.logger))))
      }),
    )
  const send = (event: object) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* order.register()
      yield* engine.start(order.name, "a")
      const refused = yield* Effect.flip(engine.send(order.name, "a", event))
      expect((yield* engine.snapshot(order.name, "a")).seq).toBe(1)
      return refused
    })

  test("a guard that throws is logged with its state and rule", (log) =>
    Effect.gen(function* () {
      const refused = yield* send(Check.make({}))
      expect(refused).toMatchObject({ _tag: "StepDefect", evidence: [{ kind: "Die", index: 0 }] })
      expect(JSON.stringify(refused) + String(refused)).not.toContain("guard-secret")
      const entry = yield* only(log, "guard-secret")
      expect(entry.annotations).toMatchObject({
        chartName: "Order",
        instanceId: "a",
        state: "Open",
        rule: "Check",
      })
      expect(entry.message).toMatch(/its event changed nothing/)
    }))
  test("a rule that throws is logged with its state and rule", (log) =>
    Effect.gen(function* () {
      yield* send(Price.make({}))
      expect((yield* only(log, "rule-secret")).annotations).toMatchObject({ state: "Open", rule: "Price" })
    }))
  test("an event codec that throws reaches the log and not the caller", (log) =>
    Effect.gen(function* () {
      const refused = yield* send({ _tag: "Garbled", value: "x" })
      expect(refused).toMatchObject({ _tag: "StepDefect" })
      expect((yield* only(log, "event-codec-secret")).annotations).toMatchObject({ chartName: "Order" })
    }))
  test("a primary key that throws reaches the log and not the caller", (log) =>
    Effect.gen(function* () {
      expect(yield* send({ _tag: "Labelled", id: "x" })).toMatchObject({ _tag: "StepDefect" })
      expect((yield* only(log, "key-secret")).annotations).toMatchObject({ chartName: "Order" })
    }))
  for (const kind of Object.keys(hostile))
    test("an error that cannot be read is logged and changes nothing: " + kind, (log) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        // A chart with a Resource asks for its keys and policies while it decides.
        yield* office.register({ activities: { Sit: () => Effect.never } }).pipe(
          Effect.provide(
            Desk.toLayer(
              Desk.of({
                acquire: () => Effect.succeed("desk"),
                release: () => Effect.void,
                releaseGrant: () => Effect.void,
              }),
            ),
          ),
        )
        yield* engine.start(office.name, "a")
        for (const [state, refused] of [
          ["Open", yield* send({ _tag: "Hostile", kind })],
          ["Office", yield* Effect.flip(engine.send(office.name, "a", { _tag: "Hostile", kind }))],
        ] as const) {
          expect(refused).toMatchObject({ _tag: "StepDefect", evidence: [{ kind: "Die", index: 0 }] })
          const entries = log.entries.filter(
            (entry) => entry.level === "ERROR" && entry.annotations.state === state,
          )
          expect(entries).toHaveLength(1)
          expect(entries[0]!.annotations).toMatchObject({ instanceId: "a", rule: "Hostile" })
          expect(entries[0]!.cause).toContain(kind === "direct" ? "inner" : "")
          expect(JSON.stringify(entries[0]).length).toBeLessThan(100_000)
        }
        expect(log.entries.filter((entry) => entry.level === "ERROR")).toHaveLength(2)
      }),
    )
  it.live(name + ": a logger that throws changes nothing", () => {
    const broken = Logger.layer([Logger.make(() => boom("logger-secret"))])
    return Effect.gen(function* () {
      expect(yield* send(Price.make({}))).toMatchObject({ _tag: "StepDefect" })
      const engine = yield* Engine.StatechartEngine
      yield* bill.register({ activities: { Charge: () => boom("handler-secret") } })
      yield* engine.start(bill.name, "a")
      expect(yield* parked(bill.name)).toMatchObject({ cause: [{ kind: "Die", index: 0 }] })
      yield* calm.register({ activities: { Charge: () => boom("handled-secret") } })
      yield* engine.start(calm.name, "a")
      yield* settled(
        Effect.map(engine.snapshot(calm.name, "a"), ({ states }) => JSON.stringify(states)),
        (states) => states.includes('"failed":true'),
      )
    }).pipe(Effect.provide(layer().pipe(Layer.provideMerge(broken))))
  })
  it.live(name + ": the default loggers keep the error out of traces", () => {
    const spans: Tracer.NativeSpan[] = []
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })
    const printed: unknown[] = []
    const console = { ...globalThis.console, log: (...all: unknown[]) => void printed.push(...all) }
    return Effect.gen(function* () {
      yield* send(Price.make({}))
      const engine = yield* Engine.StatechartEngine
      yield* bill.register({ activities: { Charge: () => boom("handler-secret") } })
      yield* engine.start(bill.name, "a")
      yield* parked(bill.name)
      yield* settled(
        Effect.sync(() => String(printed)),
        (text) => text.includes("rule-secret") && text.includes("handler-secret"),
      )
      expect(spans.length).toBeGreaterThan(0)
      const traced = spans.map((span) => [
        span.name,
        [...span.attributes],
        span.events.map(([event, , attributes]) => [event, attributes]),
        // A success prints the chart, whose own code holds these words.
        span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
          ? Cause.pretty(span.status.exit.cause)
          : "",
      ])
      expect(JSON.stringify(traced)).not.toContain("secret")
    }).pipe(
      Effect.provide(layer()),
      Effect.withSpan("host-request"),
      Effect.withTracer(tracer),
      Effect.provideService(Console.Console, console),
    )
  })
  test("two machines that fail with the same reused error are both logged", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const reused = Effect.die(new Error("reused-secret"))
      yield* teller.register({ emits: { Told: () => reused } }, { redelivery: { maxAttempts: 1 } })
      yield* engine.start(teller.name, "a")
      yield* engine.start(teller.name, "b")
      expect(yield* ops.listParked(teller.name)).toEqual([])
      const entries = yield* settled(
        Effect.sync(() => log.about("reused-secret")),
        (all) => all.length === 2,
      )
      expect(entries.map(({ annotations }) => String(annotations.instanceId)).sort()).toEqual(["a", "b"])
      for (const entry of entries) expect(entry.annotations).not.toHaveProperty("incidentId")
    }))
  test("each failure of the same rule is logged", (log) =>
    Effect.gen(function* () {
      yield* send(Price.make({}))
      yield* send(Price.make({}))
      expect(log.about("rule-secret")).toHaveLength(2)
    }))
  test("an Activity that throws is logged with the incident that parked its machine", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* bill.register({ activities: { Charge: () => boom("handler-secret") } })
      yield* engine.start(bill.name, "a")
      const incident = yield* parked(bill.name)
      expect(JSON.stringify(incident)).not.toContain("handler-secret")
      const entry = yield* only(log, "handler-secret")
      expect(entry.annotations).toMatchObject({
        chartName: "Bill",
        instanceId: "a",
        state: "Charging",
        activity: "Charge",
        incidentId: incident.incidentId,
      })
      expect(entry.message).toMatch(/parked/)
    }))
  test("two Activities that fail at the same time are both logged", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const started = [yield* Deferred.make<void>(), yield* Deferred.make<void>()] as const
      // The first failure stops the other Activity, which must still get to throw.
      const together = (self: 0 | 1, secret: string) => () =>
        Deferred.succeed(started[self], undefined).pipe(
          Effect.andThen(Deferred.await(started[self ? 0 : 1])),
          Effect.andThen(Effect.sync(() => boom(secret))),
          Effect.uninterruptible,
        )
      yield* pair.register({
        activities: { Charge: together(0, "charge-secret"), Ship: together(1, "ship-secret") },
      })
      yield* engine.start(pair.name, "a")
      yield* parked(pair.name)
      for (const [secret, activity] of [
        ["charge-secret", "Charge"],
        ["ship-secret", "Ship"],
      ] as const)
        expect((yield* only(log, secret)).annotations).toMatchObject({ chartName: "Pair", activity })
    }))
  test("an exhausted notification is logged without opening an incident", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      let calls = 0
      yield* teller.register(
        { emits: { Told: () => boom("emit-secret-" + ++calls) } },
        { redelivery: { maxAttempts: 2, schedule: () => 5 } },
      )
      yield* engine.start(teller.name, "a")
      const entry = yield* only(log, "emit-secret-2")
      expect(calls).toBe(2)
      expect(entry.annotations).toMatchObject({ chartName: "Teller", instanceId: "a", kind: "Emit" })
      expect(entry.annotations).not.toHaveProperty("incidentId")
      expect(yield* ops.listParked(teller.name)).toEqual([])
    }))
  test("a rule that throws on an Activity's result is logged", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* bill.register({ activities: { Charge: () => Effect.succeed(1) } })
      yield* engine.start(bill.name, "a")
      const incident = yield* parked(bill.name)
      expect((yield* only(log, "outcome-rule-secret")).annotations).toMatchObject({
        chartName: "Bill",
        state: "Charging",
        rule: "Charge.Done",
        incidentId: incident.incidentId,
      })
    }))
  test("an Activity failure that the chart handles is still logged", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* calm.register({ activities: { Charge: () => boom("handled-secret") } })
      yield* engine.start(calm.name, "a")
      const entry = yield* only(log, "handled-secret")
      expect(entry.message).toMatch(/handled/)
      expect(entry.annotations).toMatchObject({ chartName: "Calm", state: "Calm", activity: "Charge" })
      expect((yield* engine.snapshot(calm.name, "a")).states[0]).toMatchObject({ failed: true })
    }))
  for (const [when, late] of Object.entries({
    "after its machine moved on": (leaving: Effect.Effect<unknown>) =>
      Effect.uninterruptible(
        Effect.andThen(
          leaving,
          Effect.andThen(
            Effect.sleep(500),
            Effect.sync(() => boom("late-secret")),
          ),
        ),
      ),
    "while its machine moves on": (leaving: Effect.Effect<unknown>) =>
      Effect.andThen(
        leaving,
        Effect.sync(() => boom("late-secret")),
      ),
    "in its cleanup": () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => boom("late-secret"))),
    never: () => Effect.never,
  }))
    test("an Activity that its machine stops is logged only if it fails: " + when, (log) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const seen = { started: false, leaving: false }
        const wait = (key: keyof typeof seen) =>
          settled(
            Effect.sync(() => seen[key]),
            (value) => value,
          )
        const Charge = () =>
          Effect.suspend(() => {
            seen.started = true
            return late(Effect.orDie(wait("leaving")))
          })
        // The next state is not saved until its timer is known.
        const Ring = () =>
          Effect.suspend(() => {
            seen.leaving = true
            return Effect.as(Effect.sleep(200), "1 hour" as const)
          })
        yield* visit.register({ activities: { Charge }, timers: { Ring } })
        yield* engine.start(visit.name, "a")
        yield* wait("started")
        yield* engine.send(visit.name, "a", Leave.make({}))
        if (when === "never") {
          yield* Effect.sleep(300)
          return expect(log.entries.filter((entry) => entry.level === "ERROR")).toEqual([])
        }
        const entry = yield* only(log, "late-secret")
        expect(entry.message).toMatch(/already been stopped/)
        expect(entry.annotations).toMatchObject({
          chartName: "Visit",
          state: "Busy",
          activity: "Charge",
        })
        expect((yield* engine.snapshot(visit.name, "a")).seq).toBe(2)
      }),
    )
  test("an Activity and the rule for its failure that both throw are logged together", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      let calls = 0
      let hashed = 0
      const charge = () => {
        calls++
        // Comparing errors would run this, and a storage failure runs work again.
        const error = Object.defineProperty(new Error("both-secret"), Hash.symbol, {
          value: () => {
            hashed++
            throw new Faults.StorageError({
              chartName: strict.name,
              instanceId: "a",
              operation: "hash",
              phase: "BeforeCommit",
              evidence: [],
            })
          },
        })
        return Effect.die(error)
      }
      yield* strict.register({ activities: { Charge: charge } })
      yield* engine.start(strict.name, "a")
      const incident = yield* parked(strict.name)
      const entry = yield* only(log, "both-secret")
      expect(yield* only(log, "defect-rule-secret")).toBe(entry)
      expect(entry.annotations).toMatchObject({ chartName: "Strict", incidentId: incident.incidentId })
      expect({ calls, hashed }).toEqual({ calls: 1, hashed: 0 })
    }))
  // Motive replaces these two failures before the machine gets them. The types do not allow the first.
  const undeclared: unknown = Effect.fail(new Jam({ message: "both-secret" }))
  for (const [what, chart, register] of [
    ["an undeclared error", strict, strict.register({ activities: { Charge: () => undeclared as never } })],
    [
      "an Activity whose error has a Resource",
      crate,
      crate.register({ activities: { Pack: () => boom("both-secret") } }).pipe(
        Effect.provide(
          Box.toLayer(
            Box.of({
              prepare: ({ material }) => Effect.succeed(material),
              abandon: () => Effect.void,
              settle: () => Effect.void,
            }),
          ),
        ),
      ),
    ],
  ] as const)
    test("a rule that throws on " + what + " does not hide what the Activity threw", (log) =>
      Effect.gen(function* () {
        yield* register
        yield* (yield* Engine.StatechartEngine).start(chart.name, "a")
        const { incidentId } = yield* parked(chart.name)
        const entry = yield* only(log, "both-secret")
        expect(yield* only(log, "defect-rule-secret")).toBe(entry)
        expect(entry.annotations).toMatchObject({ chartName: chart.name, incidentId })
      }),
    )
  test("a child's Activity and the rule for its failure that both throw are logged", (log) =>
    Effect.gen(function* () {
      yield* strict.register({ activities: { Charge: () => boom("both-secret") } })
      yield* keeper.register()
      yield* (yield* Engine.StatechartEngine).start(keeper.name, "a")
      for (const secret of ["both-secret", "defect-rule-secret"])
        expect((yield* only(log, secret)).annotations).toMatchObject({ chartName: strict.name })
    }))
  test("a timer binding that throws is logged", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* alarm.register({ timers: { Ring: () => boom("timer-secret") } })
      yield* Effect.flip(engine.start(alarm.name, "a"))
      expect((yield* only(log, "timer-secret")).annotations).toMatchObject({
        chartName: "Alarm",
        instanceId: "a",
        state: "Alarm",
        timer: "Ring",
      })
    }))
  for (const hook of ["acquire", "releaseGrant"] as const)
    test("a Resource whose " + hook + " throws is logged", (log) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* office
          .register({ activities: { Sit: () => Effect.void } }, { redelivery: { maxAttempts: 1 } })
          .pipe(
            Effect.provide(
              Desk.toLayer(
                Desk.of({
                  acquire: () => (hook === "acquire" ? boom("resource-secret") : Effect.succeed("desk")),
                  release: () => Effect.void,
                  releaseGrant: () => (hook === "releaseGrant" ? boom("resource-secret") : Effect.void),
                }),
              ),
            ),
          )
        yield* engine.start(office.name, "a")
        const incident = hook === "acquire" ? yield* parked(office.name) : undefined
        expect((yield* only(log, "resource-secret")).annotations).toMatchObject({
          chartName: "Office",
          instanceId: "a",
          ...(incident && { incidentId: incident.incidentId }),
        })
      }),
    )
  test("a child's failure is logged once, and its parent's entry leads to it", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* bill.register({ activities: { Charge: () => boom("child-secret") } })
      yield* family.register()
      yield* engine.start(family.name, "a")
      const { incidentId } = yield* parked(family.name)
      const entry = yield* only(log, "child-secret")
      const parent = log.entries.filter(({ annotations }) => annotations.incidentId === incidentId)
      expect(parent).toHaveLength(1)
      expect(parent[0]).toMatchObject({
        level: "ERROR",
        annotations: {
          chartName: "Family",
          instanceId: "a",
          childChartName: "Bill",
          childInstanceId: entry.annotations.instanceId,
        },
      })
      expect(entry.annotations).toMatchObject({ chartName: "Bill", activity: "Charge" })
      expect(entry.message).toMatch(/parent/)
    }))
  for (const [view, secret] of [
    ["picked", "selection-secret"],
    ["encoded", "view-codec-secret"],
  ] as const)
    test("a View that throws is logged and not sent: " + view, (log) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* order.register()
        yield* engine.start(order.name, "a")
        const refused = yield* Effect.flip(engine.readView(surface, "a", view))
        expect(refused).toMatchObject({ _tag: "InvalidView", view })
        expect((yield* only(log, secret)).annotations).toMatchObject({
          chartName: "Order",
          instanceId: "a",
          view,
        })
      }),
    )
  test("an `authorize` of a View that answers false refuses, and the log says how to do it better", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* order.register()
      yield* engine.start(order.name, "a")
      const total = order.at(Order).select(
        Query.gen(function* () {
          return (yield* Order).total
        }),
      )
      const spec = { schema: Schema.Int, error: Schema.Never }
      // This compiles, because an Effect of a boolean fits where one of void is asked for.
      const view = View.make(order)
        .withView("closed", total, { ...spec, authorize: () => Effect.succeed(false) })
        .withView("open", total, { ...spec, authorize: () => Effect.succeed(true) })
      const refused = { _tag: "InvalidView", view: "closed" }
      expect(yield* Effect.flip(engine.readView(view, "a", "closed"))).toMatchObject(refused)
      expect((yield* only(log, "answered false")).annotations).toMatchObject({
        chartName: "Order",
        instanceId: "a",
        view: "closed",
      })
      const viewer = yield* View.client(view, "a")
      expect(yield* Effect.flip(viewer.read("closed"))).toMatchObject(refused)
      expect(yield* Effect.flip(Stream.runHead(viewer.observe("closed")))).toMatchObject(refused)
      expect(yield* viewer.read("open")).toEqual(Option.some(0))
    }))
  test("an `authorize` of a View in plain JavaScript that returns no Effect refuses, and the log says why", (log) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* order.register()
      yield* engine.start(order.name, "a")
      const view = View.make(order).withView("closed", order.select(Query.of<number>(1)), {
        schema: Schema.Int,
        error: Schema.Never,
        // @ts-expect-error A Promise is not an Effect.
        authorize: async () => {},
      })
      expect(yield* Effect.flip(engine.readView(view, "a", "closed"))).toMatchObject({
        _tag: "InvalidView",
      })
      expect((yield* only(log, "did not return an Effect")).annotations).toMatchObject({ view: "closed" })
    }))
}

/** Where the codecs of an engine that saves its machines throw. */
let refuses = false
const Text = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((value: string) => {
      if (value === "odd") return boom("odd-secret")
      return refuses ? boom("decode-secret") : value
    }),
    encode: SchemaGetter.transform((value: string) => {
      if (value === "gap") throw new TypeError("DeliveryGap")
      if (value === "law") throw new Violation("DeliveryGap")
      return value === "bad" ? boom("encode-secret") : value
    }),
  }),
)
const Tick = Schema.TaggedStruct("Tick", { text: Text })
const Count = Activity.make("Count", { success: Schema.Void, sends: [Tick], emits: [Tick] })
const meterRules = Rules.of<typeof Meter>()
class Meter extends State.Atomic<Meter>()("Meter") {
  static rules = meterRules(this, ({ invoke, on }) => [invoke(Count), on(Count.Done), on(Tick)])
}
const meter = Statechart.make(Meter)

const Pool = Resource.make("Pool", { key: Text, resource: Schema.String })
const Borrowed = Pool.slot("Borrowed")
const Swim = Activity.make("Swim", {
  input: Schema.Struct({ pool: Pool.Input }),
  success: Schema.Void,
})
const hostRules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = hostRules(this, ({ provide, invoke, on }) => [
    provide(Pool),
    invoke(Swim, () => ({ pool: Pool.acquire("host") })),
    on(Swim.Done),
    on(Swim.Error),
  ])
}
const host = Statechart.make(Host)
const guestRules = Rules.of<typeof Guest>()
class Guest extends State.Atomic<Guest>()("Guest") {
  static rules = guestRules(this, ({ invoke, on }) => [
    invoke(Swim, () => ({ pool: Pool.acquire("guest") })).using(Borrowed),
    on(Swim.Done),
    on(Swim.Error),
  ])
}
const guest = Statechart.make(Guest)

/** The same for an engine that saves its machines. */
export function savedErrors<E>(
  name: string,
  layer: () => Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>,
) {
  it.live(name + ": each message of an Activity that cannot be encoded is logged once", () =>
    Effect.suspend(() => {
      const log = journal()
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const got: unknown[] = []
        const bad = Tick.make({ text: "bad" })
        yield* meter.register({
          activities: {
            Count: ({ send }) =>
              Effect.gen(function* () {
                got.push(yield* Effect.result(send(bad)), yield* Effect.result(send(bad)))
                yield* Effect.result(send(Tick.make({ text: "gap" })))
                yield* Effect.result(send(Tick.make({ text: "law" })))
                yield* send(bad, { discard: true })
              }),
          },
        })
        yield* engine.start(meter.name, "a")
        yield* parked(meter.name)
        yield* Effect.sleep(300)
        const failed = { failure: { _tag: "MalformedEvent", address: "Tick" } }
        expect(got).toMatchObject([failed, failed])
        expect(JSON.stringify(got)).not.toContain("secret")
        const refused = {
          level: "ERROR",
          message: "An Activity's message was refused.",
          annotations: { chartName: "Meter", instanceId: "a", activity: "Count" },
          cause: expect.stringMatching(/\n\s+at /),
        }
        expect(log.about("encode-secret")).toMatchObject([refused, refused, refused])
        // An encoder may throw the same TypeError as an out-of-order delivery.
        expect(log.about("DeliveryGap").filter((e) => e.message === refused.message)).toMatchObject([
          refused,
          refused,
        ])
      }).pipe(Effect.provide(layer().pipe(Layer.provideMerge(log.logger))))
    }),
  )
  it.live(
    name + ": a corrected message commits before an independent decoder failure parks the machine",
    () =>
      Effect.suspend(() => {
        const log = journal()
        const refused = () => log.entries.filter(({ message }) => String(message).includes("was refused"))
        return Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          const got: unknown[] = []
          yield* meter.register({
            activities: {
              Count: ({ send }) =>
                Effect.gen(function* () {
                  got.push(
                    yield* send(Tick, { text: "bad" }).pipe(
                      Effect.catchTag("MalformedEvent", (error) => Effect.succeed(error.address)),
                    ),
                  )
                  got.push(yield* send(Tick, { text: "good" }))
                  yield* send(Tick, { text: "odd" })
                }),
            },
          })
          yield* engine.start(meter.name, "a")
          const { target, incidentId } = yield* parked(meter.name)
          yield* Effect.sleep(300)
          const own = ["encode-secret", "odd-secret"].map((secret) => ({
            cause: expect.stringContaining(secret),
          }))
          expect(refused()).toMatchObject(own)
          expect(got).toEqual(["Tick", { outcome: "Handled" }])
          expect(log.about("DeliveryGap")).toEqual([])
          yield* ops.redriveParked({ target, expectedIncidentId: incidentId })
          yield* settled(ops.listParked(meter.name), ([next]) => !!next && next.incidentId !== incidentId)
          expect(got).toEqual(["Tick", { outcome: "Handled" }, "Tick", { outcome: "Handled" }])
          expect(log.about("DeliveryGap")).toEqual([])
          expect(refused()).toMatchObject([...own, ...own])
        }).pipe(Effect.provide(layer().pipe(Layer.provideMerge(log.logger))))
      }),
  )
  it.live(name + ": send and emit can recover from an encoding failure without spending a number", () =>
    Effect.suspend(() => {
      const log = journal()
      return Effect.gen(function* () {
        const got: unknown[] = []
        const engine = yield* Engine.StatechartEngine
        yield* meter.register({
          activities: {
            Count: ({ send, emit }) =>
              Effect.gen(function* () {
                const bad = Tick.make({ text: "bad" })
                got.push(
                  yield* send(bad).pipe(
                    Effect.catchTag("MalformedEvent", () => send(Tick, { text: "good" })),
                  ),
                )
                yield* emit(bad).pipe(Effect.catchCause(() => emit(Tick, { text: "good" })))
              }),
          },
        })
        yield* engine.start(meter.name, "a")
        const done = yield* settled(engine.snapshot(meter.name, "a"), (s) => !s.activities.length)
        expect(done.seq).toBe(4)
        expect(got).toEqual([{ outcome: "Handled" }])
        expect(log.about("encode-secret")).toHaveLength(2)
        expect(log.about("DeliveryGap")).toEqual([])
        expect(yield* (yield* Engine.StatechartOps).listParked(meter.name)).toEqual([])
      }).pipe(Effect.provide(layer().pipe(Layer.provideMerge(log.logger))))
    }),
  )
  it.live(name + ": a new machine that cannot read what another one saved is logged", () =>
    Effect.suspend(() => {
      const log = journal()
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const pool = host.resource(Pool)
        const activities = { Swim: () => Effect.never }
        yield* host.register({ activities }, { access: [pool.authorize({ input: () => true })] }).pipe(
          Effect.provide(
            Pool.toLayer(
              Pool.of({
                acquire: ({ key }) => Effect.succeed(key),
                release: () => Effect.void,
                releaseGrant: () => Effect.void,
              }),
            ),
          ),
        )
        yield* guest.register({ activities }, { slots: { Borrowed: pool.instance(Statechart.id("a")) } })
        yield* engine.start(host.name, "a")
        refuses = true
        const refused = yield* Effect.flip(engine.start(guest.name, "g")).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              refuses = false
            }),
          ),
        )
        expect(refused).toMatchObject({ _tag: "CheckpointIncompatible" })
        expect(JSON.stringify(refused)).not.toContain("secret")
        yield* Effect.sleep(300)
        // The host can no longer be read either, and an engine can find that by itself.
        const entries = log.about("decode-secret").filter((entry) => entry.annotations.chartName !== "Host")
        expect(entries).toMatchObject([
          {
            level: "ERROR",
            // Nothing has been saved for this machine.
            message: expect.stringMatching(/saved data that the machine needs/),
            annotations: { chartName: "Guest", instanceId: "g" },
          },
        ])
      }).pipe(Effect.provide(layer().pipe(Layer.provideMerge(log.logger))))
    }),
  )
}
