import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema, SchemaGetter, SchemaIssue } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { journal } from "./author-errors.js"

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Expiries")
const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
  Resource.eraseOnAcknowledged(Schema.String),
  Resource.consumeOnSuccess,
)
const Shelf = Page.slot("Shelf")
const Erase = Schema.TaggedStruct("Erase", {})
const Close = Schema.TaggedStruct("Close", {})
const Reopen = Schema.TaggedStruct("Reopen", {})
const accepts = [Erase, Close, Reopen] as const

class Cache extends State.Compound<Cache>()("Cache") {
  static states = States.make(() => [Open, Closed])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = Rules.of<typeof Cache>()(this, ({ provide, on }) => [
    provide(Page),
    on(Erase).acknowledge(Page, () => ({ key: "page", evidence: "seen" })),
    on(Close, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = Rules.of<typeof Cache>()(this, ({ on }) => [on(Reopen, Open)])
}
const cache = Statechart.make(Cache, { accepts })
const shelf = cache.resource(Page)

class NextCache extends State.Compound<NextCache>()("Cache") {
  static states = States.make(() => [NextOpen, NextClosed])
}
class NextOpen extends State.Atomic<NextOpen>()("Open") {
  static rules = Rules.of<typeof NextCache>()(this, ({ provide, on }) => [
    provide(Page, { exclusive: true }),
    on(Erase).acknowledge(Page, () => ({ key: "page", evidence: "seen" })),
    on(Close, NextClosed),
  ])
}
class NextClosed extends State.Atomic<NextClosed>()("Closed") {
  static rules = Rules.of<typeof NextCache>()(this, ({ on }) => [on(Reopen, NextOpen)])
}
const nextCache = Statechart.make(NextCache, { accepts })
const nextShelf = nextCache.resource(Page)
/** The source owes nothing and its provider is closed. */
export const migration = (to: "Open" | "Closed") => ({
  instanceId: "cache",
  declaration: Migration.make({
    from: cache,
    to: nextCache,
    migrationId: "exclusive",
    rejection: Schema.Never,
    migrate: () =>
      nextCache.restore({
        _tag: "Running",
        configuration: [new NextCache(), to === "Open" ? new NextOpen() : new NextClosed()],
        dispositions: [],
      }),
  }),
})

const Write = Activity.make("Write", {
  input: Schema.String,
  success: Schema.Struct({ page: Page.Output }),
})
class Writer extends State.Compound<Writer>()("Writer") {
  static states = States.make(() => [Writing, Written])
}
class Writing extends State.Atomic<Writing>()("Writing", { text: Schema.String }) {
  static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
    invoke(Write, ({ state }) => state.text).using(Shelf),
    on(Write.Done, Written),
    on(Write.Error, Written),
  ])
}
class Written extends State.Atomic<Written>()("Written") {}
const writer = Statechart.make(Writer, {
  input: Schema.String,
  init: ({ input }) => [new Writer(), new Writing({ text: input })],
})

const Take = Activity.make("Take", {
  input: Schema.Struct({ page: Page.Input }),
  success: Schema.Void,
})
class Reader extends State.Atomic<Reader>()("Reader") {
  static rules = Rules.of<typeof Reader>()(this, ({ invoke, on }) => [
    invoke(Take, () => ({ page: Page.acquire("page") })).using(Shelf),
    on(Take.Done),
    on(Take.Error),
  ])
}
const reader = Statechart.make(Reader)

// Nothing here expires, so only the count can order the calls.
const Note = Resource.make("Note", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.eraseOnAcknowledged(Schema.String),
)
const Draft = Activity.make("Draft", {
  success: Schema.Struct({ first: Note.Output, second: Note.Output }),
})
class Author extends State.Atomic<Author>()("Author") {
  static rules = Rules.of<typeof Author>()(this, ({ invoke, on }) => [
    invoke(Draft),
    on(Draft.Done),
    on(Draft.Error),
  ])
}
const author = Statechart.make(Author)
class Board extends State.Atomic<Board>()("Board") {
  static rules = Rules.of<typeof Board>()(this, ({ provide, spawn, on }) => [
    provide(Note),
    spawn(author),
    on(Erase).acknowledge(Note, () => ({ key: "note", evidence: "seen" })),
  ])
}
const board = Statechart.make(Board, { accepts: [Erase] })

class BareRack extends State.Compound<BareRack>()("Rack") {
  static states = States.make(() => [Bare])
}
class Bare extends State.Atomic<Bare>()("Bare") {
  static rules = Rules.of<typeof BareRack>()(this, ({ on }) => [on(Erase), on(Close), on(Reopen)])
}
const bareRack = Statechart.make(BareRack, { accepts })
const bareCharts = Layer.effectDiscard(bareRack.register())
/** A chart whose provider has a profile that no other version can read. */
export function rack(
  version: string,
  profile = version,
  tag = "Leaflet",
  codec: Schema.Codec<string> = Schema.Literal(version),
) {
  // The type needs one tag, whichever this rack uses.
  const Leaflet = Resource.make(tag as "Leaflet", {
    key: Schema.String,
    resource: Schema.String,
    profile: codec,
  }).pipe(Resource.eraseOnAcknowledged(Schema.String))
  const Shelf = Leaflet.slot("Shelf")
  const Print = Activity.make("Print", { success: Schema.Struct({ page: Leaflet.Output }) })
  class Printer extends State.Atomic<Printer>()("Printer") {
    static rules = Rules.of<typeof Printer>()(this, ({ invoke, on }) => [
      invoke(Print).using(Shelf),
      on(Print.Done),
      on(Print.Error),
    ])
  }
  const printer = Statechart.make(Printer)
  class Rack extends State.Compound<Rack>()("Rack") {
    static states = States.make(() => [Stocked, Empty])
  }
  class Stocked extends State.Atomic<Stocked>()("Stocked") {
    static rules = Rules.of<typeof Rack>()(this, ({ provide, on }) => [
      provide(Leaflet, { profile }),
      on(Erase).acknowledge(Leaflet, () => ({ key: "leaflet", evidence: "seen" })),
      on(Close, Empty),
    ])
  }
  class Empty extends State.Atomic<Empty>()("Empty") {
    static rules = Rules.of<typeof Rack>()(this, ({ on }) => [on(Reopen, Stocked)])
  }
  const chart = Statechart.make(Rack, { accepts })
  /** Every call to settle adds its number. A call of the held kind never ends.
   * To hold Abandon is to hold the attempt that is abandoned too. */
  const charts = (orders: number[], held?: Tag | "Abandon") => {
    const store = Leaflet.toLayer(
      Leaflet.of({
        prepare: () => (held === "Abandon" ? Effect.never : Effect.succeed("leaflet")),
        abandon: () => (held === "Abandon" ? Effect.never : Effect.void),
        settle: ({ _tag, order }) =>
          Effect.suspend(() => {
            orders.push(order)
            return _tag === held ? Effect.never : Effect.void
          }),
      }),
    )
    const shelf = chart.resource(Leaflet)
    const access = [shelf.authorize({ output: () => true })]
    return Layer.effectDiscard(
      Effect.gen(function* () {
        yield* chart.register(undefined, { access })
        yield* printer.register(
          { activities: { Print: () => Effect.succeed({ page: "text" }) } },
          { slots: { Shelf: shelf.instance(Statechart.id("rack")) } },
        )
      }).pipe(Effect.provide(store)),
    )
  }
  const restore = (to: "Open" | "Closed") =>
    chart.restore({
      _tag: "Running",
      configuration: [new Rack(), to === "Open" ? new Stocked() : new Empty()],
      dispositions: [],
    })
  const registration = chart
    .registration()
    .pipe(Effect.provide(Leaflet.toLayer(Leaflet.of({ settle: () => Effect.void }))))
  return { chart, charts, registration, restore }
}
/** A migration, whichever charts it joins. */
export interface Move {
  readonly instanceId: string
  readonly declaration: Migration.Declaration<
    Statechart.AnyStatechart,
    Statechart.AnyStatechart,
    typeof Schema.Never,
    never
  >
}
const move = (declaration: unknown, instanceId = "rack"): Move => ({
  instanceId,
  declaration: declaration as Move["declaration"],
})
export const replaces = (
  from: Statechart.AnyStatechart,
  to: ReturnType<typeof rack>,
  state: "Open" | "Closed" = "Closed",
) =>
  move(
    Migration.make({
      from,
      to: to.chart,
      migrationId: "replace",
      rejection: Schema.Never,
      migrate: () => to.restore(state),
    }),
  )
const [first, second, poster] = [rack("first"), rack("second"), rack("second", "second", "Poster")]
const removed = move(
  Migration.make({
    from: first.chart,
    to: bareRack,
    migrationId: "remove",
    rejection: Schema.Never,
    migrate: () =>
      bareRack.restore({ _tag: "Running", configuration: [new BareRack(), new Bare()], dispositions: [] }),
  }),
)

class Clerk extends State.Atomic<Clerk>()("Clerk") {}
const clerk = Statechart.make(Clerk)
/** A rack with a child, so its migration has two parts. */
function staffed(version: string) {
  const Leaflet = Resource.make("Leaflet", {
    key: Schema.String,
    resource: Schema.String,
    profile: Schema.Literal(version),
  }).pipe(Resource.eraseOnAcknowledged(Schema.String))
  class Rack extends State.Compound<Rack>()("Rack") {
    static states = States.make(() => [Stocked, Empty])
    static rules = Rules.of<typeof Rack>()(this, ({ spawn }) => [spawn(clerk)])
  }
  class Stocked extends State.Atomic<Stocked>()("Stocked") {
    static rules = Rules.of<typeof Rack>()(this, ({ provide, on }) => [
      provide(Leaflet, { profile: version }),
      on(Erase).acknowledge(Leaflet, () => ({ key: "leaflet", evidence: "seen" })),
      on(Close, Empty),
    ])
  }
  class Empty extends State.Atomic<Empty>()("Empty") {}
  const chart = Statechart.make(Rack, { accepts: [Erase, Close] })
  const charts = (orders: number[], held?: Tag) => {
    const settle = ({ _tag, order }: Pick<Call, "_tag" | "order">) =>
      Effect.suspend(() => {
        orders.push(order)
        return _tag === held ? Effect.never : Effect.void
      })
    return Layer.effectDiscard(
      Effect.andThen(
        clerk.register(),
        chart.register().pipe(Effect.provide(Leaflet.toLayer(Leaflet.of({ settle })))),
      ),
    )
  }
  return { chart, charts, closed: [new Rack(), new Empty()] as const }
}
const [before, after] = [staffed("first"), staffed("second")]
/** The two migrations of the family. Each records that it started. */
const parts = (visits: string[]) => ({
  root: move(
    Migration.make({
      from: before.chart,
      to: after.chart,
      migrationId: "family",
      rejection: Schema.Never,
      migrate: (source) => {
        visits.push("Rack")
        return after.chart.restore({
          _tag: "Running",
          configuration: after.closed,
          dispositions: [Migration.retain(Option.getOrThrow(source.child(clerk)), clerk)],
        })
      },
    }),
  ).declaration,
  child: move(
    Migration.make({
      from: clerk,
      to: clerk,
      migrationId: "family",
      rejection: Schema.Never,
      migrate: () => {
        visits.push("Clerk")
        return clerk.restore({ _tag: "Running", configuration: [new Clerk()] })
      },
    }),
  ).declaration,
})

type Tag = Resource.Settlement<Resource.Base>["_tag"]
type Call = Pick<
  Resource.Settlement<Resource.Base>,
  "_tag" | "provider" | "key" | "order" | "grant" | "path"
>
const until = (what: string, ready: () => boolean, seen: () => unknown) =>
  Effect.gen(function* () {
    while (!ready()) yield* Effect.sleep(5)
  }).pipe(
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.die(new Error(`Expected ${what} after ${JSON.stringify(seen())}`)),
    }),
  )
