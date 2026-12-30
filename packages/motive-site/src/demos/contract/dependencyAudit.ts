import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const directDependency: Record<string, string | undefined> = {
  "api-gateway": "auth-sdk",
  "auth-sdk": "jose-verify",
  "jose-verify": "asn1-parse",
  "asn1-parse": "bytes-core", // sits past MAX_DEPTH; proves Self.depth < 3 stops recursion
}

export const StartAudit = Schema.TaggedStruct("StartAudit", {})
export const AuditInput = Schema.Struct({ packageName: Schema.NonEmptyString })
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))
export const AuditReport = Schema.Struct({
  leafPackage: Schema.NonEmptyString,
  lineage: Ancestry,
})

const MAX_DEPTH = 3
export const Self = Statechart.contract({
  name: "DependencyAudit",
  input: AuditInput,
  output: AuditReport,
  error: Schema.Never,
  accepts: [StartAudit],
  recursive: { maximumDepth: MAX_DEPTH },
})

const SubAudits = Self.each("SubAudits")

export const nextDependencies = Query.gen(function* () {
  const depth = yield* Self.depth
  const pkg = (yield* DependencyAudit).packageName
  const next = directDependency[pkg]
  return depth < MAX_DEPTH && next ? { [next]: { packageName: next } } : {}
})

const rules = Rules.of<typeof DependencyAudit>()

export class DependencyAudit extends State.Compound<DependencyAudit>()("DependencyAudit", AuditInput) {
  static states = States.make(() => [Queued, Auditing, Complete])
}

class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ on, always }) => [
    on(StartAudit, Auditing),
    always(Auditing).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}

class Auditing extends State.Atomic<Auditing>()("Auditing") {
  static rules = rules(this, ({ spawn, on, always }) => [
    spawn(SubAudits, nextDependencies),
    always(
      Complete,
      Query.gen(function* () {
        return {
          leafPackage: (yield* DependencyAudit).packageName,
          lineage: yield* Query.ancestry,
        }
      }),
    ).when(Query.map(Self.depth, (depth) => depth === MAX_DEPTH)),
    on(SubAudits.MemberDone, Complete, ({ event }) => event.value),
  ])
}

class Complete extends State.Done<Complete>()("Complete", AuditReport) {}

export const DependencyAuditChart = Self.make(DependencyAudit, {
  init: ({ input }) => [new DependencyAudit(input)],
})
export const selectReport = DependencyAuditChart.at(Complete).select()
