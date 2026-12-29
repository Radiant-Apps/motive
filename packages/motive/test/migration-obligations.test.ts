import { expect, it } from "@effect/vitest"
import { Cause, DateTime, Effect, Exit, Option, Result, Schema } from "effect"
import {
  Activity,
  Migration,
  Resource,
  Retry,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import {
  Delivery,
  Identity,
  Kernel,
  Publication,
  ResourceProtocol,
  Snapshot,
  compile,
  type Declaration,
} from "@radiantops/motive/driver"

function violation<A, E, R>(effect: Effect.Effect<A, E, R>, law: string, detail?: string) {
  return Effect.map(Effect.exit(effect), (exit) => {
    if (Exit.isSuccess(exit)) throw Error("expected " + law)
    expect(Cause.squash(exit.cause)).toMatchObject({ _tag: law, ...(detail !== undefined && { detail }) })
  })
}

const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Write = Activity.make("Write", {
  success: Schema.Struct({ pages: Schema.Array(File.Output) }),
  error: Schema.String,
})
const RetryWrite = Retry.make("RetryWrite")
const writerRules = Rules.of<typeof Writer>()
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = writerRules(this, ({ invoke, provide, on }) => [
    provide(File),
    invoke(Write).retry(RetryWrite),
    on(Write.Done),
    on(Write.Error),
  ])
}
const writer = Statechart.make(Writer)
const program = compile(writer)
const running = Kernel.boot(program, undefined, { beginOnArm: true }).snapshot
const started = running.activities[0]!
const finish = Delivery.finish(started.delivery!)
const output = Exit.succeed({ pages: ["first", "first"] })
const outputs = Publication.manifest(program.mounts[started.mount]!, started, output, {})
const publishing = Kernel.step(program, running, {
  ...started,
  _tag: "Publish",
  exit: output,
  outputs,
  finish,
}).snapshot
const journal = {
  policy: "RetryWrite",
  version: "1",
  firstFailure: "failed",
  evaluations: [{ at: 8, error: "failed" }],
  deadline: 11,
}
const retrying = Kernel.step(program, running, { ...started, _tag: "WaitRetry", journal, finish }).snapshot
function writerChange(action: "Cancel" | "Replace" | "Retain", keep = true) {
  return Migration.make({
    migrationId: "writer",
    from: writer,
    to: writer,
    rejection: Schema.Never,
    migrate: (source) => {
      const token = Option.getOrThrow(source.activity(Write))
      return writer.restore({
        _tag: "Running",
        configuration: [new Writer()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(File)), File),
          action === "Cancel"
            ? Migration.cancel(token)
            : action === "Replace"
              ? Migration.replace(token, Write)
              : Migration.retain(token, Write),
          ...(keep ? source.publications.map(Migration.publish) : []),
        ],
      })
    },
  })
}

it.effect(
  "retains the committed retry time and journal or replaces at attempt one without stopping a sleeping handler",
  () =>
    Effect.gen(function* () {
      const input = Migration.source({ chart: writer, snapshot: retrying })
      const kept = yield* Migration.prepare(writerChange("Retain"), input)
      expect(kept.snapshot.activities[0]).toMatchObject({
        status: "Retrying",
        deadline: 11,
        retryJournal: journal,
        ref: started.ref,
      })
      expect(kept.plan).toEqual([])
      const removed = yield* Migration.prepare(writerChange("Cancel"), input)
      expect(removed.snapshot.activities).toEqual([])
      expect(removed.plan).toEqual([])
      const renewed = yield* Migration.prepare(writerChange("Replace"), input)
      const fresh = renewed.snapshot.activities[0]!
      expect(fresh).toMatchObject({ status: "Running", attempt: 1 })
      expect(fresh.ref).not.toBe(started.ref)
      expect(fresh.retryJournal).toBeUndefined()
      expect(fresh.deadline).toBeUndefined()
      expect(renewed.plan).toEqual([{ _tag: "Start", member: fresh }])
      const nextAttempt = Kernel.step(program, retrying, { ...started, _tag: "Retry" }).snapshot
      const retained = yield* Migration.prepare(
        writerChange("Retain"),
        Migration.source({ chart: writer, snapshot: nextAttempt }),
      )
      expect(retained.snapshot.activities[0]).toMatchObject({
        status: "Running",
        attempt: 2,
        retryJournal: journal,
        ref: started.ref,
      })
    }),
)