/** A store outside Motive that follows the rule on `Settlement.order`. It
 * outlives the engine. A test can hold back or fail the next call of a kind. */
export class Store {
  readonly calls: { readonly _tag: Tag; readonly order: number }[] = []
  readonly finished: Tag[] = []
  ttl = 600_000
  private readonly staged = new Map<string, string>()
  private readonly rows = new Map<string, { readonly order: number; readonly text?: string }>()
  private next?: { readonly tag: Tag; readonly before: Effect.Effect<void> } | undefined
  get text() {
    return [...this.rows.values()][0]?.text
  }
  hold(tag: Tag) {
    const gate = Deferred.makeUnsafe<void>()
    this.next = { tag, before: Deferred.await(gate) }
    return () => Deferred.succeed(gate, undefined)
  }
  fail(tag: Tag) {
    this.next = { tag, before: Effect.die(new Error("The store is unreachable")) }
  }
  until(what: string, ready: () => boolean) {
    return until(what, ready, () => this.calls)
  }
  called(tag: Tag) {
    return this.until("a call to " + tag, () => this.calls.some((c) => c._tag === tag))
  }
  applied(...tags: readonly Tag[]) {
    return this.until(tags.join(", "), () => this.finished.join() === tags.join())
  }
  private apply({ _tag, provider, key, order, grant, path }: Call) {
    return Effect.sync(() => {
      const draft = JSON.stringify([grant.id, path])
      const text = this.staged.get(draft)
      this.staged.delete(draft)
      this.finished.push(_tag)
      const id = JSON.stringify([provider, key])
      const last = this.rows.get(id)
      if (last && order <= last.order) return
      this.rows.set(id, { order, ...(_tag === "Publish" && text !== undefined && { text }) })
    })
  }
  readonly layer = Page.toLayer(
    Page.of({
      acquire: () => Effect.succeed("contents"),
      release: () => Effect.void,
      releaseGrant: () => Effect.void,
      prepare: ({ material, grant, path }) =>
        Effect.sync(() => {
          this.staged.set(JSON.stringify([grant.id, path]), material)
          return "page"
        }),
      abandon: () => Effect.void,
      settle: (call) =>
        Effect.suspend(() => {
          this.calls.push({ _tag: call._tag, order: call.order })
          const { next } = this
          if (next?.tag !== call._tag) return this.apply(call)
          this.next = undefined
          return Effect.andThen(next.before, this.apply(call))
        }),
    }),
  )
}

