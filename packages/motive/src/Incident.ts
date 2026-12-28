import { Schema } from "effect"
import type { Identity } from "./Snapshot.js"
import type { Provenance } from "./Engine.js"
import { newIncidentId } from "./KeyLimit.js"
import { digest } from "./Identity.js"
import { evidence } from "./Evidence.js"

const identity = Schema.Struct({ chartName: Schema.String, instanceId: Schema.String })
export const Origin = Schema.Literals(["Activity", "Child", "Engine", "Timer", "Transition", "Resource"])
export type Origin = typeof Origin.Type
export const Context = Schema.Struct({
  origin: Origin,
  ancestry: Schema.NonEmptyArray(identity),
  provenance: Schema.Union([
    Schema.TaggedStruct("ExternalAdmission", { admissionId: Schema.String }),
    Schema.TaggedStruct("CommittedIntent", { owner: identity, seq: Schema.Int, actionIndex: Schema.Int }),
  ]),
  stimulus: Schema.optionalKey(Schema.String),
  messageId: Schema.optionalKey(Schema.String),
})
/** Only the chart receives the native Cause. Defects, annotations and modeled
 * failures can all contain application data. */
export const Record = Schema.Struct({
  ...Context.fields,
  target: identity,
  incidentId: Schema.String.check(Schema.isPattern(/^incident-/)),
  occurredAt: Schema.Finite,
  seq: Schema.Int,
  cause: Schema.Cause(Schema.Unknown, Schema.Unknown),
}).check(
  Schema.makeFilter((row) => {
    const last = row.ancestry.at(-1)!
    return last.chartName === row.target.chartName && last.instanceId === row.target.instanceId
  }),
)
export type Record = typeof Record.Type
export type Evidence = Record
export function make(input: Omit<Record, "incidentId">): Record {
  return Object.freeze({ ...input, incidentId: newIncidentId() })
}
// Rebuild these objects explicitly. In-process provenance can carry
// correlation, and structural types can admit extra private properties.
const address = ({ chartName, instanceId }: Identity) => Object.freeze({ chartName, instanceId })
function publicProvenance(p: Provenance): Provenance {
  return p._tag === "ExternalAdmission"
    ? Object.freeze({ _tag: p._tag, admissionId: digest(p.admissionId) })
    : Object.freeze({ _tag: p._tag, owner: address(p.owner), seq: p.seq, actionIndex: p.actionIndex })
}
export function redact(record: Record) {
  const { incidentId, target, seq, occurredAt, origin, ancestry, provenance, stimulus, messageId, cause } =
    record
  return Object.freeze({
    incidentId,
    target: address(target),
    seq,
    occurredAt,
    origin,
    ancestry: Object.freeze([address(ancestry[0]), ...ancestry.slice(1).map(address)] as const),
    provenance: publicProvenance(provenance),
    ...(stimulus !== undefined && { stimulus }),
    ...(messageId !== undefined && { messageId: digest(messageId) }),
    cause: evidence(cause),
  })
}
/** A root's failed stimulus can be a delivery from a child. Its provenance
 * belongs to the sender while the ancestry ends at the receiving root. */
export function context(
  target: Identity,
  kind: string,
  id: string,
  provenance?: Provenance,
): typeof Context.Type {
  const origin =
    kind.startsWith("Child") || kind === "Birth"
      ? "Child"
      : ["Activity", "Outcome", "Progress", "Result"].includes(kind)
        ? "Activity"
        : kind === "Timer" || kind === "Retry"
          ? "Timer"
          : kind === "Event" || kind === "Send"
            ? "Transition"
            : ["Publish", "Published", "Release", "Expire", "Expiry", "Wake"].includes(kind)
              ? "Resource"
              : "Engine"
  const messageId = digest(id)
  return {
    origin,
    stimulus: kind,
    messageId,
    ancestry: [address(target)],
    provenance: provenance
      ? publicProvenance(provenance)
      : { _tag: "ExternalAdmission", admissionId: messageId },
  }
}
