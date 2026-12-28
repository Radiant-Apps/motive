import { expect } from "@effect/vitest"
import { Cause, Deferred, Effect, Option, Schedule } from "effect"
import { Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  Booth,
  Close,
  Delivered,
  Finish,
  Leaflet,
  Order,
  Paid,
  Pool,
  Read,
  Resume,
  Write,
  alarm,
  desk,
  detail,
  note,
  order,
  parcel,
  press,
  receipt,
  studio,
  tally,
  text,
  upload,
} from "./charts.js"
import {
  Crew,
  Dismissed,
  Inbox,
  Page,
  Running,
  Van,
  Worker,
  athlete,
  caller,
  crew,
  depot,
  driver,
  fuse,
  inbox,
  plan,
  race,
  raceRetries,
  season,
  shelf,
  tool,
  vans,
  vase,
  worker,
} from "./handover.js"
import { Berth, harbour, lineage, papers, requestId, ship, siren } from "./rules.js"

// How each recorded machine goes on. It has to be the same for every database that recorded it.
// The charts come apart from the rest, because a browser worker takes no more of them once it is ready.

export type Timelines = Readonly<Record<string, readonly Engine.Row[]>>

export const until = <A, E, R>(read: Effect.Effect<A, E, R>, test: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: test, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )

export const sameHistory = (engine: Engine.Driver, timelines: Timelines) =>
  Effect.gen(function* () {
    for (const [name, entries] of Object.entries(timelines)) {
      const at = name.indexOf("/")
      const page = yield* engine.timeline(name.slice(0, at), name.slice(at + 1), { limit: entries.length })
      expect({ name, entries: JSON.parse(JSON.stringify(page.entries)) }).toEqual({ name, entries })
    }
  })