it.effect(
  "requires all committed publication paths after cancellation or replacement, without re-running retained publishing attempts",
  () =>
    Effect.gen(function* () {
      const input = Migration.source({ chart: writer, snapshot: publishing })
      expect(input.publications.map((p) => p.path)).toEqual([
        ["pages", 0],
        ["pages", 1],
      ])
      expect(() => Migration.source({ chart: writer, snapshot: publishing, publications: [] })).toThrow(
        "CommittedPublicationMustSurviveMigration",
      )
      for (const action of ["Retain", "Replace", "Cancel"] as const) {
        yield* violation(
          Migration.evaluate(writerChange(action, false), input),
          "CommittedPublicationMustSurviveMigration",
        )
        const applied = yield* Migration.prepare(writerChange(action), input)
        expect(applied.restoration.dispositions.publications.map((p) => p.publication)).toEqual(
          input.publications,
        )
        expect(applied.plan.map((i) => i._tag)).toEqual(action === "Replace" ? ["Start"] : [])
        expect(applied.snapshot.activities.map((m) => m.status)).toEqual(
          action === "Retain" ? ["Publishing"] : action === "Replace" ? ["Running"] : [],
        )
      }
      const cancel = Migration.make({
        ...writerChange("Cancel"),
        migrate: (s) =>
          writer.restore({
            _tag: "Running",
            configuration: [new Writer()],
            // @ts-expect-error A committed publication cannot be cancelled.
            dispositions: {
              history: [],
              work: [{ work: s.work[0]!, action: "Cancel" }],
              publications: [{ publication: s.publications[0]!, action: "Cancel" }],
            },
          }),
      })
      yield* violation(Migration.evaluate(cancel, input), "CommittedPublicationMustSurviveMigration")
    }),
)

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Wait = Activity.make("Wait", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const queueRules = Rules.of<typeof Queue>()
class Queue extends State.Atomic<Queue>()("Queue", { seats: Schema.Int }) {
  static rules = queueRules(this, ({ provide, invoke, on }) => [
    provide(Pool, { capacity: ({ state }) => state.seats }),
    invoke(Wait, () => ({ permit: Pool.acquire("one", { permits: 2 }) })),
    on(Wait.Done),
    on(Wait.Error),
  ])
}
const queue = Statechart.make(Queue, {
  input: Schema.Int,
  init: ({ input }) => [new Queue({ seats: input })],
})
const queueProgram = compile(queue)
const waiting = Kernel.boot(queueProgram, 0).snapshot
const request = waiting.activities[0]!
const grant = request.claims![0]!.grant

it.effect("resolves a displaced wake only for its original waiting attempt", () =>
  Effect.gen(function* () {
    const target = ResourceProtocol.ownerOf(waiting, request)
    const displaced = { ...target, mount: 0 }
    expect(Delivery.resolveWake(waiting, displaced, "Closed")).toEqual({
      _tag: "Ready",
      mount: request.mount,
      ref: request.ref,
      attempt: request.attempt,
      refusal: "Closed",
    })
    for (const other of [
      { key: "absent" },
      { ref: "another" },
      { attempt: request.attempt + 1 },
      { instanceId: "another" },
      { chartName: "another" },
    ]) {
      expect(Delivery.resolveWake(waiting, { ...displaced, ...other })).toBeUndefined()
    }
    const input = Migration.source({ chart: queue, snapshot: waiting })
    const admitted = yield* Migration.prepare(resize(2), input)
    expect(Delivery.resolveWake(admitted.snapshot, target)).toBeUndefined()
    const cancelled = yield* Migration.prepare(resize(0, "Cancel"), input)
    expect(Delivery.resolveWake(cancelled.snapshot, displaced)).toBeUndefined()
  }),
)

it.effect("retains a local waiter's original claim when the provider moves", () =>
  Effect.gen(function* () {
    const moved = Pool.as("Moved")
    class Updated extends State.Atomic<Updated>()("Queue") {
      static rules = Rules.of<typeof Updated>()(this, ({ provide, invoke, on }) => [
        provide(moved, { capacity: 2 }),
        invoke(Wait, () => ({ permit: Pool.acquire("one", { permits: 2 }) })),
        on(Wait.Done),
        on(Wait.Error),
      ])
    }
    const to = Statechart.make(Updated)
    const input = Migration.source({ chart: queue, snapshot: waiting })
    const move = Migration.make({
      migrationId: "move-pool",
      from: queue,
      to,
      rejection: Schema.Never,
      migrate: (s) =>
        to.restore({
          _tag: "Running",
          configuration: [new Updated()],
          dispositions: [
            Migration.retain(Option.getOrThrow(s.activity(Wait)), Wait),
            Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), moved),
            Migration.retain(Option.getOrThrow(s.resourceGrant(Pool, grant)), moved),
          ],
        }),
    })
    yield* violation(
      Migration.prepare(move, input, { allowProviderMoves: false }),
      "MigrationResourceProviderMoveUnsupported",
    )
    const admitted = yield* Migration.prepare(move, input)
    expect(admitted.snapshot.activities[0]).toMatchObject({
      status: "Running",
      ref: request.ref,
      claims: request.claims,
    })
    expect(Object.keys(admitted.book)).toEqual(Object.keys(waiting.facets.providers))
    expect(Object.values(admitted.book)[0]?.ledger.entries).toMatchObject([
      { id: grant.id, status: "Granted" },
    ])
  }),
)

function resize(
  seats: number,
  action: "Retain" | "Cancel" | "Replace" = "Retain",
  records: "both" | "provider" | "grant" | "release" = "both",
) {
  return Migration.make({
    migrationId: "resize",
    from: queue,
    to: queue,
    rejection: Schema.Never,
    migrate: (s) => {
      const actor = Option.getOrThrow(s.activity(Wait))
      const provider = Option.getOrThrow(s.resourceProvider(Pool))
      const permit = Option.getOrThrow(s.resourceGrant(Pool, grant))
      return queue.restore({
        _tag: "Running",
        configuration: [new Queue({ seats })],
        dispositions: [
          action === "Cancel"
            ? Migration.cancel(actor)
            : action === "Replace"
              ? Migration.replace(actor, Wait)
              : Migration.retain(actor, Wait),
          ...(records === "grant" ? [] : [Migration.retain(provider, Pool)]),
          ...(records === "provider"
            ? []
            : [records === "release" ? Migration.release(permit) : Migration.retain(permit, Pool)]),
        ],
      })
    },
  })
}
it.effect(
  "keeps a pending grant by identity, starts a local waiter only when it fits and withdraws without releasing an ungranted permit",
  () =>
    Effect.gen(function* () {
      const input = Migration.source({ chart: queue, snapshot: waiting })
      expect(request.status).toBe("Waiting")
      expect(Option.isNone(input.resourceGrant(Pool, { ...grant, attempt: 2 }))).toBe(true)
      expect(Option.isSome(input.resourceGrant(Pool, grant.id))).toBe(true)
      const held = yield* Migration.prepare(resize(0), input)
      expect(held.snapshot.activities).toEqual([request])
      expect(held.snapshot.facets.providers).toEqual(waiting.facets.providers)
      expect(held.plan).toEqual([])
      const started = yield* Migration.prepare(resize(2), input)
      expect(started.snapshot.activities[0]).toMatchObject({
        status: "Running",
        claims: request.claims,
        ref: request.ref,
      })
      expect(started.plan).toMatchObject([{ _tag: "Start", member: { ref: request.ref } }])
      const removed = yield* Migration.prepare(resize(2, "Cancel"), input)
      expect(removed.plan).toEqual([])
      expect(removed.snapshot.activities).toEqual([])
      expect(Object.values(removed.snapshot.facets.providers)[0]?.ledger.entries).toEqual([])
      yield* violation(Migration.prepare(resize(1), input), "MigrationWaitingActivityMismatch")
      yield* violation(Migration.evaluate(resize(1), input), "MigrationWaitingActivityMismatch")
      yield* violation(Migration.prepare(resize(2, "Replace"), input), "MigrationWaitingActivityMismatch")
      yield* violation(
        Migration.prepare(resize(2, "Retain", "provider"), input),
        "MigrationSourceResourceGrantMustBeDispositioned",
      )
      yield* violation(
        Migration.prepare(resize(2, "Retain", "grant"), input),
        "MigrationSourceResourceProviderMustBeDispositioned",
      )
      yield* violation(
        Migration.prepare(resize(2, "Retain", "release"), input),
        "MigrationResourceGrantReleaseRequiresCancelledSubtree",
      )
    }),
)

class Page extends State.Atomic<Page>()("Page") {}
const page = Statechart.make(Page, { input: Schema.Struct({ title: Schema.String }) })
const childRules = Rules.of<typeof Folder>()
class Folder extends State.Atomic<Folder>()("Folder") {
  static rules = childRules(this, ({ spawn }) => [spawn(page, () => ({ title: "old" }))])
}
const folder = Statechart.make(Folder)
const nested = Kernel.boot(compile(folder), undefined, {
  instanceId: "client",
  ancestors: [{ chartName: "Store", instanceId: "root" }],
}).snapshot
const pages = Migration.source({ chart: folder, snapshot: nested })
const originalChild = nested.children[0]!

