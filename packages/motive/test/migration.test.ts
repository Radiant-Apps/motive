import { expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Option, Schema } from "effect"
import { Migration, State, Statechart, StatechartEngine as Engine, check } from "@radiantops/motive"
import { isRegistration, readMessage } from "../src/Runtime.js"

const previous = { release: "1", build: "r1" }
const stamp = { release: "2", build: "r2", readsMessagesFrom: [previous] }

class Before extends State.Atomic<Before>()("Review", { round: Schema.Int }) {}
class After extends State.Atomic<After>()("Review", { round: Schema.Int, verified: Schema.Boolean }) {}
const from = Statechart.make(Before, {
  input: Schema.Int,
  init: ({ input }) => [new Before({ round: input })],
})
const to = Statechart.make(After, {
  input: Schema.Int,
  init: ({ input }) => [new After({ round: input, verified: false })],
})

it("saves a release in one form, however its author leaves out what is empty", () => {
  const { manifest } = check(to)
  const release = { release: "2", build: "r2" }
  const saved = { ...release, readsMessagesFrom: [], providers: {} }
  for (const lineage of [
    release,
    saved,
    { ...release, readsMessagesFrom: undefined, providers: undefined },
    Migration.Lineage.make(release),
  ])
    expect(JSON.parse(Migration.canonical(Migration.versioned(manifest, lineage))).lineage).toEqual(saved)
})

it("saves the same senders in one order, however their author lists them", () => {
  const { manifest } = check(to)
  const senders = [previous, { release: "1", build: "r10" }, { release: "10", build: "r0" }]
  const saved = (readsMessagesFrom: readonly Migration.Release[]) =>
    Migration.canonical(Migration.versioned(manifest, { release: "2", build: "r2", readsMessagesFrom }))
  expect(JSON.parse(saved(senders)).lineage.readsMessagesFrom).toEqual(senders)
  expect(saved(senders.toReversed())).toBe(saved(senders))
})

