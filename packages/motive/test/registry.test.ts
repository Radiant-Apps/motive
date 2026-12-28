import { expect, it } from "@effect/vitest"
import { Clock, Context, Deferred, Effect, Exit, Fiber, Logger, References, Schema, Scope } from "effect"
import { MixedScheduler, Scheduler } from "effect/Scheduler"
import { TestClock } from "effect/testing"
import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { isClosing, Registry, Used, without } from "@radiantops/motive/internal"

const Go = Schema.TaggedStruct("Go", {})
const rules = Rules.of<typeof Door>()
class Door extends State.Atomic<Door>()("Door") {
  static rules = rules(this, ({ on }) => [on(Go)])
}
const door = Statechart.make(Door, { accepts: [Go] })
const who = { chartName: door.name, instanceId: "one" }
const Work = Activity.make("Work", { success: Schema.Void })
class Room extends State.Atomic<Room>()("Room") {
  static rules = Rules.of<typeof Room>()(this, ({ invoke, on }) => [invoke(Work), on(Work.Done)])
}
const room = Statechart.make(Room)

/** A registration in a scope of its own, and what closes it. */
const make = Effect.gen(function* () {
  const scope = yield* Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))
  return { reg: yield* Scope.provide(door.registration(), scope), close: Scope.close(scope, Exit.void) }
})

it.effect("a step keeps the registration that it looked up first", () =>
  Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const [old, next] = [yield* make, yield* make]
    registry.register(old.reg)
    const [used, later] = [new Used(), new Used()]
    const step = registry.track(used)
    expect(step.require(door.name, who)).toBe(old.reg)
    registry.register(next.reg)
    expect(step.require(door.name, who)).toBe(old.reg)
    expect((yield* step.get(who)).reg).toBe(old.reg)
    // The next step uses the newer one. Its close is none of the first one's business.
    expect(registry.track(later).require(door.name, who)).toBe(next.reg)
    yield* next.close
    expect([used.closed(), later.closed()]).toEqual([undefined, who])
    expect(registry.require(door.name)).toBe(old.reg)
    yield* old.close
    expect(used.closed()).toEqual(who)
  }),
)

it.effect("a step inside a turn does not take over what the turn has looked up", () =>
  Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const [old, next] = [yield* make, yield* make]
    registry.register(old.reg)
    const turn = registry.track(new Used())
    expect(turn.require(door.name, who)).toBe(old.reg)
    registry.register(next.reg)
    expect(turn.track(new Used()).require(door.name, who)).toBe(next.reg)
    // An earlier release that stands in for the chart does so in each step.
    const earlier = turn.with(old.reg).track(new Used())
    expect(earlier.track(new Used()).require(door.name, who)).toBe(old.reg)
  }),
)

it.effect(
  "a step does not change to handlers of another registration, even if they are all that is left",
  () =>
    Effect.gen(function* () {
      const registry = new Registry(yield* Effect.scope)
      const [old, next] = [yield* make, yield* make]
      registry.register(old.reg)
      // Work that still runs keeps the handlers of the first registration.
      const kept = yield* registry.track(new Used()).get(who)
      registry.register(next.reg)
      yield* old.close
      const step = registry.track(new Used())
      expect(step.require(door.name, who)).toBe(next.reg)
      yield* next.close
      expect(yield* Effect.exit(step.get(who))).toEqual(
        Exit.fail(expect.objectContaining({ _tag: "RuntimeStopped" })),
      )
      expect(step.require(door.name, who)).toBe(next.reg)
      // One that has not chosen yet goes on with them, also if it asks twice.
      const later = registry.track(new Used())
      expect(later.ready(who)).toBe(true)
      expect(yield* later.get(who)).toBe(kept)
      expect(later.require(door.name, who)).toBe(old.reg)
    }),
)