it.effect("retains a child identity and can change the parent's input without creating a new birth", () =>
  Effect.gen(function* () {
    const revise = Migration.make({
      migrationId: "rename-page",
      from: folder,
      to: folder,
      rejection: Schema.Never,
      migrate: (s) =>
        folder.restore({
          _tag: "Running",
          configuration: [new Folder()],
          dispositions: [Migration.retain(Option.getOrThrow(s.child(page)), page, { title: "new" })],
        }),
    })
    const changed = yield* Migration.prepare(revise, pages)
    expect(changed.plan).toEqual([])
    expect(changed.snapshot.children[0]).toEqual({ ...originalChild, input: { title: "new" } })
    expect(originalChild.input).toEqual({ title: "old" })
    const token = Option.getOrThrow(pages.child(page))
    // @ts-expect-error A destination child checks the type of its own input.
    expect(Migration.retain(token, page, { title: 0 })).toBeDefined()
    // @ts-expect-error Extra input properties are not part of the destination contract.
    expect(Migration.retain(token, page, { title: "new", extra: 0 })).toBeDefined()
    // @ts-expect-error An inputless child forbids a third argument.
    expect(Migration.retain(token, folder, undefined)).toBeDefined()
  }),
)

const replacePage = Migration.make({
  migrationId: "replace-page",
  from: folder,
  to: folder,
  rejection: Schema.Never,
  migrate: (s) =>
    folder.restore({
      _tag: "Running",
      configuration: [new Folder()],
      dispositions: [Migration.replace(Option.getOrThrow(s.child(page)), page)],
    }),
})
it.effect(
  "requires durable cancellation of the exact child generation, owner, origin, ref, ancestry and attempt before replacement",
  () =>
    Effect.gen(function* () {
      yield* violation(
        Migration.prepare(replacePage, pages),
        "MigrationActiveChildCancellationRequiresSaga",
      )
      for (const corrupt of [
        (b: Migration.ChildBirth) => ({ ...b, parent: b.child }),
        (b: Migration.ChildBirth) => ({ ...b, child: b.parent }),
        (b: Migration.ChildBirth) => ({ ...b, ref: b.ref + "old" }),
        (b: Migration.ChildBirth) => ({ ...b, attempt: b.attempt + 1 }),
        (b: Migration.ChildBirth) => ({ ...b, origin: { ...b.origin, key: "another" } }),
        (b: Migration.ChildBirth) => ({
          ...b,
          generation: { ...b.generation, ordinal: b.generation.ordinal + 1 },
        }),
        (b: Migration.ChildBirth) => ({ ...b, ancestry: b.ancestry.slice(1) }),
      ]) {
        yield* violation(
          Migration.prepare(replacePage, pages, {
            cancelChild: ({ birth }) => Effect.succeed({ status: "cancelled", birth: corrupt(birth) }),
          }),
          "MigrationChildCancellationAcknowledgementMismatch",
        )
      }
      const applied = yield* Migration.prepare(replacePage, pages, {
        cancelChild: ({ birth, child }) =>
          Effect.sync(() => {
            expect(child).toEqual({ chartName: page.name, instanceId: Identity.child(originalChild) })
            expect(birth.ancestry).toEqual([...nested.ancestry, child])
            return { status: "cancelled", birth }
          }),
      })
      expect(applied.cancelled).toHaveLength(1)
      expect(applied.plan).toMatchObject([
        { _tag: "Start", member: { revision: nested.seq + 1, attempt: 1 } },
      ])
      expect(applied.snapshot.children[0]?.ref).not.toBe(originalChild.ref)
      const cancel = Migration.make({
        ...replacePage,
        migrate: (s) =>
          folder.restore({
            _tag: "Running",
            configuration: [new Folder()],
            dispositions: [Migration.cancel(Option.getOrThrow(s.child(page)))],
          }),
      })
      yield* violation(Migration.prepare(cancel, pages), "MigrationChildTopologyChangeRequiresSaga")
      yield* violation(
        Migration.evaluate(cancel, pages, { cancelChild: () => Effect.die("premature cancellation") }),
        "MigrationChildTopologyChangeRequiresSaga",
      )
    }),
)

const Tick = Timer.relative("Tick")
const Timers = Tick.each("Timers")
const Single = Tick.as("Single")
const Another = Tick.as("Another")
const Scheduled = Activity.make("Scheduled", { success: Schema.Never })
const Jobs = Scheduled.each("Jobs")
const rosterRules = Rules.of<typeof Roster>()
class Roster extends State.Atomic<Roster>()("Roster") {
  static rules = rosterRules(this, ({ arm, invoke, on }) => [
    arm(Timers, () => ["", "second"]),
    arm(Single),
    arm(Another),
    invoke(Jobs, () => ["__proto__", "second"]),
    invoke(Scheduled),
    on(Single.Done),
    on(Another.Done),
  ])
}
const roster = Statechart.make(Roster)

