import { expect, it } from "vitest"
import { Cause, DateTime, Effect, Option, Result, Schema } from "effect"
import {
  Activity,
  Namespace,
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
  type Violation,
} from "@radiantops/motive"
import { compile, Kernel, Snapshot } from "@radiantops/motive/driver"
import * as Ticket from "../fixtures/Ticket.js"
import * as Desk from "../fixtures/Desk.js"
import * as Send from "../fixtures/Send.js"
import * as Account from "../fixtures/AccountRouter.js"
import { alone, borrows, regular, Rest, write } from "./early-cancel.js"
const ok = Result.getOrThrow

it("Ticket branches from every snapshot without changing its source", () => {
  const open = Effect.runSync(Simulator.make(Ticket.TicketChart, { input: { ticketId: "42" } }))
  const assigned = ok(open.send(Ticket.Assign.make({ assignee: "Sam" })))
  const paused = ok(assigned.send(Ticket.Pause.make({ reason: "Reading" })))
  const restored = ok(paused.send(Ticket.Resume.make({})))
  expect(Selection.option(Ticket.banner, paused.snapshot)).toEqual(Option.none())
  expect(Selection.option(Ticket.banner, restored.snapshot)).toEqual(Option.some({ id: "42", who: "Sam" }))
  const clone = Effect.runSync(Simulator.fromSnapshot(Ticket.TicketChart, assigned.snapshot))
  expect(clone.trace).toEqual([])
  expect(ok(clone.send(Ticket.Resolve.make({ summary: "fixed" }))).snapshot.value).toEqual({
    assignee: "Sam",
    summary: "fixed",
  })
  expect(ok(assigned.interrupt()).snapshot._tag).toBe("Interrupted")
  expect(assigned.snapshot._tag).toBe("Running")
  expect(ok(open.send(Ticket.Resume.make({}))).snapshot).toBe(open.snapshot)
})
it("Desk keeps the same approval value under independent addresses", () => {
  const open = Effect.runSync(Simulator.make(Desk.desk))
  const command = Desk.Legal.events.Approve.schema.make({})
  const legal = ok(open.send(Namespace.prepare(Desk.Legal.events.Approve, command)))
  expect(Selection.option(Desk.legalWaiting, legal.snapshot)).toEqual(Option.none())
  expect(ok(legal.send(Namespace.prepare(Desk.Editorial.events.Approve, command))).snapshot._tag).toBe(
    "Done",
  )
  expect(Result.isFailure(open.send(command))).toBe(true)
})
it("AccountRouter runs its generated Unresolved case through Settings and Profile", () => {
  const account = Effect.runSync(
    Simulator.make(Account.account, { input: { accountId: "one", limit: 10 } }),
  )
  expect(Option.getOrThrow(Selection.option(Account.route, account.snapshot))._tag).toBe("Unresolved")
  const settings = ok(account.send(Account.SettingsPath.make({ tab: "privacy" })))
  expect(Option.getOrThrow(Selection.option(Account.route, settings.snapshot))._tag).toBe("Settings")
  const done = ok(settings.resolve(Account.Navigation.commit, undefined))
  expect(done.trace.at(-1)?.step?.plan.some((intent) => intent._tag === "Emit")).toBe(true)
  const profile = ok(done.send(Account.ProfilePath.make({})))
  expect(Option.getOrThrow(Selection.option(Account.route, profile.snapshot))._tag).toBe("Profile")
})
const timers = { Deadline: ({ input }: { input: { milliseconds: number } }) => input.milliseconds }
it("Send starts B in the commit authorizing erasure of A and retains both on preparation failure", () => {
  const open = Effect.runSync(
    Simulator.make(Send.SendChart, {
      input: { thread: "t", head: 0 },
      timers,
      keyIdentity: (_resource, key) => JSON.stringify(String(key)),
    }),
  )
  const a = ok(open.send(Send.Submit.make(Send.staged({ editId: "A", submission: "t/a" }, "a"))))
  const b = ok(a.send(Send.Submit.make(Send.staged({ editId: "B", submission: "t/b" }, "b"))))
  const success = ok(b.resolve(Send.Write, { head: 7 }))
  const plan = success.trace.at(-1)!.step!.plan
  expect(plan).toContainEqual(
    expect.objectContaining({
      _tag: "Start",
      member: expect.objectContaining({ input: expect.objectContaining({ editId: "B", base: 7 }) }),
    }),
  )
  expect(plan).toContainEqual(
    expect.objectContaining({
      _tag: "Settle",
      operation: expect.objectContaining({ _tag: "Acknowledge", key: "t/a" }),
    }),
  )
  const conflict = Cause.fail({ _tag: "Conflict" as const, at: 7 })
  const failure = ok(b.reject(Send.Write, conflict))
  expect(
    Option.getOrThrow(Selection.option(Send.failure, failure.snapshot)).queue.map((e) => e.editId),
  ).toEqual(["A", "B"])
  expect(failure.trace.at(-1)!.step!.plan.some((i) => i._tag === "Settle")).toBe(false)
  expect(ok(b.advance("30 seconds")).snapshot.configuration).toContain("Blocked")
  const earlier = ok(a.advance(15000))
  const branch = Effect.runSync(
    Simulator.fromSnapshot(Send.SendChart, earlier.snapshot, {
      timers,
      startAt: DateTime.makeUnsafe(15000),
    }),
  )
  expect(ok(earlier.advance(15000)).snapshot.configuration).toContain("Blocked")
  expect(ok(branch.advance(15000)).snapshot.configuration).toContain("Sending")
  expect(ok(branch.fireTimer(Send.Deadline)).snapshot.configuration).toContain("Blocked")
})
it("forks Send at publication without postponing the deadline or acknowledging a replacement", () => {
  const open = Effect.runSync(
    Simulator.make(Send.SendChart, {
      input: { thread: "t", head: 0 },
      timers,
      publication: "manual",
      keyIdentity: (_resource, key) => JSON.stringify(String(key)),
    }),
  )
  const a = ok(open.send(Send.Submit.make(Send.staged({ editId: "A", submission: "t/a" }, "a"))))
  const waiting = ok(ok(a.advance(15000)).resolve(Send.Write, { head: 7 }))
  const request = waiting.pendingPublications[0]!
  expect(request).toMatchObject({ key: 7, path: ["head"] })
  expect(waiting.snapshot.activities[0]?.status).toBe("Publishing")
  const committed = waiting.trace.at(-1)!.step!.plan
  expect(committed).toContainEqual(
    expect.objectContaining({ _tag: "Settle", operation: expect.objectContaining({ _tag: "Publish" }) }),
  )
  expect(committed.some((i) => i._tag === "Settle" && i.operation._tag === "Acknowledge")).toBe(false)
  const recovered = ok(waiting.crash())
  expect(recovered.snapshot).toBe(waiting.snapshot)
  expect(recovered.now).toEqual(waiting.now)
  expect(recovered.trace.at(-1)).toMatchObject({ op: "crash", outcome: "Noop" })
  for (const branch of [waiting, recovered]) {
    const done = ok(branch.confirmPublication(request))
    expect(done.snapshot.configuration).toContain("Ready")
    expect(done.snapshot.seq).toBe(waiting.snapshot.seq + 1)
    expect(done.trace.at(-1)!.step!.plan).toContainEqual(
      expect.objectContaining({
        _tag: "Settle",
        operation: expect.objectContaining({ _tag: "Acknowledge", key: "t/a" }),
      }),
    )
  }
  const timeout = ok(recovered.advance(15000))
  expect(timeout.snapshot.configuration).toContain("Blocked")
  const retry = ok(timeout.send(Send.RetryNow.make({})))
  const replacement = ok(retry.resolve(Send.Write, { head: 7 }))
  expect(replacement.pendingPublications).toHaveLength(2)
  const late = ok(replacement.confirmPublication(request))
  expect(late.snapshot).toBe(replacement.snapshot)
  expect(late.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "Superseded" })
  expect(late.pendingPublications).toHaveLength(1)
  expect(late.pendingPublications[0]!.ref).not.toBe(request.ref)
  expect(ok(late.confirmPublication(late.pendingPublications[0]!)).snapshot.configuration).toContain(
    "Ready",
  )
})
it("advances timers armed by completions, leaves a Noop and bounds a zero-delay cascade", () => {
  const D = Timer.relative("D")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root") {
    static rules = rules(this, ({ arm, on }) => [arm(D), on(D.Done).restart(D)])
  }
  const chart = Statechart.make(Root)
  const s = Effect.runSync(Simulator.make(chart, { timers: { D: 100 } }))
  const next = ok(s.advanceTo(DateTime.makeUnsafe(310)))
  expect(next.snapshot.seq).toBe(4)
  expect(next.snapshot.timers[0]?.deadline).toBe(400)
  expect(ok(next.advance(1)).trace.at(-1)?.outcome).toBe("Noop")
  expect(ok(next.fireTimer(D, { ref: s.snapshot.timers[0]!.ref })).trace.at(-1)).toMatchObject({
    outcome: "Stale",
    reason: "Superseded",
  })
  const loop = Effect.runSync(Simulator.make(chart, { timers: { D: 0 } }))
  expect(() => ok(loop.advance(0))).toThrow("CascadeLimitExceeded")
  expect(loop.snapshot.seq).toBe(1)
})
it("resolves and rejects single and keyed children without launching work", () => {
  const Child = Statechart.contract({ name: "Kid", output: Schema.Int, error: Schema.String })
  const Jobs = Child.batch("Jobs")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Working, End])
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(Child),
      spawn(Jobs, () => ["x", "y"]),
      on(Child.Done),
      on(Child.Error),
      on(Jobs.Done, End),
    ])
  }
  class End extends State.Done<End>()("End") {}
  const chart = Statechart.make(Root)
  const start = Effect.runSync(Simulator.make(chart))
  const resolved = ok(start.resolveChild(Child, 1))
  expect(resolved.snapshot.children[0]?.status).toBe("Settled")
  const rejected = ok(start.rejectChild(Child, Cause.fail("bad")))
  const next = ok(rejected.rejectChild(Jobs, "y", Cause.fail("bad")))
  expect(ok(next.resolveChild(Jobs, "x", 3)).snapshot._tag).toBe("Done")
})
it("retains the interrupted owner's data while dropping child family presence", () => {
  const Kid = Statechart.contract({ name: "Kid", output: Schema.Never, error: Schema.Never })
  const Kids = Kid.each("Kids")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root") {
    static rules = rules(this, ({ spawn }) => [spawn(Kids, () => ["a"])])
  }
  const chart = Statechart.make(Root)
  const s = Effect.runSync(Simulator.make(chart))
  expect(
    Object.keys(Option.getOrThrow(Selection.option(chart.select(Query.each(Kids)), s.snapshot))),
  ).toEqual(["a"])
  const interrupted = ok(s.interrupt())
  expect(() => Selection.option(chart.select(Query.each(Kids)), interrupted.snapshot)).toThrow(
    "StrictEachReadRequiresMountedSite",
  )
  expect(Selection.option(chart.select(Query.option(Kids)), interrupted.snapshot)).toEqual(
    Option.some(Option.none()),
  )
  expect(ok(interrupted.interrupt()).trace.at(-1)?.outcome).toBe("AlreadyTerminal")
})
it("answers as the engine does for a machine that ended before it was given its Resources", () =>
  Effect.gen(function* () {
    yield* regular.register(write, borrows)
    const engine = yield* StatechartEngine.StatechartEngine
    const saved = yield* engine.interrupt(regular.name, "one")
    expect(yield* engine.interrupt(regular.name, "one")).toBe(saved)
    expect(yield* Effect.flip(engine.send(regular.name, "one", Rest.make({})))).toMatchObject({
      _tag: "InstanceEnded",
      status: "interrupted",
    })
    const sim = yield* Simulator.fromSnapshot(regular, saved)
    const rested = ok(sim.send(Rest.make({})))
    const again = ok(rested.interrupt())
    expect(again.snapshot).toBe(sim.snapshot)
    expect(again.trace).toMatchObject([
      { op: "send", outcome: "AlreadyTerminal", event: { _tag: "Rest" } },
      { op: "interrupt", outcome: "AlreadyTerminal" },
    ])
    expect(ok(again.advance(1000)).trace.at(-1)?.outcome).toBe("Noop")
  }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.runPromise))
