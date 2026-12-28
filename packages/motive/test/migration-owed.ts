import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart } from "@radiantops/motive"

export const Lease = Resource.make("Lease", { key: Schema.String, resource: Schema.String })
const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Save = Activity.make("Save", {
  input: Schema.Struct({ lease: Lease.Input }),
  success: Schema.Struct({ file: File.Output }),
})
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = Rules.of<typeof Writer>()(this, ({ provide, invoke, on }) => [
    provide(Lease),
    provide(File),
    invoke(Save, () => ({ lease: Lease.acquire("desk") })),
    on(Save.Done),
    on(Save.Error),
  ])
}
/** The same providers, and nothing that uses them. */
class Idle extends State.Atomic<Idle>()("Writer") {
  static rules = Rules.of<typeof Idle>()(this, ({ provide }) => [provide(Lease), provide(File)])
}
const writer = Statechart.make(Writer)
export const idle = Statechart.make(Idle)
export const target = { chartName: "Writer", instanceId: "one" }
export const stop = {
  instanceId: target.instanceId,
  declaration: Migration.make({
    from: writer,
    to: idle,
    migrationId: "stop",
    rejection: Schema.Never,
    migrate: (source) =>
      idle.restore({
        _tag: "Running",
        configuration: [new Idle()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(Lease)), Lease),
          Migration.retain(Option.getOrThrow(source.resourceProvider(File)), File),
          ...Option.toArray(source.activity(Save)).map(Migration.cancel),
          ...source.publications.map(Migration.publish),
          ...source.resourceGrants.map(({ grant }) =>
            Migration.retain(Option.getOrThrow(source.resourceGrant(Lease, grant)), Lease),
          ),
        ],
      }),
  }),
}
/** The Activity stops in the given call, which leaves that call owed. */
export const setup = (during: "prepare" | "settle" = "prepare") =>
  Effect.gen(function* () {
    const calls: string[] = []
    const call = (name: string) => Effect.sync(() => void calls.push(name))
    const reached = yield* Deferred.make<void>()
    const hang = Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
    let settles = 0
    const lease = Lease.toLayer(
      Lease.of({
        acquire: ({ key }) => Effect.succeed(key),
        release: () => Effect.void,
        releaseGrant: ({ disposition }) => call("releaseGrant " + disposition),
      }),
    )
    const file = File.toLayer(
      File.of({
        prepare: ({ material }) => (during === "prepare" ? hang : Effect.succeed(material)),
        abandon: () => call("abandon"),
        settle: () => Effect.suspend(() => (++settles === 1 ? hang : call("settle"))),
      }),
    )
    const old = yield* writer
      .registration({ activities: { Save: () => Effect.succeed({ file: "draft" }) } })
      .pipe(Effect.provide(Layer.merge(lease, file)))
    return { calls, stopped: Deferred.await(reached), lease, file, old }
  })

const Shared = Lease.slot("Shared")
export class Bank extends State.Atomic<Bank>()("Bank") {
  static rules = Rules.of<typeof Bank>()(this, ({ provide }) => [provide(Lease)])
}
export const bank = Statechart.make(Bank)
export const desk = bank.resource(Lease)
const Borrow = Activity.make("Borrow", {
  input: Schema.Struct({ lease: Lease.Input }),
  success: Schema.Void,
})
class Borrower extends State.Atomic<Borrower>()("Borrower") {
  static rules = Rules.of<typeof Borrower>()(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ lease: Lease.acquire("desk") })).using(Shared),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
/** Holds a lease from the bank, which is another machine. */
export const borrower = Statechart.make(Borrower)
export const close = {
  instanceId: "bank",
  declaration: Migration.make({
    from: bank,
    to: bank,
    migrationId: "close",
    rejection: Schema.Never,
    migrate: (source) =>
      bank.restore({
        _tag: "Running",
        configuration: [new Bank()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(Lease)), Lease),
          ...source.resourceGrants.map(({ grant }) =>
            Migration.retain(Option.getOrThrow(source.resourceGrant(Lease, grant)), Lease),
          ),
        ],
      }),
  }),
}

class Reader extends State.Atomic<Reader>()("Reader") {
  static rules = Rules.of<typeof Reader>()(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ lease: Lease.acquire("desk") })),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
export const reader = Statechart.make(Reader)
export const readOn = Migration.make({
  from: reader,
  to: reader,
  migrationId: "read-on",
  rejection: Schema.Never,
  migrate: (source) =>
    reader.restore({
      _tag: "Running",
      configuration: [new Reader()],
      dispositions: Option.toArray(source.activity(Borrow)).map(Migration.cancel),
    }),
})
class Lender extends State.Atomic<Lender>()("Lender") {
  static rules = Rules.of<typeof Lender>()(this, ({ provide, spawn }) => [provide(Lease), spawn(reader)])
}
class Alone extends State.Atomic<Alone>()("Lender") {
  static rules = Rules.of<typeof Alone>()(this, ({ provide }) => [provide(Lease)])
}
export const lender = Statechart.make(Lender)
export const alone = Statechart.make(Alone)
export const dismiss = {
  instanceId: "lender",
  declaration: Migration.make({
    from: lender,
    to: alone,
    migrationId: "alone",
    rejection: Schema.Never,
    migrate: (source) =>
      alone.restore({
        _tag: "Running",
        configuration: [new Alone()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(Lease)), Lease),
          Migration.cancel(Option.getOrThrow(source.child(reader))),
          ...source.resourceGrants.map(({ grant }) =>
            Migration.release(Option.getOrThrow(source.resourceGrant(Lease, grant))),
          ),
        ],
      }),
  }),
}