it.effect(
  "keeps family refs and deadlines by key, marks cancelled keys spent and identifies an omitted key",
  () =>
    Effect.gen(function* () {
      const { snapshot } = yield* Simulator.make(roster, { timers: { Tick: 10 } })
      const input = Migration.source({ chart: roster, snapshot })
      const original = Option.getOrThrow(input.timer(Timers, ""))
      expect(Option.isNone(input.timer(Timers, "absent"))).toBe(true)
      // @ts-expect-error A keyed Activity reference needs a member key.
      expect(Option.isNone(input.activity(Jobs))).toBe(true)
      // @ts-expect-error An ordinary single cannot be keyed.
      expect(Option.isNone(input.activity(Scheduled, "wrong"))).toBe(true)
      // @ts-expect-error Activity modes must match.
      expect(Migration.replace(Option.getOrThrow(input.activity(Scheduled)), Jobs)).toBeDefined()
      const change = (variant: "Collision" | "Omit" | "OK" | "Mode") =>
        Migration.make({
          migrationId: "roster",
          from: roster,
          to: roster,
          rejection: Schema.Never,
          migrate: (s) => {
            const a = Option.getOrThrow(s.timer(Single))
            const b = Option.getOrThrow(s.timer(Another))
            const keep = Option.getOrThrow(s.timer(Timers, ""))
            const crossed: Migration.Disposition =
              // @ts-expect-error Exercise runtime mode validation after erasing the token type.
              variant === "Mode" ? Migration.replace(keep, Single) : Migration.retain(keep, Timers)
            return roster.restore({
              _tag: "Running",
              configuration: [new Roster()],
              dispositions: [
                Migration.retain(a, Single),
                Migration.retain(b, variant === "Collision" ? Single : Another),
                crossed,
                ...(variant === "Omit"
                  ? []
                  : [Migration.cancel(Option.getOrThrow(s.timer(Timers, "second")))]),
                Migration.cancel(Option.getOrThrow(s.activity(Scheduled))),
                Migration.retain(Option.getOrThrow(s.activity(Jobs, "__proto__")), Jobs),
                Migration.cancel(Option.getOrThrow(s.activity(Jobs, "second"))),
              ],
            })
          },
        })
      yield* violation(
        Migration.evaluate(change("Collision"), input),
        "MigrationTimerDestinationMustBeUnique",
      )
      yield* violation(Migration.evaluate(change("Mode"), input), "MigrationTimerDispositionModeMismatch")
      yield* violation(
        Migration.evaluate(change("Omit"), input),
        "MigrationSourceTimerMustBeDispositioned",
        JSON.stringify({ statePath: "", occurrence: "Timers", key: "second" }),
      )
      const applied = yield* Migration.prepare(change("OK"), input)
      expect(applied.snapshot.timers.find((m) => m.key === "")).toMatchObject({
        ref: original.record.ref,
        deadline: 10,
      })
      expect(applied.snapshot.timers.find((m) => m.key === "second")?.status).toBe("Settled")
      expect(applied.snapshot.timers.find((m) => m.key === "second")?.deadline).toBeUndefined()
      expect(applied.snapshot.activities.find((m) => m.key === "second")?.status).toBe("Settled")
      expect(applied.snapshot.activities.find((m) => m.key === "__proto__")?.ref).toBe(
        Option.getOrThrow(input.activity(Jobs, "__proto__")).record.ref,
      )
      expect(applied.plan.map((i) => i._tag)).toEqual(["Stop", "Stop"])
    }),
)

const dormantRules = Rules.of<typeof Calendar>()
class Calendar extends State.Compound<Calendar>()("Calendar") {
  static states = States.make(() => [Active, Idle])
}
class Active extends State.Atomic<Active>()("Active") {
  static rules = dormantRules(this, ({ arm, on }) => [arm(Tick), on(Tick.Done)])
}
class Idle extends State.Atomic<Idle>()("Idle") {}
const calendar = Statechart.make(Calendar)
it.effect(
  "rejects dormant replacements, propagates timer resolution errors and validates the source before calling the declaration",
  () =>
    Effect.gen(function* () {
      const { snapshot } = yield* Simulator.make(calendar, { timers: { Tick: 30 } })
      let evaluations = 0
      const change = (active: boolean) =>
        Migration.make({
          migrationId: "calendar",
          from: calendar,
          to: calendar,
          rejection: Schema.Never,
          migrate: (s) => {
            evaluations++
            return calendar.restore({
              _tag: "Running",
              configuration: [new Calendar(), active ? new Active() : new Idle()],
              dispositions: [Migration.replace(Option.getOrThrow(s.timer(Tick)), Tick)],
            })
          },
        })
      const before = Kernel.boot(compile(calendar)).snapshot
      yield* violation(
        Migration.prepare(change(true), Migration.source({ chart: calendar, snapshot: before })),
        "InvalidMemberPhase",
      )
      yield* violation(
        Migration.evaluate(change(true), Migration.source({ chart: calendar, snapshot: before })),
        "InvalidMemberPhase",
      )
      expect(evaluations).toBe(0)
      const source = Migration.source({ chart: calendar, snapshot })
      yield* violation(Migration.prepare(change(false), source), "MigrationTimerReplacementMustBeArmed")
      expect(
        yield* Effect.flip(
          Migration.prepare(change(true), source, {
            resolveTimer: () => Effect.fail("unresolved"),
          }),
        ),
      ).toBe("unresolved")
      const stamped = yield* Migration.prepare(change(true), source, {
        resolveTimer: ({ meta, ancestry }) =>
          Effect.sync(() => {
            expect(meta.seq).toBe(snapshot.seq + 1)
            expect(ancestry).toEqual(snapshot.ancestry)
            return DateTime.makeUnsafe(300)
          }),
      })
      expect(stamped.snapshot.timers[0]?.deadline).toBe(300)
    }),
)

const Copy = Activity.make("Copy", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Struct({ file: File.Output }),
})
const archiveRules = Rules.of<typeof Archive>()
class Archive extends State.Atomic<Archive>()("Archive") {
  static rules = archiveRules(this, ({ provide }) => [provide(File)])
}
const external = Kernel.boot(compile(Statechart.make(Archive)))
const outputUse = JSON.stringify(["File", null, "Output"])
const pinned = { provider: Object.keys(external.book)[0]! }
const copyRules = Rules.of<typeof Client>()
class Client extends State.Atomic<Client>()("Client", { capacity: Schema.Int }) {
  static rules = copyRules(this, ({ provide, invoke, on }) => [
    provide(Pool, { capacity: ({ state }) => state.capacity }),
    invoke(Copy, () => ({ permit: Pool.acquire("copy") })),
    on(Copy.Done),
    on(Copy.Error),
  ])
}
const client = Statechart.make(Client, {
  input: Schema.Int,
  init: ({ input }) => [new Client({ capacity: input })],
})
function clientSource(
  capacity: number,
  status: "Authorized" | "Requested",
  use = outputUse,
  binding: Migration.BoundOutput["binding"] = pinned,
) {
  const snapshot = Kernel.boot(compile(client), capacity, {
    book: external.book,
    delegations: { [outputUse]: pinned },
    ancestors: external.snapshot.ancestry,
  }).snapshot
  const active = snapshot.activities[0]!
  return Migration.source({
    chart: client,
    snapshot,
    boundOutputs: [{ status, ref: active.ref, attempt: active.attempt, use, binding }],
  })
}
function copyChange(cancel: boolean) {
  return Migration.make({
    migrationId: "move-client",
    from: client,
    to: client,
    rejection: Schema.Never,
    migrate: (s) => {
      const member = Option.getOrThrow(s.activity(Copy))
      return client.restore({
        _tag: "Running",
        configuration: [Option.getOrThrow(s.snapshot.at(Client))],
        dispositions: [
          cancel ? Migration.cancel(member) : Migration.retain(member, Copy),
          Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), Pool),
          ...s.resourceGrants.map((g) =>
            Migration.retain(Option.getOrThrow(s.resourceGrant(Pool, g.grant)), Pool),
          ),
        ],
      })
    },
  })
}
it.effect(
  "requires the original unattenuated output delegation and withdraws requests only on waiter cancellation",
  () =>
    Effect.gen(function* () {
      const active = clientSource(1, "Authorized")
      expect(active.work[0]?.status).toBe("Running")
      const running = yield* Migration.prepare(copyChange(false), active)
      expect(running.snapshot.activities).toEqual(active.snapshot.activities)
      yield* violation(
        Migration.prepare(copyChange(true), active),
        "MigrationBoundOutputObligationRequiresItsLiveAttempt",
      )
      yield* violation(
        Migration.prepare(copyChange(false), clientSource(1, "Requested")),
        "MigrationBoundOutputObligationRequiresItsLiveAttempt",
      )
      yield* violation(
        Migration.prepare(copyChange(false), clientSource(1, "Authorized", "other")),
        "MigrationBoundOutputObligationRequiresItsOutputUse",
      )
      yield* violation(
        Migration.prepare(
          copyChange(false),
          clientSource(1, "Authorized", outputUse, { ...pinned, scope: "forged" }),
        ),
        "MigrationBoundOutputObligationMustMatchItsBirthDelegation",
      )
      const waiter = clientSource(0, "Requested")
      const held = yield* Migration.prepare(copyChange(false), waiter)
      expect(held.withdrawn).toEqual([])
      expect(held.snapshot.activities[0]).toMatchObject({ status: "Waiting", ref: waiter.work[0]?.ref })
      const removed = yield* Migration.prepare(copyChange(true), waiter)
      expect(removed.withdrawn).toEqual(waiter.boundOutputs)
      expect(removed.snapshot.activities).toEqual([])
    }),
)

