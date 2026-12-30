import { Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const StartAudit = Schema.TaggedStruct("StartAudit", {})
export const AuditInput = Schema.Struct({
  packageName: Schema.NonEmptyString,
})
export const Ancestry = Schema.Array(
  Schema.Struct({
    chartName: Schema.String,
    instanceId: Schema.String,
  }),
)
export const AuditReport = Schema.Struct({
  leafPackage: Schema.NonEmptyString,
  lineage: Ancestry,
})

export const Self = Statechart.contract({
  name: "DependencyAudit",
  input: AuditInput,
  output: AuditReport,
  error: Schema.Never,
  accepts: [StartAudit],
  recursive: { maximumDepth: 3 },
})

// All of these work before class DependencyAudit is declared:
export const DirectDep = Self.as("DirectDep")
export const PeerBatch = Self.batch("PeerBatch")
export const SubAudits = Self.each("SubAudits")
// Self.events.StartAudit and Self.depth are typed and usable right now.
// Self.client, Self.register, and Self.toLayer do not exist yet.