export function install(store: Store, migrated = false) {
  const id = Statechart.id("cache")
  const slots = { Shelf: migrated ? nextShelf.instance(id) : shelf.instance(id) }
  const timers = { Ttl: () => store.ttl }
  const open = { input: () => true, output: () => true }
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const owner = migrated
        ? nextCache.register({ timers }, { access: [nextShelf.authorize(open)] })
        : cache.register({ timers }, { access: [shelf.authorize(open)] })
      yield* owner.pipe(Effect.provide(store.layer))
      yield* writer.register(
        { activities: { Write: ({ input }) => Effect.succeed({ page: input }) } },
        { slots },
      )
      yield* reader.register({ activities: { Take: () => Effect.void } }, { slots })
    }),
  )
}
export type Charts = Layer.Layer<never, Layer.Error<ReturnType<typeof install>>, Engine.StatechartEngine>
type Services = Engine.StatechartEngine | Engine.StatechartOps

const write = (text: string) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.start(writer.name, text, { _tag: "Input", input: text })
  })
/** The number of each settlement, as first seen. A stopped runner can leave a
 * finished call to be repeated. */
const numbers = (store: Store) => [...new Set(store.calls.map((c) => c.order))]
const written = (store: Store, text: string) => store.until(text, () => store.text === text)
const send = (_tag: string) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.send(cache.name, "cache", { _tag })
  })