const workerRules = Rules.of<typeof Borrower>()
class Borrower extends State.Atomic<Borrower>()("Borrower") {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(Wait, () => ({ permit: Pool.acquire("held") })),
    on(Wait.Done),
    on(Wait.Error),
  ])
}
const borrower = Statechart.make(Borrower)
const lendingRules = Rules.of<typeof Lender>()
class Lender extends State.Atomic<Lender>()("Lender") {
  static rules = lendingRules(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),
    spawn(borrower),
  ])
}
const lender = Statechart.make(Lender)
it.effect(
  "retires a delegated holder only with acknowledged cancellation of its exact owning subtree",
  () =>
    Effect.gen(function* () {
      const parent = Kernel.boot(compile(lender)).snapshot
      const child = parent.children[0]!
      const grant = Kernel.boot(compile(borrower), undefined, {
        instanceId: Identity.child(child),
        ancestors: parent.ancestry,
        delegations: child.bindings!,
        book: parent.facets.providers,
      })
      const snapshot = new Snapshot.Frame(
        parent.program,
        parent.instanceId,
        parent.seq,
        parent.active,
        parent.data,
        { ...parent.facets, providers: grant.book },
      )
      const original = Migration.source({ chart: lender, snapshot })
      expect(original.resourceGrants[0]?.status).toBe("Granted")
      const surrender = Migration.make({
        migrationId: "close-holder",
        from: lender,
        to: lender,
        rejection: Schema.Never,
        migrate: (s) =>
          lender.restore({
            _tag: "Cancelled",
            configuration: [new Lender()],
            dispositions: [
              Migration.cancel(Option.getOrThrow(s.child(borrower))),
              Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), Pool),
              Migration.release(Option.getOrThrow(s.resourceGrant(Pool, s.resourceGrants[0]!.grant))),
            ],
          }),
      })
      yield* violation(
        Migration.prepare(surrender, original),
        "MigrationActiveChildCancellationRequiresSaga",
      )
      const cancelled = yield* Migration.prepare(surrender, original, {
        cancelChild: ({ birth }) => Effect.succeed({ status: "cancelled", birth }),
      })
      expect(cancelled.plan).toMatchObject([
        {
          _tag: "Release",
          disposition: "Cancelled",
          acquisition: { key: "held", grant: { id: original.resourceGrants[0]!.grant } },
        },
      ])
      expect(Object.values(cancelled.book)[0]?.ledger.entries).toEqual([])
      expect(cancelled.cancelled[0]?.child.instanceId).toBe(Identity.child(child))
    }),
)

class Keeper extends State.Atomic<Keeper>()("Keeper") {
  static rules = Rules.of<typeof Keeper>()(this, ({ spawn }) => [spawn(borrower)])
}
const keeper = Statechart.make(Keeper)
const Left = keeper.as("Left")
const Right = keeper.as("Right")
class Landlord extends State.Atomic<Landlord>()("Landlord") {
  static rules = Rules.of<typeof Landlord>()(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 2 }),
    spawn(Left),
    spawn(Right),
  ])
}
const landlord = Statechart.make(Landlord)
class Halved extends State.Atomic<Halved>()("Landlord") {
  static rules = Rules.of<typeof Halved>()(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 2 }),
    spawn(Right),
  ])
}
const halved = Statechart.make(Halved)
it.effect("releases a grant at any depth below the child that it cancels, and no other", () =>
  Effect.gen(function* () {
    const root = Kernel.boot(compile(landlord)).snapshot
    const births: Migration.ChildBirth[] = []
    /** Start the child, and return its first snapshot and the providers with what it holds. */
    function start(
      chart: Declaration,
      parent: Snapshot.Frame,
      member: Snapshot.Member,
      book = root.facets.providers,
    ) {
      const { attempt, bindings, key, microstep, ordinal, ref, revision } = member
      const child = { chartName: chart.name, instanceId: Identity.child(member) }
      births.push({
        parent: { chartName: parent.chartName, instanceId: parent.instanceId },
        child,
        origin: { mountId: parent.program.mounts[member.mount]!.id, ...(key !== undefined && { key }) },
        generation: { revision, microstep, ordinal },
        ref,
        attempt,
        ancestry: [...parent.ancestry, child],
      })
      return Kernel.boot(compile(chart), undefined, {
        instanceId: child.instanceId,
        ancestors: parent.ancestry,
        delegations: bindings!,
        book,
      })
    }
    let book = root.facets.providers
    for (const member of root.children) {
      const { snapshot } = start(keeper, root, member)
      book = start(borrower, snapshot, snapshot.children[0]!, book).book
    }
    const snapshot = new Snapshot.Frame(root.program, root.instanceId, root.seq, root.active, root.data, {
      ...root.facets,
      providers: book,
    })
    const source = Migration.source({ chart: landlord, snapshot, births })
    expect(source.births.map((b) => b.child.chartName)).toEqual(["Keeper", "Keeper"])
    expect(source.resourceGrants.map((g) => g.ancestors?.map((a) => a.chartName))).toEqual([
      ["Landlord", "Keeper"],
      ["Landlord", "Keeper"],
    ])
    const [left, right] = source.resourceGrants
    const evictLeft = (released: typeof left) =>
      Migration.prepare(
        Migration.make({
          migrationId: "evict-left",
          from: landlord,
          to: halved,
          rejection: Schema.Never,
          migrate: (s) =>
            halved.restore({
              _tag: "Running",
              configuration: [new Halved()],
              dispositions: [
                Migration.cancel(Option.getOrThrow(s.child(Left))),
                Migration.retain(Option.getOrThrow(s.child(Right)), Right),
                Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), Pool),
                ...s.resourceGrants.map((g) => {
                  const grant = Option.getOrThrow(s.resourceGrant(Pool, g.grant))
                  return g === released ? Migration.release(grant) : Migration.retain(grant, Pool)
                }),
              ],
            }),
        }),
        source,
        { cancelChild: ({ birth }) => Effect.succeed({ status: "cancelled", birth }) },
      )
    expect((yield* evictLeft(left)).plan).toMatchObject([
      { _tag: "Release", disposition: "Cancelled", acquisition: { grant: { id: left!.grant } } },
    ])
    yield* violation(evictLeft(right), "MigrationResourceGrantReleaseRequiresCancelledSubtree")
    // An engine that forgets the births below the children is told at once.
    expect(() => Migration.source({ chart: landlord, snapshot, births: source.births })).toThrow(
      "MigrationSourceMismatch",
    )
    const alone = Migration.source({ chart: landlord, snapshot })
    expect(alone.resourceGrants.map((g) => g.ancestors)).toEqual([undefined, undefined])
  }),
)