it.effect("handlers of a replaced registration close when the last step with them ends", () =>
  Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const [old, next] = [yield* make, yield* make]
    registry.register(old.reg)
    const idle = yield* registry.get(who)
    const [one, two] = [new Used(), new Used()]
    registry.track(one).keep(who, idle)
    expect(yield* registry.track(two).get(who)).toBe(idle)
    registry.register(next.reg)
    expect(registry.serves(who, idle)).toBe(false)
    one.end()
    expect(idle.scope.state._tag).not.toBe("Closed")
    two.end()
    expect(idle.scope.state._tag).toBe("Closed")
    // The older one is the newest again, but its closed handlers do not come back.
    yield* next.close
    expect(registry.serves(who, idle)).toBe(false)
    expect((yield* registry.get(who)).reg).toBe(old.reg)
  }),
)

it.effect("a machine keeps one finalizer, however many registrations it has used", () =>
  Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const resident = yield* Scope.make()
    const kept = () => (resident.state._tag === "Open" ? (resident.state.finalizers?.size ?? 1) : 0)
    const used: Scope.Scope[] = []
    for (let i = 0; i < 5; i++) {
      registry.register((yield* make).reg)
      used.push((yield* registry.get(who, resident)).scope)
      expect(kept()).toBe(1)
    }
    expect(used.map(({ state }) => state._tag === "Closed")).toEqual([true, true, true, true, false])
    yield* Scope.close(resident, Exit.void)
    expect(used[4]!.state._tag).toBe("Closed")
  }),
)

it.effect("handlers that fail to close do not keep others open", () =>
  Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const resident = yield* Scope.make()
    registry.register((yield* make).reg)
    const one = yield* registry.get(who, resident)
    const two = yield* registry.get({ ...who, instanceId: "two" }, resident)
    yield* Scope.addFinalizer(one.scope, Effect.die("the pool is gone"))
    expect(Exit.isFailure(yield* Effect.exit(Scope.close(resident, Exit.void)))).toBe(true)
    expect([one, two].map(({ scope }) => scope.state._tag)).toEqual(["Closed", "Closed"])
  }),
)

it.effect("handlers are taken only if they are ready, also if a registration comes in between", () =>
  Effect.gen(function* () {
    const home = yield* Effect.scope
    const registry = new Registry(home)
    const guest = { chartName: room.name, instanceId: "one" }
    let builds = 0
    const registration = room.registration(
      Effect.sync(() => {
        builds++
        return { activities: { Work: () => Effect.void } }
      }),
    )
    registry.register(yield* registration)
    const used = new Used()
    expect(yield* registry.track(used).getReady(guest, home)).toBeUndefined()
    expect(builds).toBe(0)
    const made = yield* registry.get(guest)
    expect(yield* registry.track(used).getReady(guest, home)).toBe(made)
    used.end()
    const late = registry.track(new Used())
    expect(late.ready(guest)).toBe(true)
    registry.register(yield* registration)
    expect(yield* late.getReady(guest, home)).toBeUndefined()
    expect(builds).toBe(1)
  }),
)