/** End the entry in the way that settles it with this tag. An Expire needs a
 * short `ttl` when the entry is published. */
const dispose = (tag: Exclude<Tag, "Publish">) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    if (tag === "Acknowledge") yield* send("Erase")
    if (tag === "Consume") yield* engine.start(reader.name, "reader")
  })

export function settleOrder<E>(host: (test: string, charts: Charts) => Layer.Layer<Services, E>) {
  const test = <E2>(name: string, body: (store: Store) => Effect.Effect<void, E2, Services>) =>
    it.live(
      name,
      () => {
        const store = new Store()
        return Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(cache.name, "cache")
          yield* body(store)
        }).pipe(Effect.provide(host(name.replace(/\W+/g, "_").toLowerCase(), install(store))))
      },
      20_000,
    )
  for (const tag of ["Expire", "Acknowledge", "Consume"] as const) {
    test(`${tag} running late does not erase a newer entry`, (store) =>
      Effect.gen(function* () {
        const release = store.hold(tag)
        if (tag === "Expire") store.ttl = 150
        yield* write("monday")
        yield* written(store, "monday")
        store.ttl = 600_000
        yield* dispose(tag)
        yield* store.called(tag)
        yield* write("tuesday")
        yield* written(store, "tuesday")
        yield* release()
        yield* store.applied("Publish", "Publish", tag)
        expect(store.text).toBe("tuesday")
      }))
    test(`Publish running after ${tag} does not restore the entry`, (store) =>
      Effect.gen(function* () {
        const release = store.hold("Publish")
        if (tag === "Expire") store.ttl = 150
        yield* write("monday")
        yield* store.called("Publish")
        yield* dispose(tag)
        yield* store.applied(tag)
        yield* release()
        yield* store.applied(tag, "Publish")
        expect(store.text).toBeUndefined()
      }))
  }
  test("a failed Expire retries without erasing the next publication", (store) =>
    Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      store.fail("Expire")
      store.ttl = 150
      yield* write("monday")
      yield* store.called("Expire")
      store.ttl = 600_000
      yield* write("tuesday")
      yield* written(store, "tuesday")
      expect(yield* ops.listParked(cache.name)).toEqual([])
      yield* store.applied("Publish", "Publish", "Expire")
      expect(store.text).toBe("tuesday")
      const expired = store.calls.filter((c) => c._tag === "Expire").map((c) => c.order)
      expect(expired).toEqual([expired[0], expired[0]])
    }))
}

