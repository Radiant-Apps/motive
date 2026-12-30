// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  acknowledgeDraftStep: `import { type Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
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
})`,
  draft: `import { Activity, Resource, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Deferred, Effect, Exit, Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
const DraftUnavailable = Schema.TaggedStruct("DraftUnavailable", { key: Schema.String })
export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
  acquisitionError: DraftUnavailable,
})
const DraftFiles = DraftFile.as("DraftFiles")
export const ReadDraft = Activity.make("ReadDraft", {
  input: Schema.Struct({ draft: DraftFile.Input }),
  success: Schema.Struct({ characters: Schema.Int }),
})
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Reading, Counted, Closed, Unavailable])
  static rules = rules(this, ({ provide }) => [provide(DraftFiles)])
}
export class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReadDraft, () => ({ draft: DraftFile.acquire("draft-42") })),
    on(ReadDraft.Done, Counted, ({ event }) => event.value.characters),
    on(ReadDraft.Error, Unavailable),
    on(Cancel, Closed),
  ])
}
export class Counted extends State.Done<Counted>()("Counted", Schema.Int) {}
export class Closed extends State.Atomic<Closed>()("Closed") {}
export class Unavailable extends State.Atomic<Unavailable>()("Unavailable") {}

export const chart = Statechart.make(Editor, { accepts: [Cancel] })
export const requirements = chart.resourceRequirements

// The provider owns the text. The chart holds only its key.
export type DraftCall =
  | { readonly _tag: "acquire" }
  | {
      readonly _tag: "release"
      readonly characters: number
      readonly exit: "Success" | "Failure" | "Interrupted"
    }
  | {
      readonly _tag: "releaseGrant"
      readonly disposition: Resource.Disposition
      readonly commit: Resource.Commit
    }

export function draftHooks(files: ReadonlyMap<string, string>, record: (call: DraftCall) => void) {
  return DraftFile.of({
    acquire: ({ key }) =>
      Effect.suspend(() => {
        record({ _tag: "acquire" })
        const text = files.get(key)
        return text === undefined ? Effect.fail(DraftUnavailable.make({ key })) : Effect.succeed({ text })
      }),
    release: ({ value, exit }) =>
      Effect.sync(() =>
        record({
          _tag: "release",
          characters: value.text.length,
          exit: Exit.hasInterrupts(exit) ? "Interrupted" : exit._tag,
        }),
      ),
    releaseGrant: ({ disposition, commit }) =>
      Effect.sync(() => record({ _tag: "releaseGrant", disposition, commit })),
  })
}
export function draftProvider(files: ReadonlyMap<string, string>, record: (call: DraftCall) => void) {
  return DraftFile.toLayer(draftHooks(files, record))
}
export function count(draft: { readonly text: string }) {
  return Effect.succeed({ characters: draft.text.length })
}

// Run with Effect.runPromise(makeDraftProgram(Effect.succeed("cancel"), console.log)).
// The decision runs only once ReadDraft holds the acquired value.
export function makeDraftProgram(
  decide: Effect.Effect<"complete" | "cancel">,
  record: (call: DraftCall) => void,
) {
  return Effect.gen(function* () {
    const reading = yield* Deferred.make<void>()
    const resume = yield* Deferred.make<void>()
    const released = yield* Deferred.make<void>()
    const settled = yield* Deferred.make<void>()
    const files = new Map([["draft-42", "One short draft"]])
    const provider = draftProvider(files, (call) => {
      record(call)
      if (call._tag === "release") Deferred.doneUnsafe(released, Effect.void)
      if (call._tag === "releaseGrant") Deferred.doneUnsafe(settled, Effect.void)
    })
    yield* chart
      .register({
        activities: {
          ReadDraft: ({ input }) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(reading, undefined)
              yield* Deferred.await(resume)
              return yield* count(input.draft)
            }),
        },
      })
      .pipe(Effect.provide(provider))

    const editor = (yield* chart.client)(Statechart.id("editor"))
    yield* editor.start()
    yield* Deferred.await(reading)
    if ((yield* decide) === "cancel") yield* editor.send.Cancel()
    else yield* Deferred.succeed(resume, undefined)
    yield* Deferred.await(released)
    yield* Deferred.await(settled)
    return yield* editor.snapshot
  }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.scoped)
}`,
  draftDelivery: `import { Activity, Resource, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PublishBundle = Resource.make("PublishBundle", {
  key: Schema.NonEmptyString,
  resource: Schema.String,
}).pipe(Resource.consumeOnSuccess)

export const BuildBundle = Activity.make("BuildBundle", {
  success: Schema.Struct({ bundle: PublishBundle.Output }),
})

export const DeliverBundle = Activity.make("DeliverBundle", {
  input: Schema.Struct({ body: PublishBundle.Input.pipe(Resource.wait) }),
  success: Schema.Void,
  error: Schema.Literal("Offline"),
})

export const RetryDelivery = Retry.make("RetryDelivery")

const rules = Rules.of<typeof DraftDelivery>()

export class DraftDelivery extends State.Compound<DraftDelivery>()("DraftDelivery") {
  static states = States.make(() => [Building, Delivering, Delivered, DeliveryFailed])
  static rules = rules(this, ({ provide }) => [provide(PublishBundle, { exclusive: true })])
}

export class Building extends State.Atomic<Building>()("Building") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(BuildBundle),
    on(BuildBundle.Done, Delivering, ({ event }) => ({ bundleKey: event.value.bundle })),
    on(BuildBundle.Error, DeliveryFailed),
  ])
}