it.effect("a lookup of ready handlers does not wait for a child of their setup to stop", () => {
  const who = { chartName: room.name, instanceId: "one" }
  let registry: Registry | undefined
  let making: Fiber.Fiber<unknown, unknown> | undefined
  let paused = false
  // The setup has succeeded, and Effect's cache does not have the result yet.
  const scheduler = new (class extends MixedScheduler {
    override shouldYield(fiber: Fiber.Fiber<unknown, unknown>) {
      if (fiber !== making || paused || !registry!.ready(who)) return super.shouldYield(fiber)
      paused = true
      return true
    }
  })()
  return Effect.gen(function* () {
    registry = new Registry(yield* Effect.scope)
    const [closing, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const close = Effect.andThen(Deferred.succeed(closing, undefined), Deferred.await(finish))
    const setup = Effect.gen(function* () {
      making = Fiber.getCurrent()
      yield* Effect.forkChild(Effect.ensuring(Effect.never, close), { startImmediately: true })
      return { activities: { Work: () => Effect.void } }
    })
    registry.register(yield* room.registration(setup))
    const first = yield* Effect.forkChild(registry.get(who), { startImmediately: true })
    const next = yield* Effect.forkChild(registry.getReady(who), { startImmediately: true })
    yield* Deferred.await(closing)
    const [pending, ready] = [first.pollUnsafe(), next.pollUnsafe()]
    yield* Deferred.succeed(finish, undefined)
    const act = yield* Fiber.join(first)
    expect(paused).toBe(true)
    expect(pending).toBeUndefined()
    expect(ready).toBeDefined()
    expect(yield* Fiber.join(next)).toBe(act)
  }).pipe(Effect.provideService(Scheduler, scheduler))
})

it.effect("handlers are ready once they have been made, and never after they failed", () =>
  Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const guest = { chartName: room.name, instanceId: "one" }
    const [gate, fails] = [yield* Deferred.make<void>(), { now: true }]
    const build = Effect.andThen(
      Deferred.await(gate),
      Effect.suspend(() =>
        fails.now ? Effect.die("not yet") : Effect.succeed({ activities: { Work: () => Effect.void } }),
      ),
    )
    registry.register(yield* room.registration(build))
    expect(registry.ready(guest)).toBe(false)
    const first = yield* Effect.forkChild(Effect.exit(registry.get(guest)), { startImmediately: true })
    expect(registry.ready(guest)).toBe(false)
    yield* Deferred.succeed(gate, undefined)
    expect(Exit.isFailure(yield* Fiber.join(first))).toBe(true)
    expect(registry.ready(guest)).toBe(false)
    fails.now = false
    yield* registry.get(guest)
    expect(registry.ready(guest)).toBe(true)
  }),
)

it.live("the wait for a try does not end with an earlier run of the same setup", () =>
  Effect.gen(function* () {
    const home = yield* Effect.scope
    const registry = new Registry(home)
    const guest = { chartName: room.name, instanceId: "one" }
    const run = () => ({ entered: Deferred.makeUnsafe<void>(), gate: Deferred.makeUnsafe<void>() })
    const [one, two] = [run(), run()]
    const runs = [one, two]
    yield* Effect.addFinalizer(() => Deferred.succeed(two.gate, undefined))
    const setup = Effect.suspend(() => {
      const { entered, gate } = runs.shift()!
      return Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(gate))
    })
    const handlers = { activities: { Work: () => Effect.void } }
    registry.register(yield* room.registration(Effect.as(Effect.uninterruptible(setup), handlers)))
    const first = yield* Effect.forkChild(registry.make(guest, home), { startImmediately: true })
    yield* Deferred.await(one.entered)
    // Nobody waits for this run any more, but it goes on.
    first.interruptUnsafe()
    const second = yield* Effect.forkChild(registry.make(guest, home), { startImmediately: true })
    yield* Deferred.await(two.entered)
    const tried = yield* Effect.forkChild(registry.tried(guest), { startImmediately: true })
    yield* Deferred.succeed(one.gate, undefined)
    yield* Fiber.await(first)
    expect(tried.pollUnsafe()).toBeUndefined()
    expect(registry.made(guest)).toBe(false)
    yield* Deferred.succeed(two.gate, undefined)
    yield* Fiber.join(tried)
    expect(yield* Fiber.join(second)).toBeDefined()
    expect(registry.made(guest)).toBe(true)
  }),
)

/** Runs `act` before instruction `at` of the fibers that this is given to, and before the
 * next ones while it returns false. Other fibers can do that there, because Effect can yield
 * before each instruction. */
class Before extends MixedScheduler {
  came = false
  private count = 0
  private done = false
  constructor(
    private readonly at: number,
    private readonly act: () => boolean | void,
  ) {
    super()
  }
  override shouldYield(fiber: Fiber.Fiber<unknown, unknown>) {
    if (this.count++ >= this.at && !this.done) {
      this.came = true
      this.done = this.act() !== false
    }
    return super.shouldYield(fiber)
  }
}
/** Tries each instruction in turn, until `body` ends before the next one. */
const everywhere = <E>(body: (at: number) => Effect.Effect<boolean, E, Scope.Scope>) =>
  Effect.gen(function* () {
    let at = 0
    while (yield* Effect.scoped(body(at))) at++
    expect(at).toBeGreaterThan(3)
  })
const works = { activities: { Work: () => Effect.void } }

