import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Result, Schedule } from "effect"
import {
  compile,
  Engine,
  Identity,
  ResourceProtocol,
  ruleDigest,
  type Declaration,
} from "@radiantops/motive/driver"
import {
  StatechartMigration,
  StatechartStorage,
  driverStorage,
  service as storageService,
} from "@radiantops/motive-storage/internal"
import {
  Delivered,
  Leaflet,
  Pool,
  alarm,
  studio,
  desk,
  note,
  order,
  parcel,
  press,
  tally,
  upload,
} from "./stored-format/charts.js"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import * as ReadModel from "../../motive-ui/src/ReadModel.js"
import * as Expiry from "../src/Expiry.js"
import { layerSingle } from "../src/index.js"
import { workId } from "../src/Plan.js"
import * as Staging from "../src/Staging.js"
import { backend, describe, load, runner } from "./stored-format/database.js"
import {
  Gun,
  Fall,
  athlete,
  caller,
  crew,
  depot,
  dismissCrew,
  driver,
  fuse,
  inbox,
  race,
  raceRetries,
  season,
  shelf,
  tool,
  upgrade,
  upgradeCrew,
  upgradeSeason,
  vase,
  worker,
} from "./stored-format/handover.js"
import {
  Upstairs,
  harbour,
  house,
  hut,
  kiosk,
  lineage,
  papers,
  press as pressBell,
  ship,
  siren,
} from "./stored-format/rules.js"
import {
  finishCharts,
  finishHandover,
  finishRules,
  sameHistory,
  until,
  type Timelines,
} from "./stored-format/replay.js"

// Recorded before restart. A fresh database written during the test cannot catch a format regression.
const saved = (extension: string) =>
  readFileSync(new URL("./stored-format/" + backend + extension, import.meta.url), "utf8")

const recorded = (): {
  /** What two handlers got as `idempotencyKey` before the restart. */
  readonly keys: { readonly Charge: string; readonly Alert: string }
  readonly timelines: Timelines
  readonly handover: Timelines
  readonly rules: Timelines
  /** The kiosk's chart, as the recording release exported it. */
  readonly document: ReadModel.StatechartDocument
} => JSON.parse(saved(".json"))
const newFile = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-stored-"))),
  (folder) => Effect.sync(() => rmSync(folder, { recursive: true, force: true })),
).pipe(Effect.map((folder) => join(folder, "motive.db")))

it.live(
  "Recorded machines keep their history and finish their work",
  () =>
    Effect.gen(function* () {
      const file = yield* newFile
      yield* load(file, saved(".sql"))
      const { keys, timelines } = recorded()
      expect(Object.keys(timelines)).toHaveLength(13)
      const lend = yield* Deferred.make<void>()
      const { charts, finish } = yield* finishCharts({
        keys,
        timelines,
        lend: Deferred.succeed(lend, undefined),
      })
      yield* Effect.andThen(charts, finish).pipe(
        Effect.provide(
          runner(file, (grant) => (grant.chartName === desk.name ? Deferred.await(lend) : Effect.void)),
          { local: true },
        ),
      )
    }),
  30000,
)

/** What a machine has started, and the step that started it. The birth is saved before the child runs. */
const children = (chartName: string, instanceId: string) =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    return yield* db.sql<{ id: string; attempt: number; seq: number; status: string }>`
      SELECT b.child_instance AS id,b.attempt,b.parent_seq AS seq,h.status FROM ${db.table("births")} AS b
      LEFT JOIN ${db.table("heads")} AS h ON h.chart_name=b.child_chart AND h.instance_id=b.child_instance
      WHERE b.parent_chart=${chartName} AND b.parent_instance=${instanceId} ORDER BY b.attempt`
  })

it.live(
  "Recorded work reaches the machines and stores it is meant for",
  () =>
    Effect.gen(function* () {
      const file = yield* newFile
      yield* load(file, saved(".sql"))
      const wake = yield* Deferred.make<void>()
      const { charts, finish } = yield* finishHandover({
        timelines: recorded().handover,
        children,
        crewUpgrade: upgrade,
        seasonUpgrade: upgradeSeason("half", false),
        wake: Deferred.succeed(wake, undefined),
      })
      yield* Effect.andThen(charts, finish).pipe(
        Effect.provide(
          runner(file, () => Deferred.await(wake)),
          { local: true },
        ),
      )
    }),
  30000,
)

