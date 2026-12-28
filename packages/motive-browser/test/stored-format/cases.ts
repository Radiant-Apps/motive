import { expect } from "vitest"
import { Effect, Option } from "effect"
import { Statechart } from "@radiantops/motive"
import { Engine, type Declaration } from "@radiantops/motive/driver"
import { BrowserMigration, type BrowserMigrationParticipant } from "@radiantops/motive-browser"
import * as Charts from "../../../motive-cluster/test/stored-format/charts.js"
import * as Handover from "../../../motive-cluster/test/stored-format/handover.js"
import {
  harbour,
  house,
  papers,
  press,
  ship,
  siren,
} from "../../../motive-cluster/test/stored-format/rules.js"
import {
  finishCharts,
  finishHandover,
  finishRules,
  sameHistory,
  until,
  type Timelines,
} from "../../../motive-cluster/test/stored-format/replay.js"
import type { Row, Saved } from "./database.js"
import * as Guests from "./guests.js"

// How the machines of a saved browser database go on. The tests with the simulated IndexedDB and the
// check in real browsers both use this.

export interface Recorded {
  /** What two handlers of `browser.json` got as `idempotencyKey`. */
  readonly keys?: { readonly Charge: string; readonly Alert: string }
  readonly timelines: Timelines
  readonly database: Saved
}
interface Host {
  readonly recorded: Recorded
  /** The rows of a store as they are now. */
  readonly rows: (store: string) => Effect.Effect<readonly Row[]>
}
type Services = Engine.StatechartEngine | Engine.StatechartOps | BrowserMigrationParticipant
export interface Case {
  /** They come apart, because a worker takes no more of them once it is ready. */
  readonly charts: Effect.Effect<void, Engine.RegisterError, Engine.StatechartEngine>
  readonly finish: Effect.Effect<void, never, Services>
}

export const declared = {
  charts: Object.values(Charts).filter(Statechart.isStatechart) as readonly Declaration[],
  handover: Object.values(Handover).filter(Statechart.isStatechart) as readonly Declaration[],
  rules: [harbour, papers, ship] as readonly Declaration[],
  house: [house] as readonly Declaration[],
  siren: [siren] as readonly Declaration[],
}

/** The recorded history of the machines of these charts. */
const machines = ({ timelines }: Recorded, charts: readonly Declaration[]) => {
  const names = new Set(charts.map((chart) => chart.name))
  return Object.fromEntries(
    Object.entries(timelines).filter(([name]) => names.has(name.slice(0, name.indexOf("/")))),
  )
}
/** What a machine has started, and the step that started it. */
const children =
  ({ rows }: Host) =>
  (chartName: string, instanceId: string) =>
    Effect.gen(function* () {
      const heads = yield* rows("heads")
      return (yield* rows("births"))
        .filter((birth) => birth.parentChartName === chartName && birth.parentInstanceId === instanceId)
        .map((birth) => ({
          id: String(birth.instanceId),
          attempt: Number(birth.attempt),
          seq: Number(birth.parentSeq),
          status: String(heads.find((head) => head.instanceId === birth.instanceId)?.status),
        }))
        .sort((a, b) => a.attempt - b.attempt)
    })
const upgradeSeason = (rootId: string) =>
  BrowserMigration.migrateTree({
    declaration: Handover.moveSeason(false),
    rootId,
    child: (candidate) =>
      Option.some(
        candidate.chartName === Handover.race.name
          ? BrowserMigration.child(Handover.moveRace)
          : BrowserMigration.child(Handover.moveRunner),
      ),
  })
const handover = (host: Host) =>
  finishHandover({
    timelines: machines(host.recorded, declared.handover),
    children: children(host),
    crewUpgrade: BrowserMigration.migrateTree({
      declaration: Handover.moveCrew,
      rootId: "whole",
      child: (candidate) =>
        candidate.chartName === Handover.worker.name
          ? Option.some(BrowserMigration.child(Handover.moveWorker))
          : Option.none(),
    }),
    seasonUpgrade: upgradeSeason("half"),
  })