it.effect("carries each unconfirmed publication path once across a partially delivered outcome", () =>
  Effect.gen(function* () {
    const partial = Kernel.step(program, publishing, {
      ...started,
      _tag: "Published",
      confirmation: outputs[0]!,
    }).snapshot
    const input = Migration.source({ chart: writer, snapshot: partial })
    expect(input.publications.map((p) => p.path)).toEqual([["pages", 1]])
    const kept = yield* Migration.prepare(writerChange("Retain"), input)
    expect(kept.snapshot.activities).toEqual(partial.activities)
    expect(kept.plan).toEqual([])
    const completed = Kernel.step(program, kept.snapshot, {
      ...started,
      _tag: "Published",
      confirmation: outputs[1]!,
    })
    expect(completed.committed).toBe(true)
    expect(completed.snapshot.activities).toEqual([])
  }),
)

const Expiry = Timer.relative("Ttl", { input: Schema.String }).each("Expiries")
const PageKey = Resource.make("PageKey", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Expiry),
)
const Load = Activity.make("Load", { success: Schema.Struct({ page: PageKey.Output }) })
const cacheRules = Rules.of<typeof Cache>()
class Cache extends State.Atomic<Cache>()("Cache") {
  static rules = cacheRules(this, ({ provide, invoke, on }) => [
    provide(PageKey),
    invoke(Load),
    on(Load.Done),
    on(Load.Error),
  ])
}
const cache = Statechart.make(Cache)

it.effect(
  "retains a detached expiry after termination with its original key, generation, and deadline",
  () =>
    Effect.gen(function* () {
      const first = yield* Simulator.make(cache, { timers: { Ttl: 75 } })
      const published = Result.getOrThrow(first.resolve(Load, { page: "record" }))
      const snapshot = Result.getOrThrow(published.interrupt()).snapshot
      const input = Migration.source({ chart: cache, snapshot })
      expect(input.work).toEqual([])
      const provider = Object.values(snapshot.facets.providers)[0]!
      expect(Object.values(provider.retention)).toMatchObject([
        { key: "record", deadline: 75, detached: true },
      ])
      const change = Migration.make({
        migrationId: "cache",
        from: cache,
        to: cache,
        rejection: Schema.Never,
        migrate: (s) =>
          cache.restore({
            _tag: "Interrupted",
            configuration: [new Cache()],
            dispositions: [Migration.retain(Option.getOrThrow(s.resourceProvider(PageKey)), PageKey)],
          }),
      })
      const applied = yield* Migration.prepare(change, input, {
        resolveTimer: () => Effect.die("must reuse existing expiry"),
      })
      expect(applied.snapshot.facets.providers).toEqual(snapshot.facets.providers)
      expect(applied.plan).toEqual([])
      const abandoned = Migration.make({
        ...change,
        migrate: () => cache.restore({ _tag: "Interrupted", configuration: [new Cache()] }),
      })
      yield* violation(
        Migration.prepare(abandoned, input),
        "MigrationSourceResourceProviderMustBeDispositioned",
      )
    }),
)

class BorrowingCache extends State.Atomic<BorrowingCache>()("Cache") {
  static rules = Rules.of<typeof BorrowingCache>()(this, ({ provide, invoke, on }) => [
    provide(PageKey),
    invoke(Write),
    on(Write.Done),
    on(Write.Error),
  ])
}
const borrowingCache = Statechart.make(BorrowingCache)

it.effect("refuses to add a Resource requirement to an ended machine that still keeps a key", () =>
  Effect.gen(function* () {
    const first = yield* Simulator.make(cache, { timers: { Ttl: 75 } })
    const published = Result.getOrThrow(first.resolve(Load, { page: "record" }))
    const { snapshot } = Result.getOrThrow(published.interrupt())
    const clear = Migration.make({
      migrationId: "clear",
      from: cache,
      to: cache,
      rejection: Schema.Never,
      migrate: (s) =>
        cache.restore({
          _tag: "Interrupted",
          configuration: [],
          dispositions: [Migration.retain(Option.getOrThrow(s.resourceProvider(PageKey)), PageKey)],
        }),
    })
    const cleared: Effect.Effect<Kernel.Decision> = Migration.prepare(
      clear,
      Migration.source({ chart: cache, snapshot }),
    )
    const empty = (yield* cleared).snapshot
    expect(empty).toMatchObject({ configuration: [], facets: { delegations: {} } })
    const borrow = Migration.make({
      migrationId: "borrow",
      from: cache,
      to: borrowingCache,
      rejection: Schema.Never,
      migrate: (s) =>
        borrowingCache.restore({
          _tag: "Interrupted",
          configuration: [],
          dispositions: [Migration.retain(Option.getOrThrow(s.resourceProvider(PageKey)), PageKey)],
        }),
    })
    yield* violation(
      Migration.evaluate(borrow, Migration.source({ chart: cache, snapshot: empty })),
      "ResourceRequirementsNotClosed",
    )
    const provider = Object.values(empty.facets.providers)[0]!
    const { key, generation } = Object.values(provider.retention)[0]!
    const expired = Kernel.step(
      empty.program,
      empty,
      { _tag: "Expire", provider: provider.id, key, generation },
      { now: 75 },
    )
    expect(expired.plan).toMatchObject([{ _tag: "Settle", operation: { _tag: "Expire", key: "record" } }])
  }),
)

