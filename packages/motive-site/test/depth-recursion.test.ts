import { issues, Query, Rules, State, Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { Effect, Exit, Option, Schema } from "effect"
import { expect, it } from "vitest"
import {
  actions,
  type Mode,
  type RootKind,
  batch,
  BatchChildren,
  charts,
  each,
  EachChildren,
  guarded,
  inspect,
  isRecursiveDepthExceeded,
  pendingStart,
  start,
  step,
  WorkNodeBatch,
  wrapper,
  wrappers,
} from "../src/demos/depthRecursion/engine.js"

function refusal(frame: Frame, mode: "each" | "batch") {
  const refused = frame.children[0]!
  const defect = { _tag: "RecursiveDepthExceeded", chart: charts[mode].name, maximumDepth: 3, depth: 4 }
  expect(isRecursiveDepthExceeded(refused.refusal)).toBe(true)
  expect(Object.isFrozen(refused.refusal)).toBe(true)
  expect(refused).toMatchObject({
    key: "depth-4",
    ref: expect.any(String),
    revision: 1,
    microstep: expect.any(Number),
    ordinal: expect.any(Number),
    attempt: 1,
    status: "Settled",
    refusal: defect,
    exit: Exit.die(defect),
  })
  const result = inspect(frame, mode)
  expect(result.refusal).toEqual({
    key: "depth-4",
    ref: refused.ref,
    eventHasRef: false,
    defect,
    incident: {
      incidentId: expect.stringMatching(/^incident-/u),
      origin: "Child",
      stimulus: "MemberDefect",
    },
  })
  expect(result.row).toEqual({ ref: refused.ref, exit: Option.some(Exit.die(defect)) })
  expect(result.aggregateDelivered).toBeUndefined()
  expect(result.signals).toEqual(mode === "each" ? ["MemberDefect", "MemberAdded"] : undefined)
  return refused
}

function descend(mode: Mode, rootKind: RootKind) {
  expect(issues(charts[mode])).toEqual([])
  expect(issues(wrappers[mode])).toEqual([])
  let session = start(mode, rootKind)
  const offset = rootKind === "wrapper" ? 1 : 0
  const root = session.chain[0]!.snapshot
  for (let i = 0; i <= 3 + offset; i++) {
    const run = session.chain[i]!
    const frame = run.snapshot
    const read = inspect(frame, mode)
    expect(read.instanceId).toBe(frame.instanceId)
    expect(read.rootInstanceId).toBe(root.instanceId)
    expect(read.ancestryDepth).toBe(i)
    expect(read.ancestry).toEqual(
      session.chain.slice(0, i + 1).map(({ snapshot }) => ({
        chartName: snapshot.chartName,
        instanceId: snapshot.instanceId,
      })),
    )
    expect(read.strict).toBe(i < offset ? "ContractDepthRequiresRecursiveGroup" : i - offset)
    expect(read.optional).toEqual(i < offset ? Option.none() : Option.some(i - offset))
    expect(actions(session).spawn).toBe(i < 3 + offset)
    if (i === 3 + offset) break
    const member = pendingStart(run)!
    if (i === session.chain.length - 1) session = step(session, "spawn")
    expect(session.chain.at(-1)!.snapshot.instanceId).toBe(Identity.child(member))
  }
  const tip = session.chain.at(-1)!
  expect(tip.trace.at(-1)!.step!.plan.filter((p) => p._tag === "Start")).toEqual([])
  expect(step(session, "spawn")).toBe(session)
  const selected = step(session, root.instanceId)
  expect(selected.focus).toBe(0)
  expect(selected.chain).toBe(session.chain)
  const reset = step(session, "Reset")
  expect(reset.focus).toBe(offset)
  expect(reset.chain).toHaveLength(1 + offset)
  return session
}

for (const rootKind of ["direct", "wrapper"] as const) {
  it("returns the guarded ancestry from a " + rootKind + " root", () => {
    let session = descend("guarded", rootKind)
    const offset = rootKind === "wrapper" ? 1 : 0
    const tip = session.chain.at(-1)!
    expect(tip.snapshot._tag).toBe("Done")
    for (let i = 2 + offset; i >= offset; i--) {
      expect(actions(session).deliver).toBe(i)
      session = step(session, "deliver")
      expect(session.chain[i]!.snapshot.value).toEqual(tip.snapshot.ancestry)
    }
    expect(actions(session).deliver).toBeUndefined()
    expect(session.chain.flatMap((r) => r.snapshot.children.filter((m) => m.refusal))).toEqual([])
  })
  it("suppresses batch Done from a " + rootKind + " root", () => {
    const session = descend("batch", rootKind)
    refusal(session.chain.at(-1)!.snapshot, "batch")
    expect(actions(session).clear).toBe(false)
  })
  it("clears a refused each key from a " + rootKind + " root", () => {
    const session = descend("each", rootKind)
    refusal(session.chain.at(-1)!.snapshot, "each")
    expect(actions(session).clear).toBe(true)
    const cleared = step(session, "clear")
    expect(actions(cleared).clear).toBe(false)
    const current = inspect(cleared.chain.at(-1)!.snapshot, "each")
    expect(current.row).toBeUndefined()
    expect(current.signals).toEqual(["MemberDefect", "MemberAdded", "MemberRemoved", "Empty"])
  })
}

function inMemory<E>(effect: Effect.Effect<void, E, StatechartEngine.StatechartEngine>) {
  return Effect.runPromise(
    effect.pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds")),
  )
}

it("distinguishes group entry from absence and returns the guarded leaf's ancestry in memory", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* guarded.register()
      yield* wrapper.register()
      const outer = (yield* wrapper.client)(Statechart.id("outer"))
      yield* outer.start()
      const outside = Query.snapshotArgs(wrapper, yield* outer.snapshot)
      expect(Query.evaluateSnapshot(Query.option(guarded.depth), outside)).toEqual(Option.none())
      expect(() => Query.evaluateSnapshot(guarded.depth, outside)).toThrow(
        "ContractDepthRequiresRecursiveGroup",
      )
      const child = yield* outer.child(guarded)
      const inside = Query.snapshotArgs(guarded, yield* child.snapshot)
      expect(Query.evaluateSnapshot(Query.ancestryDepth, inside)).toBe(1)
      expect(Query.evaluateSnapshot(guarded.depth, inside)).toBe(0)
      expect(Query.evaluateSnapshot(Query.option(guarded.depth), inside)).toEqual(Option.some(0))
      expect(Query.evaluateSnapshot(Query.option(batch.depth), inside)).toEqual(Option.none())
      const root = (yield* guarded.client)(Statechart.id("live"))
      yield* root.start()
      yield* root.send.Begin()
      const frame = yield* root.awaitTerminal
      expect(frame._tag).toBe("Done")
      expect(frame.children.filter((m) => m.refusal)).toEqual([])
      expect(frame.value).toMatchObject(Array(4).fill({ chartName: "WorkNode" }))
    }),
  )
})