for (const slowly of [false, true])
  it.live(
    `handlers are found although an earlier run of their setup ${slowly ? "still closes" : "has just been stopped"}`,
    () =>
      everywhere((at) =>
        Effect.gen(function* () {
          const home = yield* Effect.scope
          const registry = new Registry(home)
          const [entered, closes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          let builds = 0
          const setup = Effect.gen(function* () {
            if (++builds > 1) return works
            if (slowly) yield* Effect.addFinalizer(() => Deferred.await(closes))
            yield* Deferred.succeed(entered, undefined)
            return yield* Effect.never
          })
          registry.register(yield* room.registration(setup))
          const first = yield* Effect.forkScoped(registry.make(guest, home), { startImmediately: true })
          yield* Deferred.await(entered)
          const leaves = new Before(at, () => first.interruptUnsafe())
          const second = yield* registry
            .make(guest, home)
            .pipe(Effect.provideService(Scheduler, leaves), Effect.forkScoped({ startImmediately: true }))
          yield* Effect.addFinalizer(() => Deferred.succeed(closes, undefined))
          // Otherwise the second one waits for the first run, which goes on.
          if (builds > 1) {
            expect(yield* Fiber.join(second)).toBeDefined()
            yield* Deferred.succeed(closes, undefined)
            yield* Fiber.await(first)
            expect(registry.made(guest)).toBe(true)
            yield* registry.make(guest, home)
            expect(builds).toBe(2)
          }
          return leaves.came
        }),
      ),
  )

it.live("a step gets handlers without another setup when the one that waited for them leaves", () =>
  everywhere((n) =>
    Effect.gen(function* () {
      const home = yield* Effect.scope
      const registry = new Registry(home)
      let builds = 0
      registry.register(yield* room.registration(Effect.sync(() => (builds++, works))))
      const used = new Used()
      const run = Effect.runForkWith(yield* Effect.context())
      let taken: Fiber.Fiber<unknown, unknown> | undefined
      // The step comes up to nine instructions after both the interrupt and the result.
      let after = n % 10
      let made = false
      const leaves = new Before(Math.floor(n / 10), () => {
        fiber.interruptUnsafe()
        made ||= registry.made(guest)
        if (!made || after-- > 0) return false
        taken = run(registry.track(used).getReady(guest, home))
        return true
      })
      const fiber: Fiber.Fiber<unknown, unknown> = yield* registry
        .make(guest, home)
        .pipe(
          Effect.provideService(References.MaxOpsBeforeYield, 1),
          Effect.provideService(Scheduler, leaves),
          Effect.forkScoped,
        )
      yield* Fiber.await(fiber)
      if (taken) yield* Fiber.await(taken)
      used.end()
      // They stay for the next step too.
      if (made) expect(registry.made(guest)).toBe(true)
      expect(builds).toBeLessThan(2)
      return leaves.came
    }),
  ),
)

it.live(
  "handlers stay open for the step that took them, and close after it when a newer registration came",
  () =>
    everywhere((at) =>
      Effect.gen(function* () {
        const home = yield* Effect.scope
        const registry = new Registry(home)
        registry.register(yield* room.registration(works))
        const next = yield* room.registration(works)
        const { scope } = yield* registry.get(guest)
        const used = new Used()
        const comes = new Before(at, () => registry.register(next))
        const taken = yield* registry
          .track(used)
          .getReady(guest, home)
          .pipe(Effect.provideService(Scheduler, comes))
        if (taken) expect(taken.scope.state._tag).not.toBe("Closed")
        used.end()
        if (comes.came) expect(scope.state._tag).toBe("Closed")
        return comes.came
      }),
    ),
)

it.live("handlers close with their machine although it was interrupted while it took them", () =>
  everywhere((at) =>
    Effect.gen(function* () {
      const registry = new Registry(yield* Effect.scope)
      registry.register(yield* room.registration(works))
      const [one, two] = [yield* Scope.make(), yield* Scope.make()]
      const { scope } = yield* registry.get(guest, one)
      const stops = new Before(at, () => fiber.interruptUnsafe())
      const fiber: Fiber.Fiber<unknown, unknown> = yield* registry
        .get(guest, two)
        .pipe(
          Effect.provideService(References.MaxOpsBeforeYield, 1),
          Effect.provideService(Scheduler, stops),
          Effect.forkScoped,
        )
      yield* Fiber.await(fiber)
      yield* Scope.close(one, Exit.void)
      yield* Scope.close(two, Exit.void)
      expect(scope.state._tag).toBe("Closed")
      return stops.came
    }),
  ),
)

it.live("handlers close with their machine although it leaves while it takes them", () =>
  everywhere((at) =>
    Effect.gen(function* () {
      const registry = new Registry(yield* Effect.scope)
      registry.register(yield* room.registration(works))
      const home = yield* Scope.make()
      // It has the handlers of another machine already.
      yield* registry.get({ ...guest, instanceId: "other" }, home)
      const run = Effect.runForkWith(yield* Effect.context())
      const leaves = new Before(at, () => void run(Scope.close(home, Exit.void)))
      const { scope } = yield* registry.get(guest, home).pipe(Effect.provideService(Scheduler, leaves))
      yield* Scope.close(home, Exit.void)
      yield* Effect.yieldNow
      expect(scope.state._tag).toBe("Closed")
      return leaves.came
    }),
  ),
)

it.effect("a machine never gets the handlers of another one that had its address", () =>
  Effect.gen(function* () {
    const home = yield* Effect.scope
    const registry = new Registry(home)
    registry.register(yield* room.registration(works))
    const first = registry.at(guest, "first")
    const old = yield* first.get(guest, home)
    expect(yield* registry.at(guest, "first").get(guest, home)).toBe(old)
    const second = registry.at(guest, "second")
    const next = yield* second.get(guest, home)
    expect(next).not.toBe(old)
    expect(old.scope.state._tag).toBe("Closed")
    // Work for the old machine can come this late.
    expect(first.made(guest)).toBe(false)
    expect(yield* first.get(guest, home)).not.toBe(next)
    expect(yield* second.get(guest, home)).toBe(next)
  }),
)

class Desk extends Context.Service<Desk, string>()("test/registry/Desk") {}
it.effect("a registration without a service of its maker stays one registration", () =>
  Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const take = without(Context.omit(Desk))
    const plain = yield* make
    expect(take(plain.reg)).toBe(plain.reg)
    const { reg, close } = yield* Effect.provideService(make, Desk, "front")
    const taken = take(reg)
    expect(taken.context.mapUnsafe.has(Desk.key)).toBe(false)
    expect(take(reg)).toBe(taken)
    expect(take(taken)).toBe(taken)
    registry.register(take(reg))
    const act = yield* registry.get(who)
    // Again, while it is open and after it has closed.
    registry.register(take(reg))
    expect(registry.serves(who, act)).toBe(true)
    yield* close
    expect([isClosing(reg), isClosing(taken)]).toEqual([true, true])
    registry.register(take(reg))
    expect(registry.charts.open(door.name)).toBeUndefined()
    expect(registry.require(door.name)).toBe(taken)
  }),
)