/** The machines of `charts.ts`. */
export const finishCharts = ({
  keys,
  timelines,
  lend = Effect.void,
}: {
  /** What two handlers got as `idempotencyKey` before the restart. */
  readonly keys: { readonly Charge: string; readonly Alert: string }
  readonly timelines: Timelines
  /** Lets the desk run, if it was kept from it. */
  readonly lend?: Effect.Effect<unknown>
}) =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>()
    const uses: string[] = []
    const takes: string[] = []
    let using = 0
    let most = 0
    const attempts: number[] = []
    const charges: string[] = []
    const alerts: unknown[] = []
    const settled: unknown[] = []
    // Work waits for this, so each machine's history is read before it moves on.
    const after = <A, R>(value: Effect.Effect<A, never, R>) => Effect.andThen(Deferred.await(go), value)

    const charts = Effect.gen(function* () {
      yield* parcel.register({ activities: { Pack: () => after(Effect.succeed("P-1")) } })
      yield* order.register({
        activities: {
          Charge: ({ input, idempotencyKey }) =>
            after(
              Effect.sync(() => {
                charges.push(idempotencyKey)
                return input.customer === "waiting" ? 7.5 : 0
              }),
            ),
        },
        timers: { Remind: () => 1000 },
      })
      yield* desk
        .register({
          activities: {
            Use: ({ input }) =>
              after(
                Effect.gen(function* () {
                  uses.push(input.permit)
                  most = Math.max(most, ++using)
                  yield* Effect.sleep(50)
                  using--
                }),
              ),
          },
        })
        .pipe(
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
      yield* upload.register({
        activities: {
          Send: () =>
            after(
              Effect.gen(function* () {
                attempts.push(yield* Engine.CurrentAttempt)
                return 9.5
              }),
            ),
        },
        retries: { Backoff: () => ({ times: 3, schedule: Schedule.spaced("1 second") }) },
      })
      yield* studio
        .register({
          activities: { Take: ({ input }) => after(Effect.sync(() => void takes.push(input.booth))) },
        })
        .pipe(
          Effect.provide(
            Booth.toLayer(
              Booth.of({
                acquire: ({ key }) => Effect.succeed(key),
                release: () => Effect.void,
                releaseGrant: () => Effect.void,
              }),
            ),
          ),
        )
      yield* tally.register()
      yield* note.register()
      yield* press.register({ activities: { Print: () => Effect.succeed({ leaflet: "again" }) } }).pipe(
        Effect.provide(
          Leaflet.toLayer(
            Leaflet.of({
              prepare: () => Effect.succeed("leaflet"),
              abandon: () => Effect.void,
              settle: ({ _tag, key, order }) =>
                after(Effect.sync(() => void settled.push({ _tag, key, order }))),
            }),
          ),
        ),
      )
      yield* alarm.register({
        emits: {
          Alert: ({ idempotencyKey, redelivery }) =>
            Effect.sync(() => void alerts.push({ idempotencyKey, redelivery })),
        },
      })
    })
    const finish = Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* sameHistory(engine, timelines)

      // Another machine can ask for the permit before the desk itself runs, so the
      // saved limit and queue have to be right from the start.
      const { providers } = yield* engine.resourceLedger(desk.name, "lending")
      expect(providers).toHaveLength(1)
      expect(providers[0]!.ledger.capacity).toBe(1)
      expect(providers[0]!.ledger.entries.map((entry) => [entry.key, entry.status])).toEqual([
        ["first", "Granted"],
        ["second", "Waiting"],
        ["third", "Waiting"],
      ])
      yield* lend

      const booth = Effect.map(
        engine.resourceLedger(studio.name, "shared"),
        (ledger) => ledger.providers[0]!.ledger,
      )
      const shared = yield* booth
      expect(shared.entries.map((entry) => [entry.key, entry.status])).toEqual([
        ["first", "Granted"],
        ["second", "Waiting"],
        ["third", "Waiting"],
      ])
      expect(shared.entries.map((e) => e.finish)).toEqual([
        [1n, 1n],
        [3n, 2n],
        [1n, 1n],
      ])

      // Starting a machine again finds the saved one, and only with the same input.
      const start = (input: string) => engine.start(order.name, "held", { _tag: "Input", input })
      expect(yield* start("paid")).toMatchObject({ outcome: "AlreadyStarted", position: { seq: 3 } })
      expect((yield* Effect.flip(start("other")))._tag).toBe("InputMismatch")

      // A repeated message gets its original answer. A new one still works.
      const add = (n: string, messageId: string) =>
        engine.send(tally.name, "counting", { _tag: "Add", n }, { messageId })
      expect(yield* add("2.5", "first")).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
      expect((yield* Effect.flip(add("9", "first")))._tag).toBe("Conflict")
      expect((yield* engine.snapshot(tally.name, "counting")).seq).toBe(2)
      expect(yield* add("1", "second")).toMatchObject({ outcome: "Handled", position: { seq: 3 } })
      yield* engine.send(tally.name, "counting", Finish.make({}))
      expect((yield* engine.awaitTerminal(tally.name, "counting")).value).toBe(3.5)
      expect((yield* engine.awaitTerminal(tally.name, "finished")).value).toBe(4)
      expect((yield* engine.snapshot(tally.name, "stopped"))._tag).toBe("Interrupted")

      // A message that was accepted but not handled is handled now. `browser.json` has none.
      if ("Tally/waiting" in timelines) {
        yield* until(engine.snapshot(tally.name, "waiting"), (s) => s.seq === 2)
        yield* engine.send(tally.name, "waiting", Finish.make({}))
        expect((yield* engine.awaitTerminal(tally.name, "waiting")).value).toBe(3)
      }

      // The saved timer is overdue, so it rings by itself.
      yield* until(engine.snapshot(order.name, "open"), (s) => Option.getOrThrow(s.at(Order)).reminded)

      // The charge runs again and the child reports to its parent.
      yield* Deferred.succeed(go, undefined)
      const open = yield* until(
        engine.snapshot(order.name, "open"),
        (s) => Option.isSome(s.at(Paid)) && Option.isSome(s.at(Delivered)),
      )
      expect(Option.getOrThrow(open.at(Paid)).amount).toBe(7.5)
      // A payment provider knows this charge by the key it got before.
      expect(charges).toEqual([keys.Charge])
      expect(Option.getOrThrow(open.at(Delivered)).label).toBe("P-1")
      yield* engine.send(order.name, "open", Close.make({}))
      expect((yield* engine.awaitTerminal(order.name, "open")).value).toBe(7.5)

      // History goes back to the paid order, with the amount it had.
      yield* engine.send(order.name, "held", Resume.make({}))
      const held = yield* engine.snapshot(order.name, "held")
      expect(Option.getOrThrow(held.at(Paid)).amount).toBe(12.5)
      expect(Option.getOrThrow(held.at(Paid)).receipt).toBe(receipt)

      // The permit passes from its saved holder to each one waiting, in turn.
      expect((yield* engine.awaitTerminal(desk.name, "lending"))._tag).toBe("Done")
      expect(uses).toEqual(["first", "second", "third"])
      expect(most).toBe(1)

      // Gold was served last, so the saved totals let the basic request go first.
      yield* until(
        Effect.sync(() => takes.length),
        (n) => n === 3,
      )
      expect(takes).toEqual(["first", "third", "second"])
      yield* until(booth, (ledger) => ledger.entries.length === 0)
      expect((yield* booth).entries).toEqual([])

      expect((yield* engine.awaitTerminal(upload.name, "retrying")).value).toBe(9.5)
      expect(attempts).toEqual([2])

      // Each branch that ran is still known, and the note can take either one again.
      const winners = timelines["Note/edited"]!.map(({ trace }) =>
        trace.flatMap((step) => step.winners.map((winner) => winner.branch)),
      )
      expect(winners).toEqual([[], [0], [1]])
      yield* engine.send(note.name, "edited", Write.make({ text: "" }))
      expect((yield* engine.snapshot(note.name, "edited")).data[0]).toMatchObject({ text, blanks: 2 })

      // Settlements run with the numbers they were saved with, and the count goes on from there.
      yield* until(
        Effect.sync(() => settled.length),
        (n) => n === 2,
      )
      yield* engine.send(press.name, "printed", Read.make({}))
      yield* until(
        Effect.sync(() => settled.length),
        (n) => n === 3,
      )
      expect(settled).toEqual(
        expect.arrayContaining([
          { _tag: "Publish", key: "leaflet", order: 1 },
          { _tag: "Acknowledge", key: "leaflet", order: 2 },
          { _tag: "Acknowledge", key: "leaflet", order: 3 },
        ]),
      )

      const [incident] = yield* ops.listParked(alarm.name)
      yield* ops.redriveParked({
        target: incident!.target,
        expectedIncidentId: incident!.incidentId,
        requestId: "redrive",
      })
      yield* until(ops.listParked(alarm.name), (list) => list.length === 0)
      expect((yield* engine.snapshot(alarm.name, "parked")).data[0]).toMatchObject({ detail })
      // The listener can tell this is the alert it may have heard before.
      expect(alerts).toEqual([{ idempotencyKey: keys.Alert, redelivery: "reclaimed" }])
    })
    return { charts, finish }
  })

