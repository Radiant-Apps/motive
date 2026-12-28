import { inspect } from "node:util"
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Schema } from "effect"
import { Rules, State, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { evidence } from "../src/Evidence.js"

const target = { chartName: "Payments", instanceId: "one" }
const reasons = evidence(
  Cause.fromReasons([
    Cause.makeFailReason("private token"),
    Cause.makeDieReason(new Error("private key")),
    Cause.makeFailReason("private token"),
    Cause.makeInterruptReason(),
  ]),
)
it("wire faults preserve typed phase and ordered Cause shape, including repeated reasons", () => {
  expect(reasons).toEqual([
    { kind: "Fail", index: 0 },
    { kind: "Die", index: 1 },
    { kind: "Fail", index: 2 },
    { kind: "Interrupt", index: 3 },
  ])
  const faults = [
    new Engine.RequestCapacityExceeded({ ...target, capacity: 50 }),
    new Engine.RequestRoutingUnavailable({ ...target, operation: "Start" }),
    new Engine.StorageError({ ...target, operation: "Write", phase: "BeforeCommit", evidence: reasons }),
    new Engine.CheckpointIncompatible({
      ...target,
      seq: 4,
      artifact: "step",
      phase: "BeforeCommit",
      evidence: reasons,
    }),
    new Engine.CheckpointIncompatible({
      ...target,
      seq: 5,
      artifact: "ack",
      phase: "Reply",
      evidence: reasons,
    }),
    new Engine.GenerationOutcomeUnknown({ ...target, operation: "Send", generation: "g1" }),
    new Engine.GenerationProtocolFailure({ generation: "g1", reason: "CursorJump", evidence: reasons }),
    new Engine.GenerationDisconnected({ generation: "g1", reason: "WorkerClosed" }),
    new Engine.Conflict({ ...target, address: "Desk/Submit", key: "A" }),
  ]
  expect(faults[5]!.message).toContain("g1")
  expect(faults[5]!.message).toContain("inspect current state")
  const codec = Schema.fromJsonString(Engine.SendError)
  for (const failure of faults) {
    const wire = Schema.encodeSync(codec)(failure)
    expect(wire).not.toContain("private")
    expect(Engine.Fault.is(JSON.parse(wire))).toBe(false)
    const decoded = Schema.decodeSync(codec)(wire)
    expect(decoded).toBeInstanceOf(failure.constructor)
    expect(decoded).toBeInstanceOf(Error)
    expect(decoded.message).toBe(failure.message)
    expect(decoded.message).not.toBe("")
    expect(decoded.message).not.toContain("private")
    expect(Engine.Fault.is(decoded)).toBe(true)
    expect(Schema.encodeSync(codec)(decoded)).toBe(wire)
  }
  const conflict = faults.at(-1)!
  expect(Schema.is(Engine.SnapshotError)(conflict)).toBe(false)
  expect(() =>
    Schema.decodeUnknownSync(Engine.SnapshotError)(Schema.encodeSync(Engine.Fault)(conflict)),
  ).toThrow(Schema.SchemaError)
})

it("distinguishes a committed reply from a failed decision without printing private data", () => {
  const hidden = { chartName: "Payments", instanceId: "private instance", evidence: reasons }
  const reply = new Engine.CheckpointIncompatible({
    ...hidden,
    seq: 7,
    phase: "Reply",
    artifact: "private delivery",
  })
  expect(reply.message).toMatch(/Payments.*step 7.*Reply.*saved.*original key/)
  const afterCommit = (operation: string) =>
    new Engine.StorageError({ ...hidden, operation, phase: "AfterCommit" })
  const unknown = afterCommit("ReplyUnavailable")
  expect(unknown.message).toMatch(/outcome is unknown.*receipt window.*original key and encoded content/)
  expect(unknown.message).not.toContain("The change was saved")
  const pruned = afterCommit("ReplyHistoryPruned")
  expect(pruned.message).toContain("The change was saved")
  const mismatch = new Engine.CheckpointIncompatible({
    ...hidden,
    seq: 8,
    phase: "Read",
    artifact: "ManifestMismatch",
  })
  expect(mismatch.message).toContain("ManifestMismatch")
  const preMigration = new Engine.CheckpointIncompatible({
    ...hidden,
    seq: 2,
    phase: "Read",
    artifact: "HistoryBeforeMigration",
  })
  expect(preMigration.message).toContain("HistoryBeforeMigration")
  const parked = new Engine.InstanceParked({ ...hidden, incidentId: "incident-42" })
  expect(parked.message).toContain("incident-42")
  const step = new Engine.StepDefect({ ...hidden, phase: "Decision", law: "MicrostepLimitExceeded" })
  expect(step.message).toContain("MicrostepLimitExceeded")
  const command = { ...hidden, address: "Pay", key: "private key" }
  for (const error of [
    reply,
    unknown,
    pruned,
    parked,
    step,
    new Engine.Conflict(command),
    new Engine.ReceiptExpired(command),
  ])
    expect(String(error)).not.toContain("private")
})

const Pay = Schema.TaggedStruct("Pay", { reference: Schema.String })
const rules = Rules.of<typeof Payment>()
class Payment extends State.Atomic<Payment>()("Payment") {
  static rules = rules(this, ({ on }) => [
    on(Pay).when(({ event }): boolean => {
      throw new Error(event.reference)
    }),
  ])
}
const payments = Statechart.make(Payment, { accepts: [Pay] })
it.effect("a thrown guard rolls back with payload-free decision evidence and no incident", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    yield* payments.register()
    const client = (yield* payments.client)(Statechart.id("payment"))
    yield* client.start()
    const fault = yield* Effect.flip(client.send.Pay({ reference: "private payload" }))
    expect(fault).toBeInstanceOf(Engine.StepDefect)
    expect(fault).toMatchObject({ phase: "Decision", evidence: [{ kind: "Die", index: 0 }] })
    expect(yield* Schema.encodeEffect(Schema.fromJsonString(Engine.Fault))(fault)).not.toContain("private")
    const malformed = yield* Effect.flip(
      engine.send(payments.name, client.id, { _tag: "Pay", reference: { value: "private payload" } }),
    )
    expect(malformed).toBeInstanceOf(Engine.MalformedEvent)
    expect(yield* Schema.encodeEffect(Schema.fromJsonString(Engine.Fault))(malformed)).not.toContain(
      "private",
    )
    const snapshot = yield* client.snapshot
    expect(snapshot.seq).toBe(1)
    expect(inspect(snapshot)).toBe("Snapshot #1 Running [Payment]")
    expect(String(snapshot)).toBe(inspect(snapshot))
    expect(yield* ops.listParked(payments.name)).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory)),
)