/** The recorded history of the machines of these charts. */
const machines = (...charts: readonly Declaration[]) => {
  const names = new Set(charts.map((chart) => chart.name))
  return Object.fromEntries(
    Object.entries(recorded().rules).filter(([name]) => names.has(name.slice(0, name.indexOf("/")))),
  )
}
/** Whether each recorded step of a chart was taken with the rules of this model. */
const explained = (chart: Declaration, model: ReadModel.StatechartReadModel) =>
  Object.entries(machines(chart)).flatMap(([name, rows]) =>
    rows.map((row) => {
      const target = { chartName: chart.name, instanceId: name.slice(chart.name.length + 1) }
      const step = ReadModel.projectSelectedMacrostep(ReadModel.inspectStepRow(target, row), model)
      return Result.getOrThrow(step).matchesChart
    }),
  )

it.live(
  "Recorded charts keep their version, their pools and a redrive that is running",
  () =>
    Effect.gen(function* () {
      const file = yield* newFile
      yield* load(file, saved(".sql"))
      yield* Effect.gen(function* () {
        const { db } = yield* driverStorage
        const manifests = db.sql<{
          manifest_json: string
        }>`SELECT manifest_json FROM ${db.table("manifests")} ORDER BY digest`
        const before = yield* manifests
        const { charts, finish } = yield* finishRules(machines(ship, harbour, papers))
        yield* charts
        yield* finish
        // The saved version fits, although the code lists the older releases in another order.
        expect(yield* manifests).toEqual(before)
        const [early, late] = [lineage.readsMessagesFrom[1], lineage.readsMessagesFrom[0]]
        expect(before.map((row) => JSON.parse(row.manifest_json).lineage).filter((saved) => saved)).toEqual(
          [{ ...lineage, readsMessagesFrom: [early, late] }],
        )
      }).pipe(Effect.provide(runner(file), { local: true }))
    }),
  30000,
)

it("recorded steps are explained by their own chart and by no other", () => {
  // The exported chart is enough, without the code. Its rules belong to the root, which has another name.
  expect(explained(papers, ReadModel.projectStatechart(papers.name, recorded().document))).toEqual([
    true,
    true,
    true,
  ])
  expect(explained(papers, ReadModel.projectStatechart(kiosk("Magazines")))).toEqual([false, false, false])
  // The hut has the same states as the house, but the events of its bell have other addresses.
  const [own, other] = [ReadModel.projectStatechart(house), ReadModel.projectStatechart(hut)]
  const steps = explained(house, own)
  expect(steps.length).toBeGreaterThanOrEqual(3)
  expect(new Set(steps)).toEqual(new Set([true]))
  expect(new Set(explained(house, other))).toEqual(new Set([false]))
})

const address = "Upstairs/Front/"
for (const [sample, written, addresses, what] of [
  ["", address, [address + "Heard", address + "Ring"], "as it was saved"],
  ["", "Nowhere/", ["Nowhere/Heard", "Nowhere/Ring"], "with an address that no release knows"],
  // Newer releases save only the name that the component itself gives its event.
  ["-house", address, ["Heard/", "Ring/"], "with the short name of a component's event"],
] as const)
  it.live(
    `what an Activity sent before a restart is refused unread and sent again, ${what}`,
    () =>
      Effect.gen(function* () {
        const file = yield* newFile
        const dump = saved(sample + ".sql").replace(/^INSERT INTO \S*_c_messages .*$/gm, (line) =>
          line.replace(address, written),
        )
        yield* load(file, dump)
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const { db } = yield* driverStorage
          const { sql } = db
          const heard: string[] = []
          const old = yield* sql<{
            id: string
            payload: string
          }>`SELECT CAST(id AS TEXT) AS id,payload FROM ${sql("motive_stored_c_messages")}
          WHERE processed=false AND tag='Apply' AND entity_type='Statechart/House'`
          // One event for the listener of the machine, and one for the machine itself.
          const sentTo: readonly string[] = old.map(
            (message) => JSON.parse(JSON.parse(message.payload).body).message.address,
          )
          expect(sentTo.toSorted()).toEqual(addresses)
          yield* house.register({
            activities: { Press: pressBell },
            emits: {
              Upstairs: {
                Front: {
                  Heard: ({ redelivery }) => Effect.sync(() => void heard.push(redelivery)),
                },
              },
            },
          })
          yield* sameHistory(engine, sample ? JSON.parse(saved(sample + ".json")) : machines(house))
          const sent = yield* until(
            engine.snapshot(house.name, "sending"),
            (s) => Option.getOrThrow(s.at(Upstairs.Front)).rings > 0,
          )
          expect(Option.getOrThrow(sent.at(Upstairs.Front)).rings).toBe(1)
          yield* until(
            Effect.sync(() => heard.length),
            (n) => n === 2,
          )
          // One was sent again. The other had been accepted before the restart, and waited for its listener.
          expect(heard.toSorted()).toEqual(["fresh", "reclaimed"])
          const replies = yield* sql<{
            payload: string
          }>`SELECT payload FROM ${sql("motive_stored_c_replies")}
          WHERE request_id IN (${sql.literal(old.map((message) => message.id).join())})`
          expect(replies.map((reply) => JSON.parse(JSON.parse(reply.payload).value))).toEqual([
            { type: "Stale" },
            { type: "Stale" },
          ])
        }).pipe(Effect.provide(runner(file), { local: true }))
      }),
    30000,
  )