it("delivers a single Defect with no member key or child client", async () => {
  const Self = Statechart.contract({
    name: "Single",
    output: Schema.Never,
    error: Schema.Never,
    recursive: { maximumDepth: 0 },
  })
  const Next = Self.as("Next")
  const rules = Rules.of<typeof Single>()
  class Single extends State.Atomic<Single>()("Single", {
    fields: Schema.optionalKey(Schema.Array(Schema.String)),
  }) {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(Next),
      on(Next.Defect).update(Single, ({ event }) => ({ fields: Object.keys(event).sort() })),
    ])
  }
  const chart = Self.make(Single)
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* chart.register()
      const root = (yield* chart.client)(Statechart.id("single"))
      yield* root.start()
      const frame = yield* root.snapshot
      expect(Option.getOrThrow(frame.at(Single)).fields).toEqual(["defect", "incident"])
      expect(frame.children[0]).toMatchObject({
        ref: expect.any(String),
        status: "Settled",
        refusal: { _tag: "RecursiveDepthExceeded", chart: "Single", depth: 1, maximumDepth: 0 },
      })
      expect(
        (yield* Effect.flip(engine.snapshot(chart.name, Identity.child(frame.children[0]!))))._tag,
      ).toBe("InstanceNotStarted")
      expect(yield* root.childOption(Next)).toEqual(Option.none())
      expect((yield* Effect.flip(root.child(Next)))._tag).toBe("ChildClientTargetMustExist")
    }),
  )
})

it("retains the batch refusal without a client, child instance or aggregate Done", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* batch.register()
      const root = (yield* batch.client)(Statechart.id("live"))
      yield* root.start()
      const first = yield* root.child(BatchChildren, "depth-1")
      const second = yield* first.child(BatchChildren, "depth-2")
      const parent = yield* second.child(BatchChildren, "depth-3")
      const refused = refusal(yield* parent.snapshot, "batch")
      expect(yield* parent.childOption(BatchChildren, "depth-4")).toEqual(Option.none())
      expect((yield* parent.children(BatchChildren)).size).toBe(0)
      expect((yield* Effect.flip(parent.child(BatchChildren, "depth-4")))._tag).toBe(
        "ChildClientTargetMustExist",
      )
      expect((yield* Effect.flip(engine.snapshot(batch.name, Identity.child(refused))))._tag).toBe(
        "InstanceNotStarted",
      )
    }),
  )
})

it("removes the refused each key without a running-to-settled transition", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* each.register()
      const root = (yield* each.client)(Statechart.id("live"))
      yield* root.start()
      const first = yield* root.child(EachChildren, "depth-1")
      const second = yield* first.child(EachChildren, "depth-2")
      const parent = yield* second.child(EachChildren, "depth-3")
      const refused = refusal(yield* parent.snapshot, "each")
      expect((yield* Effect.flip(engine.snapshot(each.name, Identity.child(refused))))._tag).toBe(
        "InstanceNotStarted",
      )
      expect(yield* parent.childOption(EachChildren, "depth-4")).toEqual(Option.none())
      expect((yield* parent.children(EachChildren)).size).toBe(0)
      expect((yield* Effect.flip(parent.child(EachChildren, "depth-4")))._tag).toBe(
        "ChildClientTargetMustExist",
      )
      yield* parent.send.ClearRefused()
      const frame = yield* parent.snapshot
      expect(frame.children).toEqual([])
      expect(inspect(frame, "each").signals).toEqual([
        "MemberDefect",
        "MemberAdded",
        "MemberRemoved",
        "Empty",
      ])
    }),
  )
})

it("keeps unrelated errors out of the depth branch and serializes them through JSON", () => {
  const error = new Error("offline")
  expect(isRecursiveDepthExceeded(error)).toBe(false)
  expect(isRecursiveDepthExceeded({ _tag: "RecursiveDepthExceeded", depth: 4 })).toBe(false)
  const codec = Schema.toCodecJson(WorkNodeBatch)
  const json = JSON.stringify(Schema.encodeSync(codec)(new WorkNodeBatch({ otherDefect: error })))
  expect(Schema.decodeUnknownSync(codec)(JSON.parse(json)).otherDefect).toEqual(error)
})