export class Delivering extends State.Atomic<Delivering>()("Delivering", {
  bundleKey: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(DeliverBundle, ({ state }) => ({
      body: PublishBundle.acquire(state.bundleKey),
    })).retry(RetryDelivery),
    on(DeliverBundle.Done, Delivered),
    on(DeliverBundle.Error, DeliveryFailed),
  ])
}

export class Delivered extends State.Done<Delivered>()("Delivered") {}
export class DeliveryFailed extends State.Error<DeliveryFailed>()("DeliveryFailed") {}

export const DraftDeliveryChart = Statechart.make(DraftDelivery)`,
  draftProvider: `import { type Resource, StatechartEngine } from "@radiantops/motive"
import { Effect, Exit, Layer } from "effect"
import { DraftFile, DraftReviewChart, DraftUnavailable } from "./draftReview.js"

export function makeDraftProvider(store: ReadonlyMap<string, string>) {
  const handles = new Set<string>()
  const closed = new Map<string, Resource.Disposition>()
  const exits: string[] = []
  let replays = 0
  const hooks = DraftFile.of({
    acquire: ({ key }) =>
      Effect.suspend(() => {
        const text = store.get(key)
        if (text === undefined) return Effect.fail(DraftUnavailable.make({ key }))
        const handleId = "file-" + (exits.length + handles.size + 1)
        handles.add(handleId)
        return Effect.succeed({ text, handleId })
      }),
    release: ({ value, exit }) =>
      Effect.sync(() => {
        handles.delete(value.handleId)
        exits.push(Exit.hasInterrupts(exit) ? "Interrupted" : exit._tag)
      }),
    releaseGrant: ({ grant, commit, disposition }) =>
      Effect.sync(() => {
        const id = JSON.stringify([grant.id, commit.id])
        if (closed.has(id)) replays++
        else closed.set(id, disposition)
      }),
  })
  return {
    hooks,
    handles,
    exits,
    closed,
    get replays() {
      return replays
    },
  }
}

export const check = (draft: { readonly text: string }) =>
  Effect.succeed({ characters: draft.text.length })

export function makeDraftReviewLayer(store: ReadonlyMap<string, string>) {
  const { hooks } = makeDraftProvider(store)
  return DraftReviewChart.toLayer({
    activities: { CheckDraft: ({ input }) => check(input.draft) },
  }).pipe(
    Layer.provide(DraftFile.toLayer(hooks)),
    Layer.provideMerge(StatechartEngine.layerMemory),
  )
}`,
  draftPublicationResources: `import { Activity, Resource } from "@radiantops/motive"
import { Schema } from "effect"

import { DraftFile as Draft } from "./draftReview.js"

export const RevisionConflict = Schema.TaggedStruct("RevisionConflict", {
  baseRevision: Schema.Int,
})

export const Evidence = Schema.Struct({ editId: Schema.NonEmptyString, messageId: Schema.NonEmptyString })

export const DraftFile = Draft.attenuate({
  scope: Schema.Struct({ prefix: Schema.NonEmptyString }),
  allows: ({ claim, scope }) => claim.key.startsWith(scope.prefix),
  narrows: ({ parent, child }) => child.prefix.startsWith(parent.prefix),
}).pipe(Resource.eraseOnAcknowledged(Evidence))

export const PublishedRevision = Resource.make("PublishedRevision", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ paragraphs: Schema.Array(Schema.String) }),
  material: Schema.Struct({
    body: Schema.String,
    baseRevision: Schema.Int,
  }),
  preparationError: RevisionConflict,
})

export const PublishDraft = Activity.make("PublishDraft", {
  input: Schema.Struct({
    draft: DraftFile.Input,
    baseRevision: Schema.Int,
    editId: Schema.NonEmptyString,
  }),
  success: Schema.Struct({
    revision: PublishedRevision.Output,
  }),
  error: Schema.Struct({
    rejection: PublishedRevision.Output,
  }),
})`,
  draftReaders: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
import { DraftFile } from "./draftPublicationResources.js"

export const DraftReader = Statechart.contract({
  name: "DraftReader",
  input: Schema.Struct({ deskId: Schema.NonEmptyString }),
  resources: [DraftFile.Input],
  output: Schema.Never,
  error: Schema.Never,
})

export const DraftReaders = DraftReader.each("DraftReaders")

const rules = Rules.of<typeof ReviewDesk>()

export class ReviewDesk extends State.Atomic<ReviewDesk>()("ReviewDesk") {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(DraftFile),
    spawn(DraftReaders, () => ({
      legal: { deskId: "desk-42" },
      editorial: { deskId: "desk-42" },
    })).attenuate(DraftFile, ({ member }) => ({
      prefix: \`\${member.input.deskId}/\${member.key}/\`,
    })),
  ])
}

export const ReviewDeskChart = Statechart.make(ReviewDesk)`,
  draftReview: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Cancel = Schema.TaggedStruct("Cancel", {})
