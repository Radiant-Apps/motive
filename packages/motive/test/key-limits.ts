import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Option, PrimaryKey, Schedule, Schema } from "effect"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  Timer,
} from "@radiantops/motive"
import { journal, only } from "./author-errors.js"

export const limit = 1_100
/** The longest key, and one byte more. Its JSON has two quotes. */
export const longest = "k".repeat(limit - 2)
export const tooLong = longest + "k"

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
const Seat = Resource.make("Seat", { key: Schema.String, resource: Schema.String })
const Work = Activity.make("Work", { success: Schema.Void })
const Write = Activity.make("Write", {
  input: Schema.Struct({ text: Schema.String }),
  success: Schema.Struct({ page: Page.Output }),
})
const Sit = Activity.make("Sit", { input: Schema.Struct({ seat: Seat.Input }), success: Schema.Void })
const Works = Work.each("Works")
const Writes = Write.each("Writes")
const Sits = Sit.each("Sits")

const Hire = Schema.TaggedStruct("Hire", { name: Schema.String })
const Print = Schema.TaggedStruct("Print", { text: Schema.String })
const Reserve = Schema.TaggedStruct("Reserve", { seat: Schema.String })
const Ping = Schema.TaggedStruct("Ping", {})
class Named
  extends Schema.TaggedClass<Named, { readonly brand: unique symbol }>()("Named", { id: Schema.String })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const text = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const officeRules = Rules.of<typeof Office>()
