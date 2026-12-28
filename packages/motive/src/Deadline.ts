import { DateTime, Duration } from "effect"
import type { Provider, Retention, LedgerTable } from "./ResourceProtocol.js"
import type { Program } from "./Compile.js"
import type { Decision, StepMeta } from "./Decision.js"
import { Frame, slot } from "./Snapshot.js"
import type { Cohort, Member } from "./Snapshot.js"
import { fail } from "./Types.js"
export type When = Duration.Input | DateTime.Utc
export interface TimerArgs {
  readonly input: unknown
  readonly address: { readonly statePath: string; readonly occurrence: string; readonly key?: string }
  readonly subject: Member
  readonly meta: StepMeta
}
export function args(program: Program, member: Member, meta: StepMeta): TimerArgs {
  const m = program.mounts[member.mount]!
  return {
    input: member.input,
    subject: member,
    meta,
    address: {
      statePath: program.nodes[m.owner]!.path,
      occurrence: m.name,
      ...(member.key !== undefined && { key: member.key }),
    },
  }
}
export function resolve(now: number, when: When, clock: "absolute" | "relative"): number {
  if (DateTime.isDateTime(when)) {
    if (clock !== "absolute") return fail("RelativeTimerRequiresDuration")
    return DateTime.toEpochMillis(when)
  }
  if (clock !== "relative") return fail("AbsoluteTimerRequiresUTC")
  const time = now + Duration.toMillis(when)
  return Number.isFinite(time) && time >= now ? time : fail("InvalidTimerDeadline")
}
export function expiration(program: Program, p: Provider, item: Retention, meta: StepMeta): TimerArgs {
  const m = program.mounts[p.mount]!
  const timer = p.resource.expiration ?? fail("ExpiryRequiresTimerFamily")
  const subject: Member = Object.freeze({
    ref: item.generation,
    attempt: 1,
    revision: meta.seq,
    microstep: 0,
    ordinal: 0,
    input: item.key,
    mount: p.mount,
    status: "Running",
    key: item.generation,
    ...(item.deadline !== undefined && { deadline: item.deadline }),
  })
  return {
    input: item.key,
    subject,
    meta,
    address: { occurrence: timer.name, statePath: program.nodes[m.owner]!.path, key: item.generation },
  }
}
export function replace(frame: Frame, deadlines: ReadonlyMap<string, number>) {
  if (!deadlines.size) return frame
  const work: Record<number, Cohort> = { ...frame.work }
  for (const t of frame.timers) {
    const deadline = deadlines.get(t.ref)
    if (deadline === undefined) continue
    const c = work[t.mount]!
    work[t.mount] = Object.freeze({
      ...c,
      rows: Object.freeze({ ...c.rows, [slot(t.key)]: Object.freeze({ ...t, deadline }) }),
    })
  }
  const providers = stampExpirations(frame.facets.providers, deadlines)
  return new Frame(
    frame.program,
    frame.instanceId,
    frame.seq,
    frame.active,
    frame.data,
    Object.freeze({ ...frame.facets, providers, work: Object.freeze(work) }),
    frame._tag,
    frame.result,
  )
}
/** Apply expiry deadlines to the full provider write set. A delegated or
 * foreign provider may be absent from the committing instance's frame. */
export function stampExpirations(book: LedgerTable, deadlines: ReadonlyMap<string, number>): LedgerTable {
  let updated: Record<string, Provider> | undefined
  for (const p of Object.values(book)) {
    let retention: Record<string, Retention> | undefined
    for (const [key, item] of Object.entries(p.retention)) {
      const deadline = deadlines.get(item.generation)
      if (deadline === undefined) continue
      if (!Number.isFinite(deadline)) return fail("InvalidTimerDeadline")
      ;(retention ??= { ...p.retention })[key] = Object.freeze({ ...item, deadline })
    }
    if (retention)
      (updated ??= { ...book })[p.id] = Object.freeze({ ...p, retention: Object.freeze(retention) })
  }
  return updated ? Object.freeze(updated) : book
}
export function stamp(d: Decision, deadlines: ReadonlyMap<string, number>): Decision {
  if (!deadlines.size) return d
  const snapshot = replace(d.snapshot, deadlines)
  const plan = d.plan.map((i) =>
    i._tag === "Start" && deadlines.has(i.member.ref)
      ? Object.freeze({ ...i, member: snapshot.work[i.member.mount]!.rows[slot(i.member.key)]! })
      : i,
  )
  const book = stampExpirations(d.book, deadlines)
  return Object.freeze({ ...d, snapshot, book, plan: Object.freeze(plan) })
}
