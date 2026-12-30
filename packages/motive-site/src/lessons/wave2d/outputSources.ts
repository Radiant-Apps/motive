// Generated from demos/publication by wave2d.test.ts --update.
export const token = `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PreparationFailed = Schema.TaggedStruct("PreparationFailed", {})
export const Leave = Schema.TaggedStruct("Leave", {})

export const TokenEvidence = Resource.make("TokenEvidence", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ rawToken: Schema.String }),
  resource: Schema.Struct({ claims: Schema.Array(Schema.String) }),
  preparationError: PreparationFailed,
})
const EvidenceStore = TokenEvidence.as("EvidenceStore")
export const IssueToken = Activity.make("IssueToken", {
  success: Schema.Struct({
    evidence: TokenEvidence.Output,
    audit: TokenEvidence.Output,
  }),
  error: Schema.Struct({
    rejection: TokenEvidence.Output,
    audit: TokenEvidence.Output,
  }),
})

const rules = Rules.of<typeof Session>()
class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Issuing, Closed])
}
export class Issuing extends State.Atomic<Issuing>()("Issuing", {
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(EvidenceStore),
    invoke(IssueToken),
    on(IssueToken.Done).update(Issuing, ({ event }) => ({
      result: "Done · " + event.value.evidence,
    })),
    on(IssueToken.Error).update(Issuing, ({ event }) => ({
      result: "Error · " + ("rejection" in event.error ? event.error.rejection : event.error._tag),
    })),
    on(IssueToken.Defect).update(Issuing, () => ({ result: "Defect" })),
    on(Leave, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
export const chart = Statechart.make(Session, { accepts: [Leave] })`
export const store = `import type { Resource } from "@radiantops/motive"
import { Effect } from "effect"
import { PreparationFailed, TokenEvidence } from "./token.js"

type Stage = {
  path: string
  rawToken: string
  key: string
}
type Publish = Resource.Settlement<Resource.ResourceOf<typeof TokenEvidence.Output>>

export function makeStore(failEvidence = false) {
  // One store per provider. Each grant has its own set of paths.
  const staged = new Map<string, Map<string, Stage>>()
  const visible = new Map<string, Publish & { rawToken: string }>()
  const grants = new Set<string>()
  const log: string[] = []
  const replays: string[] = []
  const hooks = TokenEvidence.of({
    prepare: ({ grant, path, material }) =>
      Effect.gen(function* () {
        grants.add(grant.id)
        const field = path.join(".")
        if (failEvidence && field === "evidence") {
          log.push("prepare(evidence) → PreparationFailed")
          return yield* Effect.fail(PreparationFailed.make({}))
        }
        const key =
          path[0] === "cause"
            ? "rejection-1"
            : material.rawToken === "signed-audit"
              ? "evidence-2"
              : "evidence-1"
        const rows = staged.get(grant.id) ?? new Map<string, Stage>()
        rows.set(field, { path: field, rawToken: material.rawToken, key })
        staged.set(grant.id, rows)
        log.push("prepare(" + field + ") → " + key)
        return key
      }),
    abandon: ({ grant, path }) =>
      Effect.sync(() => {
        const cleared = staged.get(grant.id)?.size ?? 0
        staged.delete(grant.id)
        log.push("abandon(path: " + JSON.stringify(path) + ") → cleared " + cleared)
      }),
    settle: (op) =>
      Effect.sync(() => {
        if (op._tag !== "Publish") return
        const { grant, commit, path, order } = op
        const field = path.join(".")
        const call =
          "settle(Publish, " + field + ") · #" + commit.seq + "." + commit.actionIndex + " · order " + order
        if (visible.has(commit.id)) {
          replays.push(commit.id)
          log.push(call + " · deduplicated by commit.id")
          return
        }
        const rows = staged.get(grant.id)
        const row = rows?.get(field)
        if (!row || row.key !== op.key) throw new Error("Missing staged output")
        visible.set(commit.id, { ...op, rawToken: row.rawToken })
        rows?.delete(field)
        if (!rows?.size) staged.delete(grant.id)
        log.push(call + " → " + op.key)
      }),
  })
  return { hooks, staged, visible, grants, log, replays }
}`
export const simulate = `import { Simulator } from "@radiantops/motive"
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
export const done: Simulator.Simulator<typeof chart> = Result.getOrThrow(confirmed)`