export type Make = (host: Host) => Effect.Effect<Case>
/** What fails here is a fault of the check or of the database. */
const make = <E, R, E2>(
  parts: Effect.Effect<
    {
      readonly charts: Case["charts"]
      readonly finish: Effect.Effect<void, E2, Services>
    },
    E,
    R
  >,
) =>
  Effect.orDie(Effect.map(parts, ({ charts, finish }): Case => ({ charts, finish: Effect.orDie(finish) })))
const charts: Make = ({ recorded }) =>
  make(finishCharts({ keys: recorded.keys!, timelines: machines(recorded, declared.charts) }))
const leftovers: Make = (host) => make(handover(host))

/** An upgrade that a worker left half done goes on where it stopped. */
const cut: Make = (host) =>
  make(
    Effect.map(handover(host), ({ charts }) => ({
      charts,
      finish: Effect.gen(function* () {
        const { athlete, race, season } = Handover
        const engine = yield* Engine.StatechartEngine
        // The race and its runner are done. The season was still reserved, and this worker ended that when it started.
        const { committed } = yield* upgradeSeason("cut")
        expect(committed.map((receipt) => receipt.chartName)).toEqual([season.name])
        const [started] = yield* children(host)(season.name, "cut")
        const [runner] = yield* children(host)(race.name, started!.id)
        const running = yield* engine.snapshot(athlete.name, runner!.id)
        expect(Option.getOrThrow(running.at(Handover.Running)).laps).toBe(100)
      }),
    })),
  )

/** Charts keep their version, their pools and a redrive that is running. */
const rules: Make = ({ recorded, rows }) =>
  make(
    Effect.gen(function* () {
      const before = yield* rows("manifests")
      const { charts, finish } = yield* finishRules(machines(recorded, declared.rules))
      return {
        charts,
        finish: Effect.gen(function* () {
          yield* finish
          expect(yield* rows("manifests")).toEqual(before)
        }),
      }
    }),
  )

/** An event of a component reaches its listener. */
const bell: Make = ({ recorded }) =>
  make(
    Effect.sync(() => {
      const heard: string[] = []
      return {
        charts: house.register({
          activities: { Press: press },
          emits: {
            Upstairs: {
              Front: { Heard: ({ redelivery }) => Effect.sync(() => void heard.push(redelivery)) },
            },
          },
        }),
        finish: Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const times = (count: number) =>
            until(
              Effect.sync(() => heard.length),
              (n) => n === count,
            )
          yield* sameHistory(yield* Engine.StatechartEngine, machines(recorded, declared.house))
          yield* times(1)
          // The other house is parked. Its bell was put off with it, and rings again after the event has arrived.
          const [incident] = yield* ops.listParked(house.name)
          const { target, incidentId: expectedIncidentId } = incident!
          yield* ops.redriveParked({ target, expectedIncidentId, requestId: "again" })
          yield* times(3)
          expect(heard).toEqual(["reclaimed", "reclaimed", "fresh"])
        }),
      }
    }),
  )

/** A message whose receipt has expired is not taken again. */
const forgotten: Make = () =>
  make(
    Effect.succeed({
      charts: Charts.tally.register(),
      finish: Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const { name } = Charts.tally
        const add = (messageId: string) =>
          engine.send(name, "forgetful", { _tag: "Add", n: "1" }, { messageId })
        expect((yield* Effect.flip(add("first")))._tag).toBe("ReceiptExpired")
        expect(yield* add("third")).toMatchObject({ outcome: "Handled", position: { seq: 4 } })
      }),
    }),
  )

