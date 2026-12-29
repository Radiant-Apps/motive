import {
  type Frame,
  Activity,
  Resource,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Cause, Effect, Option, Result, Schema } from "effect"

const Begin = Schema.TaggedStruct("Begin", { key: Schema.String })
const Retry = Schema.TaggedStruct("Retry", {})
const InvalidMarkup = Schema.TaggedStruct("InvalidMarkup", { line: Schema.Int })
const RateLimited = Schema.TaggedStruct("RateLimited", { retryAfterSec: Schema.Int })
const Unreadable = Schema.TaggedStruct("Unreadable", { key: Schema.String })
const Conflict = Schema.TaggedStruct("Conflict", { at: Schema.Int })
const Draft = Resource.make("Draft", {
  key: Schema.String,
  resource: Schema.String,
  acquisitionError: Unreadable,
})
const Archive = Resource.make("Archive", {
  key: Schema.String,
  resource: Schema.String,
  material: Schema.String,
  preparationError: Conflict,
})
export const Publish = Activity.make("Publish", {
  input: Schema.Struct({ draft: Draft.Input }),
  success: Schema.Struct({ revision: Archive.Output }),
  error: Schema.Union([InvalidMarkup, RateLimited]),
})
const unavailable = Resource.Unavailable(Draft)
const refused = Resource.PublicationRefused(Archive)
const failure = Schema.Union([InvalidMarkup, RateLimited, Unreadable, Conflict, unavailable, refused])
// Keep the actual delivered failure, including the cause produced by admission
// when the simulator never gets a reject call.
const evidence = Schema.Struct({ error: failure, cause: Schema.Cause(failure, Schema.Defect()) })
const key = "draft-42"
export const failures = [
  { id: "InvalidMarkup", error: InvalidMarkup.make({ line: 14 }) },
  { id: "RateLimited 10s", error: RateLimited.make({ retryAfterSec: 10 }) },
  { id: "RateLimited 120s", error: RateLimited.make({ retryAfterSec: 120 }) },
  { id: "Unreadable", error: Unreadable.make({ key }) },
  { id: "Conflict", error: Conflict.make({ at: 7 }) },
  {
    id: "ResourceUnavailable",
    error: unavailable.make({ resource: "Draft", key, permits: 1, path: ["draft"], reason: "Expired" }),
  },
  {
    id: "ResourcePublicationRefused",
    error: refused.make({ resource: "Archive", reason: "Unauthorized" }),
  },
]
interface Options {
  readonly mode: "exhaustive" | "guarded"
  readonly draftCapacity: 1 | 0
}
function makePublisherChart({ mode, draftCapacity }: Options) {
  const rules = Rules.of<typeof Publisher>()
  class Publisher extends State.Compound<Publisher>()("Publisher") {
    static states = States.make(() => [
      Idle,
      Publishing,
      Published,
      NeedsEdit,
      InfraBlocked,
      ManualReview,
      RetryReady,
    ])
    static rules = rules(this, ({ provide }) => [
      provide(Draft, { capacity: draftCapacity }),
      provide(Archive),
    ])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = rules(this, ({ on }) => [on(Begin, Publishing, ({ event }) => ({ key: event.key }))])
  }
  class Publishing extends State.Atomic<Publishing>()("Publishing", { key: Schema.String }) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Publish, ({ state }) => ({ draft: Draft.acquire(state.key) })),
      on(Publish.Done, Published, ({ event }) => ({ revision: event.value.revision })),
      on(Publish.Error, ({ match }) => {
        const rest = match
          .tag("InvalidMarkup", (then) =>
            then(NeedsEdit, ({ event }) => ({ error: event.error, cause: event.cause })),
          )
          .tag(["ResourceUnavailable", "ResourcePublicationRefused"], (then) =>
            then(InfraBlocked, ({ event }) => ({ error: event.error, cause: event.cause })),
          )
        return mode === "exhaustive"
          ? rest
              .tag(["RateLimited", "Unreadable", "Conflict"], (then) =>
                then(ManualReview, ({ event }) => ({ error: event.error, cause: event.cause })),
              )
              .exhaustive()
          : rest
              .when(
                ({ event }) => event.error._tag === "RateLimited" && event.error.retryAfterSec <= 30,
                (then) => then(RetryReady, ({ event }) => ({ error: event.error, cause: event.cause })),
              )
              .orElse((then) =>
                then(ManualReview, ({ event }) => ({ error: event.error, cause: event.cause })),
              )
      }),
    ])
  }
  class Published extends State.Done<Published>()(
    "Published",
    Schema.Struct({ revision: Schema.String }),
  ) {}
  class NeedsEdit extends State.Atomic<NeedsEdit>()("NeedsEdit", evidence) {
    static rules = rules(this, ({ on }) => [on(Retry, Publishing, () => ({ key }))])
  }
  class InfraBlocked extends State.Atomic<InfraBlocked>()("InfraBlocked", evidence) {
    static rules = rules(this, ({ on }) => [on(Retry, Publishing, () => ({ key }))])
  }
  class ManualReview extends State.Atomic<ManualReview>()("ManualReview", evidence) {
    static rules = rules(this, ({ on }) => [on(Retry, Publishing, () => ({ key }))])
  }
  class RetryReady extends State.Atomic<RetryReady>()("RetryReady", evidence) {
    static rules = rules(this, ({ on }) => [on(Retry, Publishing, () => ({ key }))])
  }
  return Statechart.make(Publisher, { accepts: [Begin, Retry] })
}
const charts = {
  exhaustive: [
    makePublisherChart({ mode: "exhaustive", draftCapacity: 0 }),
    makePublisherChart({ mode: "exhaustive", draftCapacity: 1 }),
  ],
  guarded: [
    makePublisherChart({ mode: "guarded", draftCapacity: 0 }),
    makePublisherChart({ mode: "guarded", draftCapacity: 1 }),
  ],
} as const
type Run = Simulator.Simulator<ReturnType<typeof makePublisherChart>>
interface StateOfPublisher extends Options {
  readonly run: Run
}
export interface PublisherCursor extends Options {
  readonly view: ReturnType<typeof publisherView>
  readonly trace: readonly Simulator.TraceEntry[]
  readonly step: (id: string) => PublisherCursor
}
function cursor(state: StateOfPublisher): PublisherCursor {
  const { mode, draftCapacity, run } = state
  const current: PublisherCursor = {
    mode,
    draftCapacity,
    trace: run.trace,
    view: publisherView(state.run),
    step(id) {
      const next = publish(state, id)
      return next === state ? current : cursor(next)
    },
  }
  return current
}
export function startPublisher(
  mode: Options["mode"] = "exhaustive",
  draftCapacity: Options["draftCapacity"] = 1,
): PublisherCursor {
  return cursor(start(mode, draftCapacity))
}