type Upgrade<E, R> = Effect.Effect<
  {
    readonly root: { readonly _tag: string }
    readonly committed: readonly { readonly chartName: string }[]
  },
  E,
  R
>
/** The machines of `handover.ts`. */
export const finishHandover = <E extends { readonly _tag: string }, R, E2, R2>({
  timelines,
  children,
  crewUpgrade,
  seasonUpgrade,
  wake = Effect.void,
}: {
  readonly timelines: Timelines
  /** What a machine has started, in the order of the attempts, and the step that started it. */
  readonly children: (
    chartName: string,
    instanceId: string,
  ) => Effect.Effect<
    readonly {
      readonly id: string
      readonly attempt: number
      readonly seq: number
      readonly status: string
    }[],
    E2,
    R2
  >
  readonly crewUpgrade: Upgrade<E, R>
  readonly seasonUpgrade: Upgrade<E, R>
  /** Lets the machines run, if they were kept from it. */
  readonly wake?: Effect.Effect<unknown>
}) =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>()
    const trips: string[] = []
    const released: string[] = []
    const abandoned: string[] = []
    const settled: string[] = []
    const charts = Effect.gen(function* () {
      yield* tool.register()
      yield* worker.register({
        activities: { Labour: ({ input }) => Effect.as(Deferred.await(go), input.name.length + 0.5) },
      })
      yield* crew.register()
      yield* depot.register(undefined, { access: [vans.authorize({ input: () => true })] }).pipe(
        Effect.provide(
          Van.toLayer(
            Van.of({
              acquire: ({ key }) => Effect.succeed(key),
              release: () => Effect.void,
              releaseGrant: ({ commit }) => Effect.sync(() => void released.push(commit.instanceId)),
            }),
          ),
        ),
      )
      yield* driver.register(
        { activities: { Trip: ({ meta }) => Effect.sync(() => void trips.push(meta.instanceId)) } },
        { slots: { Borrowed: vans.instance(Statechart.id("north")) } },
      )
      yield* shelf
        .register({
          activities: { Make: () => Effect.succeed({ page: "text" }), Look: () => Effect.void },
          timers: { Ttl: () => 60_000 },
        })
        .pipe(
          Effect.provide(
            Page.toLayer(
              Page.of({
                acquire: ({ key }) => Effect.succeed(key),
                release: () => Effect.void,
                releaseGrant: () => Effect.void,
                prepare: () => Effect.succeed("page"),
                abandon: ({ owner }) => Effect.sync(() => void abandoned.push(owner)),
                settle: ({ _tag, commit, order }) =>
                  Effect.sync(() => void settled.push([commit.instanceId, _tag, order].join(" "))),
              }),
            ),
          ),
        )
      yield* caller.register()
      yield* inbox.register()
      yield* vase.register()
      yield* fuse.register({ activities: { Burn: () => Effect.void } })
      yield* athlete.register()
      yield* race.register(raceRetries)
      yield* season.register()
    })
    const finish = Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* sameHistory(engine, timelines)

      // The upgrade of the tree is known, so a repeated one changes nothing.
      expect(yield* crewUpgrade).toMatchObject({ root: { _tag: "AlreadyMigrated" }, committed: [] })
      for (const { id } of yield* children(crew.name, "whole")) {
        const state = Option.getOrThrow((yield* engine.snapshot(worker.name, id)).at(Worker))
        expect(state.plan).toBe(plan)
      }
      yield* wake
      // Let Tell("hello") reach Worker("a") before releasing Labour, which ends the worker.
      yield* until(engine.snapshot(crew.name, "telling"), (s) =>
        Option.getOrThrow(s.at(Crew)).said.includes("hello"),
      )
      yield* Deferred.succeed(go, undefined)

      // This upgrade stopped before the season. The runner that it reached fell after that. The race started
      // another, and only the saved step of the race tells that this one needs no upgrade.
      const [started] = yield* children(season.name, "half")
      const [first, second] = yield* children(race.name, started!.id)
      expect([first, second]).toMatchObject([
        { attempt: 1, seq: 2 },
        { attempt: 2, seq: 5 },
      ])
      for (const chartNames of [[season.name], []]) {
        const { committed } = yield* seasonUpgrade.pipe(
          Effect.retry({
            while: (error) => error._tag === "MigrationSourceChanged",
            schedule: Schedule.spaced("20 millis"),
            times: 100,
          }),
        )
        expect(committed.map((receipt) => receipt.chartName)).toEqual(chartNames)
      }
      const running = yield* engine.snapshot(athlete.name, second!.id)
      expect(Option.getOrThrow(running.at(Running)).laps).toBe(0)

      // Births, messages, reports and results that were on their way arrive.
      const team = (id: string, count: number) =>
        Effect.map(
          until(
            engine.snapshot(crew.name, id),
            (s) => Option.getOrThrow(s.at(Crew)).hours.length === count,
          ),
          (s) => Option.getOrThrow(s.at(Crew)),
        )
      expect(yield* team("whole", 2)).toMatchObject({ said: ["done", "done"], hours: [1.5, 1.5] })
      expect(yield* team("calling", 1)).toMatchObject({ said: ["done"], hours: [1.5] })
      expect(yield* team("reporting", 1)).toMatchObject({ said: ["done"], hours: [7.5] })
      const told = yield* team("telling", 1)
      expect([...told.said].sort()).toEqual(["done", "hello"])
      expect(Option.isSome((yield* engine.snapshot(crew.name, "leaving")).at(Dismissed))).toBe(true)
      yield* until(children(crew.name, "leaving"), ([row]) => row?.status === "cancelled")

      // The van goes to the urgent driver, who asked last, and then to the other.
      for (const id of ["second", "third"]) yield* engine.awaitTerminal(driver.name, id)
      expect(trips).toEqual(["third", "second"])
      yield* until(
        Effect.sync(() => released.length),
        (n) => n === 3,
      )
      expect([...released].sort()).toEqual(["first", "second", "third"])

      // Outside stores hear of what was decided, and unfinished pages are made again.
      yield* until(
        Effect.sync(() => settled.length + abandoned.length),
        (n) => n === 5,
      )
      expect([...settled].sort()).toEqual([
        "consuming Consume 3",
        "expiring Expire 2",
        "keeping Expire 2",
        "preparing Publish 1",
      ])
      expect(abandoned).toEqual([expect.stringContaining('"abandoning"')])

      // Held messages run in their order, also those of a machine that is still parked.
      const heard = (id: string, count: number) =>
        Effect.map(
          until(
            engine.snapshot(inbox.name, id),
            (s) => Option.getOrThrow(s.at(Inbox)).heard.length === count,
          ),
          (s) => Option.getOrThrow(s.at(Inbox)).heard,
        )
      // Only Cluster keeps messages for a machine that has gone on.
      if ("Inbox/draining" in timelines)
        expect(yield* heard("draining", 4)).toEqual(["one", "two", "three", "four"])
      const [incident] = yield* ops.listParked(inbox.name)
      const { target, incidentId: expectedIncidentId } = incident!
      expect(target.instanceId).toBe("stuck")
      yield* ops.redriveParked({ target, expectedIncidentId, requestId: "again" })
      yield* until(ops.listParked(inbox.name), (list) => list.length === 0)
      expect(yield* heard("stuck", 3)).toEqual(["one", "two", "three"])

      const vaseEnd = yield* engine.awaitTerminal(vase.name, "dropped")
      expect(vaseEnd).toMatchObject({ _tag: "Error", cause: Cause.fail(4.5) })
      const fuseEnd = yield* engine.awaitTerminal(fuse.name, "blown")
      expect(fuseEnd).toMatchObject({ _tag: "Escalated", cause: Cause.fail(2.5) })
    })
    return { charts, finish }
  })

