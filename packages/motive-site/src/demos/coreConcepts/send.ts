import {
  Activity,
  type Frame,
  Query,
  Resource,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Publication, ResourceProtocol } from "@radiantops/motive/driver"
import { Effect, Option, Result, Schema } from "effect"
import { operation, request } from "../../lessons/wave2d/lab.js"

const Begin = Schema.TaggedStruct("Begin", {})
const Submission = Resource.make("Submission", {
  key: Schema.String,
  resource: Schema.Struct({ text: Schema.String }),
}).pipe(Resource.eraseOnAcknowledged(Schema.String))
const Revision = Resource.make("Revision", {
  key: Schema.String,
  material: Schema.Struct({ text: Schema.String }),
  resource: Schema.String,
})
const Write = Activity.make("Write", {
  input: Schema.Struct({ draft: Submission.Input }),
  success: Schema.Struct({ head: Revision.Output }),
})
const rules = Rules.of<typeof Send>()
class Send extends State.Compound<Send>()("Send", {
  key: Schema.String,
  head: Schema.optionalKey(Schema.String),
}) {
  static states = States.make(() => [Staged, Writing])
  static rules = rules(this, ({ provide, on }) => [
    provide(Submission),
    provide(Revision),
    on(Write.Done)
      .update(Send, ({ event }) => ({ head: event.value.head }))
      .acknowledge(Submission, ({ state, event }) => ({ key: state.key, evidence: event.value.head })),
    on(Write.Error),
  ])
}
class Staged extends State.Atomic<Staged>()("Staged") {
  static rules = rules(this, ({ on }) => [on(Begin, Writing)])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = rules(this, ({ invoke }) => [
    invoke(
      Write,
      Query.gen(function* () {
        return { draft: Submission.acquire((yield* Send).key) }
      }),
    ),
  ])
}
const chart = Statechart.make(Send, {
  accepts: [Begin],
  input: Schema.String,
  init: ({ input }) => [new Send({ key: input })],
})

// The provider's staged material is deliberately outside the simulator.
// Recovery replays committed publication before the Done rule can erase.
export function crash(stage: 1 | 2 | 3) {
  const calls: string[] = []
  const initial = Effect.runSync(Simulator.make(chart, { input: "draft-42", publication: "manual" }))
  const grants: Resource.Grant[] = []
  const preparations: string[] = []
  // This activity has one output. Its path and the provider's attempt grant
  // identify the staged material across deliveries, independently of epochs.
  const identity = ({ grant, path }: Resource.Operation<Resource.Base>) => JSON.stringify([grant.id, path])
  const staged = new Map<string, string>()
  const drafts = Submission.of({
    acquire: ({ key, grant }) =>
      Effect.sync(() => {
        grants.push(grant)
        calls.push("Acquire " + key)
        return { text: "private draft" }
      }),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    settle: ({ key, evidence }) =>
      Effect.sync(() => {
        if (evidence) calls.push("Erase " + key)
      }),
  })
  const revisions = Revision.of({
    prepare: (op) =>
      Effect.sync(() => {
        const id = identity(op)
        preparations.push(id)
        calls.push("Prepare")
        if (!staged.has(id)) staged.set(id, op.material.text)
        return "revision-1"
      }),
    settle: (op) =>
      Effect.sync(() => {
        if (!staged.delete(identity(op))) throw new Error("Missing prepared revision")
        calls.push("Publish " + op.key)
      }),
  })
  const acquire = (frame: Frame) => Effect.runSync(drafts.acquire({ ...request(frame) }))
  function prepare(frame: Frame) {
    const member = frame.activities[0]!
    const provider = Object.values(frame.facets.providers).find((p) => p.resource.tag === Revision.tag)!
    return Effect.runSync(
      revisions.prepare({
        ...ResourceProtocol.operation(provider, member, Publication.pathFor(["head"])),
        provenance: { _tag: "ExternalAdmission", admissionId: member.ref },
        profile: undefined,
        material: acquire(frame),
      }),
    )
  }
  // Commit the draft key before starting Write. Arming it at birth
  // would give even the first checkpoint an attempt grant.
  const begin = (run: typeof initial) => Result.getOrThrow(run.send(Begin.make({})))
  let run = stage === 1 ? initial : begin(initial)
  const prepared = stage === 1 ? undefined : prepare(run.snapshot)
  if (stage === 3 && prepared !== undefined) run = Result.getOrThrow(run.resolve(Write, { head: prepared }))
  const checkpoint = Result.getOrThrow(run.crash())
  // Lose the runner's uncommitted buffer. Only a committed revision
  // has to be recoverable by the publication provider without Write.
  if (stage === 2) staged.clear()
  const key = Option.getOrThrow(checkpoint.snapshot.at(Send)).key
  const pending = checkpoint.pendingPublications[0]
  const recovery = calls.length
  if (pending) {
    const published = run.trace.at(-1)!.step!
    const index = published.plan.findIndex((i) => i._tag === "Settle" && i.operation._tag === "Publish")
    Effect.runSync(revisions.settle({ ...operation(published, index) }))
    run = Result.getOrThrow(checkpoint.confirmPublication(pending))
    const done = run.trace.at(-1)!.step!
    const erase = done.plan.findIndex((i) => i._tag === "Settle" && i.operation._tag === "Acknowledge")
    const duty = done.plan[erase]
    if (duty?._tag !== "Settle") throw new Error("Missing acknowledgement")
    const evidence = Schema.decodeUnknownSync(Schema.String)(duty.operation.evidence)
    Effect.runSync(drafts.settle({ ...operation(done, erase), evidence }))
  } else {
    // Still live: resume the same attempt through the selected boundary.
    // Only a stopped, uncommitted attempt would owe abandonment.
    if (stage === 2) prepare(checkpoint.snapshot)
    else acquire(begin(checkpoint).snapshot)
  }
  return {
    stage,
    prepared,
    checkpoint: checkpoint.snapshot,
    key,
    grant: checkpoint.snapshot.activities[0]?.claims?.[0]?.grant,
    grants,
    preparations,
    calls,
    pending: pending && Schema.decodeUnknownSync(Schema.String)(pending.key),
    recovery: calls.slice(recovery),
    head: Option.getOrThrow(run.snapshot.at(Send)).head,
    staged: staged.size,
  }
}
