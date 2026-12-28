import {
  Activity,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { type Brand, PrimaryKey, Schema } from "effect"

export const Edit = Schema.Struct({
  editId: Schema.NonEmptyString,
  submission: Schema.NonEmptyString,
})
const ContentDigest = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{64}$/),
)
export class Submit
  extends Schema.TaggedClass<
    Submit,
    Brand.Brand<"Submit">
  >()("Submit", {
    edit: Edit,
    contentDigest: ContentDigest,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.edit.editId
  }
}
export const RetryNow = Schema.TaggedStruct(
  "RetryNow",
  {},
)
const Unreadable = Schema.TaggedStruct("Unreadable", {
  key: Schema.String,
})
const Conflict = Schema.TaggedStruct("Conflict", {
  at: Schema.Int,
})

export const Submission = Resource.make("Submission", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
  acquisitionError: Unreadable,
}).pipe(
  Resource.eraseOnAcknowledged(
    Schema.Struct({
      editId: Schema.String,
      messageId: Schema.String,
    }),
  ),
)
export const Transcript = Resource.make("Transcript", {
  key: Schema.Int,
  resource: Schema.Struct({
    paragraphs: Schema.Array(Schema.String),
  }),
  material: Schema.Struct({
    append: Schema.String,
    base: Schema.Int,
  }),
  preparationError: Conflict,
})
export const Write = Activity.make("Write", {
  input: Schema.Struct({
    text: Submission.Input,
    base: Schema.Int,
    editId: Schema.String,
  }),
  success: Schema.Struct({ head: Transcript.Output }),
})
export const Deadline = Timer.relative("Deadline", {
  input: Schema.Struct({ milliseconds: Schema.Int }),
})

const rules = Rules.of<typeof Send>()
export class Send extends State.Compound<Send>()("Send", {
  thread: Schema.NonEmptyString,
  head: Schema.Int,
  queue: Schema.Array(Edit),
}) {
  static states = States.make(() => [
    Ready,
    Sending,
    Blocked,
  ])
  static rules = rules(this, ({ provide, on }) => [
    provide(Submission),
    provide(Transcript),
    on(Submit).update(Send, ({ target, event }) => ({
      queue: [...target.queue, event.edit],
    })),
  ])
}
export class Ready extends State.Atomic<Ready>()(
  "Ready",
) {
  static rules = rules(this, ({ always }) => [
    always(
      Sending,
      Query.gen(function* () {
        const [pending] = (yield* Send).queue
        if (!pending)
          throw new Error("Sending needs a queued edit")
        return { pending }
      }),
    ).when(
      Query.gen(function* () {
        return (yield* Send).queue.length > 0
      }),
    ),
  ])
}
export class Sending extends State.Atomic<Sending>()(
  "Sending",
  { pending: Edit },
) {
  static rules = rules(this, ({ invoke, arm, on }) => [
    invoke(
      Write,
      Query.gen(function* () {
        const { editId, submission } = (yield* Sending)
          .pending
        return {
          editId,
          text: Submission.acquire(submission),
          base: (yield* Send).head,
        }
      }),
    ),
    arm(Deadline, () => ({ milliseconds: 30000 })),
    on(Write.Done, Ready)
      .acknowledge(Submission, ({ state, meta }) => ({
        key: state.pending.submission,
        evidence: {
          editId: state.pending.editId,
          messageId: meta.messageId,
        },
      }))
      .update(Send, ({ event, target }) => ({
        head: event.value.head,
        queue: target.queue.slice(1),
      })),
    on(Write.Error, Blocked, ({ state, event }) => ({
      pending: state.pending,
      reason: event.error._tag,
    })),
    on(Deadline.Done, Blocked, ({ state }) => ({
      pending: state.pending,
      reason: "TimedOut",
    })),
  ])
}
export class Blocked extends State.Atomic<Blocked>()(
  "Blocked",
  {
    pending: Edit,
    reason: Schema.NonEmptyString,
  },
) {
  static rules = rules(this, ({ on }) => [
    on(RetryNow, Sending, ({ state }) => ({
      pending: state.pending,
    })),
  ])
}

export const SendChart = Statechart.make(Send, {
  input: Schema.Struct({
    thread: Schema.NonEmptyString,
    head: Schema.Int,
  }),
  accepts: [Submit, RetryNow],
  init: ({ input }) => [
    new Send({ ...input, queue: [] }),
  ],
})

export const threadHead = SendChart.select(
  Query.gen(function* () {
    const { thread, head, queue } = yield* Send
    return { thread, head, queue }
  }),
)
export const sendingView = SendChart.at(Sending).select()
export const blockedView = SendChart.at(Blocked).select()

export function staged(
  edit: typeof Edit.Type,
  text: string,
) {
  return Submit.make({
    edit,
    contentDigest: Identity.digest(text),
  })
}

export function sameEdit(
  draft: Submit,
  submitted: Submit,
) {
  return (
    draft.edit.editId === submitted.edit.editId &&
    draft.edit.submission === submitted.edit.submission &&
    draft.contentDigest === submitted.contentDigest
  )
}
