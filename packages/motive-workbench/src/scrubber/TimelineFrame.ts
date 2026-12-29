import { Snapshot, type Mount, type Program } from "@radiantops/motive/driver"
import { ReadModel } from "@radiantops/motive-ui"
import { Equal, Predicate, Result, Schema } from "effect"

function incomplete(): never {
  throw new Error("The saved timer evidence is incomplete or inconsistent. Supply a native frame.")
}

// A cohort can be structurally valid with any number of members. Check the
// exact keys against the owner's decoded data before accepting even an empty
// family. A mapping that needs step metadata or a Query needs a native frame.
function checkKeys(mount: Mount, state: object, rows: Record<string, Snapshot.Member>) {
  if (typeof mount.input !== "function") return incomplete()
  const mapping: unknown = mount.input({
    state,
    get meta() {
      return incomplete()
    },
  })
  if (!Predicate.isObjectOrArray(mapping)) return incomplete()
  const keys = new Set(Object.keys(rows))
  for (const item of Predicate.isIterable(mapping) ? mapping : Object.keys(mapping)) {
    const key: unknown = Array.isArray(item) && item.length === 2 ? item[0] : item
    if (typeof key !== "string" || !keys.delete(Snapshot.slot(key))) incomplete()
  }
  if (keys.size) incomplete()
}

/** Timeline rows omit captured inputs, exits, delivery cursors and history
 * values. Only running, inputless timers have everything a fork needs. */
function timerWork(
  program: Program,
  active: readonly number[],
  data: Snapshot.Data,
  snapshot: ReadModel.CanonicalSnapshot,
) {
  const work: Record<number, Snapshot.Cohort> = {}
  let matched = 0
  for (const index of active) {
    const node = program.nodes[index]!
    for (const id of node.mounts) {
      const mount = program.mounts[id]!
      if (mount.site.kind !== "Timer" || mount.site.spec.input)
        throw new Error("This work needs a native frame.")
      const rows: Record<string, Snapshot.Member> = {}
      for (const timer of snapshot.timers) {
        if (timer.statePath !== node.path || timer.occurrence !== mount.name) continue
        const slot = Snapshot.slot(timer.key)
        if (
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
      if (mount.mode === "each") checkKeys(mount, data[index]!, rows)
      else if (!single) incomplete()
      work[id] = Object.freeze({ token: single?.ref ?? "", rows: Object.freeze(rows) })
    }
  }
  if (matched !== snapshot.timers.length) throw new Error("A saved timer has no active owner.")
  return Object.freeze(work)
}

function checkWork(frame: Snapshot.Frame, live: Snapshot.Frame, row: ReadModel.InspectStepRow) {
  // A generation still present at the head cannot have disappeared from an
  // earlier step after it was armed. A later restart is a different generation.
  const timers = frame.timers
  const head = live.timers
  for (const timer of head) {
    if (timer.revision > frame.seq) continue
    const prior = Snapshot.member(frame, timer.mount, timer.key)
    if (
      prior?.ref !== timer.ref ||
      (timer.status === "Running" && prior.deadline !== timer.deadline) ||
      (frame.seq === live.seq && prior.status !== timer.status)
    )
      incomplete()
  }
  if (
    frame.seq === live.seq &&
    (timers.length !== head.length ||
      live._tag !== frame._tag ||
      !Equal.equals(frame.configuration, live.configuration))
  )
    incomplete()
  if (!row.plan && !row.schedule) return
  const armed = new Map(timers.filter((t) => t.revision === frame.seq).map((t) => [t.ref, t]))
  if (row.plan) {
    const current = new Set(timers.map((t) => t.ref))
    const starts = new Set(armed.keys())
    for (const intent of row.plan) {
      if (intent._tag === "Start") {
        const member = intent.member
        const timer = Snapshot.member(frame, member.mount, member.key)
        if (
          timer?.ref !== member.ref ||
          !starts.delete(member.ref) ||
          (member.deadline !== undefined && timer.deadline !== member.deadline)
        )
          incomplete()
      }
      if (intent._tag === "Stop" && current.has(intent.member.ref)) incomplete()
    }
    if (starts.size) incomplete()
  }
  if (row.schedule) {
    const key = (t: Snapshot.Member) => {
      const mount = frame.program.mounts[t.mount]!
      const path = frame.program.nodes[mount.owner]!.path
      return t.key === undefined ? ["timer", path, mount.name, t.revision].join("/") : t.ref
    }
    const keys = new Set(timers.flatMap((t) => [key(t), t.ref]))
    if (row.schedule.started.length || row.schedule.canceledTimerKeys.some((k) => keys.has(k))) incomplete()
    for (const fact of row.schedule.armed) {
      const timer = fact.ref && armed.get(fact.ref)
      if (
        !timer ||
        key(timer) !== fact.key ||
        timer.key !== fact.memberKey ||
        timer.revision !== fact.position ||
        (fact.generation &&
          (timer.microstep !== fact.generation.microstep ||
            timer.ordinal !== fact.generation.ordinal ||
            timer.revision !== fact.generation.revision))
      )
        return incomplete()
      const mount = frame.program.mounts[timer.mount]!
      if (fact.timer !== mount.name || fact.statePath !== frame.program.nodes[mount.owner]!.path)
        incomplete()
      armed.delete(timer.ref)
    }
    if (armed.size) incomplete()
  }
}

/** Decode only what the addressed row proves. createForkSession still runs
 * Simulator.fromSnapshot on this frame, including all occurrence checks. */
export function timelineFrame(row: ReadModel.InspectStepRow, live: Snapshot.Frame) {
  const { program } = live
  if (row.chartName !== live.chartName || row.instanceId !== live.instanceId)
    throw new Error("The retained step must name the live chart and instance.")
  const result = ReadModel.projectSelectedMacrostep(row, ReadModel.projectStatechart(program.chart))
  if (Result.isFailure(result)) throw new Error("The retained step does not match the chart.")
  const { identity, snapshot, matchesChart } = result.success
  if (!matchesChart || !row.rules)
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
  const frame = new Snapshot.Frame(
    program,
    identity.instanceId,
    snapshot.seq,
    Object.freeze(active),
    Object.freeze(data),
    Object.freeze({ ...Snapshot.empty, work: timerWork(program, active, data, snapshot) }),
  )
  Snapshot.validate(program, frame)
  checkWork(frame, live, row)
  return frame
}
