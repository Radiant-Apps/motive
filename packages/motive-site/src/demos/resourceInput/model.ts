import {
  Activity,
  Resource,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
} from "@radiantops/motive"
import { ResourceProtocol } from "@radiantops/motive/driver"
import { Deferred, Effect, Exit, Layer, Predicate, Result, Schema, Scope } from "effect"
import { request } from "../../lessons/wave2d/lab.js"
import { serialize } from "../../lessons/wave2d/serialize.js"

const priority = Resource.ServiceClass.make(["breaking", "standard"])
const manuscript = Schema.Struct({
  title: Schema.NonEmptyString,
  body: Schema.String,
  embargoed: Schema.Boolean,
})
const Manuscript = Resource.make("Manuscript", {
  key: Schema.NonEmptyString,
  resource: manuscript,
  acquisitionError: Schema.TaggedStruct("ManuscriptMissing", { key: Schema.NonEmptyString }),
})
const Classified = Manuscript.classify(priority)
const sentinel = "The tide turned before dawn."
function documentFor(key: string) {
  return manuscript.make({
    title: key === "embargo-42" ? "The night crossing" : "Field notes · " + key,
    body: sentinel,
    embargoed: key !== "embargo-43",
  })
}

export interface Options {
  readonly permits: number
  readonly contention: "Wait" | "FailFast"
  readonly serviceClass: "breaking" | "standard"
}
export interface Review extends Options {
  readonly key: string
  readonly classified: boolean
}
export const initial: Review = {
  key: "embargo-42",
  permits: 1,
  contention: "FailFast",
  classified: false,
  serviceClass: "breaking",
}

export function project({ key, permits, contention, classified, serviceClass }: Review) {
  const marker = classified ? Classified.Input : Manuscript.Input
  const input = Schema.Struct({
    manuscript: contention === "Wait" ? marker.pipe(Resource.wait) : marker,
    rubricVersion: Schema.Int,
  })
  const ReviewManuscript = Activity.make("ReviewManuscript", {
    input,
    success: Schema.Struct({ wordCount: Schema.Int, flaggedTerms: Schema.Array(Schema.String) }),
  })
  const producer = Resource.ProducerSchemaOf(input).make({
    manuscript: classified
      ? Classified.acquire(key, { permits, serviceClass })
      : Manuscript.acquire(key, { permits }),
    rubricVersion: 2,
  })
  const rules = Rules.of<typeof Reviewing>()
  class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
    static rules = rules(this, ({ provide, invoke, on }) => [
      classified
        ? provide(Classified, { discipline: Resource.Discipline.strictPriority })
        : provide(Manuscript),
      invoke(ReviewManuscript, () => producer),
      on(ReviewManuscript.Done),
      on(ReviewManuscript.Error),
    ])
  }
  const sim = Effect.runSync(Simulator.make(Statechart.make(Reviewing)))
  const member = sim.snapshot.activities[0]!
  const codec = Resource.DurableSchemaOf(input)
  const durable = Schema.decodeUnknownSync(codec)(member.input)
  const bytes = new TextEncoder().encode(JSON.stringify(Schema.encodeSync(codec)(durable))).length
  const grant = { ...request(sim.snapshot) }
  const hooks = (classified ? Classified : Manuscript).of({
    acquire: ({ key }) => Effect.succeed(documentFor(key)),
    release: (_request) => Effect.void,
    releaseGrant: (_request) => Effect.void,
  })
  // The Simulator admits the claim. Drive the local hooks explicitly, with
  // the exact grant from that invocation and release intent from its outcome.
  function acquire() {
    const value = Effect.runSync(hooks.acquire(grant))
    const handler = Resource.HandlerSchemaOf(input).make({ ...durable, manuscript: value })
    function release() {
      const verdict = { wordCount: handler.manuscript.body.match(/\S+/gu)?.length ?? 0, flaggedTerms: [] }
      Effect.runSync(hooks.release({ ...grant, value, exit: Exit.succeed(verdict) }))
      const done = Result.getOrThrow(sim.resolve(ReviewManuscript, verdict))
      const plan = done.trace.at(-1)!.step!.plan
      const index = plan.findIndex((item) => item._tag === "Release")
      const intent = plan[index]
      if (intent?._tag !== "Release") throw new Error("Missing release")
      Effect.runSync(
        hooks.releaseGrant({
          ...grant,
          disposition: intent.disposition,
          commit: ResourceProtocol.commit(done.snapshot, done.snapshot.seq, index),
        }),
      )
    }
    return { handler, release }
  }
  return {
    producer,
    durable,
    bytes,
    acquire,
    matches: () => serialize(sim.snapshot).split(sentinel).length - 1,
  }
}

export function inspect(options: Review) {
  try {
    // A direct driver probe, separate from Activity arming. Workset constructs
    // the producer schema first and would reject an empty slug there.
    ResourceProtocol.keyId({}, Manuscript.source, options.key)
    return project(options)
  } catch (e) {
    if (Predicate.hasProperty(e, "_tag") && typeof e._tag === "string") return e._tag
    throw e
  }
}