export const DraftUnavailable = Schema.TaggedStruct("DraftUnavailable", {
  key: Schema.NonEmptyString,
})

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({
    text: Schema.String,
    handleId: Schema.NonEmptyString,
  }),
  acquisitionError: DraftUnavailable,
})

export const DraftFiles = DraftFile.as("DraftFiles")

export const CheckDraft = Activity.make("CheckDraft", {
  input: Schema.Struct({ draft: DraftFile.Input }),
  success: Schema.Struct({ characters: Schema.Int }),
})

const rules = Rules.of<typeof DraftReview>()

export class DraftReview extends State.Compound<DraftReview>()("DraftReview") {
  static states = States.make(() => [Checking, Checked, Closed, Unavailable])
  static rules = rules(this, ({ provide }) => [provide(DraftFiles)])
}

export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CheckDraft, () => ({ draft: DraftFile.acquire("draft-42") })),
    on(CheckDraft.Done, Checked, ({ event }) => event.value),
    on(CheckDraft.Error, Unavailable),
    on(Cancel, Closed),
  ])
}

export class Checked extends State.Done<Checked>()(
  "Checked",
  Schema.Struct({
    characters: Schema.Int,
  }),
) {}
export class Closed extends State.Atomic<Closed>()("Closed") {}
export class Unavailable extends State.Atomic<Unavailable>()("Unavailable") {}

export const DraftReviewChart = Statechart.make(DraftReview, {
  accepts: [Cancel],
})
export const requirements = DraftReviewChart.resourceRequirements`,
  publication: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Report = Resource.make("Report", {
  key: Schema.NonEmptyString,
  resource: Schema.String,
  material: Schema.String,
})
export const Publish = Activity.make("Publish", {
  success: Schema.Struct({ document: Report.Output }),
  error: Schema.Struct({ rejection: Report.Output }),
})
const rules = Rules.of<typeof Revision>()

export class Revision extends State.Atomic<Revision>()("Revision", {
  key: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Report),
    invoke(Publish),
    on(Publish.Done).update(Revision, ({ event }) => ({ key: event.value.document })),
    on(Publish.Error).update(Revision, ({ event }) =>
      "rejection" in event.error ? { key: event.error.rejection } : {},
    ),
  ])
}

export const RevisionChart = Statechart.make(Revision)`,
  revisionProvider: `import { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { DraftFile, PublishedRevision, RevisionConflict } from "./draftPublicationResources.js"

export function makeRevisionProvider() {
  const staged = new Map<string, Map<string, string[]>>()
  const cells = new Map<string, Resource.SettlementCell<readonly string[]>>()
  let ignored = 0
  const hooks = PublishedRevision.of({
    prepare: ({ grant, path, material }) =>
      Effect.suspend(() => {
        const key = \`rev-\${material.baseRevision + 1}\`
        const fields = staged.get(grant.id) ?? new Map<string, string[]>()
        const id = JSON.stringify(path)
        const prior = fields.get(id)
        if (prior && prior.join("\\n\\n") !== material.body)
          return Effect.fail(RevisionConflict.make({ baseRevision: material.baseRevision }))
        fields.set(id, material.body.split("\\n\\n"))
        staged.set(grant.id, fields)
        return Effect.succeed(key)
      }),
    abandon: ({ grant }) =>
      Effect.sync(() => {
        staged.delete(grant.id)
      }),
    settle: (operation) =>
      Effect.sync(() => {
        const { key, grant, path } = operation
        const current = cells.get(key)
        const next = Resource.orderedSettlement(current, operation, () => {
          const paragraphs = staged.get(grant.id)?.get(JSON.stringify(path))
          if (!paragraphs) throw new Error("Missing staged revision")
          return paragraphs
        })
        if (next === current) ignored++
        cells.set(key, next)
        const fields = staged.get(grant.id)
        fields?.delete(JSON.stringify(path))
        if (!fields?.size) staged.delete(grant.id)
      }),
  })
  return {
    hooks,
    staged,
    cells,
    get ignored() {
      return ignored
    },
  }
}

export function draftSettlement(drafts: Map<string, string>) {
  return DraftFile.of({
    settle: ({ _tag, key, evidence }) =>
      Effect.sync(() => {
        if (_tag === "Acknowledge" && evidence) drafts.delete(key)
      }),
  })
}`,
}
