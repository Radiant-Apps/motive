import { expect, it } from "@effect/vitest"
import { randomBytes } from "node:crypto"
import { Effect, Layer, Schedule, Schema } from "effect"
import { Activity, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { compile, Engine, Identity, ResourceProtocol } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

/** PostgreSQL refuses a longer row in a B-tree index. */
const widest = 2_704
/** The limits of the texts that an author, a caller or an operator chooses. `Identity.valid`
 * holds the first two, and `KeyLimit.ts` the others. */
const chart = 139
const instance = 255
const place = 700
const key = 1_100
/** What Motive makes itself: a hash in hex, a UUID or a word. */
const made = 64
/** `["Provider/v1", chart, instance, place]`, where a quote takes two bytes. */
const provider = '["Provider/v1","","",]'.length + 2 * chart + 2 * instance + place
/** The ID of a settlement. Work without a shorter ID of its own has it too,
 * and rows about that work repeat it. */
const duty = Buffer.byteLength(
  ResourceProtocol.commit(
    { chartName: '"'.repeat(chart), instanceId: '"'.repeat(instance) },
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER,
    Identity.random(),
  ).id,
)
const bytes: Record<string, number> = {
  chart_name: chart,
  instance_id: instance,
  parent_chart: chart,
  parent_instance: instance,
  child_chart: chart,
  child_instance: instance,
  root_chart: chart,
  root_instance: instance,
  mount_id: place,
  address: place,
  lane: "migration/".length + place,
  migration_id: place,
  member_key: key,
  receipt_key: key,
  request_id: key,
  obligation_id: Math.max(duty, "$".length + key),
  provider_id: provider,
  grant_id: made,
  digest: made,
  address_digest: made,
  id: duty,
  run_id: made,
  path_id: made,
  duty_id: duty,
  incident_id: made,
  migration_epoch: place,
  status: made,
}
const round = (size: number, to: number) => Math.ceil(size / to) * to

it.runIf(postgres)("the widest row of every index fits in PostgreSQL", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const columns = yield* db.sql<{ index: string; column: string; size: number }>`
      SELECT i.relname AS "index", a.attname AS "column", a.attlen::int AS "size"
      FROM pg_index AS x JOIN pg_class AS i ON i.oid=x.indexrelid JOIN pg_class AS t ON t.oid=x.indrelid
      CROSS JOIN LATERAL unnest(x.indkey) WITH ORDINALITY AS k(number,place)
      JOIN pg_attribute AS a ON a.attrelid=t.oid AND a.attnum=k.number
      WHERE t.relname LIKE 'width\_%' ORDER BY i.relname,k.place`
    const rows = new Map<string, (typeof columns)[number][]>()
    for (const column of columns) rows.set(column.index, [...(rows.get(column.index) ?? []), column])
    expect(rows.size).toBeGreaterThan(30)
    const wide: Record<string, number> = {}
    for (const [index, parts] of rows) {
      // The header has room for a bitmap of the columns that are null.
      let width = 16
      for (const { column, size } of parts) {
        // A text of more than 126 bytes starts with its length, in four bytes.
        // A column that is not listed above fails the test.
        width = size > 0 ? round(width, size) + size : round(width, 4) + 4 + (bytes[column] ?? Infinity)
      }
      if (round(width, 8) > widest) wide[index] = round(width, 8)
    }
    expect(wide).toEqual({})
  }).pipe(Effect.provide(database({ prefix: "width" })), Effect.runPromise),
)

/** Random text, which PostgreSQL cannot make shorter. */
const noise = (length: number) => randomBytes(length).toString("base64url").slice(0, length)
const quoted = (length: number) => noise(length).replace(/[-_]/g, '"')

/** A machine that saves a page for each event. The types need one literal for
 * each name, whichever name is given. */