function start(mode: Options["mode"], draftCapacity: Options["draftCapacity"]): StateOfPublisher {
  const run = Effect.runSync(Simulator.make(charts[mode][draftCapacity]))
  const state = { mode, draftCapacity, run }
  return draftCapacity ? publish(state, "Begin") : state
}
function publish(state: StateOfPublisher, action: string): StateOfPublisher {
  const { mode, draftCapacity, run } = state
  if (action === "lock") return start(mode, draftCapacity ? 0 : 1)
  if (action === "exhaustive" || action === "guarded") {
    if (action === mode) return state
    const fresh = start(action, draftCapacity)
    const { delivered } = publisherView(state.run)
    if (!delivered) return fresh
    if (!draftCapacity) return publish(fresh, "Begin")
    return { ...fresh, run: Result.getOrThrow(fresh.run.reject(Publish, delivered.cause)) }
  }
  const current = run.snapshot.configuration.at(-1)
  if (action === "Begin" && !draftCapacity && current === "InfraBlocked")
    return publish(start(mode, 0), "Begin")
  if (action === "Begin" && current === "Idle")
    return { ...state, run: Result.getOrThrow(run.send(Begin.make({ key }))) }
  if (!draftCapacity) return state
  const choice = failures.find((f) => f.id === action)
  if (!choice && action !== "Retry") return state
  const ready = current === "Publishing" ? run : Result.getOrThrow(run.send(Retry.make({})))
  if (choice) return { ...state, run: Result.getOrThrow(ready.reject(Publish, Cause.fail(choice.error))) }
  return ready === run ? state : { ...state, run: ready }
}
function publisherView({ snapshot, trace }: { snapshot: Frame; trace: readonly Simulator.TraceEntry[] }) {
  const state = snapshot.states.at(-1)
  const delivered = Schema.is(evidence)(state) ? state : undefined
  const winner = trace
    .at(-1)
    ?.step?.trace?.flatMap((row) => row.winners)
    .find((w) => w.branch !== undefined)
  const nodes = snapshot.program.nodes
  const dispatch = nodes.find((n) => n.tag === "Publishing")!.dispatch
  const remaining = new Set<string>(failure.members.map((member) => String(member.fields._tag.ast.literal)))
  const arms = Object.values(dispatch)
    .flat()
    .filter((edge) => edge.branch !== undefined)
    .map((edge) => {
      for (const tag of edge.labels ?? []) remaining.delete(tag)
      const syntax = edge.labels
        ? ".tag(" +
          JSON.stringify(edge.labels.length === 1 ? edge.labels[0] : edge.labels).replaceAll(",", ", ") +
          ")"
        : edge.guards.length
          ? '.when(({ event: { error } }) => error._tag === "RateLimited" && error.retryAfterSec <= 30)'
          : ".orElse()"
      return { syntax, target: nodes[edge.targets[0]!]!.tag, remaining: [...remaining] }
    })
  return {
    arms,
    winner,
    delivered,
    retained: delivered && Option.isSome(Cause.findErrorOption(delivered.cause)),
    path: snapshot.configuration.at(-1)!,
    seq: snapshot.seq,
    running: snapshot.activities[0]?.status === "Running",
  }
}