/** The machines of `rules.ts`, except the house. */
export const finishRules = (timelines: Timelines) =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>()
    const lamps: string[] = []
    const wails: string[] = []
    const charts = Effect.gen(function* () {
      yield* ship.register({ activities: { Unload: () => Deferred.await(go) } })
      yield* harbour
        .register(
          {
            activities: {
              Shine: ({ input }) =>
                Effect.andThen(
                  Effect.sync(() => lamps.push(input)),
                  Effect.never,
                ),
            },
          },
          { lineage },
        )
        .pipe(
          Effect.provide(
            Berth.toLayer(
              Berth.of({
                acquire: ({ key }) => Effect.succeed(key),
                release: () => Effect.void,
                releaseGrant: () => Effect.void,
              }),
            ),
          ),
        )
      yield* papers.register()
      yield* siren.register({
        emits: {
          Wail: ({ redelivery }) =>
            Effect.andThen(
              Deferred.await(go),
              Effect.sync(() => void wails.push(redelivery)),
            ),
        },
      })
    })
    const finish = Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* sameHistory(engine, timelines)

      // The ship has a berth in the outer one of two pools with the same name.
      const berths = Effect.map(engine.resourceLedger(harbour.name, "busy"), ({ providers }) =>
        providers.map((provider) => provider.ledger.entries.length),
      )
      expect(yield* berths).toEqual([1, 0])
      // The red lamp was put out before the restart.
      yield* until(
        Effect.sync(() => lamps.length),
        (n) => n > 0,
      )
      expect(lamps).toEqual(["green"])

      // The redrive is still running. The same request gets its answer, and another one is refused.
      const target = { chartName: siren.name, instanceId: "wailing" }
      const [incident] = yield* ops.listParked(siren.name)
      const redrive = (id: string) =>
        ops.redriveParked({ target, expectedIncidentId: incident!.incidentId, requestId: id })
      expect(yield* redrive(requestId)).toMatchObject({ requestId, outcome: "Queued" })
      expect((yield* Effect.flip(redrive("other")))._tag).toBe("ParkIncidentConflict")
      yield* Deferred.succeed(go, undefined)
      yield* until(ops.listParked(siren.name), (list) => list.length === 0)
      expect(yield* redrive(requestId)).toMatchObject({ requestId, outcome: "ReplayCommitted" })
      expect(wails).toEqual(["reclaimed"])
      yield* until(berths, ([outer]) => outer === 0)
    })
    return { charts, finish }
  })