/** What a worker took and did not do: accepted events, and the start of a child by an older release. */
export const waiting: Make = ({ recorded, rows }) =>
  make(
    Effect.sync(() => {
      const { tally } = Charts
      const { caller, inbox, Inbox, Tell } = Handover
      const { host, Host, nextGuest, release, unreadable } = Guests
      unreadable.add("Ada")
      return {
        charts: Effect.all(
          [
            tally.register(),
            caller.register(),
            inbox.register(),
            host.register(undefined, release("1")),
            nextGuest.register({}, release("2")),
          ],
          { discard: true },
        ),
        finish: Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          yield* sameHistory(engine, recorded.timelines)
          // A worker remembers what it has applied. The next one only sees the rows, so none may stay.
          const left = (id: string) =>
            Effect.map(rows("duties"), (all) =>
              all.filter((row) => row.source === "Held" && row.instanceId === id).map((row) => row.status),
            )
          const value = (id: string) =>
            Effect.andThen(
              engine.send(tally.name, id, Charts.Finish.make({})),
              Effect.map(engine.awaitTerminal(tally.name, id), (end) => end.value),
            )

          // A repeat gets the receipt of the first one, whose turn came first.
          yield* until(engine.snapshot(tally.name, "posted"), ({ seq }) => seq === 3)
          expect(yield* left("posted")).toEqual([])
          const add = engine.send(tally.name, "posted", { _tag: "Add", n: "1" }, { messageId: "kept" })
          expect(yield* add).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
          expect(yield* value("posted")).toBe(3)

          // This event starts its machine. Any call would do that too, so look only at the rows.
          yield* until(rows("steps"), (all) =>
            all.some((row) => row.instanceId === "fresh" && row.seq === 2),
          )
          expect(yield* left("fresh")).toEqual([])
          expect(yield* value("fresh")).toBe(7)

          // These were put off together with the message that the inbox could not hear.
          expect(yield* left("stuck")).toEqual(["deferred", "deferred"])
          const [incident] = yield* ops.listParked(inbox.name)
          const { target, incidentId: expectedIncidentId } = incident!
          yield* ops.redriveParked({ target, expectedIncidentId, requestId: "again" })
          const heard = Effect.map(
            engine.snapshot(inbox.name, "stuck"),
            (now) => Option.getOrThrow(now.at(Inbox)).heard,
          )
          const all = yield* until(heard, ({ length }) => length === 5)
          expect(all).toEqual(["one", "four", "five", "two", "three"])
          expect(yield* left("stuck")).toEqual([])
          const five = engine.send(inbox.name, "stuck", Tell.make({ word: "five" }), { messageId: "kept" })
          expect(yield* five).toMatchObject({ outcome: "Handled", position: { seq: 4 } })
          expect(yield* heard).toEqual(all)

          // The new guest cannot read what an older host has sent. So the host tries again, and does not park.
          yield* until(rows("duties"), (all) =>
            all.some((row) => row.kind === "Birth" && row.status === "pending" && Number(row.attempts) > 1),
          )
          expect(yield* ops.listParked(host.name)).toEqual([])
          unreadable.clear()
          const met = Effect.map(
            engine.snapshot(host.name, "expecting"),
            (now) => Option.getOrThrow(now.at(Host)).met,
          )
          yield* until(met, (name) => name === "Ada")
        }),
      }
    }),
  )

export const cases = { charts, handover: leftovers, cut, rules, bell, forgotten }

/** One worker that has every chart, as in an app. */
export const everything: Make = (host) =>
  Effect.gen(function* () {
    const parts = [yield* charts(host), yield* leftovers(host), yield* rules(host), yield* bell(host)]
    const rest = [yield* cut(host), yield* forgotten(host)]
    return {
      charts: Effect.forEach(parts, (part) => part.charts, { discard: true }),
      finish: Effect.forEach([...parts, ...rest], (part) => part.finish, { discard: true }),
    }
  })

/** The recorded files, and what a worker can finish in each of them. */
export const recordings: Readonly<Record<"browser" | "waiting", Readonly<Record<string, Make>>>> = {
  browser: { everything, ...cases },
  waiting: { waiting },
}