/** A child gives one key two outputs in one step, then its parent erases it. */
export function numbersWithoutExpiry<E>(host: (test: string, charts: Charts) => Layer.Layer<Services, E>) {
  it.live("numbers a child's outputs and its parent's Acknowledge when nothing expires", () => {
    const calls: Pick<Call, "_tag" | "path" | "order">[] = []
    const charts = Layer.effectDiscard(
      Effect.gen(function* () {
        yield* author.register({ activities: { Draft: () => Effect.succeed({ first: "a", second: "b" }) } })
        yield* board.register().pipe(
          Effect.provide(
            Note.toLayer(
              Note.of({
                prepare: () => Effect.succeed("note"),
                abandon: () => Effect.void,
                settle: ({ _tag, path, order }) =>
                  Effect.sync(() => void calls.push({ _tag, path, order })),
              }),
            ),
          ),
        )
      }),
    )
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(board.name, "board")
      yield* until(
        "two outputs",
        () => calls.length === 2,
        () => calls,
      )
      yield* engine.send(board.name, "board", { _tag: "Erase" })
      yield* until(
        "an Acknowledge",
        () => calls.length === 3,
        () => calls,
      )
      calls.sort((a, b) => a.order - b.order)
      expect(calls.map(({ _tag, path }) => [_tag, ...path])).toEqual([
        ["Publish", "first"],
        ["Publish", "second"],
        ["Acknowledge"],
      ])
      expect(new Set(calls.map((c) => c.order)).size).toBe(3)
    }).pipe(Effect.provide(host("no_expiry", charts)))
  })
}

export type Parts = ReturnType<typeof parts>
/** How one engine migrates, and a way to its saved jobs. */
export interface Durable<S, R, E, E2> {
  readonly migrate: (move: Move) => Effect.Effect<object, E, R>
  readonly migrateTree: (parts: Parts) => Effect.Effect<object, E, R>
  readonly count: (test: string) => Effect.Effect<number, E2, S>
  /** Release every saved job, to run again at this time or at once. */
  readonly postpone: (test: string, until: number | null) => Effect.Effect<void, E2, S>
  /** Whether a removed provider can come back with a profile that still reads. */
  readonly restores: boolean
}

/** Migrations that change, replace or remove a closed provider. The profile of
 * the new one cannot read anything saved with the old one. */