it.live("recorded steps name the rules of the same charts", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    yield* load(file, saved(".sql"))
    const steps = yield* Effect.gen(function* () {
      const { db } = yield* driverStorage
      return yield* db.sql<{ chart_name: string; rules: string }>`SELECT DISTINCT chart_name,rules
        FROM ${db.table("steps")} ORDER BY chart_name`
    }).pipe(Effect.provide(runner(file), { local: true }))
    const charts: readonly Declaration[] = [
      alarm,
      caller,
      crew,
      depot,
      desk,
      driver,
      fuse,
      inbox,
      note,
      order,
    ]
    const others: readonly Declaration[] = [parcel, press, shelf, studio, tally, tool, upload, vase, worker]
    const racing: readonly Declaration[] = [athlete, race, season]
    const named: readonly Declaration[] = [harbour, house, papers, ship, siren]
    const digests = new Map(
      [...charts, ...others, ...racing, ...named].map((chart) => [chart.name, ruleDigest(compile(chart))]),
    )
    expect(steps.map((step) => step.chart_name)).toEqual([...digests.keys()].sort())
    for (const { chart_name, rules } of steps)
      expect([chart_name, rules]).toEqual([chart_name, digests.get(chart_name)])
  }),
)

it("saved names are made as they always were", () => {
  const work = { ref: "ref", attempt: 2, status: "Running" } as Parameters<typeof workId>[0]
  const root = { chartName: "Crew", instanceId: "whole" }
  const program = compile(desk)
  const claimed = ResourceProtocol.durable(
    program,
    { chartName: desk.name, instanceId: "one" },
    program.mounts.find((mount) => mount.inputPlan)!,
    { ...work, input: { permit: Pool.acquire("first") } },
    {},
  )
  const shop = { id: "provider", profile: null } as unknown as ResourceProtocol.Provider
  // Rows that are already saved hold these. With another recipe a release would not find its own work again.
  expect({
    run: workId(work),
    child: Identity.child(work),
    expiry: Expiry.id("provider", "generation"),
    upgrade: StatechartMigration.deriveEpoch({ root, sourceSeq: 3, migrationId: "crew-2" }),
    page: Staging.marker(work, "provider", ["page"] as unknown as Parameters<typeof Staging.marker>[2]),
    settlement: ResourceProtocol.commit(root, 3, 1, "start").id,
    claim: claimed.claims![0]!.id,
    claimAgain: ResourceProtocol.reissue(claimed).claims![0]!.id,
    publication: ResourceProtocol.operation(shop, work, ["page"]).grant.id,
  }).toEqual({
    run: "951d6ce4c3f6fbbafd7bd3b1f0ac9eae87e7f14f97dfdfa314d8d457d9532f5a",
    child: "child-4ee5e3037ee383a7a77a7007aae8319366f3d247ea2161e9f87419cd4fe34dc6",
    expiry: "b09f03ce211608bb6faff40131e792497b260665dfa6d0f5bfc7972b8a494765",
    upgrade: "89e71c6e6abaebba0f45104485ed6445367caceae7ccb018f4c98e67e4ac746b",
    page: {
      run_id: "7d53ebdf7d84c445bd5642321391c44d51033175b15a844ca3a8eb731562f36a",
      provider_id: "provider",
      path_id: "9affdadb9bff5546e53bf33a09795500eaa1e676f43bf312e66a48e31197fcdc",
    },
    settlement: '["Settlement/v1","Crew","whole",3,1,"start"]',
    claim: "cafe0d8c10df624f7d2a2ff48468f2aaa46f81d9e0b9e6b1d62581b43dfbbc3d",
    claimAgain: "a0ff836be2622da198942d07f9ab3d2783a1f21a6571b8da8dd2b722c3665fef",
    publication: "a09c0b765b8d5695aac6c9f2d15dc20323503fd925d1cbc508523d080fb32c1b",
  })
})