it("answers anything but an expiry in the same way once a machine has ended", () => {
  const started = ok(Effect.runSync(Simulator.make(alone)).interrupt()).snapshot
  expect(Object.keys(started.facets.providers)).toHaveLength(1)
  const never = new Snapshot.Frame(compile(regular), "one", 1, [], {}, Snapshot.empty, "Interrupted")
  const stimuli = [
    { _tag: "Event", event: Rest.make({}) },
    { _tag: "Interrupt" },
    { _tag: "Cancel" },
    { _tag: "Escalate", cause: Cause.die("late") },
  ] as const
  for (const frame of [started, never])
    for (const stimulus of stimuli) {
      const decision = Kernel.step(frame.program, frame, stimulus, { trace: true, now: 5 })
      const seq = frame.seq + 1
      expect(decision).toEqual({
        outcome: "AlreadyTerminal",
        committed: false,
        snapshot: frame,
        meta: { instanceId: frame.instanceId, seq, receivedAt: 5, messageId: "step-" + seq },
        book: frame.facets.providers,
        plan: [],
        family: [],
        trace: [],
        microsteps: 0,
      })
      expect(decision.snapshot).toBe(frame)
      expect(decision.book).toBe(frame.facets.providers)
      const { meta, plan, family, trace } = decision
      for (const value of [decision, meta, plan, family, trace]) expect(Object.isFrozen(value)).toBe(true)
    }
})
it("reports what a rule throws, also when that cannot be read", () => {
  const Go = Schema.TaggedStruct("Go", {})
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  for (const thrown of [new Error("plain"), Object.create(null), proxy]) {
    const rules = Rules.of<typeof Root>()
    class Root extends State.Atomic<Root>()("Root") {
      static rules = rules(this, ({ on }) => [
        on(Go).when((): boolean => {
          throw thrown
        }),
      ])
    }
    const start = Effect.runSync(Simulator.make(Statechart.make(Root, { accepts: [Go] })))
    const { _tag, context } = Result.getOrThrow(Result.flip(start.send(Go.make({})))) as Violation
    expect(_tag).toBe("SimulatorDefect")
    expect(thrown === proxy || context === thrown).toBe(true)
  }
})
it("refuses ambiguous activity injections before decoding the answer", () => {
  const A = Activity.make("A", { success: Schema.Finite.check(Schema.isGreaterThan(0)) })
  const items = A.each("items")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root") {
    static rules = rules(this, ({ invoke }) => [invoke(items, () => ["x", "y"])])
  }
  const start = Effect.runSync(Simulator.make(Statechart.make(Root)))
  expect(() => ok(start.resolve(items, 1))).toThrow("AmbiguousInjection")
  expect(Result.isFailure(start.resolve(items, -1, { key: "x" }))).toBe(true)
  expect(ok(start.resolve(items, -1, { key: "missing" })).trace.at(-1)?.outcome).toBe("Stale")
})
