import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { Rules, State, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { twoWaitings, both, LegalWaiting, EditorialWaiting } from "../fixtures/TwoWaitings.js"
import { desk, editorialWaiting, legalWaiting } from "../fixtures/Desk.js"
import { account, Account, Navigation, route } from "../fixtures/AccountRouter.js"
import { Executor, ExecutorChart, Lease, PlannerChart, Usage, group } from "../fixtures/PlannerExecutor.js"
import { waitFor } from "./contract.js"

it.effect("TwoWaitings selects both branded cousins on the same commit", () =>
  Effect.gen(function* () {
    yield* twoWaitings.register()
    const c = (yield* twoWaitings.client)(Statechart.id("reviews"))
    yield* c.start()
    const [a, b] = Option.getOrThrow(yield* c.read(both))
    expect(a).toBeInstanceOf(LegalWaiting)
    expect(b).toBeInstanceOf(EditorialWaiting)
    expect(b).not.toBe(a)
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b))
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("Desk resumes the approved region and lets only the remaining reviewer publish", () =>
  Effect.gen(function* () {
    yield* desk.register()
    const c = (yield* desk.client)(Statechart.id("desk"))
    yield* c.start()
    yield* c.send.Legal.Approve()
    yield* c.send.Pause({ reason: "review" })
    expect(yield* c.read(editorialWaiting)).toEqual(Option.none())
    yield* c.send.Resume()
    expect(yield* c.read(legalWaiting)).toEqual(Option.none())
    expect(Option.isSome(yield* c.read(editorialWaiting))).toBe(true)
    expect((yield* c.send.Legal.Approve())._tag).toBe("Refused")
    yield* c.send.Editorial.Approve()
    expect((yield* c.awaitTerminal).configuration).toEqual(["", "Published"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("AccountRouter selects Unresolved, Settings and Profile, committing through its port", () =>
  Effect.gen(function* () {
    const settled = yield* Deferred.make<string>()
    const commits: string[] = []
    const host = Navigation.toLayer(
      Navigation.of({
        commit: ({ input }) =>
          Effect.sync(() => {
            commits.push(input.path)
          }),
        settled: ({ event }) => Effect.asVoid(Deferred.succeed(settled, event.path)),
      }),
    )
    yield* account.register().pipe(Effect.provide(host))
    const c = (yield* account.client)(Statechart.id("a"))
    yield* c.start({ accountId: "one", limit: 10 })
    expect(Option.getOrThrow(yield* c.read(route))._tag).toEqual("Unresolved")
    yield* c.send.SettingsPath({ tab: "account" })
    expect(Option.getOrThrow(yield* c.read(route))).toMatchObject({ _tag: "Settings", tab: "account" })
    expect(yield* Deferred.await(settled)).toBe("/settings/account")
    expect(commits).toEqual(["/settings/account"])
    yield* c.send.ProfilePath()
    expect(Option.getOrThrow(yield* c.read(route))._tag).toEqual("Profile")
    expect(Option.getOrThrow((yield* c.snapshot).at(Account)).label()).toBe("one/10")
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const supervisor = Rules.of<typeof Supervisor>()
class Supervisor extends State.Atomic<Supervisor>()("Supervisor") {
  static rules = supervisor(this, ({ provide, spawn }) => [
    provide(Usage),
    provide(Lease),
    spawn(PlannerChart).bind(PlannerChart.Pool, Lease),
  ])
}
const host = Statechart.make(Supervisor)
const recurse = Rules.of<typeof Recursive>()
class Recursive extends State.Atomic<Recursive>()("Recursive", {
  fault: Schema.optionalKey(Schema.Unknown),
}) {
  static rules = recurse(this, ({ provide, spawn, on }) => [
    provide(Usage),
    provide(Lease),
    spawn(group.Planner).bind(group.Planner.Pool, Lease),
    on(group.Planner.Defect).update(Recursive, ({ event }) => ({ fault: event.defect })),
  ])
}
const tree = Statechart.make(Recursive)
function providers(settle: (key: string) => Effect.Effect<void>) {
  return Layer.mergeAll(
    Lease.toLayer(
      Lease.of({
        acquire: ({ key }) => Effect.succeed(key + " job"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      }),
    ),
    Usage.toLayer(
      Usage.of({
        prepare: ({ material }) => Effect.succeed("hours:" + material),
        settle: ({ key }) => settle(key),
        abandon: () => Effect.void,
      }),
    ),
  )
}
it.effect(
  "PlannerExecutor closes both forward contracts and passes the bound pool through the planner",
  () =>
    Effect.gen(function* () {
      const published = yield* Deferred.make<string>()
      yield* PlannerChart.register()
      yield* ExecutorChart.register({
        activities: { Meter: ({ input }) => Effect.succeed({ billed: input.lease.length }) },
      })
      yield* host
        .register()
        .pipe(Effect.provide(providers((k) => Effect.asVoid(Deferred.succeed(published, k)))))
      const c = (yield* host.client)(Statechart.id("plan"))
      yield* c.start()
      const planner = yield* c.child(PlannerChart)
      yield* planner.send.Delegate()
      const worker = yield* planner.child(Executor)
      expect(yield* Deferred.await(published)).toBe("hours:13")
      expect((yield* worker.snapshot).configuration).toEqual(["", "Perform"])
      yield* worker.send.Delegate()
      expect((yield* worker.snapshot).children).toHaveLength(1)
      yield* c.interrupt
    }).pipe(Effect.provide(Engine.layerMemory)),
)
it.effect(
  "PlannerExecutor counts consecutive alternating births and stops before starting the sixth descendant",
  () =>
    Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      yield* group.Planner.register()
      yield* group.Executor.register()
      yield* tree.register().pipe(Effect.provide(providers(() => Effect.void)))
      const c = (yield* tree.client)(Statechart.id("recursive"))
      yield* c.start()
      const s = yield* waitFor(e, tree.name, c.id, (s) => s.seq > 1)
      expect(s.states[0]).toMatchObject({
        fault: { _tag: "RecursiveDepthExceeded", maximumDepth: 5, depth: 6, chart: "Planner" },
      })
      expect(s._tag).toBe("Running")
    }).pipe(Effect.provide(Engine.layerMemory)),
)
