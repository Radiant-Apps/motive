import { Snapshot, type Program } from "@radiantops/motive/driver"
import { ReadModel } from "@radiantops/motive-ui"
import { Result, Schema } from "effect"

/** Timeline rows omit captured inputs, exits, delivery cursors and history
 * values. Only running, inputless timers have everything a fork needs. */
function timerWork(program: Program, active: readonly number[], snapshot: ReadModel.CanonicalSnapshot) {
  const work: Record<number, Snapshot.Cohort> = {}
  let matched = 0
  for (const index of active) {
    const node = program.nodes[index]!
    for (const id of node.mounts) {
      const mount = program.mounts[id]!
      if (mount.site.kind !== "Timer") {
        if (mount.mode !== "single") throw new Error("This family needs a native frame.")
        continue
      }
      const rows: Record<string, Snapshot.Member> = {}
      for (const timer of snapshot.timers) {
        if (timer.statePath !== node.path || timer.occurrence !== mount.name) continue
        const slot = Snapshot.slot(timer.key)
        if (
          mount.site.spec.input ||
          (mount.mode === "single") !== (timer.key === undefined) ||
          timer.status !== "Running" ||
          timer.deadline === undefined ||
          timer.exit !== undefined ||
          Object.hasOwn(rows, slot)
        )
          throw new Error("This timer needs a native frame.")
        rows[slot] = Object.freeze({
          ...timer.position,
          mount: id,
          ref: timer.ref,
          ...(timer.key !== undefined && { key: timer.key }),
          input: undefined,
          status: timer.status,
          attempt: timer.attempt,
          deadline: timer.deadline,
        })
        matched++
      }
      // An empty .each is still mounted. Only batches use a cohort token
      // for completion. Timers have no batch completion.
      const single = rows[Snapshot.slot()]
      if (mount.mode === "each" || single)
        work[id] = Object.freeze({ token: single?.ref ?? "", rows: Object.freeze(rows) })
    }
  }
  if (matched !== snapshot.timers.length) throw new Error("A saved timer has no active owner.")
  return Object.freeze(work)
}

/** Decode only what the addressed row proves. createForkSession still runs
 * Simulator.fromSnapshot on this frame, including all occurrence checks. */
export function timelineFrame(row: ReadModel.InspectStepRow, live: Snapshot.Frame) {
  const { program } = live
  const result = ReadModel.projectSelectedMacrostep(row, ReadModel.projectStatechart(program.chart))
  if (Result.isFailure(result)) throw new Error("The retained step does not match the chart.")
  const { identity, snapshot, matchesChart } = result.success
  if (!matchesChart || identity.instanceId !== live.instanceId || !row.rules)
    throw new Error("The retained step must match the live instance and chart rules.")
  if (
    snapshot._tag !== "Running" ||
    snapshot.history.length ||
    snapshot.activities.length ||
    snapshot.children.length ||
    snapshot.providers !== undefined ||
    snapshot.value !== undefined ||
    snapshot.cause !== undefined ||
    program.providers.length ||
    program.requirements.length ||
    live.facets.ancestors.length ||
    row.ancestors?.length
  )
    throw new Error("This step needs a native frame. Its timeline omits simulation data.")
  if (Object.keys(snapshot.facets).length !== snapshot.configuration.length)
    throw new Error("The saved state fields do not match the configuration.")
  const data: Record<number, object> = {}
  const active = snapshot.configuration.map((path) => {
    const node = program.nodes.find((n) => n.path === path)
    if (!node || !Schema.isSchema(node.ref) || !Object.hasOwn(snapshot.facets, path))
      throw new Error("Missing state data for " + (path || live.chartName))
    const codec = Schema.toCodecJson(Schema.make<Schema.Codec<object, unknown>>(node.ref.ast))
    const decoded = Schema.decodeUnknownOption(codec, { onExcessProperty: "error" })(snapshot.facets[path])
    if (decoded._tag === "None") throw new Error("Cannot decode state " + (path || live.chartName))
    data[node.index] = decoded.value
    return node.index
  })
  return new Snapshot.Frame(
    program,
    identity.instanceId,
    snapshot.seq,
    Object.freeze(active),
    Object.freeze(data),
    Object.freeze({ ...Snapshot.empty, work: timerWork(program, active, snapshot) }),
  )
}
