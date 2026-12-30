import { type Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { DraftFile, PublishDraft, PublishedRevision } from "./draftPublicationResources.js"

export const Recheck = Schema.TaggedStruct("Recheck", {})

function rejection(error: Activity.Failure<typeof PublishDraft.spec>) {
  return "rejection" in error ? { rejectionKey: error.rejection } : {}
}

const PendingDraft = Schema.Struct({
  draftKey: Schema.NonEmptyString,
  editId: Schema.NonEmptyString,
})

export const SubmitDraft = Schema.TaggedStruct("SubmitDraft", PendingDraft.fields)
export const DraftFiles = DraftFile.as("DraftFiles")
export const Revisions = PublishedRevision.as("Revisions")

const rules = Rules.of<typeof EditorialDesk>()

export class EditorialDesk extends State.Compound<EditorialDesk>()("EditorialDesk", {
  headRevision: Schema.Int,
  latestKey: Schema.optionalKey(Schema.NonEmptyString),
  queue: Schema.Array(PendingDraft),
}) {
  static states = States.make(() => [Idle, Publishing, Blocked])
  static rules = rules(this, ({ provide }) => [provide(DraftFiles), provide(Revisions)])
}

export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(SubmitDraft, Publishing, ({ event }) =>
      Query.gen(function* () {
        return {
          pending: (yield* EditorialDesk).queue[0] ?? { draftKey: event.draftKey, editId: event.editId },
        }
      }),
    ).update(EditorialDesk, ({ event, target }) => ({
      queue: [...target.queue, { draftKey: event.draftKey, editId: event.editId }],
    })),
  ])
}

export class Publishing extends State.Atomic<Publishing>()("Publishing", {
  pending: PendingDraft,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    on(SubmitDraft).update(EditorialDesk, ({ event, target }) => ({
      queue: [...target.queue, { draftKey: event.draftKey, editId: event.editId }],
    })),
    on(Recheck, Publishing, ({ state }) => ({ pending: state.pending })).reenter(),
    invoke(
      PublishDraft,
      Query.gen(function* () {
        const desk = yield* EditorialDesk
        const { pending } = yield* Publishing
        return {
          draft: DraftFile.acquire(pending.draftKey),
          baseRevision: desk.headRevision,
          editId: pending.editId,
        }
      }),
    ),
    on(PublishDraft.Done, Idle)
      .acknowledge(DraftFiles, ({ state, meta }) => ({
        key: state.pending.draftKey,
        evidence: {
          editId: state.pending.editId,
          messageId: meta.messageId,
        },
      }))
      .update(EditorialDesk, ({ event, target }) => ({
        headRevision: target.headRevision + 1,
        latestKey: event.value.revision,
        queue: target.queue.slice(1),
      })),
    on(PublishDraft.Error, Blocked, ({ state, event }) => ({
      pending: state.pending,
      ...rejection(event.error),
    })),
  ])
}

export class Blocked extends State.Atomic<Blocked>()("Blocked", {
  pending: PendingDraft,
  rejectionKey: Schema.optionalKey(Schema.NonEmptyString),
}) {
  static rules = rules(this, ({ on }) => [
    on(Recheck, Publishing, ({ state }) => ({ pending: state.pending })),
  ])
}

export const EditorialDeskChart = Statechart.make(EditorialDesk, {
  input: Schema.Struct({ headRevision: Schema.Int }),
  init: ({ input }) => [new EditorialDesk({ headRevision: input.headRevision, queue: [] })],
  accepts: [SubmitDraft, Recheck],
})
