import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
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
export const chart = Statechart.make(Session, { accepts: [Leave] })
