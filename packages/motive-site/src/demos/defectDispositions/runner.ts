import { Activity, Rules, State, Statechart, StatechartEngine as Engine, States } from "@radiantops/motive"
import { Deferred, Effect, Schedule, Schema } from "effect"

const Publish = Activity.make("Publish", { success: Schema.String, error: Schema.String })
const Index = Activity.make("Index", { success: Schema.Never })

export const policies = ["exact", "guarded", "parallel", "unhandled"] as const
export type Policy = (typeof policies)[number]

function release(policy: Exclude<Policy, "parallel">) {
  const count = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
  const rules = Rules.of<typeof Release>()
  class Release extends State.Compound<Release>()("Release", { exactHits: count, scopeHits: count }) {
    static states = States.make(() => [
      Publishing,
      Live,
      NeedsChanges,
      Blocked,
      Halted,
      ScopeFallback,
      IndexOffline,
    ])
    static rules = rules(this, ({ on }) => {
      const done = on(Publish.Done, Live)
      return policy === "exact" || policy === "guarded"
        ? ([done, on(State.defect(Release), IndexOffline)] as const)
        : ([done] as const)
    })
  }
  class Publishing extends State.Atomic<Publishing>()("Publishing") {
    static rules = rules(this, ({ invoke, on }) => {
      const mounts = [
        invoke(Publish),
        invoke(Index),
        on(Publish.Error, ({ match }) =>
          match
            .when(
              ({ event }) => event.error === "typo",
              (then) => then(NeedsChanges),
            )
            .when(
              ({ event }) => event.error === "forward",
              (then) => then.escalate(),
            )
            .orElse((then) => then(Blocked)),
        ),
      ] as const
      switch (policy) {
        case "exact":
          return [
            ...mounts,
            on(State.defect(Publishing), ScopeFallback),
            on(Publish.Defect, Halted),
          ] as const
        case "guarded":
          return [...mounts, on(Publish.Defect, Halted).when(() => false)] as const
        case "unhandled":
          return [...mounts, on(Publish.Defect, Halted)] as const
      }
    })
  }
  class Live extends State.Atomic<Live>()("Live") {}
  class NeedsChanges extends State.Atomic<NeedsChanges>()("NeedsChanges") {}
  class Blocked extends State.Atomic<Blocked>()("Blocked") {}
  class Halted extends State.Atomic<Halted>()("Halted") {}
  class ScopeFallback extends State.Atomic<ScopeFallback>()("ScopeFallback") {}
  class IndexOffline extends State.Atomic<IndexOffline>()("IndexOffline") {}

  return Statechart.make(Release)
}

function parallelRelease() {
  const count = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
  const rules = Rules.of<typeof Release>()
  class Release extends State.Compound<Release>()("Release", { exactHits: count, scopeHits: count }) {
    static states = States.make(() => [Active, Live, NeedsChanges, Blocked, IndexOffline])
    static rules = rules(this, ({ on }) => [on(Publish.Done, Live)])
  }
  class Active extends State.Parallel<Active>()("Active") {
    static states = States.make(() => [Work, Audit])
    static rules = rules(this, ({ on }) => [
      on(State.defect(Active), IndexOffline).update(Release, ({ target }) => ({
        scopeHits: target.scopeHits + 1,
      })),
    ])
  }
  class Work extends State.Compound<Work>()("Work") {
    static states = States.make(() => [Publishing])
  }
  class Publishing extends State.Atomic<Publishing>()("Publishing") {
    static rules = rules(this, ({ invoke, on }) => {
      const mounts = [
        invoke(Publish),
        invoke(Index),
        on(Publish.Error, ({ match }) =>
          match
            .when(
              ({ event }) => event.error === "typo",
              (then) => then(NeedsChanges),
            )
            .when(
              ({ event }) => event.error === "forward",
              (then) => then.escalate(),
            )
            .orElse((then) => then(Blocked)),
        ),
      ] as const
      return [
        ...mounts,
        on(Publish.Defect).update(Release, ({ target }) => ({ exactHits: target.exactHits + 1 })),
      ] as const
    })
  }
  class Audit extends State.Atomic<Audit>()("Audit") {}
  class Live extends State.Atomic<Live>()("Live") {}
  class NeedsChanges extends State.Atomic<NeedsChanges>()("NeedsChanges") {}
  class Blocked extends State.Atomic<Blocked>()("Blocked") {}
  class IndexOffline extends State.Atomic<IndexOffline>()("IndexOffline") {}

  return Statechart.make(Release)
}