it.live(
  "a saved birth names the parent's step that started the child",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const store = yield* driverStorage
      yield* athlete.register()
      yield* race.register(raceRetries)
      yield* season.register()
      const starts = (root: string, count: number) =>
        Effect.map(
          until(
            Effect.provideService(children(race.name, root), StatechartStorage, storageService(store)),
            (rows) => rows.length === count,
          ),
          (rows) => rows.map((row) => [row.attempt, row.seq]),
        )
      // A later step starts the first runner, and the retry after its fall starts the second.
      yield* engine.start(race.name, "sent")
      yield* engine.send(race.name, "sent", Gun.make({}))
      expect(yield* starts("sent", 1)).toEqual([[1, 2]])
      const [first] = yield* children(race.name, "sent")
      // The birth is saved before the runner has started.
      yield* engine.send(athlete.name, first!.id, Fall.make({})).pipe(
        Effect.retry({
          while: (error) => error._tag === "InstanceNotStarted",
          schedule: Schedule.spaced("20 millis"),
          times: 250,
        }),
      )
      expect(yield* starts("sent", 2)).toEqual([
        [1, 2],
        [2, 4],
      ])
      yield* engine.start(season.name, "first")
      expect(yield* children(season.name, "first")).toMatchObject([{ seq: 1 }])
    }).pipe(
      Effect.provide(
        layerSingle({ recoveryIntervalMillis: 50 }).pipe(
          Layer.provideMerge(database({ prefix: "mc_births" })),
        ),
        { local: true },
      ),
    ),
  30_000,
)

it.live("a recorded database has the same tables as a new one", () =>
  Effect.gen(function* () {
    const tables = (dump?: string) =>
      Effect.gen(function* () {
        const file = yield* newFile
        yield* load(file, dump)
        yield* Effect.provide(Engine.StatechartEngine, runner(file), { local: true })
        return yield* describe(file)
      })
    expect(yield* tables(saved(".sql"))).toEqual(yield* tables())
  }),
)

it.live("works on tables that a later release added a column to", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const { sql } = db
    const tables = yield* postgres
      ? sql<{
          name: string
        }>`SELECT tablename AS name FROM pg_tables WHERE starts_with(tablename, 'mc_later_')`
      : sql<{ name: string }>`SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'mc_later_%'`
    for (const { name } of tables) yield* sql`ALTER TABLE ${sql(name)} ADD COLUMN later TEXT`
    const published = yield* Deferred.make<void>()
    const leaflet = Leaflet.of({
      prepare: () => Effect.succeed("leaflet"),
      abandon: () => Effect.void,
      settle: () => Effect.asVoid(Deferred.succeed(published, undefined)),
    })
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* parcel.register({ activities: { Pack: () => Effect.succeed("P-1") } })
      yield* order.register({
        activities: { Charge: () => Effect.succeed(5) },
        timers: { Remind: () => 60_000 },
      })
      yield* press
        .register({ activities: { Print: () => Effect.succeed({ leaflet: "new" }) } })
        .pipe(Effect.provide(Leaflet.toLayer(leaflet)))
      yield* engine.start(order.name, "new", { _tag: "Input", input: "customer" })
      yield* engine.start(press.name, "new")
      // A child is born and reports, and a resource is published.
      yield* until(engine.snapshot(order.name, "new"), (s) => Option.isSome(s.at(Delivered)))
      yield* Deferred.await(published).pipe(Effect.timeout("10 seconds"))
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: "mc_later_c" }).pipe(
          Layer.provideMerge(StatechartStorage.layerWith({ prefix: "mc_later" })),
        ),
        { local: true },
      ),
    )
  }).pipe(Effect.provide(database({ prefix: "mc_later" }))),
)