export function changesProvider<E, R, S, E2, E3 extends { readonly _tag: string }, E4>(
  storage: (test: string) => Layer.Layer<S, E2>,
  host: (test: string, charts: Charts) => Layer.Layer<Services | R, E, S>,
  engine: Durable<S, Services | R | S, E3, E4>,
) {
  const send = (_tag: string) =>
    Effect.flatMap(Engine.StatechartEngine, (engine) => engine.send("Rack", "rack", { _tag }))
  const read = Effect.flatMap(Engine.StatechartEngine, (engine) => engine.snapshot("Rack", "rack"))
  const erase = (orders: readonly number[], count: number) =>
    Effect.andThen(
      send("Erase"),
      until(
        "call " + count,
        () => new Set(orders).size === count,
        () => orders,
      ),
    )
  // A recovering owner can take the machine over just before the migration.
  const steady = <A, E5 extends { readonly _tag: string }, R5>(body: Effect.Effect<A, E5, R5>) =>
    Effect.retry(body, { times: 3, while: (e) => e._tag === "MigrationSourceChanged" })
  /** The caller gets a sentence, and the log has the original error. */
  const explains = (log: ReturnType<typeof journal>, reason: string) =>
    Effect.map(Effect.sleep(300), () =>
      expect(log.about(reason)).toMatchObject([
        {
          level: "ERROR",
          message: "The migration failed and the machine did not change.",
          annotations: { chartName: "Rack", instanceId: "rack" },
        },
      ]),
    )
  let tests = 0
  const test = <A, E5>(
    name: string,
    body: (use: {
      readonly run: <B, E6>(
        charts: Charts,
        body: Effect.Effect<B, E6, Services | R | S>,
      ) => Effect.Effect<B, E | E6, S>
      readonly finish: Effect.Effect<void, E4, S>
      readonly postpone: (until: number | null) => Effect.Effect<void, E4, S>
    }) => Effect.Effect<A, E5, S>,
  ) => {
    const id = "provider_" + ++tests
    it.live(
      name,
      () =>
        body({
          run: (charts, body) => body.pipe(Effect.provide(host(id, charts), { local: true })),
          finish: Effect.gen(function* () {
            while (yield* engine.count(id)) yield* Effect.sleep(5)
          }).pipe(Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.die("Jobs remain") })),
          postpone: (until) => engine.postpone(id, until),
        }).pipe(Effect.provide(storage(id))),
      30_000,
    )
  }
  const original = (orders: number[], finish: Effect.Effect<void, E4, S>) =>
    Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).start("Rack", "rack")
      yield* erase(orders, 1)
      yield* send("Close")
      yield* finish
    })
  for (const to of ["Open", "Closed"] as const)
    test(`a provider keeps its count when a migration to ${to} changes its profile`, ({ run, finish }) =>
      Effect.gen(function* () {
        const orders: number[] = []
        yield* run(first.charts(orders), original(orders, finish))
        yield* run(
          second.charts(orders),
          Effect.gen(function* () {
            yield* steady(engine.migrate(replaces(first.chart, second, to)))
            yield* read
            if (to === "Closed") yield* send("Reopen")
            const { providers } = yield* (yield* Engine.StatechartEngine).resourceLedger("Rack", "rack")
            expect(providers.map((p) => p.profile)).toEqual(["second"])
            yield* erase(orders, 2)
          }),
        )
        expect([...new Set(orders)]).toEqual([1, 2])
      }))
  const opens = (orders: number[], count: number) =>
    Effect.gen(function* () {
      yield* read
      yield* send("Reopen")
      yield* erase(orders, count)
    })
  test("a migration replaces a closed provider with another", ({ run, finish }) =>
    Effect.gen(function* () {
      const [old, orders]: [number[], number[]] = [[], []]
      yield* run(first.charts(old), original(old, finish))
      yield* run(
        poster.charts(orders),
        Effect.andThen(steady(engine.migrate(replaces(first.chart, poster))), opens(orders, 1)),
      )
      expect(orders[0]).toBe(1)
    }))
  test("a chart can bring back only a provider whose saved profile it reads", ({ run, finish }) =>
    Effect.gen(function* () {
      const orders: number[] = []
      yield* run(first.charts(orders), original(orders, finish))
      yield* run(bareCharts, Effect.andThen(steady(engine.migrate(removed)), read))
      const log = journal()
      const error = yield* run(
        second.charts([]),
        Effect.flip(steady(engine.migrate(replaces(bareRack, second)))),
      ).pipe(Effect.provide(log.logger))
      expect(error).toMatchObject(
        engine.restores
          ? {
              _tag: "CheckpointIncompatible",
              artifact: 'The new chart cannot read what is saved for its provider "Leaflet".',
            }
          : { _tag: "StorageError", operation: "MigrationProviderChanged" },
      )
      if (engine.restores) yield* explains(log, "Expected")
      // Nothing was committed, so the chart in the middle still opens it.
      yield* run(bareCharts, read)
      const next = engine.restores ? first : poster
      yield* run(
        next.charts(orders),
        Effect.andThen(
          steady(engine.migrate(replaces(bareRack, next))),
          opens(orders, engine.restores ? 2 : 1),
        ),
      )
      expect(new Set(orders)).toEqual(new Set(engine.restores ? [1, 2] : [1]))
    }))
  test("a migration whose provider profile stops encoding after assembly", ({ run, finish }) =>
    Effect.gen(function* () {
      const orders: number[] = []
      let brokenEncoding = false
      const codec = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((value: string) => value),
          encode: SchemaGetter.transformEffect((value: string) =>
            brokenEncoding
              ? Effect.fail(new SchemaIssue.Forbidden({ message: "profile-secret" }))
              : Effect.succeed(value),
          ),
        }),
      )
      const [log, broken] = [journal(), rack("second", "second", "Leaflet", codec)]
      yield* run(first.charts(orders), original(orders, finish))
      brokenEncoding = true
      const move = steady(engine.migrate(replaces(first.chart, broken, "Open")))
      const error = yield* run(broken.charts([]), Effect.flip(move)).pipe(Effect.provide(log.logger))
      expect(JSON.stringify(error)).not.toContain("secret")
      yield* explains(log, "profile-secret")
      yield* run(first.charts(orders), read)
    }))

  const owes = {
    _tag: "CheckpointIncompatible",
    artifact: 'The provider "Leaflet" still owes work that the new chart cannot finish.',
  }
  for (const [what, held, next, reason] of [
    ["change a provider that owes a call", "Acknowledge", second, "Expected"],
    ["change a provider that another machine owes a call", "Publish", second, "Expected"],
    ["replace a provider that owes a call", "Acknowledge", poster, "Unknown"],
  ] as const)
    test("refuses to " + what, ({ run, finish, postpone }) =>
      Effect.gen(function* () {
        const orders: number[] = []
        yield* run(
          first.charts(orders, held),
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* engine.start("Rack", "rack")
            if (held === "Publish") {
              yield* engine.start("Printer", "printer")
              yield* until(
                "a Publish",
                () => orders.length === 1,
                () => orders,
              )
            }
            yield* erase(orders, held === "Publish" ? 2 : 1)
            yield* send("Close")
          }),
        )
        // The new release must not try the call before the migration does.
        yield* postpone(Date.now() + 3_600_000)
        const log = journal()
        const refused = yield* run(
          next.charts([]),
          Effect.flip(steady(engine.migrate(replaces(first.chart, next)))),
        ).pipe(Effect.provide(log.logger))
        expect(refused).toMatchObject(owes)
        yield* explains(log, reason)
        // The old release can still finish it. Then the migration works.
        yield* postpone(null)
        yield* run(first.charts(orders), Effect.andThen(read, finish))
        yield* run(
          next.charts([]),
          Effect.andThen(steady(engine.migrate(replaces(first.chart, next))), read),
        )
      }),
    )
  test("refuses a whole family before any part of it migrates", ({ run, finish, postpone }) =>
    Effect.gen(function* () {
      const [orders, visits]: [number[], string[]] = [[], []]
      yield* run(
        before.charts(orders, "Acknowledge"),
        Effect.gen(function* () {
          yield* (yield* Engine.StatechartEngine).start("Rack", "rack")
          yield* erase(orders, 1)
          yield* send("Close")
        }),
      )
      yield* postpone(Date.now() + 3_600_000)
      const move = steady(engine.migrateTree(parts(visits)))
      expect(yield* run(after.charts([]), Effect.flip(move))).toMatchObject(owes)
      expect(visits).toEqual([])
      yield* postpone(null)
      yield* run(before.charts(orders), Effect.andThen(read, finish))
      yield* run(after.charts([]), Effect.andThen(move, read))
      expect(visits.slice(-2)).toEqual(["Clerk", "Rack"])
    }))
}

