import {
  FieldCodec,
  Identity,
  Inspection,
  ResourceProtocol,
  type Engine,
  type Snapshot,
} from "@radiantops/motive/driver"
import { DateTime, Option, Schema } from "effect"

const json = Schema.decodeUnknownSync(Schema.JsonObject)
// Both examples have no history or providers, and no changes to
// keyed membership after birth. Timeline facets are already codec-encoded.
export function archive(frame: Snapshot.Frame, entries: readonly Engine.Row[], incident?: Engine.Incident) {
  const { chartName, instanceId, program, seq } = frame
  const members = frame.activities.map(({ mount, ...member }) => ({
    mountId: program.mounts[mount]!.id,
    memberKey: member.key!,
    member: json(member),
  }))
  const work = Object.fromEntries(
    Object.entries(frame.work).map(([index, cohort]) => [
      program.mounts[Number(index)]!.id,
      { token: cohort.token },
    ]),
  )
  const wires = entries.map(({ snapshot }) => {
    const facets = json(snapshot.facets)
    return json({
      version: 1,
      status: snapshot._tag,
      states: Object.fromEntries(
        program.nodes.flatMap(({ id, path }) => {
          return Object.hasOwn(facets, path) ? [[id, facets[path]]] : []
        }),
      ),
      history: {},
      work,
      ancestors: frame.facets.ancestors,
      depth: frame.facets.depth,
      delegations: frame.facets.delegations,
      providers: {},
      ...(snapshot._tag === "Done" && { result: snapshot.value }),
    })
  })
  const steps: Inspection.Step[] = entries.map((row, i) => ({
    chartName,
    instanceId,
    seq: row.seq,
    occurredAt: DateTime.makeUnsafe(row.occurredAt),
    event: json(row.event),
    provenance: row.provenance,
    trace: row.trace,
    rules: row.rules ?? null,
    undo:
      i === 0
        ? []
        : {
            fields: Schema.decodeUnknownSync(Inspection.Differences)(
              FieldCodec.differences(wires[i - 1], wires[i]),
            ),
            removed: [],
            replaced: [],
            changed: [],
          },
  }))
  const head: Inspection.Head = {
    chartName,
    instanceId,
    seq,
    status: incident ? "parked" : frame._tag === "Done" ? "done" : "running",
    incidentId: Option.fromUndefinedOr(incident?.incidentId),
    updatedAt: incident ? DateTime.makeUnsafe(incident.occurredAt) : steps.at(-1)!.occurredAt,
    epoch: 1,
    through: 0,
    resolving: null,
    birthDigest: Identity.digest(ResourceProtocol.canonical(undefined)),
    lineage: json(program.manifest),
    head: wires.at(-1)!,
  }
  return { head, members, steps }
}