const MovedPage = page.as("Relocated")
const movedRules = Rules.of<typeof NewFolder>()
class NewFolder extends State.Atomic<NewFolder>()("Folder") {
  static rules = movedRules(this, ({ spawn }) => [spawn(MovedPage, () => ({ title: "unused" }))])
}
const movedFolder = Statechart.make(NewFolder)

it.effect("uses the immutable birth origin to cancel a previously renamed child", () =>
  Effect.gen(function* () {
    const move = Migration.make({
      migrationId: "move-page",
      from: folder,
      to: movedFolder,
      rejection: Schema.Never,
      migrate: (s) =>
        movedFolder.restore({
          _tag: "Running",
          configuration: [new NewFolder()],
          dispositions: [Migration.retain(Option.getOrThrow(s.child(page)), MovedPage)],
        }),
    })
    const moved = yield* Migration.prepare(move, pages)
    expect(moved.aliases).toMatchObject([{ ref: originalChild.ref, origin: pages.work[0]!.mountId }])
    expect(moved.plan).toEqual([])
    const cancel = Migration.make({
      migrationId: "cancel-page",
      from: movedFolder,
      to: movedFolder,
      rejection: Schema.Never,
      migrate: (s) =>
        movedFolder.restore({
          _tag: "Cancelled",
          configuration: [new NewFolder()],
          dispositions: [Migration.cancel(Option.getOrThrow(s.child(MovedPage)))],
        }),
    })
    const result = yield* Migration.prepare(
      cancel,
      Migration.source({ chart: movedFolder, snapshot: moved.snapshot }),
      {
        aliases: moved.aliases,
        cancelChild: ({ birth }) => Effect.succeed({ status: "cancelled", birth }),
      },
    )
    expect(result.cancelled[0]?.origin).toEqual({ mountId: pages.work[0]!.mountId })
    expect(result.cancelled[0]?.ref).toBe(originalChild.ref)
  }),
)

const Hide = Schema.TaggedStruct("Hide", {})
const shelfRules = Rules.of<typeof Shelf>()
class Shelf extends State.Compound<Shelf>()("Shelf") {
  static states = States.make(() => [Available, Retired])
}
class Available extends State.Atomic<Available>()("Available") {
  static rules = shelfRules(this, ({ provide, on }) => [provide(Pool), on(Hide, Retired)])
}
class Retired extends State.Atomic<Retired>()("Retired") {}
const shelf = Statechart.make(Shelf, { accepts: [Hide] })
class NewShelf extends State.Atomic<NewShelf>()("Shelf") {}
const withoutPool = Statechart.make(NewShelf)

const Reopen = Schema.TaggedStruct("Reopen", {})
function weightedShelf(weights: Readonly<Record<"gold" | "basic", number>>) {
  const rules = Rules.of<typeof Shelf>()
  class Shelf extends State.Compound<Shelf>()("Shelf") {
    static states = States.make(() => [Open, Shut])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ provide, invoke, on }) => [
      provide(Desks, { capacity: 1, discipline: Resource.Discipline.weightedFair({ weights }) }),
      invoke(Sit, () => ({ desk: Desks.acquire("first", { serviceClass: "gold" }) })),
      invoke(Stand, () => ({ desk: Desks.acquire("second", { serviceClass: "basic" }) })),
      on(Sit.Done),
      on(Sit.Error),
      on(Stand.Done),
      on(Stand.Error),
      on(Hide, Shut),
    ])
  }
  class Shut extends State.Atomic<Shut>()("Shut") {
    static rules = rules(this, ({ on }) => [on(Reopen, Open)])
  }
  const chart = Statechart.make(Shelf, { accepts: [Hide, Reopen] })
  return { chart, Shelf, Open, Shut }
}
const Desks = Resource.make("Desks", { key: Schema.String, resource: Schema.String }).classify(
  Resource.ServiceClass.make(["gold", "basic"]),
)
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ desk: Desks.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Stand = Sit.as("Stand")

it.effect("a weighted pool that closed empty starts level when it opens again", () =>
  Effect.gen(function* () {
    const { chart } = weightedShelf({ gold: 2, basic: 1 })
    const finishes = (run: Simulator.Simulator) =>
      Object.values(run.snapshot.facets.providers).map(({ ledger }) => ledger.entries.map((e) => e.finish))
    const open = yield* Simulator.make(chart)
    // The second request is served too, so both classes are above their start.
    const served = Result.getOrThrow(open.resolve(Sit, undefined))
    expect(finishes(served)).toEqual([[[3n, 2n]]])
    const shut = Result.getOrThrow(served.send(Hide.make({})))
    expect(finishes(shut)).toEqual([[]])
    const again = Result.getOrThrow(shut.send(Reopen.make({})))
    expect(finishes(again)).toEqual([
      [
        [1n, 2n],
        [3n, 2n],
      ],
    ])
  }),
)

it.effect("refuses new weights while a pool is open, and starts every class level once it was empty", () =>
  Effect.gen(function* () {
    const from = weightedShelf({ gold: 2, basic: 1 })
    const change = (to: ReturnType<typeof weightedShelf>, open: boolean) =>
      Migration.make({
        migrationId: "weights",
        from: from.chart,
        to: to.chart,
        rejection: Schema.Never,
        migrate: (source) =>
          to.chart.restore({
            _tag: "Running",
            configuration: [new to.Shelf(), open ? new to.Open() : new to.Shut()],
            dispositions: open
              ? [
                  Migration.retain(Option.getOrThrow(source.resourceProvider(Desks)), Desks),
                  ...source.resourceGrants.map(({ grant }) =>
                    Migration.retain(Option.getOrThrow(source.resourceGrant(Desks, grant)), Desks),
                  ),
                  Migration.retain(Option.getOrThrow(source.activity(Sit)), Sit),
                  Migration.retain(Option.getOrThrow(source.activity(Stand)), Stand),
                ]
              : [],
          }),
      })
    const finishes = (book: ResourceProtocol.LedgerTable) =>
      Object.values(book).map(({ ledger }) => [ledger.policy, ledger.entries.map((e) => e.finish)])
    const equal = weightedShelf({ gold: 1, basic: 1 })
    const running = yield* Simulator.make(from.chart)
    const { providers } = running.snapshot.facets
    const charged = [
      [
        Resource.Discipline.weightedFair({ weights: { gold: 2, basic: 1 } }),
        [
          [1n, 2n],
          [3n, 2n],
        ],
      ],
    ]
    expect(finishes(providers)).toEqual(charged)

    // Both classes have a request in the pool, one of them waiting.
    const source = Migration.source({ chart: from.chart, snapshot: running.snapshot })
    const kept = yield* Migration.prepare(change(weightedShelf({ gold: 2, basic: 1 }), true), source)
    expect(finishes(kept.book)).toEqual(charged)
    yield* violation(Migration.prepare(change(equal, true), source), "MigrationResourceProviderMismatch")

    const shut = Result.getOrThrow(running.send(Hide.make({}))).snapshot
    const moved = yield* Migration.prepare(
      change(equal, false),
      Migration.source({ chart: from.chart, snapshot: shut }),
    )
    // The closed pool keeps its old policy, with no live coordinates.
    expect(finishes(moved.book)).toEqual([[charged[0]![0], []]])
    const reopened = Kernel.step(compile(equal.chart), moved.snapshot, {
      _tag: "Event",
      event: Reopen.make({}),
    })
    expect(finishes(reopened.book)).toEqual([
      [
        Resource.Discipline.weightedFair({ weights: { gold: 1, basic: 1 } }),
        [
          [1n, 1n],
          [2n, 1n],
        ],
      ],
    ])
  }),
)