const RevisionKey = Schema.Struct({ slug: Schema.NonEmptyString, revision: Schema.Int })
export class LiveRevision extends Schema.Class<LiveRevision, { readonly brand: unique symbol }>(
  "LiveRevision",
)(manuscript.fields) {}
const Revision = Resource.make("Manuscript", { key: RevisionKey, resource: LiveRevision }).classify(
  priority,
)
export interface Field extends Options {
  readonly slug: string
  readonly revision: number
}
export interface Comparison {
  readonly primary: Field
  readonly source: Field
  readonly reversed: boolean
}

export const presets = [
  "Canonical alias",
  "Permit mismatch",
  "Contention mismatch",
  "Class mismatch",
  "Two keys · FailFast",
  "Two keys · Wait",
] as const
export function preset(name: string): Comparison {
  const primary: Field = {
    slug: "embargo-42",
    revision: 3,
    permits: 1,
    contention: name === "Two keys · FailFast" || name === "Contention mismatch" ? "FailFast" : "Wait",
    serviceClass: "breaking",
  }
  const source: Field = {
    ...primary,
    slug: name.startsWith("Two keys") ? "embargo-99" : primary.slug,
    permits: name === "Permit mismatch" ? 2 : 1,
    contention: name === "Contention mismatch" ? "Wait" : primary.contention,
    serviceClass: name === "Class mismatch" ? "standard" : "breaking",
  }
  return { primary, source, reversed: true }
}

function field({ slug, revision, permits, contention, serviceClass }: Field, reversed = false) {
  const key = reversed ? { revision, slug } : { slug, revision }
  return {
    key,
    keyId: ResourceProtocol.keyId({}, Revision.source, Schema.encodeSync(RevisionKey)(key)),
    marker: contention === "Wait" ? Revision.Input.pipe(Resource.wait) : Revision.Input,
    claim: Revision.acquire(key, { permits, serviceClass }),
  }
}
function comparison(config: Comparison) {
  const a = field(config.primary)
  const b = field(config.source, config.reversed)
  const CompareRevisions = Activity.make("CompareRevisions", {
    input: Schema.Struct({
      primary: a.marker,
      references: Schema.Array(Schema.Struct({ label: Schema.String, source: b.marker })),
    }),
    success: Schema.Boolean,
  })
  const rules = Rules.of<typeof Comparing>()
  class Comparing extends State.Atomic<Comparing>()("Comparing") {
    static rules = rules(this, ({ provide, invoke, on }) => [
      provide(Revision, { capacity: 4, discipline: Resource.Discipline.strictPriority }),
      invoke(CompareRevisions, () => ({
        primary: a.claim,
        references: [{ label: "self-check", source: b.claim }],
      })),
      on(CompareRevisions.Done),
      on(CompareRevisions.Error),
    ])
  }
  const chart = Statechart.make(Comparing)
  const start = Effect.fnUntraced(function* (scope: Scope.Scope) {
    let calls = 0
    const ready = yield* Deferred.make<Activity.ActivityInputOf<typeof CompareRevisions>>()
    const live = chart
      .toLayer({
        activities: {
          CompareRevisions: ({ input }) =>
            Deferred.succeed(ready, input).pipe(Effect.andThen(Effect.never)),
        },
      })
      .pipe(
        Layer.provide(
          Revision.toLayer({
            acquire: ({ key }) =>
              Effect.sync(() => {
                calls++
                return new LiveRevision({
                  ...documentFor(key.slug),
                  title: key.slug + " · revision " + key.revision,
                })
              }),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
        Layer.provideMerge(StatechartEngine.layerMemory),
      )
    const context = yield* Layer.buildWithScope(live, scope)
    const bind = yield* chart.client.pipe(Effect.provideContext(context))
    const client = bind(Statechart.id("comparison"))
    yield* client.start()
    const handler = yield* Deferred.await(ready)
    const member = (yield* client.snapshot).activities[0]!
    return { claims: member.claims!, calls, handler }
  })
  return { a, b, chart, start }
}

// A failed candidate must leave the last admitted invocation running.
export const openComparison = Effect.gen(function* () {
  const parent = yield* Effect.scope
  let active:
    | {
        scope: Scope.Closeable
        reading: Effect.Success<ReturnType<ReturnType<typeof comparison>["start"]>>
      }
    | undefined
  return Effect.fnUntraced(function* (config: Comparison) {
    const candidate = comparison(config)
    const { chart, start } = candidate
    const a = { key: candidate.a.key, keyId: candidate.a.keyId }
    const b = { key: candidate.b.key, keyId: candidate.b.keyId }
    const admission = yield* Effect.result(Simulator.make(chart))
    if (Result.isFailure(admission)) {
      if (!active) return yield* Effect.fail(admission.failure)
      return { a, b, error: admission.failure._tag, ...active.reading }
    }
    const scope = yield* Scope.fork(parent)
    const reading = yield* start(scope).pipe(Effect.timeout("5 seconds"))
    if (active) yield* Scope.close(active.scope, Exit.void)
    active = { scope, reading }
    return { a, b, error: undefined, ...reading }
  })
})