it.effect(
  "a registration captures versioned contract data separately from the shared program and executable services",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const lineage = { ...stamp, readsMessagesFrom: [previous] }
      const registration = yield* to.registration(undefined, { lineage })
      lineage.readsMessagesFrom.push({ release: "0", build: "changed outside" })
      expect(isRegistration(registration)).toBe(true)
      expect(isRegistration({ ...registration })).toBe(false)
      expect(registration.program).toBe(check(to))
      expect(registration.program.manifest.lineage).toBeNull()
      expect(registration.manifest.lineage).toEqual({ ...stamp, providers: {} })
      expect(JSON.parse(Migration.canonical(registration.manifest))).toEqual(registration.manifest)
      expect(Migration.readsMessages(registration.manifest, previous)).toBe(true)
      expect(Migration.readsMessages(registration.manifest, { ...previous, build: "unknown" })).toBe(false)
      expect(Migration.readsMessages(registration.program.manifest, previous)).toBe(false)
      expect(yield* Effect.flip(engine.register({ ...registration }))).toMatchObject({
        _tag: "InvalidRegistrable",
        reason: "UnrecognizedRegistration",
      })
      expect(yield* Effect.flip(engine.start(to.name, "one"))).toMatchObject({ _tag: "ChartNotRegistered" })
      yield* engine.register(registration)
      for (const broken of [
        { ...stamp, readsMessagesFrom: [stamp] },
        { ...stamp, readsMessagesFrom: [previous, previous] },
        { ...stamp, providers: { unknown: "1" } },
        { ...stamp, providers: { "": "1" } },
        { ...stamp, build: "" },
      ]) {
        expect(yield* Effect.flip(to.registration(undefined, { lineage: broken }))).toMatchObject({
          _tag: "InvalidRegistrable",
          reason: "InvalidLineage",
        })
      }
      const c = (yield* to.client)(Statechart.id("one"))
      yield* c.start(3)
      expect(Option.getOrThrow((yield* c.snapshot).at(After)).round).toBe(3)
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("legacy, unversioned, same and listed senders keep the original decode failure", () =>
  Effect.gen(function* () {
    const recipient = yield* to.registration(undefined, { lineage: stamp })
    const plain = yield* to.registration()
    const target = { chartName: to.name, instanceId: "one" }
    const failure = Effect.fail("Malformed")
    for (const sender of [undefined, stamp, previous])
      expect(yield* readMessage(recipient, target, 1, sender, failure)).toEqual(Exit.fail("Malformed"))
    expect(yield* readMessage(plain, target, 1, previous, failure)).toEqual(Exit.fail("Malformed"))
    const unknown = { ...previous, build: "unknown" }
    expect(yield* Effect.flip(readMessage(recipient, target, 1, unknown, failure))).toMatchObject({
      _tag: "CheckpointIncompatible",
      phase: "BeforeCommit",
    })
  }),
)

class Verify extends Context.Service<Verify, (round: number) => boolean>()("Verify") {}
const Rejection = Schema.TaggedStruct("Rejected", { round: Schema.Int })
const migration = Migration.make({
  migrationId: "add-verification",
  from,
  to,
  rejection: Rejection,
  migrate: (source) =>
    Effect.gen(function* () {
      const before = Option.getOrThrow(source.snapshot.at(Before))
      const verify = yield* Verify
      if (!verify(before.round)) return yield* Effect.fail(Rejection.make({ round: before.round }))
      return {
        _tag: "Running",
        to,
        configuration: [new After({ round: before.round, verified: true })],
        dispositions: {
          history: source.history.map((id) => ({ id, action: "Clear" as const })),
          work: source.work.map((work) => ({ work, action: "Cancel" as const })),
          publications: source.publications.map((publication) => ({
            publication,
            action: "Publish" as const,
          })),
        },
      } as const
    }),
})
it.effect(
  "migration accounts for obligations by identity and preserves its failure and service channels",
  () =>
    Effect.gen(function* () {
      yield* from.register()
      const c = (yield* from.client)(Statechart.id("old"))
      yield* c.start(4)
      const source: Migration.Source<typeof from> = {
        snapshot: yield* c.snapshot,
        manifest: check(from).manifest,
        history: ["last"],
        work: [{ mountId: "read", ref: "one", attempt: 2, status: "Publishing" }],
        publications: [{ id: "path-1", provider: "document", path: ["changes", 0] }],
      }
      const step: Effect.Effect<
        Migration.Restoration<typeof to>,
        typeof Rejection.Type,
        Verify
      > = Migration.evaluate(migration, source)
      expect(yield* Effect.flip(Effect.provideService(step, Verify, () => false))).toEqual({
        _tag: "Rejected",
        round: 4,
      })
      const plan = yield* Effect.provideService(step, Verify, () => true)
      expect(plan.configuration[0]).toMatchObject({ round: 4, verified: true })
      expect(plan.dispositions.publications[0]?.publication).toBe(source.publications[0])
      expect(Migration.isDeclaration({ ...migration })).toBe(false)
      for (const omit of [
        { history: [] },
        { work: [] },
        { publications: [] },
        { work: [...plan.dispositions.work, ...plan.dispositions.work] },
        { publications: [{ publication: { ...source.publications[0]! }, action: "Publish" as const }] },
      ]) {
        const skipped = Migration.make({
          ...migration,
          migrate: () => Effect.succeed({ ...plan, dispositions: { ...plan.dispositions, ...omit } }),
        })
        const result = yield* Effect.exit(Migration.evaluate(skipped, source))
        if (!Exit.isFailure(result)) throw Error("expected missing or duplicate accounting")
        expect(Cause.squash(result.cause)).toMatchObject({ _tag: "MigrationDispositionsMustCoverSource" })
      }
      expect((yield* c.snapshot).seq).toBe(1)
    }).pipe(Effect.provide(Engine.layerMemory)),
)
