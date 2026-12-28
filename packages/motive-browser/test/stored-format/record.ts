import { expect } from "vitest"
import { Deferred, Effect, Layer, Option, Schedule } from "effect"
import { Migration, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { IndexedDbStorageService, type DutyRow } from "@radiantops/motive-browser/internal"
import * as C from "../../../motive-cluster/test/stored-format/charts.js"
import * as H from "../../../motive-cluster/test/stored-format/handover.js"
import { until } from "../../../motive-cluster/test/stored-format/replay.js"
import * as R from "../../../motive-cluster/test/stored-format/rules.js"
import type { Recorded } from "./cases.js"
import { read, save, type Row } from "./database.js"
import { guest, host, release } from "./guests.js"

// Writes the recorded histories again, with the engine of today. A worker does all this and then ends in the
// middle of its work.

const hold = {
  acquire: ({ key }: { readonly key: string }) => Effect.succeed(key),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
}

/** The database of a worker that never begins the work in `later`. The next worker finds it, however long the
 * recording takes. */
const storage = (
  indexedDB: IDBFactory,
  database: string,
  later: (job: DutyRow) => boolean,
  over: (store: DatabaseService) => Partial<DatabaseService> = () => ({}),
) =>
  Layer.effect(
    IndexedDbStorageService,
    Effect.map(IndexedDbStorageService, (store): DatabaseService => ({
      ...store,
      claimDuties: (grant, now, limit, include) =>
        store.claimDuties(grant, now, limit, (job) => !later(job) && (include?.(job) ?? true)),
      ...over(store),
    })),
  ).pipe(Layer.provide(IndexedDbStorage.layer({ database, namespace: "stored", indexedDB })))
/** The history of every machine that has started and is not parked. */
const readTimelines = (engine: Engine.Driver, heads: readonly Row[]) =>
  Effect.gen(function* () {
    const timelines: Record<string, readonly Engine.Row[]> = {}
    for (const { chartName, instanceId, status, seq } of heads)
      if (status !== "parked" && Number(seq) > 0)
        timelines[`${String(chartName)}/${String(instanceId)}`] = (yield* engine.timeline(
          String(chartName),
          String(instanceId),
        )).entries
    return timelines
  })

/** Writes `browser.json`. The worker goes on until the scope closes. */
const recordBrowser = (indexedDB: IDBFactory, database: string) =>
  Effect.gen(function* () {
    const keys = { Charge: "", Alert: "" }
    const finish = yield* Deferred.make<void>()
    const started = new Set<string>()
    const begin = (what: string) =>
      Effect.andThen(
        Effect.sync(() => started.add(what)),
        Effect.never,
      )
    const has = (...what: string[]) =>
      until(
        Effect.sync(() => what.every((w) => started.has(w))),
        (ok) => ok,
      )
    const settling: string[] = []
    let ended = false
    let wails = 0
    let bells = 0
    const charts = Effect.gen(function* () {
      // charts.ts
      yield* C.parcel.register({ activities: { Pack: () => begin("Pack") } })
      yield* C.order.register({
        activities: {
          Charge: ({ input, idempotencyKey }) => {
            if (input.customer === "paid") return Effect.succeed(12.5)
            keys.Charge = idempotencyKey
            return begin("Charge")
          },
        },
        timers: { Remind: () => 5000 },
      })
      yield* C.desk
        .register({ activities: { Use: () => begin("Use") } })
        .pipe(Effect.provide(C.Pool.toLayer(C.Pool.of(hold))))
      yield* C.studio
        .register({ activities: { Take: () => begin("Take") } })
        .pipe(Effect.provide(C.Booth.toLayer(C.Booth.of(hold))))
      yield* C.upload.register({
        activities: { Send: () => Effect.fail("offline") },
        retries: { Backoff: () => ({ times: 3, schedule: Schedule.spaced("5 seconds") }) },
      })
      yield* C.tally.register()
      yield* C.note.register()
      yield* C.press.register({ activities: { Print: () => Effect.succeed({ leaflet: "text" }) } }).pipe(
        Effect.provide(
          C.Leaflet.toLayer(
            C.Leaflet.of({
              prepare: () => Effect.succeed("leaflet"),
              abandon: () => Effect.void,
              settle: ({ _tag }) =>
                Effect.suspend(() => {
                  settling.push(_tag)
                  return Effect.never
                }),
            }),
          ),
        ),
      )
      yield* C.alarm.register({
        emits: {
          Alert: ({ idempotencyKey }) => {
            keys.Alert = idempotencyKey
            return Effect.die("no listener")
          },
        },
      })
      // handover.ts
      yield* H.tool.register()
      yield* H.worker.register({
        activities: {
          Labour: ({ input }) =>
            input.name === "finisher" ? Effect.as(Deferred.await(finish), 7.5) : Effect.never,
        },
      })
      yield* H.crew.register()
      yield* H.depot
        .register(undefined, { access: [H.vans.authorize({ input: () => true })] })
        .pipe(Effect.provide(H.Van.toLayer(H.Van.of({ ...hold, releaseGrant: () => Effect.never }))))
      yield* H.driver.register(
        {
          activities: {
            Trip: ({ meta }) => (meta.instanceId === "first" ? Deferred.await(finish) : Effect.never),
          },
        },
        { slots: { Borrowed: H.vans.instance(Statechart.id("north")) } },
      )
      yield* H.shelf
        .register({
          activities: { Make: () => Effect.succeed({ page: "text" }), Look: () => Effect.void },
          timers: { Ttl: ({ meta }) => (meta.instanceId === "expiring" ? 300 : 5000) },
        })
        .pipe(
          Effect.provide(
            H.Page.toLayer(
              H.Page.of({
                ...hold,
                prepare: ({ owner }) =>
                  /"(preparing|abandoning)"/.test(owner)
                    ? begin(owner.includes("preparing") ? "preparing" : "abandoning")
                    : Effect.succeed("page"),
                abandon: () => Effect.never,
                settle: ({ _tag }) => (_tag === "Publish" ? Effect.void : Effect.never),
              }),
            ),
          ),
        )
      yield* H.caller.register()
      yield* H.inbox.register()
      yield* H.vase.register()
      yield* H.fuse.register({ activities: { Burn: () => Effect.fail(2.5) } })
      yield* H.athlete.register()
      yield* H.race.register(H.raceRetries)
      yield* H.season.register()
      // rules.ts
      yield* R.ship.register({ activities: { Unload: () => begin("Unload") } })
      yield* R.harbour
        .register({ activities: { Shine: () => Effect.never } }, { lineage: R.lineage })
        .pipe(Effect.provide(R.Berth.toLayer(R.Berth.of(hold))))
      yield* R.papers.register()
      yield* R.house.register({
        // The bell that is stuck goes on ringing, so its machine has other work when it parks.
        activities: {
          Press: (args) =>
            args.meta.instanceId === "stuck" ? Effect.andThen(R.press(args), Effect.never) : R.press(args),
        },
        emits: {
          Upstairs: { Front: { Heard: () => (bells++ ? Effect.die("no listener") : begin("Heard")) } },
        },
      })
      yield* R.siren.register({
        emits: { Wail: () => (++wails === 1 ? Effect.die("no listener") : begin("Wail")) },
      })
    })
    // A worker that ends here has saved this work and not begun it.
    const reporting = new Set<string>()
    const later = ({ chartName, instanceId, kind }: DutyRow) =>
      ended ||
      (chartName === H.crew.name &&
        ["tellingSend", "leavingStop", "callingBirth"].includes(instanceId + kind)) ||
      (chartName === H.worker.name &&
        reporting.has(instanceId) &&
        ["ChildEmit", "ChildOutcome"].includes(kind)) ||
      (chartName === H.driver.name && ["Release", "Wake"].includes(kind)) ||
      (chartName === C.order.name && kind === "Timer") ||
      (chartName === C.upload.name && kind === "Retry") ||
      (chartName === H.shelf.name && kind === "Expiry" && instanceId !== "expiring")
    const kept = storage(indexedDB, database, later)
    const worker = (
      charts: Effect.Effect<void, Engine.RegisterError, Engine.StatechartEngine>,
      receiptTtlMs?: number,
    ) =>
      BrowserStatechartEngine.layer(Layer.effectDiscard(charts), {
        beforeReady: Effect.void,
        ...(receiptTtlMs !== undefined && { receiptTtlMs }),
      }).pipe(Layer.provide(kept))

    // An earlier worker remembers a message for a moment only.
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const add = (n: string, messageId: string) =>
        engine.send(C.tally.name, "forgetful", { _tag: "Add", n }, { messageId })
      yield* engine.start(C.tally.name, "forgetful")
      yield* add("1", "first")
      yield* Effect.sleep(50)
      yield* add("2", "second")
      yield* Effect.sleep(50)
      expect((yield* Effect.flip(add("1", "first")))._tag).toBe("ReceiptExpired")
    }).pipe(Effect.provide(worker(C.tally.register(), 20), { local: true }))

    const table = (name: string) => Effect.promise(() => read(indexedDB, database, name))
    const services = yield* Layer.build(worker(charts))
    return yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      type Named = { readonly name: string }
      const start = (chart: Named, id: string, input?: unknown) =>
        engine.start(chart.name, id, input === undefined ? undefined : { _tag: "Input", input })
      const send = (chart: Named, id: string, event: unknown, options?: Engine.SendOptions) =>
        engine.send(chart.name, id, event, options)
      const owes = (chart: Named, id: string, ...kinds: string[]) =>
        until(table("duties"), (all) =>
          kinds.every((kind) =>
            all.some((d) => d.chartName === chart.name && d.instanceId === id && d.kind === kind),
          ),
        )
      const child = (parent: string, n: number) =>
        Effect.gen(function* () {
          const heads = yield* table("heads")
          const born = (birth: Row) =>
            heads.some((head) => head.instanceId === birth.instanceId && Number(head.seq) > 0)
          return (yield* table("births"))
            .filter((birth) => birth.parentInstanceId === parent && born(birth))
            .sort((a, b) => Number(a.attempt) - Number(b.attempt))
        }).pipe(
          (read) => until(read, (births) => births.length === n),
          Effect.map((births) => String(births[n - 1]!.instanceId)),
        )

      // handover.ts
      yield* start(H.crew, "whole", ["a", "b"])
      yield* start(H.crew, "telling", ["a"])
      yield* start(H.crew, "leaving", ["a"])
      yield* start(H.crew, "reporting", ["finisher"])
      yield* until(
        table("heads"),
        (all) => all.filter((h) => h.chartName === H.tool.name && Number(h.seq) > 0).length === 5,
      )
      const crew = yield* BrowserMigration.migrateTree({
        declaration: H.moveCrew,
        rootId: "whole",
        child: (c) =>
          c.chartName === H.worker.name ? Option.some(BrowserMigration.child(H.moveWorker)) : Option.none(),
      })
      expect(crew.committed).toHaveLength(3)
      yield* start(H.depot, "north")
      for (const [n, id] of ["first", "second", "third"].entries()) {
        yield* start(H.driver, id, id === "third")
        yield* until(
          engine.resourceLedger(H.depot.name, "north"),
          ({ providers }) => providers[0]?.ledger.entries.length === n + 1,
        )
      }
      for (const id of ["expiring", "preparing", "abandoning"]) yield* start(H.shelf, id, false)
      yield* has("preparing", "abandoning")
      yield* send(H.shelf, "abandoning", H.Drop.make({}))
      yield* owes(H.shelf, "expiring", "Expire")
      yield* until(engine.snapshot(H.shelf.name, "expiring"), (s) => s.seq === 4)
      H.refused.add("one")
      yield* start(H.inbox, "stuck")
      yield* until(ops.listParked(H.inbox.name), (l) => l.length === 1)
      H.refused.clear()
      yield* start(H.vase, "dropped")
      yield* send(H.vase, "dropped", H.Break.make({}))
      yield* start(H.fuse, "blown")
      yield* engine.awaitTerminal(H.fuse.name, "blown")
      const upgradeSeason = (rootId: string, declaration = H.moveSeason(true)) =>
        BrowserMigration.migrateTree({
          declaration,
          rootId,
          child: (c) =>
            Option.some(
              c.chartName === H.race.name
                ? BrowserMigration.child(H.moveRace)
                : BrowserMigration.child(H.moveRunner),
            ),
        })
      yield* start(H.season, "half")
      const race = yield* child("half", 1)
      yield* send(H.race, race, H.Gun.make({}))
      const runner = yield* child(race, 1)
      expect((yield* Effect.flip(upgradeSeason("half")))._tag).toBe("Refused")
      yield* send(H.athlete, runner, H.Fall.make({}))
      yield* child(race, 2)
      // The worker ends during this upgrade. Two of its three machines are done.
      yield* start(H.season, "cut")
      const second = yield* child("cut", 1)
      yield* send(H.race, second, H.Gun.make({}))
      yield* child(second, 1)
      const { from, to, migrationId, rejection } = H.moveSeason(true)
      yield* Effect.forkScoped(
        upgradeSeason(
          "cut",
          Migration.make({ from, to, migrationId, rejection, migrate: () => Effect.never }),
        ),
      )
      yield* until(table("migration_receipts"), (all) => all.some((r) => r.instanceId === second))
      yield* send(H.crew, "telling", H.Tell.make({ word: "hello" }))
      yield* send(H.crew, "leaving", H.Leave.make({}))
      yield* start(H.crew, "calling", ["a"])
      yield* owes(H.crew, "telling", "Send")
      yield* owes(H.crew, "leaving", "Stop")
      yield* owes(H.crew, "calling", "Birth")
      const reporter = yield* child("reporting", 1)
      reporting.add(reporter)
      yield* Deferred.succeed(finish, undefined)
      yield* owes(H.worker, reporter, "ChildEmit", "ChildOutcome")

      // rules.ts
      yield* start(R.harbour, "busy")
      yield* send(R.harbour, "busy", R.Dim.make({}))
      yield* has("Unload")
      yield* start(R.papers, "stocked")
      yield* send(R.papers, "stocked", R.Fill.make({}))
      yield* send(R.papers, "stocked", R.Clear.make({}))
      yield* start(R.house, "told")
      yield* has("Heard")
      yield* start(R.house, "stuck")
      yield* until(ops.listParked(R.house.name), (l) => l.length === 1)
      yield* start(R.siren, "wailing")
      const [incident] = yield* until(ops.listParked(R.siren.name), (l) => l.length === 1)
      yield* ops.redriveParked({
        target: incident!.target,
        expectedIncidentId: incident!.incidentId,
        requestId: R.requestId,
      })
      yield* has("Wail")

      // charts.ts
      yield* start(C.order, "held", "paid")
      yield* until(engine.snapshot(C.order.name, "held"), (s) =>
        s.configuration.includes("Open.Payment.Paid"),
      )
      yield* child("held", 1)
      yield* send(C.order, "held", C.Hold.make({}))
      yield* start(C.tally, "counting")
      yield* send(C.tally, "counting", { _tag: "Add", n: "2.5" }, { messageId: "first" })
      yield* start(C.tally, "finished")
      yield* send(C.tally, "finished", { _tag: "Add", n: "4" })
      yield* send(C.tally, "finished", C.Finish.make({}))
      yield* start(C.tally, "stopped")
      yield* engine.interrupt(C.tally.name, "stopped")
      yield* start(C.alarm, "parked")
      yield* until(ops.listParked(C.alarm.name), (l) => l.length === 1)
      yield* start(C.note, "edited")
      yield* send(C.note, "edited", C.Write.make({ text: C.text }))
      yield* send(C.note, "edited", C.Write.make({ text: "" }))
      yield* start(C.press, "printed")
      yield* until(
        Effect.sync(() => settling.length),
        (n) => n === 1,
      )
      yield* send(C.press, "printed", C.Read.make({}))
      yield* until(
        Effect.sync(() => settling.length),
        (n) => n === 2,
      )
      yield* start(C.studio, "shared")
      yield* has("Take")
      yield* start(C.desk, "lending")
      yield* has("Use")
      yield* start(H.shelf, "consuming", true)
      yield* until(engine.snapshot(H.shelf.name, "consuming"), ({ seq }) => seq === 4)
      yield* start(H.shelf, "keeping", false)
      yield* until(engine.snapshot(H.shelf.name, "keeping"), ({ seq }) => seq === 3)
      yield* start(C.order, "open", "waiting")
      yield* has("Charge")
      const parcel = yield* child("open", 1)
      yield* until(table("duties"), (all) =>
        all.some((d) => d.instanceId === parcel && d.kind === "Activity" && d.status === "delivering"),
      )
      yield* start(C.upload, "retrying")
      yield* owes(C.upload, "retrying", "Retry")

      const timelines = yield* readTimelines(engine, yield* table("heads"))
      // The worker begins no more work, and the work that has begun never ends. Only a message to the parked inbox
      // comes back. So nothing is saved after its last try.
      ended = true
      yield* until(
        table("duties"),
        (all) => !all.some((d) => d.kind === "ChildEmit" && d.status === "delivering"),
      )
      const saved = yield* Effect.promise(() => save(indexedDB, database))
      return { keys, timelines, database: saved } satisfies Recorded
    }).pipe(Effect.provideContext(services))
  })