const live = { prefix: "mc_live", stepRetention: "all" } as const
function connected() {
  if (!postgres) return database(live)
  // A single connection that forgets nothing, so that it still has every query prepared when the columns arrive.
  const config = { ...pgConfig(), maxConnections: 1, preparedStatementCacheSize: 1000 }
  return StatechartStorage.layerPostgres(config, live)
}
it.live(
  "a running server goes on when a later release adds columns",
  () =>
    Effect.gen(function* () {
      const { db, duties, inspect } = yield* driverStorage
      const { sql } = db
      const engine = yield* Engine.StatechartEngine
      yield* parcel.register({ activities: { Pack: () => Effect.succeed("P-1") } })
      yield* order.register({
        activities: { Charge: () => Effect.succeed(5) },
        timers: { Remind: () => 60_000 },
      })
      yield* upload.register({
        activities: {
          Send: () =>
            Effect.filterOrFail(
              Engine.CurrentAttempt,
              (attempt) => attempt > 1,
              () => "offline",
            ),
        },
        retries: { Backoff: () => ({ times: 1, schedule: Schedule.spaced(1) }) },
      })
      yield* press.register({ activities: { Print: () => Effect.succeed({ leaflet: "new" }) } }).pipe(
        Effect.provide(
          Leaflet.toLayer(
            Leaflet.of({
              prepare: () => Effect.succeed("leaflet"),
              abandon: () => Effect.void,
              settle: () => Effect.void,
            }),
          ),
        ),
      )
      yield* tool.register()
      yield* worker.register({ activities: { Labour: () => Effect.never } })
      yield* crew.register()
      yield* tally.register()
      // Each of the two workers in a crew has a tool, which is born last.
      const use = (id: string, tools: number) =>
        Effect.gen(function* () {
          yield* engine.start(tally.name, id)
          yield* engine.send(tally.name, id, { _tag: "Add", n: "1" })
          yield* engine.start(order.name, id, { _tag: "Input", input: "customer" })
          yield* engine.start(press.name, id)
          yield* engine.start(upload.name, id)
          yield* engine.start(crew.name, id, { _tag: "Input", input: ["a", "b"] })
          yield* until(engine.snapshot(order.name, id), (s) => Option.isSome(s.at(Delivered)))
          expect((yield* engine.awaitTerminal(upload.name, id)).value).toBe(2)
          for (const chart of [order, press, upload]) {
            const who = { chartName: chart.name, instanceId: id }
            expect((yield* engine.timeline(chart.name, id)).entries.length).toBeGreaterThan(0)
            expect((yield* inspect.steps(who)).length).toBeGreaterThan(0)
            yield* inspect.outboxPending(who)
            yield* duties.list(who)
          }
          yield* until(
            sql`SELECT 1 FROM ${db.table("heads")} WHERE chart_name=${tool.name} AND seq>0`,
            (rows) => rows.length === tools,
          )
          const { committed } = yield* upgradeCrew(id)
          expect(committed).toHaveLength(3)
          const root = { chartName: crew.name, instanceId: id }
          expect(
            yield* StatechartMigration.findMigrationReceipt({ target: root, migrationId: "crew-2" }),
          ).toMatchObject(root)
          expect((yield* dismissCrew(id))._tag).toBe("Migrated")
        })
      yield* use("before", 2)
      const tables = yield* postgres
        ? sql<{
            name: string
          }>`SELECT tablename AS name FROM pg_tables WHERE starts_with(tablename, 'mc_live_')
            AND NOT starts_with(tablename, 'mc_live_cluster')`
        : sql<{ name: string }>`SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'mc_live_%'
            AND name NOT LIKE 'mc_live_cluster%'`
      expect(tables.length).toBeGreaterThan(10)
      for (const { name } of tables) {
        yield* sql`ALTER TABLE ${sql(name)} ADD COLUMN later TEXT`.unprepared
        yield* sql`ALTER TABLE ${sql(name)} ADD COLUMN latest TEXT NOT NULL DEFAULT 'new'`.unprepared
      }
      if (postgres) {
        // Outside a transaction the driver tries such a query again by itself, and background work does the same
        // later. So ask the server about every query that is prepared.
        const prepared = yield* sql<{ name: string; statement: string; parameters: number }>`
          SELECT name,statement,cardinality(parameter_types) AS parameters FROM pg_prepared_statements
          WHERE statement ~* '^\\s*(SELECT|WITH|INSERT|UPDATE|DELETE)'`.unprepared
        expect(prepared.length).toBeGreaterThan(40)
        const failed = yield* Effect.forEach(prepared, ({ name, statement, parameters }) => {
          const values = parameters ? `(${Array(parameters).fill("NULL").join()})` : ""
          return Effect.match(sql.unsafe(`EXPLAIN EXECUTE "${name}"${values}`).unprepared, {
            onFailure: ({ cause }) => [statement, String(cause)],
            onSuccess: () => undefined,
          })
        })
        expect(failed.filter((failure) => failure)).toEqual([])
      }
      yield* use("after", 4)
    }).pipe(
      Effect.provide(layerSingle({ recoveryIntervalMillis: 100 }).pipe(Layer.provideMerge(connected())), {
        local: true,
      }),
    ),
  30_000,
)
