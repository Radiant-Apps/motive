import type { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { Voucher, VoucherMissing } from "./voucher.js"

export function wallet() {
  const credits = new Map([["voucher-1", 25]])
  const applied = new Set<string>()
  const grants: Resource.Disposition[] = []
  const calls = { releases: 0, grants, callbacks: 0, mutations: 0 }

  const hooks = Voucher.of({
    acquire: ({ key }) => {
      const credit = credits.get(key)
      if (credit === undefined) return Effect.fail(VoucherMissing.make({ key }))
      return Effect.succeed({ credit })
    },
    release: (_request) =>
      Effect.sync(() => {
        calls.releases++
      }),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        calls.grants.push(disposition)
      }),
    settle: ({ _tag, key, commit }) =>
      Effect.sync(() => {
        if (_tag !== "Consume") return
        calls.callbacks++
        if (applied.has(commit.id)) return
        applied.add(commit.id)
        if (credits.delete(key)) calls.mutations++
      }),
  })
  return { credits, calls, hooks }
}
