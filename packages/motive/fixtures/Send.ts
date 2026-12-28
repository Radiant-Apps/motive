import {
  Activity,
  Query,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Context, Effect, Schema, SchemaGetter, PrimaryKey } from "effect"
import { Identity } from "@radiantops/motive/driver"

export class DecodeRevision extends Context.Service<DecodeRevision, (s: string) => number>()(
  "DecodeRevision",
) {}
export class EncodeRevision extends Context.Service<EncodeRevision, (n: number) => string>()(
  "EncodeRevision",
) {}
export const Revision: Schema.Codec<number, string, DecodeRevision, EncodeRevision> = Schema.String.pipe(
  Schema.decodeTo(Schema.Finite, {
    decode: SchemaGetter.transformEffect((s: string) => Effect.map(DecodeRevision, (f) => f(s))),
    encode: SchemaGetter.transformEffect((n: number) => Effect.map(EncodeRevision, (f) => f(n))),
  }),
)

export const Edit = Schema.Struct({ editId: Schema.NonEmptyString, submission: Schema.NonEmptyString })
// A trusted stager commits the original bytes to a stable submission key.
// Restaging the same edit must preserve this logical key and digest.
export class Submit
  extends Schema.TaggedClass<Submit, { readonly brand: unique symbol }>()("Submit", {
    edit: Edit,
    contentDigest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.edit.editId
  }
}
export function staged(edit: typeof Edit.Type, text: string) {
  return Object.freeze({ edit: Object.freeze(Edit.make(edit)), contentDigest: Identity.digest(text) })
}
/** Capture the submitted edit, independently of which draft is current at reply time. */
export function submit(client: Statechart.Client<typeof SendChart>, submitted: ReturnType<typeof staged>) {
  return Effect.map(client.send.Submit(submitted), (reply) => ({
    reply,
    retire(current: ReturnType<typeof staged>) {
      return reply._tag === "Handled" &&
        current.edit.editId === submitted.edit.editId &&
        current.edit.submission === submitted.edit.submission &&
        current.contentDigest === submitted.contentDigest
        ? undefined
        : current
    },
  }))
}
export const RetryNow = Schema.TaggedStruct("RetryNow", {})
export const Progress = Schema.TaggedStruct("Progress", { editId: Schema.String })
export const Appending = Schema.TaggedStruct("Appending", { editId: Schema.String })
const Unreadable = Schema.TaggedStruct("Unreadable", { key: Schema.String })
const Conflict = Schema.TaggedStruct("Conflict", { at: Schema.Finite })
export const Submission = Resource.make("Submission", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
  acquisitionError: Unreadable,
})
  .pipe(Resource.eraseOnAcknowledged(Schema.Struct({ editId: Schema.String, messageId: Schema.String })))
  .attenuate({
    scope: Schema.Struct({ prefix: Schema.NonEmptyString }),
    allows: ({ scope, claim }) => claim.key.startsWith(scope.prefix),
    narrows: ({ parent, child }) => child.prefix.startsWith(parent.prefix),
  })
export const Transcript = Resource.make("Transcript", {
  key: Revision,
  resource: Schema.Struct({ paragraphs: Schema.Array(Schema.String) }),
  material: Schema.Struct({ append: Schema.String, base: Schema.Finite }),
  preparationError: Conflict,
})
export const WriteInput = Schema.Struct({ text: Submission.Input, base: Revision, editId: Schema.String })
export const WriteResult = Schema.Struct({ head: Transcript.Output })
export const Write = Activity.make("Write", {
  input: WriteInput,
  success: WriteResult,
  sends: [Progress],
  emits: [Appending],
})
// Preserve the entire modeled cause of the append that actually failed, including resource errors.
export const WriteFailure = Schema.Union([
  Unreadable,
  Conflict,
  Resource.Unavailable(Submission),
  Resource.PublicationRefused(Transcript),
])
const AppendFailed = Schema.TaggedStruct("AppendFailed", {
  cause: Schema.Cause(WriteFailure, Schema.Defect()),
})
const TimedOut = Schema.TaggedStruct("TimedOut", {})
export const Deadline = Timer.relative("Deadline", {
  input: Schema.Struct({ milliseconds: Schema.FiniteFromString }),
})
export const Backoff = Retry.make("Backoff", { input: Schema.Struct({ limit: Schema.Int }) })

