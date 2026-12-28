import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"

const Say = Schema.TaggedStruct("Say", {})
const Said = Schema.TaggedStruct("Said", {})
const Close = Schema.TaggedStruct("Close", {})
const Break = Schema.TaggedStruct("Break", {})
const Rest = Schema.TaggedStruct("Rest", {})
const Pen = Resource.make("Pen", { key: Schema.String, resource: Schema.String })
const Write = Activity.make("Write", {
  input: Schema.Struct({ pen: Pen.Input }),
  success: Schema.Void,
})

class Helper extends State.Atomic<Helper>()("Helper") {
  static rules = Rules.of<typeof Helper>()(this, ({ invoke, on }) => [
    invoke(Write, () => ({ pen: Pen.acquire("helper") })),
    on([Write.Done, Write.Error]),
  ])
}
const helper = Statechart.make(Helper)
class Clerk extends State.Atomic<Clerk>()("Clerk") {
  static rules = Rules.of<typeof Clerk>()(this, ({ invoke, on, spawn }) => [
    spawn(helper),
    on(helper.Defect),
    invoke(Write, () => ({ pen: Pen.acquire("clerk") })),
    on([Write.Done, Write.Error]),
  ])
}
const clerk = Statechart.make(Clerk)
const deskRules = Rules.of<typeof Desk>()
/** All three machines write with a Pen of the desk. */
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Busy, Resting, Closed, Broken])
  static rules = deskRules(this, ({ on, provide }) => [provide(Pen), on(Say).emit(Said)])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = deskRules(this, ({ invoke, on, spawn }) => [
    spawn(clerk),
    on(clerk.Defect),
    invoke(Write, () => ({ pen: Pen.acquire("desk") })),
    on([Write.Done, Write.Error]),
    on(Close, Closed),
    on(Break, Broken),
    on(Rest, Resting),
  ])
}
class Resting extends State.Atomic<Resting>()("Resting") {}
class Closed extends State.Done<Closed>()("Closed") {}
class Broken extends State.Error<Broken>()("Broken") {}
const desk = Statechart.make(Desk, { accepts: [Say, Close, Break, Rest] })
export const target = { chartName: desk.name, instanceId: "one" }

/** Moves the desk to `Resting`, without its child and its Activity. */
export const dismiss = {
  instanceId: target.instanceId,
  declaration: Migration.make({
    from: desk,
    to: desk,
    migrationId: "dismiss",
    rejection: Schema.Never,
    migrate: (source) =>
      desk.restore({
        _tag: "Running",
        configuration: [new Desk(), new Resting()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(Pen)), Pen),
          Migration.cancel(Option.getOrThrow(source.child(clerk))),
          Migration.cancel(Option.getOrThrow(source.activity(Write))),
          ...source.resourceGrants.map(({ grant }) =>
            Migration.retain(Option.getOrThrow(source.resourceGrant(Pen, grant)), Pen),
          ),
        ],
      }),
  }),
}

/** What fails after the desk has left its child: the notification of the desk, or
 * the `releaseGrant` of the desk or of the clerk. */
const failures = ["notification", "desk", "clerk"] as const
type Failure = (typeof failures)[number]
const ways = [
  "ends",
  "ends with an error",
  "is interrupted",
  "is interrupted while it is parked",
  "goes on without it",
  "is migrated",
] as const
type Way = (typeof ways)[number]

/** The handlers of the three charts, and what they have done. */
export class Record {
  readonly log: string[] = []
  /** What fails, until somebody repairs it. */
  broken: readonly Failure[] = []
  /** The notification waits for this before it fails or arrives. */
  due = Deferred.makeUnsafe<void>()
  readonly defect = Deferred.makeUnsafe<void>()
  readonly failed = new Set<string>()
  private readonly writers = new Map<string, string>()
  private readonly freed = new Set<string>()
  private note = (line: string) => Effect.sync(() => void this.log.push(line))
  private fail = (what: Failure) =>
    Effect.suspend(() => {
      if (!this.broken.includes(what)) return Effect.void
      this.failed.add(what)
      return Effect.die(new Error("Out of order"))
    })
  private pens = Pen.toLayer(
    Pen.of({
      acquire: ({ grant, key }) =>
        Effect.as(
          Effect.sync(() => this.writers.set(grant.id, key)),
          key,
        ),
      release: () => Effect.void,
      // A machine that starts again repeats this for the same grant and commit.
      releaseGrant: ({ grant, commit }) =>
        Effect.suspend(() => {
          const who = this.writers.get(grant.id)
          const call = JSON.stringify([grant.id, commit])
          if (this.freed.has(call)) return Effect.void
          return Effect.andThen(
            this.fail(who as Failure),
            Effect.suspend(() => {
              this.freed.add(call)
              return this.note(who + " free")
            }),
          )
        }),
    }),
  )
  private activities = {
    Write: ({ input }: { readonly input: { readonly pen: string } }) =>
      this.note(input.pen + " writes").pipe(
        Effect.andThen(
          input.pen === "desk"
            ? Effect.andThen(Deferred.await(this.defect), Effect.die("decision defect"))
            : Effect.never,
        ),
        Effect.ensuring(this.note(input.pen + " stops")),
      ),
  }
  readonly charts = Layer.mergeAll(
    helper.toLayer({ activities: this.activities }),
    clerk.toLayer({ activities: this.activities }),
    desk
      .toLayer({
        activities: this.activities,
        emits: {
          Said: () => Deferred.await(this.due).pipe(Effect.andThen(this.fail("notification"))),
        },
      })
      .pipe(Layer.provide(this.pens)),
  )
  until(what: string, ready: () => boolean) {
    return Effect.sleep(5).pipe(
      Effect.repeat({ until: ready }),
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.die(new Error("Expected " + what + " in " + this.log.join(", "))),
      }),
    )
  }
  logged(...lines: readonly string[]) {
    return this.until(lines.join(", "), () => lines.every((line) => this.log.includes(line)))
  }
}