/** Another machine keeps using the provider while its owner migrates. */
export function noticesPublication<E, R, E3>(
  host: (test: string, charts: Charts) => Layer.Layer<Services | R, E>,
  migrate: (move: Move) => Effect.Effect<object, E3, Services | R>,
) {
  it.live("refuses a migration when another machine publishes during it", () => {
    const store = new Store()
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(cache.name, "cache")
      const again = (during: Effect.Effect<unknown>) =>
        migrate(
          move(
            Migration.make({
              from: cache,
              to: cache,
              migrationId: "again",
              rejection: Schema.Never,
              migrate: (source) =>
                Effect.andThen(
                  during,
                  cache.restore({
                    _tag: "Running",
                    configuration: [new Cache(), new Open()],
                    dispositions: [
                      Migration.retain(Option.getOrThrow(source.resourceProvider(Page)), Page),
                    ],
                  }),
                ),
            }),
            "cache",
          ),
        )
      const publish = Effect.andThen(write("monday"), written(store, "monday")).pipe(
        Effect.provideService(Engine.StatechartEngine, engine),
        Effect.orDie,
      )
      expect(yield* Effect.flip(again(publish))).toMatchObject({
        _tag: "StorageError",
        operation: "MigrationProviderChanged",
      })
      yield* again(Effect.void)
      yield* engine.snapshot(cache.name, "cache")
    }).pipe(Effect.provide(host("publishes", install(store))))
  })
}