// An optional audit reader sees only this thread's submissions through a forwarded slot.
export const Inbox = Submission.slot("Inbox")
export const Audit = Statechart.contract({
  name: "Audit",
  input: Schema.Struct({ key: Schema.String }),
  output: Schema.Never,
  error: Schema.Never,
  slots: [{ slot: Inbox, resources: [Submission.Input] }],
})
const Scan = Activity.make("Scan", {
  input: Schema.Struct({ text: Submission.Input }),
  success: Schema.Void,
})
const auditRules = Rules.of<typeof AuditState>()
export class AuditState extends State.Atomic<AuditState>()("Audit", { key: Schema.String }) {
  static rules = auditRules(this, ({ invoke, on }) => [
    invoke(Scan, ({ state }) => ({ text: Submission.acquire(state.key) })).using(Inbox),
    on(Scan.Done),
    on(Scan.Error),
  ])
}
export const AuditChart = Audit.make(AuditState, { init: ({ input }) => [new AuditState(input)] })

const rules = Rules.of<typeof Send>()
export class Send extends State.Compound<Send>()("Send", {
  thread: Schema.NonEmptyString,
  head: Revision,
  queue: Schema.Array(Edit),
}) {
  static states = States.make(() => [Ready, Sending, Blocked])
  static rules = rules(this, ({ provide, on }) => [
    provide(Submission),
    provide(Transcript),
    on(Submit).update(Send, ({ target, event }) => ({ queue: [...target.queue, event.edit] })),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ always }) => [
    always(
      Sending,
      Query.gen(function* () {
        const [pending] = (yield* Send).queue
        if (!pending) throw new Error("Sending needs a queued edit")
        return { pending }
      }),
    ).when(
      Query.gen(function* () {
        return (yield* Send).queue.length > 0
      }),
    ),
  ])
}
export class Sending extends State.Atomic<Sending>()("Sending", { pending: Edit }) {
  static rules = rules(this, ({ invoke, arm, spawn, on }) => [
    invoke(
      Write,
      Query.gen(function* () {
        const { editId, submission } = (yield* Sending).pending
        return { editId, text: Submission.acquire(submission), base: (yield* Send).head }
      }),
    ).retry(Backoff, () => ({ limit: 2 })),
    arm(Deadline, () => ({ milliseconds: 30000 })),
    spawn(Audit, ({ state }) => ({ key: state.pending.submission }))
      .bind(Audit.Inbox, Submission)
      .attenuate(
        Audit.Inbox,
        Query.gen(function* () {
          return { prefix: (yield* Send).thread + "/" }
        }),
      ),
    on(Progress),
    on(Write.Done, Ready)
      .acknowledge(Submission, ({ state, meta }) => ({
        key: state.pending.submission,
        evidence: { editId: state.pending.editId, messageId: meta.messageId },
      }))
      .update(Send, ({ event, target }) => ({ head: event.value.head, queue: target.queue.slice(1) })),
    on(Write.Error, Blocked, ({ state, event }) => ({
      pending: state.pending,
      reason: AppendFailed.make({ cause: event.cause }),
    })),
    on(Deadline.Done, Blocked, ({ state }) => ({ pending: state.pending, reason: TimedOut.make({}) })),
  ])
}
export class Blocked extends State.Atomic<Blocked>()("Blocked", {
  pending: Edit,
  reason: Schema.Union([AppendFailed, TimedOut]),
}) {
  static rules = rules(this, ({ on }) => [
    on(RetryNow, Sending, ({ state }) => ({ pending: state.pending })),
  ])
}
export const SendChart = Statechart.make(Send, {
  input: Schema.Struct({ thread: Schema.String, head: Revision }),
  accepts: [Submit, RetryNow],
  init: ({ input }) => [new Send({ ...input, queue: [] })],
})
export const failure = SendChart.at(Blocked).select(
  Query.gen(function* () {
    const { pending, reason } = yield* Blocked
    return { queue: (yield* Send).queue, pending, reason }
  }),
)
export const write = Write.of(({ input, send, emit }) =>
  Effect.gen(function* () {
    yield* send(Progress.make({ editId: input.editId }))
    yield* emit(Appending.make({ editId: input.editId }))
    return { head: { append: input.text.text, base: input.base } }
  }),
)
export const bindings = SendChart.toLayer({
  activities: { Write: write },
  timers: { Deadline: ({ input }) => input.milliseconds },
  retries: { Backoff: ({ input }) => ({ times: input.limit }) },
})

// Preserve the concrete body through declaration emit, including recursive marker paths.
export const EditTree = Resource.recursive((self) =>
  Schema.Struct({
    text: Submission.Input,
    revision: Revision,
    count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
    children: Schema.Array(self),
  }),
)