const ready = { activities: { Work: () => Effect.void } }
it.effect("setup that fails is tried again, and the log gets each new reason once", () => {
  const logs: string[] = []
  const logger = Logger.make(({ message, cause }) =>
    logs.push(
      [message, ...cause.reasons.map((r) => ("defect" in r ? r.defect : ""))].flat().map(String).join(" "),
    ),
  )
  return Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    const guest = { chartName: room.name, instanceId: "one" }
    let setup: Effect.Effect<typeof ready> = Effect.succeed(ready)
    registry.register(yield* room.registration(Effect.suspend(() => setup)))
    const tries = Effect.fnUntraced(function* (reason: string) {
      setup = Effect.die({ _tag: "Missing", message: reason })
      for (let i = 0; i < 2; i++) {
        expect(yield* registry.make(guest, scope)).toBeUndefined()
        const now = yield* Clock.currentTimeMillis
        expect(registry.refusal(guest, now)).toMatchObject({ _tag: "InvalidRegistrable" })
        expect(registry.refusal(guest, now + 3000)).toBeUndefined()
        yield* TestClock.setTime(registry.rests(guest))
      }
    })
    yield* tries("no address")
    yield* tries("no password")
    setup = Effect.succeed(ready)
    expect(yield* registry.make(guest, scope)).toBeDefined()
    expect(registry.refusal(guest, yield* Clock.currentTimeMillis)).toBeUndefined()
    expect(registry.rests(guest)).toBe(0)
    const failed = "The handlers of a registration cannot be made. What needs them waits. Missing: "
    expect(logs).toEqual([
      failed + "no address",
      failed + "no password",
      "The handlers of a registration are made now.",
    ])
  }).pipe(Effect.provide(Logger.layer([logger])))
})