it.effect(
  "allows an unused closed provider to disappear but protects the same address while a publication is due",
  () =>
    Effect.gen(function* () {
      const initial = yield* Simulator.make(shelf)
      const snapshot = Result.getOrThrow(initial.send(Hide.make({}))).snapshot
      const provider = Object.values(snapshot.facets.providers)[0]!
      expect(provider.open).toBe(false)
      const retire = Migration.make({
        migrationId: "remove-pool",
        from: shelf,
        to: withoutPool,
        rejection: Schema.Never,
        migrate: (s) =>
          withoutPool.restore({
            _tag: "Running",
            configuration: [new NewShelf()],
            dispositions: s.publications.map(Migration.publish),
          }),
      })
      const clean = Migration.source({ chart: shelf, snapshot })
      expect(Option.isNone(clean.resourceProvider(Pool))).toBe(true)
      const retired = yield* Migration.prepare(retire, clean)
      expect(retired.book).toEqual({})
      const due = Migration.source({
        chart: shelf,
        snapshot,
        publications: [{ id: "pending", provider: provider.id, path: ["page"] }],
      })
      expect(Option.isSome(due.resourceProvider(Pool))).toBe(true)
      yield* violation(
        Migration.prepare(retire, due),
        "MigrationSourceResourceProviderMustBeDispositioned",
        JSON.stringify({ statePath: "Available", occurrence: "Pool", key: null }),
      )
      const stay = Migration.make({
        migrationId: "keep-pool",
        from: shelf,
        to: shelf,
        rejection: Schema.Never,
        migrate: (s) =>
          shelf.restore({
            _tag: "Running",
            configuration: [new Shelf(), new Retired()],
            dispositions: [
              Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), Pool),
              ...s.publications.map(Migration.publish),
            ],
          }),
      })
      const kept = yield* Migration.prepare(stay, due)
      expect(kept.book[provider.id]).toEqual(provider)
    }),
)

it.effect(
  "keeps a provider with the same contract version, or without two versions only the same Resource",
  () =>
    Effect.gen(function* () {
      const kiosk = (
        pool: Resource.Site<Resource.Base<"Pool", Pick<Resource.Spec, "key" | "resource">>, "Pool">,
      ) => {
        const rules = Rules.of<typeof Kiosk>()
        class Kiosk extends State.Atomic<Kiosk>()("Kiosk") {
          static rules = rules(this, ({ provide }) => [provide(pool)])
        }
        return { chart: Statechart.make(Kiosk), Kiosk, pool }
      }
      const from = kiosk(Pool)
      const same = kiosk(Pool)
      const other = kiosk(Resource.make("Pool", { key: Schema.String, resource: Schema.String }))
      const { snapshot } = yield* Simulator.make(from.chart)
      const keep = (to: typeof from, old: Migration.Manifest, next: Migration.Manifest) =>
        Migration.prepare(
          Migration.make({
            migrationId: "keep-pool",
            from: from.chart,
            to: to.chart,
            rejection: Schema.Never,
            migrate: (s) =>
              to.chart.restore({
                _tag: "Running",
                configuration: [new to.Kiosk()],
                dispositions: [Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), to.pool)],
              }),
          }),
          { ...Migration.source({ chart: from.chart, snapshot }), manifest: old },
          { manifest: next },
        )
      const { manifest } = compile(from.chart)
      const id = manifest.mounts[0]!.id
      const release = (version?: string) =>
        Migration.versioned(manifest, {
          release: "r",
          build: "a",
          ...(version && { providers: { [id]: version } }),
        })
      const detail = JSON.stringify({ statePath: "", occurrence: "Pool", key: null })
      const kept = [release("1"), release("1")] as const
      expect(Object.values((yield* keep(same, ...kept)).book)).toHaveLength(1)
      expect(Object.values((yield* keep(other, ...kept)).book)).toHaveLength(1)
      for (const changed of [
        { key: Schema.Finite },
        { resource: Schema.Finite },
        { material: Schema.Finite },
        { acquisitionError: Schema.String },
        { preparationError: Schema.String },
      ]) {
        const incompatible = kiosk(
          Resource.make("Pool", { key: Schema.String, resource: Schema.String, ...changed }),
        )
        yield* violation(keep(incompatible, ...kept), "MigrationResourceProviderMismatch", detail)
      }
      yield* violation(keep(same, release("1"), release("2")), "MigrationResourceProviderMismatch", detail)
      for (const [old, next] of [
        [manifest, manifest],
        [manifest, release("1")],
        [release("1"), manifest],
        [release(), release("1")],
        [release("1"), release()],
      ] as const) {
        expect(Object.values((yield* keep(same, old, next)).book)).toHaveLength(1)
        yield* violation(keep(other, old, next), "MigrationResourceProviderMismatch", detail)
      }
    }),
)

it.effect("refuses an exchange of two occupied provider addresses", () => {
  const a = Pool.as("A")
  const b = Pool.as("B")
  class Exchange extends State.Atomic<Exchange>()("Exchange") {
    static rules = Rules.of<typeof Exchange>()(this, ({ provide }) => [provide(a), provide(b)])
  }
  const chart = Statechart.make(Exchange)
  const swap = Migration.make({
    from: chart,
    to: chart,
    migrationId: "swap",
    rejection: Schema.Never,
    migrate: (s) =>
      chart.restore({
        _tag: "Running",
        configuration: [new Exchange()],
        dispositions: [
          Migration.retain(Option.getOrThrow(s.resourceProvider(a)), b),
          Migration.retain(Option.getOrThrow(s.resourceProvider(b)), a),
        ],
      }),
  })
  const snapshot = Kernel.boot(compile(chart)).snapshot
  return violation(
    Migration.prepare(swap, Migration.source({ chart, snapshot })),
    "MigrationResourceProviderMismatch",
  )
})
