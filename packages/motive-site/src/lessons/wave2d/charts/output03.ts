import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const PreparationFailed = Schema.TaggedStruct("PreparationFailed", {})
export const Leave = Schema.TaggedStruct("Leave", {})
export const TokenEvidence = Resource.make("TokenEvidence", {
  key: Schema.NonEmptyString,
  material: Schema.Struct({ rawToken: Schema.String }),
  resource: Schema.Struct({ claims: Schema.Array(Schema.String) }),
  preparationError: PreparationFailed,
})
const EvidenceStore = TokenEvidence.as("EvidenceStore")
export const IssueToken = Activity.make("IssueToken", {
  success: Schema.Struct({ evidence: TokenEvidence.Output, audit: TokenEvidence.Output }),
  error: Schema.Struct({ rejection: TokenEvidence.Output, audit: TokenEvidence.Output }),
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
    on(IssueToken.Done).update(Issuing, ({ event }) => ({ result: "Done · " + event.value.evidence })),
    on(IssueToken.Error).update(Issuing, ({ event }) =>
      "rejection" in event.error ? { result: "Error · " + event.error.rejection } : {},
    ),
    on(Leave, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
export const chart = Statechart.make(Session, { accepts: [Leave] })
export function store(calls: string[]) {
  const visible = new Set<string>()
  const staged = new Set<string>()
  const hooks = TokenEvidence.of({
    prepare: ({ material, path, grant }) =>
      Effect.sync(() => {
        calls.push("prepare")
        staged.add(JSON.stringify([grant.id, path]))
        return material.rawToken === "second" ? "evidence-2" : "evidence-1"
      }),
    abandon: ({ path, grant }) =>
      Effect.sync(() => {
        calls.push("abandon")
        staged.delete(JSON.stringify([grant.id, path]))
      }),
    settle: ({ _tag, commit, key, path, grant }) =>
      Effect.sync(() => {
        calls.push(_tag + " " + key)
        if (visible.has(commit.id)) return
        staged.delete(JSON.stringify([grant.id, path]))
        visible.add(commit.id)
      }),
  })
  return { hooks, visible, staged }
}