const charts = {
  exact: release("exact"),
  guarded: release("guarded"),
  parallel: parallelRelease(),
  unhandled: release("unhandled"),
}

export function chartFor(policy: Policy): Statechart.AnyStatechart {
  return charts[policy]
}

export const triggers = ["publish", "index", "fail", "escalate"] as const
export type Trigger = (typeof triggers)[number]
type Status = "Running" | "Settled" | "Cancelled" | "Interrupted on park"
export interface Reading {
  readonly trigger: Trigger | undefined
  readonly path: string
  readonly seq: number
  readonly snapshot: string
  readonly incidentId: string | undefined
  readonly timeline: readonly number[]
  readonly parked: readonly Engine.Incident[]
  readonly publish: Status
  readonly index: Status
  readonly exactHits: number
  readonly scopeHits: number
}

const checkpoint = Schema.decodeUnknownSync(
  Schema.Struct({
    configuration: Schema.NonEmptyArray(Schema.String),
    facets: Schema.Struct({ "": Schema.Struct({ exactHits: Schema.Int, scopeHits: Schema.Int }) }),
  }),
)

function activity<E>() {
  const started = Deferred.makeUnsafe<void>()
  const stopped = Deferred.makeUnsafe<void>()
  const gate = Deferred.makeUnsafe<never, E>()
  const handler = () =>
    Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(gate)).pipe(
      Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
    )
  return { gate, handler, started: Deferred.await(started), stopped: Deferred.await(stopped) }
}

export const openRelease = (policy: Policy) =>
  Effect.gen(function* () {
    const chart = charts[policy]
    const ops = yield* Engine.StatechartOps
    const publish = activity<string>()
    const index = activity<never>()
    const handlers = { activities: { Publish: publish.handler, Index: index.handler } }
    if (policy === "parallel") yield* charts.parallel.register(handlers)
    else yield* charts[policy].register(handlers)
    const client = (yield* chart.client)(Statechart.id("rel-1"))
    yield* client.start()
    yield* publish.started
    yield* index.started

    return (trigger?: Trigger) =>
      Effect.gen(function* () {
        switch (trigger) {
          case "publish":
            yield* Deferred.die(publish.gate, new Error("Registry 502"))
            break
          case "index":
            yield* Deferred.die(index.gate, new Error("Corrupt shard"))
            break
          case "fail":
            yield* Deferred.fail(publish.gate, "rights")
            break
          case "escalate":
            yield* Deferred.fail(publish.gate, "forward")
            break
        }
        // A parked root never commits seq 2. Wait for either the commit or the
        // incident, then probe the snapshot independently of the readable diary.
        const { entries, parked } = yield* Effect.repeat(
          Effect.gen(function* () {
            const { entries } = yield* client.timeline()
            const parked = yield* ops.listParked(chart.name)
            return { entries, parked }
          }),
          {
            until: ({ entries, parked }) => !trigger || entries.length > 1 || parked.length > 0,
            schedule: Schedule.spaced("1 millis"),
          },
        )
        const snapshot = yield* client.snapshot.pipe(
          Effect.catchTag("InstanceParked", (error) => Effect.succeed(error)),
        )
        const row = entries.at(-1)!
        const { configuration, facets } = checkpoint(row.snapshot)
        const stillActive =
          snapshot._tag === "Running" &&
          snapshot.activities.some((activity) => activity.status === "Running")
        let sibling: Status = "Running"
        if (trigger && !stillActive) {
          yield* trigger === "index" ? publish.stopped : index.stopped
          sibling = parked.length ? "Interrupted on park" : "Cancelled"
        }
        return {
          trigger,
          path: configuration.includes("Active") ? "Active" : configuration.at(-1)!,
          seq: row.seq,
          snapshot: snapshot._tag,
          incidentId: snapshot._tag === "InstanceParked" ? snapshot.incidentId : undefined,
          timeline: entries.map(({ seq }) => seq),
          parked,
          publish: trigger && trigger !== "index" ? "Settled" : sibling,
          index: trigger === "index" ? "Settled" : sibling,
          ...facets[""],
        } satisfies Reading
      })
  })
