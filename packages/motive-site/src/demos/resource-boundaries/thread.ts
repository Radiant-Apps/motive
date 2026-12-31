import {
  Activity,
  Query,
  Resource,
  Rules,
  type Snapshot,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Option, Schema } from "effect"

// `resources.ts` and `thread.ts`, as the page prints them. Declarations of a rule that names an
// Activity's failures can only be written out beside that Activity, so here they share a file.
export const Evidence = Schema.Struct({
  revision: Schema.NonEmptyString,
})

export const SubmissionMissing = Schema.TaggedStruct("SubmissionMissing", {
  key: Schema.NonEmptyString,
})

export const RevisionUnreadable = Schema.TaggedStruct("RevisionUnreadable", {
  head: Schema.NonEmptyString,
})

export const RevisionConflict = Schema.TaggedStruct("RevisionConflict", {
  expectedHead: Schema.NonEmptyString,
})

export const Revision = Schema.Struct({
  head: Schema.NonEmptyString,
  body: Schema.String,
})

export const AppendMaterial = Schema.Struct({
  parentHead: Schema.NonEmptyString,
  text: Schema.String,
})

export const Submit = Schema.TaggedStruct("Submit", {
  submissionKey: Schema.NonEmptyString,
})

export const RetryAppend = Schema.TaggedStruct("RetryAppend", {})

export const Submission = Resource.make("Submission", {
  key: Schema.NonEmptyString,
  resource: Schema.NonEmptyString,
  acquisitionError: SubmissionMissing,
}).pipe(Resource.eraseOnAcknowledged(Evidence))

export const Transcript = Resource.make("Transcript", {
  key: Schema.NonEmptyString,
  resource: Revision,
  material: AppendMaterial,
  acquisitionError: RevisionUnreadable,
  preparationError: RevisionConflict,
})

export const AppendRevision = Activity.make("AppendRevision", {
  input: Schema.Struct({
    parentHead: Schema.NonEmptyString,
    text: Submission.Input,
  }),
  success: Schema.Struct({
    head: Transcript.Output,
  }),
})

const rules = Rules.of<typeof Thread>()

export class Thread extends State.Compound<Thread>()("Thread", {
  head: Schema.NonEmptyString,
  queue: Schema.Array(Schema.NonEmptyString),
}) {
  static states = States.make(() => [Idle, Appending, Blocked])
  static rules = rules(this, ({ on, provide }) => [
    provide(Submission),
    provide(Transcript, { exclusive: true }),
    on(Submit).update(Thread, ({ target, event }) => ({
      queue: [...target.queue, event.submissionKey],
    })),
  ])
}

class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ always }) => [
    always(
      Appending,
      Query.gen(function* () {
        return { pendingKey: (yield* Thread).queue[0]! }
      }),
    ).when(
      Query.gen(function* () {
        return (yield* Thread).queue.length > 0
      }),
    ),
  ])
}

class Appending extends State.Atomic<Appending>()("Appending", {
  pendingKey: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ entry, invoke, on }) => [
    entry().update(Thread, ({ target }) => ({
      queue: target.queue.slice(1),
    })),
    invoke(
      AppendRevision,
      Query.gen(function* () {
        return {
          parentHead: (yield* Thread).head,
          text: Submission.acquire((yield* Appending).pendingKey),
        }
      }),
    ),
    on(AppendRevision.Done, Idle)
      .update(Thread, ({ event }) => ({ head: event.value.head }))
      .acknowledge(Submission, ({ state, event }) => ({
        key: state.pendingKey,
        evidence: { revision: event.value.head },
      })),
    on(AppendRevision.Error, Blocked, ({ state, event }) => ({
      pendingKey: state.pendingKey,
      reason: event.error._tag,
    })),
  ])
}

class Blocked extends State.Atomic<Blocked>()("Blocked", {
  pendingKey: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(RetryAppend, Idle).update(Thread, ({ state, target }) => ({
      queue: [state.pendingKey, ...target.queue],
    })),
  ])
}

export const ThreadChart = Statechart.make(Thread, {
  input: Schema.Struct({ head: Schema.NonEmptyString }),
  accepts: [Submit, RetryAppend],
  init: ({ input }) => [new Thread({ head: input.head, queue: [] })],
})

/** The submission that the thread is working on. Only `Appending` and `Blocked` have one. */
export const pendingKey = (snapshot: Snapshot.Of<typeof ThreadChart>) =>
  snapshot.at(Appending).pipe(
    Option.orElse(() => snapshot.at(Blocked)),
    Option.map((state) => state.pendingKey),
    Option.getOrNull,
  )