/** Saved work without a usable number stays saved, beside work that has one. */
export function keepsUnnumbered<E, R, S, E2, E3>(
  storage: (test: string) => Layer.Layer<S, E2>,
  host: (test: string, charts: Charts) => Layer.Layer<Services | R, E, S>,
  /** Change the payload of the only saved Acknowledge. */
  edit: (test: string, change: (payload: string) => string) => Effect.Effect<void, E3, S>,
) {
  it.live(
    "a settlement saved without a number waits until it is repaired",
    () => {
      const store = new Store()
      const test = "unnumbered"
      const run = <A, E4>(body: Effect.Effect<A, E4, Services | R | S>) =>
        body.pipe(Effect.provide(host(test, install(store)), { local: true }))
      let saved = ""
      return Effect.gen(function* () {
        yield* run(
          Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* engine.start(cache.name, "cache")
            yield* write("monday")
            yield* store.applied("Publish")
            store.hold("Acknowledge")
            yield* send("Erase")
            yield* store.called("Acknowledge")
          }),
        )
        yield* edit(test, (payload) => {
          saved = payload
          const { order: _order, ...operation } = JSON.parse(payload).operation
          return JSON.stringify({ ...JSON.parse(payload), operation })
        })
        yield* run(
          Effect.gen(function* () {
            yield* write("tuesday")
            yield* written(store, "tuesday")
          }),
        )
        expect(store.finished).not.toContain("Acknowledge")
        yield* edit(test, () => saved)
        yield* run(store.until("the Acknowledge", () => store.finished.includes("Acknowledge")))
        expect(numbers(store)).toHaveLength(3)
        expect(store.text).toBe("tuesday")
      }).pipe(Effect.provide(storage(test)))
    },
    30_000,
  )
}

/** One provider across a stopped owner, its successor and a migration that
 * changes its policy while it is idle. Each host opens the same storage. */
export function keepsCounting<E, R, S, E2, E3>(
  storage: (test: string) => Layer.Layer<S, E2>,
  host: (test: string, charts: Charts) => Layer.Layer<Services | R, E, S>,
  migrate: (to: "Open" | "Closed") => Effect.Effect<unknown, E3, Services | R | S>,
) {
  for (const to of ["Open", "Closed"] as const)
    it.live(
      `keeps counting for a new owner and after a migration to ${to}`,
      () => {
        const store = new Store()
        const prefix = "count_" + to.toLowerCase()
        const run = <A, E4>(migrated: boolean, body: Effect.Effect<A, E4, Services | R | S>) =>
          body.pipe(Effect.provide(host(prefix, install(store, migrated)), { local: true }))
        return Effect.gen(function* () {
          yield* run(
            false,
            Effect.gen(function* () {
              const engine = yield* Engine.StatechartEngine
              yield* engine.start(cache.name, "cache")
              yield* write("monday")
              yield* store.applied("Publish")
              yield* send("Erase")
              yield* store.applied("Publish", "Acknowledge")
              store.hold("Publish")
              yield* write("tuesday")
              yield* store.until("a second Publish", () => store.calls.length === 3)
            }),
          )
          // The first owner stopped during a call, so the next one repeats it.
          yield* run(
            false,
            Effect.gen(function* () {
              yield* written(store, "tuesday")
              yield* send("Erase")
              yield* store.until("a second Acknowledge", () => store.text === undefined)
              yield* send("Close")
            }),
          )
          yield* run(
            true,
            Effect.gen(function* () {
              const engine = yield* Engine.StatechartEngine
              yield* migrate(to)
              if (to === "Closed") yield* send("Reopen")
              const { providers } = yield* engine.resourceLedger(cache.name, "cache")
              expect(providers[0]?.ledger.exclusive).toBe(true)
              yield* write("wednesday")
              yield* written(store, "wednesday")
            }),
          )
          const orders = numbers(store)
          expect(orders).toHaveLength(5)
          expect(orders).toEqual(orders.toSorted((a, b) => a - b))
          expect(store.calls.filter((c) => c.order === orders[2]).length).toBeGreaterThan(1)
        }).pipe(Effect.provide(storage(prefix)))
      },
      30_000,
    )
}