/** Writes `waiting.json`: messages that a worker took, and has not read when it ends. */
const recordWaiting = (indexedDB: IDBFactory, database: string) =>
  Effect.gen(function* () {
    const { tally } = C
    const { caller, inbox, refused, Tell } = H
    const failing = yield* Deferred.make<void>()
    const posted = yield* Deferred.make<void>()
    const never = Effect.interruptible(Effect.never)
    const kept = storage(
      indexedDB,
      database,
      // Once the inbox fails, the caller waits too. Otherwise it would try again until the worker ends.
      ({ chartName }) =>
        chartName === host.name || (chartName === caller.name && Deferred.isDoneUnsafe(failing)),
      ({ commitPark, commitStep, reserve }) => ({
        // No step applies an event, and one machine never begins.
        commitStep: (input) => (input.consumeEvent === undefined ? commitStep(input) : never),
        reserve: (target) => (target.instanceId === "fresh" ? never : reserve(target)),
        // The events for the inbox come while it fails. So they are put off when it parks.
        commitPark: (input) =>
          Deferred.succeed(failing, undefined).pipe(
            Effect.andThen(Deferred.await(posted)),
            Effect.andThen(commitPark(input)),
          ),
      }),
    )
    const charts = Effect.all(
      [
        tally.register(),
        caller.register(),
        inbox.register(),
        host.register(undefined, release("1")),
        guest.register({}, release("1")),
      ],
      { discard: true },
    )
    const services = yield* Layer.build(
      BrowserStatechartEngine.layer(Layer.effectDiscard(charts), { beforeReady: Effect.void }).pipe(
        Layer.provide(kept),
      ),
    )
    return yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* engine.start(host.name, "expecting")
      yield* engine.start(tally.name, "posted")
      // Later a step holds this machine, and nobody can read its history.
      const timelines = yield* readTimelines(
        engine,
        yield* Effect.promise(() => read(indexedDB, database, "heads")),
      )
      refused.add("one")
      yield* engine.start(inbox.name, "stuck")
      yield* Deferred.await(failing)
      const post = (id: string, n: string, options?: Engine.SendOptions) =>
        engine.send(tally.name, id, { _tag: "Add", n }, { ...options, discard: true })
      yield* post("posted", "1", { messageId: "kept" })
      yield* post("posted", "2")
      yield* post("fresh", "7")
      const tell = (word: string, options?: Engine.SendOptions) =>
        engine.send(inbox.name, "stuck", Tell.make({ word }), { ...options, discard: true })
      yield* tell("four")
      yield* tell("five", { messageId: "kept" })
      yield* Deferred.succeed(posted, undefined)
      yield* until(ops.listParked(inbox.name), (list) => list.length === 1)
      refused.clear()
      return {
        timelines,
        database: yield* Effect.promise(() => save(indexedDB, database)),
      } satisfies Recorded
    }).pipe(Effect.provideContext(services))
  })

export const record = { browser: recordBrowser, waiting: recordWaiting }

type DatabaseService = typeof import("../../src/index.js").IndexedDbStorageService.Service
