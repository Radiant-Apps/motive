import { expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Result, Schema, Schedule } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Resource,
  Retry,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { Delivery, Kernel, Snapshot, compile } from "@radiantops/motive/driver"
import { replay } from "../src/ActivityHost.js"
import * as Publication from "../src/Publication.js"
import { waitFor } from "./contract.js"

const Box = Resource.make("Box", { key: Schema.NonEmptyString, resource: Schema.String })
const Notice = Schema.TaggedStruct("Notice", {})
const Make = Activity.make("Make", {
  success: Schema.Struct({ created: Schema.Array(Box.Output) }),
  error: Schema.Struct({ failed: Box.Output }),
  emits: [Notice],
})
const Again = Retry.make("Again")
const Recorded = Schema.Cause(Schema.Unknown, Schema.Defect())
const Seen = Schema.Union([
  Recorded,
  Schema.Struct({ created: Schema.Array(Schema.String) }),
  Schema.Struct({
    defect: Schema.Unknown,
    incident: Schema.Struct({ incidentId: Schema.String, origin: Schema.String, cause: Recorded }),
  }),
])
const rules = Rules.of<typeof Model>()
class Model extends State.Atomic<Model>()("Model", { result: Schema.optionalKey(Seen) }) {
  static rules = rules(this, ({ invoke, provide, on }) => [
    provide(Box),
    invoke(Make).retry(Again),
    on(Make.Done).update(Model, ({ event }) => ({ result: event.value })),
    on(Make.Error).update(Model, ({ event }) => ({ result: event.cause })),
    on(Make.Defect).update(Model, ({ event }) => ({
      result: { incident: event.incident, defect: event.defect },
    })),
  ])
}
const chart = Statechart.make(Model)
const p = compile(chart)
const base = Kernel.boot(p).snapshot
const member = base.activities[0]!
const first = { ref: member.ref, attempt: 1, epoch: 1, delivery: 1 }
const begin = { ...member, _tag: "Progress" as const, packet: { ...first, _tag: "Begin" as const } }
const running = Kernel.step(p, base, begin).snapshot
const m = running.activities[0]!
const finish = Delivery.finish(m.delivery!)
const exit = Exit.succeed({ created: ["same", "same"] })
const outputs = Publication.manifest(p.mounts[m.mount]!, m, exit, {})
const publish = { ...m, _tag: "Publish" as const, exit, finish, outputs }
const bare = { ...m, _tag: "Outcome" as const, exit: Exit.succeed({ created: [] }) }
const journal = {
  policy: "Again",
  version: "1",
  firstFailure: { failed: "key" },
  evaluations: [{ at: 5, error: { failed: "key" } }],
  deadline: 10,
}
const emit = { ...m, _tag: "ActivityEmit" as const, address: "Notice", event: Notice.make({}) }
const retry = { ...m, _tag: "WaitRetry" as const, journal }
function inject(snapshot: Snapshot.Frame, packet: object, epoch = 1): Kernel.Decision {
  return Reflect.apply(Kernel.step, Kernel, [p, snapshot, packet, { ownerEpoch: epoch }])
}
it("only a begun owner can advance a handler prefix, emit, publish, wait or finish", () => {
  const second = { ...first, epoch: 2, delivery: 2 }
  const replaced = inject(running, { ...begin, packet: { ...second, _tag: "Begin" } }, 2).snapshot
  const emission = { ...emit, packet: { ...first, _tag: "Emit", through: 0, n: 1 } }
  for (const bad of [bare, publish, retry, emit, emission, { ...bare, finish }, { ...retry, finish }]) {
    for (const [s, epoch] of [
      [base, 1],
      [base, 2],
      [replaced, 2],
    ] as const) {
      const d = inject(s, bad, epoch)
      expect(d.committed).toBe(false)
      expect(d.snapshot).toBe(s)
    }
  }
  for (const bad of [
    bare,
    retry,
    emit,
    { ...publish, finish: undefined },
    { ...begin, packet: finish },
    { ...begin, packet: { ...first, _tag: "Retry" } },
    { ...bare, _tag: "ChildOutcome" },
    { ...retry, _tag: "ChildRetry" },
  ])
    expect(inject(running, bad).committed).toBe(false)
  const notified = inject(running, emission)
  expect(notified.plan).toMatchObject([
    {
      _tag: "Emit",
      address: "Notice",
      origin: {
        phase: "activity",
        ancestry: running.ancestry,
        microstep: 0,
        address: { statePath: "", occurrence: "Make" },
        subject: first,
        ordinal: 1,
      },
    },
  ])
  const repeated = inject(notified.snapshot, emission)
  expect(repeated.outcome).toBe("Duplicate")
  expect(repeated.committed).toBe(false)
  expect(repeated.snapshot).toBe(notified.snapshot)
  expect(repeated.plan).toEqual([])
  const wrong = { ...emission, packet: { ...emission.packet, through: 1 } }
  for (const bad of [wrong, { ...retry, finish }, publish, { ...bare, finish }]) {
    expect(inject(notified.snapshot, bad).outcome).toBe("Gap")
  }
  const next = { ...finish, through: 1 }
  expect(inject(notified.snapshot, { ...bare, finish: next }).snapshot.activities).toHaveLength(0)
  expect(inject(notified.snapshot, { ...retry, finish: next }).snapshot.activities[0]).toMatchObject({
    status: "Retrying",
    deadline: 10,
    retryJournal: journal,
  })
})
it("admits exactly the declared output set and requires each acknowledgement even for equal keys", () => {
  const [a, b] = outputs
  for (const rows of [
    [],
    [a],
    [a, a],
    [a, b, b],
    [a, { ...b, path: ["different"] }],
    [a, { ...b, key: "wrong" }],
    [a, { ...b, keyId: "wrong" }],
    [a, { ...b, provider: "elsewhere" }],
  ]) {
    expect(() => inject(running, { ...publish, outputs: rows })).toThrow("BoundOutputAuthorityConflict")
  }
  expect(() => inject(running, { ...bare, finish, exit })).toThrow("PublicationRequired")
  expect(() => inject(running, { ...publish, exit: Exit.succeed({ created: [1, 2] }) })).toThrow(
    "InvalidWorkOutcome",
  )
  expect(() => inject(running, { ...publish, exit: bare.exit, outputs: [] })).toThrow(
    "BoundOutputAuthorityConflict",
  )
  const empty = inject(running, { ...bare, finish })
  expect(empty.snapshot.activities).toHaveLength(0)
  expect(empty.plan.some((i) => i._tag === "Settle")).toBe(false)
  const head = inject(running, { ...publish, outputs: [b, a] }).snapshot
  const done = { ...m, _tag: "Published" }
  for (const wrong of [undefined, { ...a, keyId: "wrong" }, { ...a, path: ["elsewhere"] }])
    expect(inject(head, { ...done, confirmation: wrong }).committed).toBe(false)
  const partial = inject(head, { ...done, confirmation: b }).snapshot
  expect(partial.activities[0]?.status).toBe("Publishing")
  expect(inject(partial, { ...done, confirmation: b }).outcome).toBe("Duplicate")
  const next = inject(partial, { ...done, confirmation: a }).snapshot
  expect(next.states[0]).toMatchObject({ result: { created: ["same", "same"] } })
  expect(next.activities).toHaveLength(0)
})
it("restores an unbegun virtual delivery through Begin and handles genuinely empty outputs", () => {
  const simulator = Effect.runSync(Simulator.fromSnapshot(chart, base))
  const next = Result.getOrThrow(simulator.resolve(Make, { created: [] }))
  expect(next.trace.map((x) => x.op)).toEqual(["Begin", "resolve"])
  expect(next.snapshot.activities).toHaveLength(0)
})
it("forks between confirmations of equal keys and resumes only the remaining path", () => {
  const ok = Result.getOrThrow
  const options = { publication: "manual" } as const
  const open = Effect.runSync(Simulator.make(chart, options))
  const success = { created: ["same", "same"] }
  const sent = ok(open.resolve(Make, success))
  expect(sent.snapshot.activities[0]?.status).toBe("Publishing")
  expect(sent.pendingPublications).toHaveLength(2)
  const a = sent.pendingPublications[0]!
  const b = sent.pendingPublications[1]!
  expect(a.keyId).toBe(b.keyId)
  expect(a.path).not.toEqual(b.path)
  for (const bad of [
    { ...b, keyId: "wrong" },
    { ...b, attempt: 2 },
    { ...b, provider: "other" },
    { ...b, path: [] },
  ]) {
    const refused = ok(sent.confirmPublication(bad))
    expect(refused.snapshot).toBe(sent.snapshot)
    expect(refused.pendingPublications).toEqual([a, b])
    expect(refused.trace.at(-1)?.outcome).toBe("Stale")
  }
  const partial = ok(sent.confirmPublication(b))
  expect(partial.pendingPublications).toEqual([a])
  expect(partial.snapshot.activities[0]?.status).toBe("Publishing")
  expect(ok(partial.confirmPublication(b)).snapshot).toBe(partial.snapshot)
  const clone = Effect.runSync(Simulator.fromSnapshot(chart, partial.snapshot, options))
  for (const branch of [partial, clone, ok(partial.crash())]) {
    expect(branch.pendingPublications).toEqual([a])
    const done = ok(branch.confirmPublication(a))
    expect(done.snapshot.states[0]).toMatchObject({ result: success })
    expect(done.snapshot.activities).toHaveLength(0)
    expect(done.pendingPublications).toEqual([])
    expect(done.trace.at(-1)).toMatchObject({ op: "Published", publication: a, outcome: "Step" })
  }
  expect(sent.pendingPublications).toEqual([a, b])
  const stopped = ok(ok(sent.interrupt()).crash())
  const settled = ok(ok(stopped.confirmPublication(a)).confirmPublication(b))
  expect(settled.pendingPublications).toEqual([])
  expect(settled.snapshot).toBe(stopped.snapshot)
  const automatic = ok(Effect.runSync(Simulator.make(chart)).resolve(Make, success))
  expect(automatic.snapshot.states[0]).toMatchObject({ result: success })
  expect(automatic.pendingPublications).toEqual([])
})
it("redelivers a running Activity after owner loss but never restarts a committed error", () => {
  const ok = Result.getOrThrow
  const open = Effect.runSync(Simulator.make(chart, { publication: "manual" }))
  const reason = Cause.fail({ failed: "receipt" })
  const sent = ok(ok(open.crash()).reject(Make, reason))
  expect(sent.trace.map((x) => x.op)).toEqual(["make", "crash", "Begin", "reject"])
  expect(sent.snapshot.activities[0]?.delivery).toMatchObject({ epoch: 2, delivery: 2 })
  const reply = sent.pendingPublications[0]!
  expect(reply.path).toEqual(["cause", 0, "failed"])
  const done = ok(ok(sent.crash()).confirmPublication(reply))
  expect(done.trace.slice(-2).map((x) => x.op)).toEqual(["crash", "Published"])
  expect(done.snapshot.states[0]).toMatchObject({ result: reason })
  expect(done.pendingPublications).toHaveLength(0)
})
const failure = (material: string) => Cause.makeFailReason({ failed: material })
const mixed = Cause.fromReasons([failure("material-A"), Cause.makeDieReason({ value: "material-B" })])
const multiple = Cause.fromReasons([
  failure("material-A"),
  Cause.makeInterruptReason(7),
  failure("material-B"),
  failure("material-A"),
])
function exercise(cause: typeof mixed, retry: boolean) {
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const prepared: unknown[] = [],
      settled: unknown[] = [],
      policies: unknown[] = []
    let runs = 0
    const provider = Box.toLayer({
      prepare: ({ material, path }) =>
        Effect.sync(() => {
          prepared.push([material, path])
          return "key-" + prepared.length
        }),
      abandon: () => Effect.die("unexpected abandon"),
      settle: ({ key, path }) =>
        Effect.sync(() => {
          settled.push([key, path])
        }),
    })
    yield* chart
      .register({
        activities: {
          Make: () =>
            Effect.suspend(() =>
              ++runs === 1 ? Effect.failCause(cause) : Effect.succeed({ created: [] }),
            ),
        },
        retries: {
          Again: ({ error }) => {
            policies.push(error)
            return retry ? Schedule.spaced(20) : { times: 0 }
          },
        },
      })
      .pipe(Effect.provide(provider))
    yield* engine.start(chart.name, "test")
    const waiting = retry
      ? yield* waitFor(engine, chart.name, "test", (s) => s.activities[0]?.status === "Retrying")
      : undefined
    if (retry) yield* TestClock.adjust(20)
    const done = yield* waitFor(engine, chart.name, "test", (s) => s.activities.length === 0)
    const timeline = yield* engine.timeline(chart.name, "test")
    return { prepared, settled, policies, runs, done, waiting, timeline }
  })
}
it.effect("projects each Fail independently, retaining repetition and the original reason offsets", () =>
  Effect.gen(function* () {
    const x = yield* exercise(multiple, false)
    expect(x.prepared).toEqual([
      ["material-A", ["cause", 0, "failed"]],
      ["material-B", ["cause", 2, "failed"]],
      ["material-A", ["cause", 3, "failed"]],
    ])
    expect(x.settled).toEqual([
      ["key-1", ["cause", 0, "failed"]],
      ["key-2", ["cause", 2, "failed"]],
      ["key-3", ["cause", 3, "failed"]],
    ])
    expect(x.done.states[0]).toMatchObject({
      result: Cause.fromReasons([
        failure("key-1"),
        Cause.makeInterruptReason(7),
        failure("key-2"),
        failure("key-3"),
      ]),
    })
    expect(JSON.stringify(x.timeline)).not.toContain("material-")
  }).pipe(Effect.provide(Engine.layerMemory)),
)
it.effect("mixed defects neither prepare nor disclose live failure material", () =>
  Effect.gen(function* () {
    const x = yield* exercise(mixed, false)
    expect(x.runs).toBe(1)
    expect(x.policies).toEqual([])
    expect(x.prepared).toEqual([])
    expect(x.done.states[0]).toMatchObject({ result: { incident: { origin: "Activity" } } })
    expect(JSON.stringify([x.done.states, x.timeline])).not.toContain("material-")
  }).pipe(Effect.provide(Engine.layerMemory)),
)
it.effect("publishes the durable failure before the retry and records the committed schedule inputs", () =>
  Effect.gen(function* () {
    const x = yield* exercise(Cause.fail({ failed: "material-A" }), true)
    expect(x.policies).toEqual([{ failed: "key-1" }])
    expect(x.runs).toBe(2)
    expect(x.waiting?.activities[0]).toMatchObject({
      deadline: 20,
      retryJournal: {
        policy: "Again",
        version: "1",
        firstFailure: { failed: "key-1" },
        evaluations: [{ at: 0, error: { failed: "key-1" } }],
        deadline: 20,
      },
    })
    expect(x.settled).toEqual([["key-1", ["cause", 0, "failed"]]])
    expect(x.done.states[0]).toMatchObject({ result: { created: [] } })
    expect(JSON.stringify(x.timeline)).not.toContain("material-")
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("rebuilds retry state from the complete journal without moving the committed deadline", () =>
  Effect.gen(function* () {
    const data = JSON.parse(
      JSON.stringify({
        ...journal,
        evaluations: [...journal.evaluations, { at: 10, error: { failed: "later" } }],
        deadline: 15,
      }),
    )
    const context = Context.make(Context.Service<object, number>("test/Delay"), 200)
    const seen: unknown[] = []
    const step = yield* replay(
      {
        times: 3,
        while: (error: unknown) => {
          seen.push(error)
          return true
        },
        schedule: Schedule.spaced(200),
      },
      context,
      data,
    )
    expect(seen).toEqual([{ failed: "key" }, { failed: "later" }])
    expect(data.deadline).toBe(15)
    expect(yield* step(15, "third")).toBe(200)
    expect(yield* step(215, "fourth")).toBeUndefined()
    const divergent = yield* Effect.exit(replay({ times: 1 }, context, data))
    expect(Exit.isFailure(divergent)).toBe(true)
  }),
)

function restorePublication(frame: Snapshot.Frame, patch: Partial<Snapshot.Member>) {
  const entry = frame.activities[0]!
  const copy = new Snapshot.Frame(p, frame.instanceId, frame.seq, frame.active, frame.data, {
    ...frame.facets,
    work: { [entry.mount]: { token: entry.ref, rows: { [Snapshot.slot()]: { ...entry, ...patch } } } },
  })
  return Effect.runSync(Simulator.fromSnapshot(chart, copy))
}
it("binds the publication retry to the first Fail at admission, restore and confirmation", () => {
  const failed = Exit.failCause(
    Cause.fromReasons([Cause.makeInterruptReason(7), failure("key"), failure("other")]),
  )
  const rows = Publication.manifest(p.mounts[m.mount]!, m, failed, {})
  const issue = (witness: typeof journal) =>
    inject(running, { ...publish, exit: failed, outputs: rows, journal: witness })
  const wrong = {
    ...journal,
    firstFailure: { failed: "other" },
    evaluations: [{ at: 5, error: { failed: "other" } }],
  }
  expect(() => issue(wrong)).toThrow("InvalidRetryJournal")
  expect(() => inject(running, { ...publish, journal })).toThrow("InvalidRetryJournal")
  const good = issue(journal).snapshot
  expect(() => restorePublication(good, { publicationRetry: wrong })).toThrow("InvalidRetryJournal")
  let restored: Snapshot.Frame = restorePublication(good, {}).snapshot
  expect(restored.activities[0]?.status).toBe("Publishing")
  for (const confirmation of rows)
    restored = inject(restored, { ...m, _tag: "Published", confirmation }).snapshot
  expect(restored.activities[0]).toMatchObject({ status: "Retrying", retryJournal: journal })
})
it("checks only the new evaluation against the current publication and preserves earlier attempts", () => {
  const waiting = inject(running, { ...retry, finish }).snapshot
  const next = inject(waiting, { ...m, _tag: "Retry" }).snapshot
  const active = inject(next, { ...begin, attempt: 2, packet: { ...begin.packet, attempt: 2 } }).snapshot
  const entry = active.activities[0]!
  const failed = Exit.fail({ failed: "next" })
  const issue = (witness: typeof journal) =>
    inject(active, {
      ...entry,
      _tag: "Publish",
      exit: failed,
      finish: Delivery.finish(entry.delivery!),
      outputs: Publication.manifest(p.mounts[entry.mount]!, entry, failed, {}),
      journal: witness,
    })
  const last = { at: 11, error: { failed: "next" } }
  const good = { ...journal, evaluations: [...journal.evaluations, last], deadline: 15 }
  const frame = issue(good).snapshot
  expect(restorePublication(frame, {}).snapshot.activities[0]?.publicationRetry).toEqual(good)
  for (const wrong of [
    { ...good, evaluations: [...journal.evaluations, { ...last, error: journal.firstFailure }] },
    { ...good, evaluations: [{ ...journal.evaluations[0]!, at: 4 }, last] },
  ]) {
    expect(() => issue(wrong)).toThrow("InvalidRetryJournal")
    expect(() => restorePublication(frame, { publicationRetry: wrong })).toThrow("InvalidRetryJournal")
  }
})
it("checks each publication, confirmation and binding when restoring a captured publication", () => {
  const frame = inject(running, publish).snapshot
  const resume = (patch: Partial<Snapshot.Member>) => restorePublication(frame, patch)
  expect(resume({}).snapshot.activities[0]?.publications).toEqual(outputs)
  expect(() => resume({ bindings: {} })).toThrow("BoundOutputAuthorityConflict")
  expect(() => resume({ publications: [] })).toThrow("BoundOutputAuthorityConflict")
  expect(() => resume({ publications: [outputs[0]!, outputs[0]!] })).toThrow("BoundOutputAuthorityConflict")
  expect(() => resume({ confirmed: ["wrong"] })).toThrow("InvalidPublicationConfirmation")
  expect(() => resume({ exit: Exit.succeed({ created: ["changed", "same"] }) })).toThrow(
    "BoundOutputAuthorityConflict",
  )
  expect(() => resume({ exit: Exit.succeed({ created: [2] }) })).toThrow("InvalidWorkOutcome")
})
