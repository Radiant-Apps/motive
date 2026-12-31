import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String, bearer: Schema.String, handle: Schema.Unknown }),
})
export const PublishedCopy = Resource.make("PublishedCopy", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ text: Schema.String }),
  resource: Schema.String,
})
export const CopyDraft = Activity.make("CopyDraft", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Struct({ copy: PublishedCopy.Output }),
})
const rules = Rules.of<typeof Copier>()
export class Copier extends State.Atomic<Copier>()("Copier", { copy: Schema.optionalKey(Schema.String) }) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(DraftFile),
    provide(PublishedCopy),
    invoke(CopyDraft, () => ({ document: DraftFile.acquire("draft.md") })),
    on(CopyDraft.Done).update(Copier, ({ event }) => ({ copy: event.value.copy })),
    on(CopyDraft.Error),
  ])
}
export const chart = Statechart.make(Copier)
export function openDraft(key: string) {
  return { text: "Draft for review", bearer: "sample-token", handle: { read: () => key } }
}
export function stage(draft: ReturnType<typeof openDraft>) {
  return { text: draft.text.trim() }
}
