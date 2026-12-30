import { Activity, Resource } from "@radiantops/motive"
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
})