function archive(chart: string, names: { event: string; work: string; page: string }) {
  const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
  const Page = Resource.make(names.page as "Page", {
    key: Schema.String,
    resource: Schema.String,
  }).pipe(Resource.expires(Ttl))
  const Write = Activity.make("Write", {
    input: Schema.Struct({ key: Schema.String }),
    success: Schema.Struct({ page: Page.Output }),
  })
  const Writes = Write.each(names.work as "Writes")
  const Save = Schema.TaggedStruct(names.event as "Save", { key: Schema.String })
  class Root extends State.Atomic<Root>()(chart as "Root", {
    key: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static rules = Rules.of<typeof Root>()(this, ({ provide, invoke, on }) => [
      provide(Page),
      invoke(Writes, ({ state }) => (state.key ? { [state.key]: { key: state.key } } : {})),
      on(Writes.MemberDone),
      on(Writes.MemberError),
      on(Save).update(Root, ({ event }) => ({ key: event.key })),
    ])
  }
  const root = Statechart.make(Root, { accepts: [Save] })
  const pages = Page.of({
    prepare: ({ material }) => Effect.succeed(material),
    abandon: () => Effect.void,
    settle: () => Effect.void,
  })
  const register = root
    .register({
      timers: { Ttl: () => "1 hour" },
      activities: { Write: ({ input }) => Effect.succeed({ page: input.key }) },
    })
    .pipe(Effect.provide(Page.toLayer(pages)))
  return { root, register, Save }
}
it.live(
  "a machine whose names and keys all have the longest length saves its work",
  () => {
    const name = quoted(chart)
    const id = quoted(instance)
    const short = compile(archive(name, { event: "e", work: "w", page: "p" }).root)
    const longest = (kind: "Activity" | "Provider") => {
      const { id } = short.mounts.find(({ site }) => site.kind === kind)!
      return noise(place - Buffer.byteLength(JSON.stringify(id)) + 1)
    }
    const { root, register, Save } = archive(name, {
      event: noise(place - 2),
      work: longest("Activity"),
      page: longest("Provider"),
    })
    for (const mount of compile(root).mounts)
      expect(Buffer.byteLength(JSON.stringify(mount.id))).toBe(place)
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* register
      yield* engine.start(name, id)
      for (let n = 1; n <= 3; n++) {
        const page = noise(key - 2)
        yield* engine.send(name, id, Save.make({ key: page }), { messageId: noise(key - 2) })
        const kept = Effect.map(engine.snapshot(name, id), ({ facets }) =>
          Object.values(facets.providers).flatMap((p) => Object.values(p.retention).map((r) => r.key)),
        )
        const keys = yield* kept.pipe(
          Effect.repeat({ until: (all) => all.length === n, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("10 seconds"),
        )
        expect(keys).toContain(page)
      }
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "widest_c" }).pipe(Layer.provideMerge(database({ prefix: "widest" }))),
      ),
    )
  },
  60_000,
)

it.live(
  "a pool whose names and keys all have the longest length lets its requests wait and take turns",
  () => {
    const pool = (chart: string, names: { seat: string; work: string }) => {
      const Seat = Resource.make(names.seat as "Seat", { key: Schema.String, resource: Schema.String })
      const Sit = Activity.make("Sit", {
        input: Schema.Struct({ seat: Seat.Input.pipe(Resource.wait) }),
        success: Schema.Void,
      })
      const Sits = Sit.each(names.work as "Sits")
      const Fill = Schema.TaggedStruct("Fill", { keys: Schema.Array(Schema.String) })
      class Root extends State.Atomic<Root>()(chart as "Root", {
        keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
        done: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
      }) {
        static rules = Rules.of<typeof Root>()(this, ({ provide, invoke, on }) => [
          provide(Seat, { capacity: 1 }),
          invoke(Sits, ({ state }) =>
            Object.fromEntries(state.keys.map((key) => [key, { seat: Seat.acquire(key) }])),
          ),
          on(Sits.MemberDone).update(Root, ({ target }) => ({ done: target.done + 1 })),
          on(Sits.MemberError),
          on(Fill).update(Root, ({ event }) => ({ keys: event.keys })),
        ])
      }
      const root = Statechart.make(Root, { accepts: [Fill] })
      const register = root.register({ activities: { Sit: () => Effect.sleep(50) } }).pipe(
        Effect.provide(
          Seat.toLayer(
            Seat.of({
              acquire: ({ key }) => Effect.succeed(key),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
            }),
          ),
        ),
      )
      return { root, register, Fill }
    }
    const name = quoted(chart)
    const id = quoted(instance)
    const short = compile(pool(name, { seat: "s", work: "w" }).root)
    const longest = (kind: "Activity" | "Provider") => {
      const { id } = short.mounts.find(({ site }) => site.kind === kind)!
      return noise(place - Buffer.byteLength(JSON.stringify(id)) + 1)
    }
    const { register, Fill } = pool(name, { seat: longest("Provider"), work: longest("Activity") })
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* register
      yield* engine.start(name, id)
      yield* engine.send(name, id, Fill.make({ keys: Array.from({ length: 4 }, () => noise(key - 2)) }))
      const done = Effect.map(engine.snapshot(name, id), ({ states }) => Reflect.get(states[0]!, "done"))
      const all = yield* done.pipe(
        Effect.repeat({ until: (n) => n === 4, schedule: Schedule.spaced("10 millis") }),
        Effect.timeout("10 seconds"),
      )
      expect(all).toBe(4)
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "pool_c" }).pipe(Layer.provideMerge(database({ prefix: "pool" }))),
      ),
    )
  },
  60_000,
)