/** Delay a Stop at the sender whose external work fails. */
export const parks = (failure: Failure) => (failure === "clerk" ? clerk.name : desk.name)
type Refusal = { readonly _tag: string; readonly operation?: string }
type Migrate<E, R> = Effect.Effect<{ readonly _tag: string }, E, R>
/** The desk leaves its child, and `failure` is broken for good. */
export const leave = <E = never, R = never>(
  record: Record,
  way: Way,
  failure: Failure,
  migrate?: Migrate<E, R>,
) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const send = (_tag: string) => engine.send(desk.name, target.instanceId, { _tag })
    yield* engine.start(desk.name, target.instanceId)
    yield* record.logged("desk writes", "clerk writes", "helper writes")
    const children = yield* engine.snapshot(desk.name, target.instanceId)
    const clerkId = Identity.child(children.children[0]!)
    const below = yield* engine.snapshot(clerk.name, clerkId)
    const parked = way === "is interrupted while it is parked"
    record.broken = [failure]
    if (failure === "notification") yield* send("Say")
    if (parked) {
      yield* Deferred.succeed(record.defect, undefined)
      const [incident] = yield* ops
        .listParked(desk.name)
        .pipe(Effect.repeat({ until: (items) => !!items.length, schedule: Schedule.spaced(5) }))
      yield* ops.interruptParked({ target, expectedIncidentId: incident!.incidentId })
    } else if (way === "is interrupted") yield* engine.interrupt(desk.name, target.instanceId)
    else if (way === "is migrated") yield* migrate ?? Effect.die(new Error("No migration"))
    else yield* send(way === "ends" ? "Close" : way === "ends with an error" ? "Break" : "Rest")
    yield* Deferred.succeed(record.due, undefined)
    return { clerkId, helperId: Identity.child(below.children[0]!) }
  })
type Children = { readonly clerkId: string; readonly helperId: string }
const cancelled = (...children: readonly (readonly [chart: string, id: string])[]) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    for (const child of children) {
      const ended = yield* engine
        .snapshot(...child)
        .pipe(Effect.repeat({ until: ({ _tag }) => _tag !== "Running" }), Effect.timeout("10 seconds"))
      expect(ended._tag).toBe("Cancelled")
    }
  })
/** Each Pen is given back once after its writer stops, independently of other destinations. */
export const stopped = (record: Record, failure: Failure, { clerkId, helperId }: Children) =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    yield* record.until(failure, () => record.failed.has(failure))
    for (const chart of [desk, clerk, helper]) expect(yield* ops.listParked(chart.name)).toEqual([])
    yield* cancelled([helper.name, helperId], [clerk.name, clerkId])
    yield* record.logged("helper stops", "clerk stops")
    record.broken = []
    yield* record.logged("helper free", "clerk free", "desk free")
    for (const who of ["helper", "clerk", "desk"]) {
      const lines = record.log.filter((line) => line.startsWith(who))
      expect(lines.slice(-2)).toEqual([who + " stops", who + " free"])
      expect(lines.filter((line) => line.endsWith("free"))).toHaveLength(1)
    }
  })

type Services = Engine.StatechartEngine | Engine.StatechartOps
/** `host` runs the charts. It must deliver no `Stop` of the machine `late` before
 * its first delivery fails, as if the runner of the child had answered late. */
export function stopChildren<E, R = never, Refused extends Refusal = never>(
  host: (test: string, record: Record, late: string) => Layer.Layer<Services | R, E>,
  /** Applies `dismiss`. The memory engine has no migrations. */
  migrate?: Migrate<Refused, R>,
) {
  // A migration first stops the child and interrupts the Activity, and can refuse
  // after that: the Pens of the child have come back meanwhile, or the Activity of
  // a try that was refused has started again.
  const move =
    migrate &&
    Effect.retry(migrate, {
      while: (error) =>
        error._tag === "MigrationSourceChanged" || error.operation === "MigrationProviderChanged",
      schedule: Schedule.spaced(20),
    })
  for (const way of ways)
    for (const failure of failures) {
      if (way === "is migrated" && !migrate) continue
      const what = failure === "notification" ? "a notification" : `the releaseGrant of the ${failure}`
      const title = `a machine that ${way} stops its child while ${what} fails`
      it.live(title, () =>
        Effect.suspend(() => {
          const record = new Record()
          return leave(record, way, failure, move).pipe(
            Effect.flatMap((children) => stopped(record, failure, children)),
            Effect.provide(host(title, record, parks(failure))),
          )
        }),
      )
    }
}

/** The runner stops after the first delivery fails and before the `Stop` has arrived.
 * `first` must deliver no `Stop` of the desk. */
export function stopsLater<E, E1, R>(
  title: string,
  first: (record: Record) => Layer.Layer<Services, E, R>,
  second: (record: Record) => Layer.Layer<Services, E, R>,
  storage: Layer.Layer<R, E1>,
) {
  it.live(title, () =>
    Effect.suspend(() => {
      const record = new Record()
      return Effect.gen(function* () {
        const children = yield* leave(record, "ends", "desk").pipe(
          Effect.tap(() => record.until("desk failure", () => record.failed.has("desk"))),
          Effect.provide(first(record), { local: true }),
        )
        expect(record.log).not.toContain("clerk free")
        yield* stopped(record, "desk", children).pipe(Effect.provide(second(record), { local: true }))
      }).pipe(Effect.provide(storage))
    }),
  )
}