it.effect("setup that takes long refuses only a caller that does not wait for it", () =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    const guest = { chartName: room.name, instanceId: "one" }
    registry.register(yield* room.registration(Effect.as(Effect.sleep("15 seconds"), ready)))
    const waiting = yield* Effect.forkChild(registry.make(guest, scope), { startImmediately: true })
    const refusals = Effect.map(Clock.currentTimeMillis, (now) => [
      registry.refusal(guest, now)?._tag,
      registry.refusal(guest, now, true)?._tag,
    ])
    yield* TestClock.adjust("5 seconds")
    expect(yield* refusals).toEqual([undefined, undefined])
    yield* TestClock.adjust("6 seconds")
    expect(yield* refusals).toEqual([undefined, "InvalidRegistrable"])
    yield* TestClock.adjust("5 seconds")
    expect(yield* Fiber.join(waiting)).toBeDefined()
    expect(yield* refusals).toEqual([undefined, undefined])
  }),
)

/** Lets the first setup end when the test says so. The others take no time. */
const gated = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const registry = new Registry(scope)
  const end = yield* Deferred.make<typeof ready>()
  const done = { builds: 0, closed: 0, interrupted: 0 }
  const setup = Effect.gen(function* () {
    if (++done.builds > 1) return ready
    yield* Effect.addFinalizer(() => Effect.sync(() => done.closed++))
    return yield* Effect.onInterrupt(Deferred.await(end), () => Effect.sync(() => done.interrupted++))
  })
  registry.register(yield* room.registration(setup))
  const wait = Effect.forkChild(registry.make(guest, scope), { startImmediately: true })
  return { scope, registry, end, done, wait }
})
const guest = { chartName: room.name, instanceId: "one" }

it.effect("the last one that leaves stops the setup of a machine that has ended", () =>
  Effect.gen(function* () {
    const { scope, registry, end, done, wait } = yield* gated
    const [own, other] = [yield* wait, yield* wait]
    registry.release(guest)
    yield* Fiber.interrupt(own)
    expect(done).toEqual({ builds: 1, closed: 0, interrupted: 0 })
    // A new machine with this ID does not get what the other one waits for.
    const next = yield* registry.make(guest, scope)
    expect(done).toEqual({ builds: 2, closed: 0, interrupted: 0 })
    yield* Deferred.succeed(end, ready)
    const late = yield* Fiber.join(other)
    expect(late).toBeDefined()
    expect(late).not.toBe(next)
    expect(yield* registry.make(guest, scope)).toBe(next)
    // Nobody uses the old handlers any more.
    yield* Effect.yieldNow
    expect(done).toEqual({ builds: 2, closed: 1, interrupted: 0 })
  }),
)

it.effect("setup that nobody waits for any more is interrupted, and handlers in use stay", () =>
  Effect.gen(function* () {
    const { scope, registry, done, wait } = yield* gated
    const own = yield* wait
    registry.release(guest)
    yield* Fiber.interrupt(own)
    expect(done).toEqual({ builds: 1, closed: 1, interrupted: 1 })
    const act = yield* registry.make(guest, scope)
    registry.release(guest, act)
    expect(yield* registry.make(guest, scope)).toBe(act)
    expect(done.builds).toBe(2)
  }),
)

