import { Simulator } from "@radiantops/motive"
import { Effect, Result } from "effect"
import { chart, IssueToken } from "./token.js"

const start = Effect.runSync(Simulator.make(chart, { publication: "manual" }))
const publishing = Result.getOrThrow(
  start.resolve(IssueToken, { evidence: "evidence-1", audit: "evidence-1" }),
)
const first = publishing.pendingPublications[0]!
const partial = Result.getOrThrow(publishing.confirmPublication(first))
const recovered = Result.getOrThrow(partial.crash())
const last = recovered.pendingPublications[0]!
const confirmed = recovered.confirmPublication(last)
export const done: Simulator.Simulator<typeof chart> = Result.getOrThrow(confirmed)
