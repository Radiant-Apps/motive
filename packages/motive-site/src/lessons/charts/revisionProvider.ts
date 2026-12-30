import { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { DraftFile, PublishedRevision, RevisionConflict } from "./draftPublicationResources.js"

export function makeRevisionProvider() {
  const staged = new Map<string, Map<string, string[]>>()
  const cells = new Map<string, Resource.SettlementCell<readonly string[]>>()
  let ignored = 0
  const hooks = PublishedRevision.of({
    prepare: ({ grant, path, material }) =>
      Effect.suspend(() => {
        const key = `rev-${material.baseRevision + 1}`
        const fields = staged.get(grant.id) ?? new Map<string, string[]>()
        const id = JSON.stringify(path)
        const prior = fields.get(id)
        if (prior && prior.join("\n\n") !== material.body)
          return Effect.fail(RevisionConflict.make({ baseRevision: material.baseRevision }))
        fields.set(id, material.body.split("\n\n"))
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
}