it.effect("setup of a machine that has ended can fail late, and a new machine does not wait for that", () =>
  Effect.gen(function* () {
    const { registry, end, done, wait } = yield* gated
    const other = yield* wait
    registry.release(guest)
    yield* Deferred.die(end, new Error("no connection"))
    expect(yield* Fiber.join(other)).toBeUndefined()
    expect(registry.rests(guest)).toBe(0)
    expect(registry.refusal(guest, yield* Clock.currentTimeMillis)).toBeUndefined()
    expect(done.builds).toBe(1)
  }),
)

it.effect("setup of a machine that has ended can succeed late, and the pause of a new machine stays", () =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    const end = yield* Deferred.make<typeof ready>()
    let builds = 0
    registry.register(
      yield* room.registration(
        Effect.suspend(() =>
          ++builds === 1 ? Deferred.await(end) : Effect.die(new Error("no connection")),
        ),
      ),
    )
    const other = yield* Effect.forkChild(registry.make(guest, scope), { startImmediately: true })
    registry.release(guest)
    expect(yield* registry.make(guest, scope)).toBeUndefined()
    const pause = registry.rests(guest)
    expect(pause).toBeGreaterThan(0)
    yield* Deferred.succeed(end, ready)
    expect(yield* Fiber.join(other)).toBeDefined()
    expect(registry.rests(guest)).toBe(pause)
  }),
)

it.effect("setup that has failed can take long to close, and a new machine has no pause for that", () =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    const [closing, closed] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let builds = 0
    registry.register(
      yield* room.registration(
        Effect.gen(function* () {
          if (++builds > 1) return ready
          yield* Effect.addFinalizer(() =>
            Effect.andThen(Deferred.succeed(closing, undefined), Deferred.await(closed)),
          )
          return yield* Effect.die(new Error("no connection"))
        }),
      ),
    )
    const other = yield* Effect.forkChild(registry.make(guest, scope), { startImmediately: true })
    yield* Deferred.await(closing)
    registry.release(guest)
    yield* Deferred.succeed(closed, undefined)
    expect(yield* Fiber.join(other)).toBeUndefined()
    expect(registry.rests(guest)).toBe(0)
    expect(registry.refusal(guest, yield* Clock.currentTimeMillis)).toBeUndefined()
    expect(yield* registry.make(guest, scope)).toBeDefined()
  }),
)

it.effect("a try ends for a newer registration, also if its own came while it took the handlers", () =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    const working = yield* room.registration(Effect.succeed(ready))
    const hanging = yield* room.registration(Effect.never)
    registry.register(working)
    yield* registry.make(guest, scope)
    for (const name of ["get", "getReady"] as const) {
      const take = registry[name]
      registry[name] = (...args) => {
        if (registry.charts.open(room.name) === working) registry.register(hanging)
        return take.apply(registry, args) as never
      }
    }
    const waiting = yield* Effect.forkChild(registry.make(guest, scope), { startImmediately: true })
    expect(registry.charts.open(room.name)).toBe(hanging)
    registry.register(yield* room.registration(Effect.succeed(ready)))
    yield* TestClock.adjust("1 second")
    expect(waiting.pollUnsafe()).toMatchObject({ _tag: "Success" })
    expect(yield* registry.make(guest, scope)).toBeDefined()
  }),
)

it.effect("the failures of machines that nobody asks for any more are forgotten", () =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    registry.register(yield* room.registration(Effect.die(new Error("no connection"))))
    const guests = Array.from({ length: 50 }, (_, i) => ({ chartName: room.name, instanceId: "" + i }))
    const [first, last] = [guests[0]!, guests[49]!]
    for (const who of guests) yield* registry.make(who, scope)
    const known = () => guests.filter((who) => registry.rests(who) > 0).length
    expect(known()).toBe(50)
    yield* TestClock.adjust("4 minutes")
    yield* registry.make(first, scope)
    expect(known()).toBe(50)
    // Only the first one has failed again since.
    yield* TestClock.adjust("2 minutes")
    yield* registry.make(last, scope)
    expect(known()).toBe(2)
    registry.release(first)
    registry.release(last)
    expect(known()).toBe(0)
  }).pipe(Effect.provide(Logger.layer([]))),
)
