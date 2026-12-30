import { type Resource, StatechartEngine } from "@radiantops/motive"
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
}