class Office extends State.Atomic<Office>()("Office", {
  name: Schema.String,
  text,
  seat: text,
  pings: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = officeRules(this, ({ provide, invoke, on }) => [
    provide(Page),
    provide(Seat, { capacity: 1 }),
    invoke(Works, ({ state }) => (state.name ? [state.name] : [])),
    invoke(Writes, ({ state }) => (state.text ? { one: { text: state.text } } : {})),
    invoke(Sits, ({ state }) => (state.seat ? { one: { seat: Seat.acquire(state.seat) } } : {})),
    on(Works.MemberDone),
    on(Writes.MemberDone),
    on(Writes.MemberError),
    on(Sits.MemberDone),
    on(Sits.MemberError),
    on(Hire).update(Office, ({ event }) => ({ name: event.name })),
    on(Print).update(Office, ({ event }) => ({ text: event.text })),
    on(Reserve).update(Office, ({ event }) => ({ seat: event.seat })),
    on(Ping).update(Office, ({ target }) => ({ pings: target.pings + 1 })),
    on(Named).update(Office, ({ target }) => ({ pings: target.pings + 1 })),
  ])
}
export const office = Statechart.make(Office, {
  accepts: [Hire, Print, Reserve, Ping, Named],
  input: Schema.String,
  init: ({ input }) => [new Office({ name: input })],
})

/** The name of its member comes from an Activity, long after the start. */
const Find = Activity.make("Find", { success: Schema.String })
const agencyRules = Rules.of<typeof Agency>()
class Agency extends State.Atomic<Agency>()("Agency", { name: text }) {
  static rules = agencyRules(this, ({ invoke, on }) => [
    invoke(Find),
    invoke(Works, ({ state }) => (state.name ? [state.name] : [])),
    on(Find.Done).update(Agency, ({ event }) => ({ name: event.value })),
    on(Works.MemberDone),
  ])
}
const agency = Statechart.make(Agency)
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Atomic<Clerk>()("Clerk") {
  static rules = clerkRules(this, ({ provide, invoke, on }) => [
    provide(Page),
    invoke(Write, () => ({ text: tooLong })),
    on(Write.Done),
    on(Write.Error),
  ])
}
const clerk = Statechart.make(Clerk)

// A child of each works out a key that is too long: at its start, in a rule
// that handles a result, and in an Activity.
const northRules = Rules.of<typeof North>()
class North extends State.Atomic<North>()("North") {
  static rules = northRules(this, ({ spawn }) => [spawn(office, () => tooLong)])
}
const southRules = Rules.of<typeof South>()
class South extends State.Atomic<South>()("South") {
  static rules = southRules(this, ({ spawn }) => [spawn(agency)])
}
const westRules = Rules.of<typeof West>()
class West extends State.Atomic<West>()("West") {
  static rules = westRules(this, ({ spawn }) => [spawn(clerk)])
}
const parents = {
  start: Statechart.make(North),
  rule: Statechart.make(South),
  Activity: Statechart.make(West),
}

const abandoned: string[] = []
const pages = Page.toLayer(
  Page.of({
    prepare: ({ material }) => Effect.succeed(material),
    abandon: ({ owner }) => Effect.sync(() => void abandoned.push(owner)),
    settle: () => Effect.void,
  }),
)
const seats = Seat.toLayer(
  Seat.of({
    acquire: ({ key }) => Effect.succeed(key),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }),
)
const works = { Work: () => Effect.never }
const write = {
  timers: { Ttl: () => "1 hour" as const },
  activities: { Write: ({ input }: { input: { text: string } }) => Effect.succeed({ page: input.text }) },
}
const charts = Layer.effectDiscard(
  Effect.all([
    office.register({ ...write, activities: { ...works, ...write.activities, Sit: () => Effect.never } }),
    agency.register({ activities: { ...works, Find: () => Effect.succeed(tooLong) } }),
    clerk.register(write),
    parents.start.register(),
    parents.rule.register(),
    parents.Activity.register(),
  ]).pipe(Effect.provide([pages, seats])),
)
type Charts = typeof charts
const input = (name: string) => ({ _tag: "Input" as const, input: name })
type Driver = Engine.StatechartEngine | Engine.StatechartOps
const settled = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
  read.pipe(Effect.repeat({ until, schedule: Schedule.spaced("10 millis") }), Effect.timeout("10 seconds"))
/** The error names the kind of the key, its length and the limit, but not the key. */
function refused(exit: Exit.Exit<unknown, unknown>, kind: string, site?: string) {
  const error = Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : exit
  expect(error).toMatchObject({ _tag: "KeyTooLong", kind, bytes: limit + 1, limit })
  expect(error).toEqual(expect.objectContaining(site === undefined ? {} : { site }))
  expect(error).toHaveProperty("message", expect.stringContaining(`${limit + 1} bytes`))
  expect(JSON.stringify(error)).not.toContain("kkkk")
}

/** Every engine must give the same answers. */
export function keyLimits<E>(host: (test: string, charts: Charts) => Layer.Layer<Driver, E>) {
  /** The log has the reason once if a machine stops, because no caller gets it.
   * It never has a key. */
  const test = <E2>(name: string, id: string, body: Effect.Effect<void, E2, Driver>, stops = false) =>
    it.live(
      name,
      () => {
        const log = journal()
        return Effect.gen(function* () {
          yield* body
          if (stops) expect(yield* only(log, "KeyTooLong")).toMatchObject({ level: "ERROR" })
          else expect(log.about("KeyTooLong")).toEqual([])
          expect(log.about("kkkk")).toEqual([])
        }).pipe(Effect.provide(host("keys_" + id, charts).pipe(Layer.provideMerge(log.logger))))
      },
      60_000,
    )
  const open = Effect.map(Engine.StatechartEngine, (engine) => ({
    engine,
    send: (event: object, options?: { messageId?: string }) =>
      Effect.exit(engine.send(office.name, "main", event, options)),
    seq: Effect.map(engine.snapshot(office.name, "main"), (frame) => frame.seq),
  }))
  const started = Effect.tap(open, ({ engine }) => engine.start(office.name, "main", input("")))

  for (const [kind, site, tag, field] of [
    ["FamilyKey", "Works", "Hire", "name"],
    ["ResourceKey", "Seat", "Reserve", "seat"],
  ] as const)
    test(
      `a decision that works out a ${kind} is refused above the limit`,
      kind.toLowerCase(),
      Effect.gen(function* () {
        const { send, seq } = yield* started
        const before = yield* seq
        refused(yield* send({ _tag: tag, [field]: tooLong }), kind, site)
        expect(yield* seq).toBe(before)
        expect(yield* send({ _tag: tag, [field]: longest })).toMatchObject({
          value: { outcome: "Handled" },
        })
        expect(yield* seq).toBe(before + 1)
      }),
    )
  test(
    "a start with a family key above the limit saves nothing",
    "start",
    Effect.gen(function* () {
      const { engine } = yield* open
      refused(yield* Effect.exit(engine.start(office.name, "main", input(tooLong))), "FamilyKey", "Works")
      const absent = yield* Effect.flip(engine.snapshot(office.name, "main"))
      expect(absent).toMatchObject({ _tag: "InstanceNotStarted" })
      yield* engine.start(office.name, "main", input(longest))
      expect((yield* engine.snapshot(office.name, "main")).activities).toMatchObject([{ key: longest }])
    }),
  )
  test(
    "a message ID above the limit is refused, however it is given",
    "message",
    Effect.gen(function* () {
      const { engine, send, seq } = yield* started
      const before = yield* seq
      const id = { messageId: tooLong }
      refused(yield* send({ _tag: "Ping" }, id), "MessageId", "Ping")
      refused(yield* send({ _tag: "Named", id: tooLong }), "MessageId", "Named")
      const discarded = engine.send(office.name, "main", { _tag: "Ping" }, { ...id, discard: true })
      refused(yield* Effect.exit(discarded), "MessageId", "Ping")
      expect(yield* seq).toBe(before)
      const receipt = yield* send({ _tag: "Ping" }, { messageId: longest })
      expect(receipt).toMatchObject({ value: { outcome: "Handled", position: { seq: before + 1 } } })
      const again = yield* send({ _tag: "Ping" }, { messageId: longest })
      expect(again).toMatchObject({ value: { position: { seq: before + 1 } } })
      expect(yield* seq).toBe(before + 1)
    }),
  )
  test(
    "counts the bytes that are saved, not the characters",
    "bytes",
    Effect.gen(function* () {
      const { send } = yield* started
      for (const [character, bytes] of [
        ["é", 2],
        ['"', 2],
        ["\u0001", 6],
        ["💡", 4],
      ] as const) {
        const most = Math.floor((limit - 2) / bytes)
        const fits = yield* send({ _tag: "Ping" }, { messageId: character.repeat(most) })
        expect(fits).toMatchObject({ value: { outcome: "Handled" } })
        const over = yield* Effect.flip(
          yield* send({ _tag: "Ping" }, { messageId: character.repeat(most + 1) }),
        )
        expect(over).toMatchObject({ _tag: "KeyTooLong", bytes: (most + 1) * bytes + 2 })
      }
    }),
  )
  test(
    "a Resource key that an Activity works out above the limit parks the machine",
    "computed",
    Effect.gen(function* () {
      const { engine, send } = yield* started
      const frame = engine.snapshot(office.name, "main")
      const kept = Effect.map(frame, ({ facets }) =>
        Object.values(facets.providers).flatMap((p) => Object.values(p.retention).map((r) => r.key)),
      )
      expect(yield* send({ _tag: "Print", text: longest })).toMatchObject({ value: { outcome: "Handled" } })
      expect(yield* settled(kept, (keys) => keys.length > 0)).toEqual([longest])
      const before = abandoned.length
      yield* engine.start(office.name, "other", input(""))
      yield* engine.send(office.name, "other", { _tag: "Print", text: tooLong })
      const ops = yield* Engine.StatechartOps
      const incidents = yield* settled(ops.listParked(office.name), (rows) => rows.length > 0)
      expect(incidents).toMatchObject([{ target: { instanceId: "other" } }])
      expect(JSON.stringify(incidents)).not.toContain("kkkk")
      // The page was written before its key was known. Its provider removes it,
      // at the latest when the attempt ends.
      const { target, incidentId } = incidents[0]!
      yield* ops.interruptParked({ target, expectedIncidentId: incidentId })
      const removed = Effect.sync(() => abandoned.length - before)
      expect(yield* settled(removed, (count) => count > 0)).toBe(1)
    }),
    true,
  )
  test(
    "a key that a result leads to parks the machine, and a request ID has the same limit and is not empty",
    "parked",
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* engine.start(agency.name, "main")
      const [incident] = yield* settled(ops.listParked(agency.name), (rows) => rows.length > 0)
      expect(JSON.stringify(incident)).not.toContain("kkkk")
      const request = { target: incident!.target, expectedIncidentId: incident!.incidentId }
      for (const resolve of [ops.redriveParked, ops.interruptParked]) {
        refused(yield* Effect.exit(resolve({ ...request, requestId: tooLong })), "RequestId")
        expect(yield* Effect.flip(resolve({ ...request, requestId: "" }))).toMatchObject({
          _tag: "StepDefect",
          law: "RequestIdRequired",
        })
      }
      expect((yield* ops.listParked(agency.name)).map((row) => row.incidentId)).toEqual([
        incident!.incidentId,
      ])
      const done = yield* ops.interruptParked({ ...request, requestId: longest })
      expect(done).toMatchObject({ requestId: longest, outcome: "Interrupted" })
    }),
    true,
  )
  // On a server, the child itself parks when its rule fails.
  for (const [place, parent] of Object.entries(parents))
    test(
      `a child whose ${place} works out a key above the limit leaves an incident and its reason`,
      "child_" + place.toLowerCase(),
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        yield* engine.start(parent.name, "main")
        const all = Effect.forEach([parent.name, agency.name], (name) => ops.listParked(name))
        const parked = yield* settled(all, (lists) => lists.flat().length > 0)
        expect(JSON.stringify(parked)).not.toContain("kkkk")
      }),
      true,
    )
}
