import { Array as Arr, Option, Schema } from "effect"
import type { Migration } from "@radiantops/motive"
import { Delivery, Identity } from "@radiantops/motive/driver"
import type {
  BirthRow,
  HeadRow,
  MemberRow,
  MigrationImage,
  MigrationReceiptRow,
  Target,
} from "./StorageContract.js"

export const who = ({ chartName, instanceId }: Target): Target => ({ chartName, instanceId })
export const key = (t: Target) => JSON.stringify([t.chartName, t.instanceId])
const parent = (row: BirthRow): Target => ({
  chartName: row.parentChartName,
  instanceId: row.parentInstanceId,
})
const decodeRef = Schema.decodeUnknownOption(Delivery.Ref)
const decodeLineage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      ancestors: Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String })),
    }),
  ),
)

export function birthIdentity(row: BirthRow): Migration.ChildBirth | undefined {
  const parsed = decodeRef(row.generation)
  const ancestry = decodeLineage(row.ancestryJson)
  if (Option.isNone(parsed) || Option.isNone(ancestry)) return
  const [, chartName, instanceId, mountId, member, revision, microstep, ordinal] = parsed.value
  const ancestors = ancestry.value.ancestors
  if (
    row.parentChartName !== chartName ||
    row.parentInstanceId !== instanceId ||
    row.siteId !== mountId ||
    row.memberKey !== member ||
    ancestors.at(-1)?.chartName !== chartName ||
    ancestors.at(-1)?.instanceId !== instanceId ||
    Identity.child({ ref: row.generation, attempt: row.attempt }) !== row.instanceId
  )
    return
  return {
    parent: parent(row),
    child: who(row),
    ref: row.generation,
    attempt: row.attempt,
    origin: { mountId, ...(member !== null && { key: member }) },
    generation: { revision, microstep, ordinal },
    ancestry: [...ancestors, who(row)],
  }
}

export const Terminal = Schema.Literals(["done", "error", "escalated", "interrupted", "cancelled"])
/** Whether a machine with this saved status has ended. */
export const isTerminal = Schema.is(Terminal)

/** Whether this machine keeps a child below it from saving a step. Two requests
 * of an operator in one family must not wait for each other, so a `requested`
 * step passes a machine that has an open redrive. `commitStep` decides by this,
 * and the worker asks it before it repeats work. */
export function stopsChild(
  above: Pick<HeadRow, "status" | "incidentId" | "resolving">,
  requested: boolean,
) {
  if (requested && above.resolving !== null) return false
  return above.status !== "running" || above.incidentId !== null
}

const Member = Schema.Struct({ ref: Schema.String, attempt: Schema.Int, status: Schema.String })
const decodeMember = Schema.decodeUnknownOption(Schema.fromJsonString(Member))
const decodeCohorts = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      work: Schema.Record(Schema.String, Schema.Struct({ single: Schema.optionalKey(Member) })),
    }),
  ),
)

export function listedMembers(head: Pick<HeadRow, "headJson">, rows: readonly MemberRow[]) {
  const cohorts = decodeCohorts(head.headJson)
  if (Option.isNone(cohorts)) return
  const records = new Map<string, typeof Member.Type>()
  for (const { single } of Object.values(cohorts.value.work)) if (single) records.set(single.ref, single)
  for (const row of rows) {
    const member = decodeMember(row.memberJson)
    if (Option.isNone(member)) return
    records.set(member.value.ref, member.value)
  }
  return records
}

export function indexMembers(rows: readonly MemberRow[]) {
  const members = Arr.groupBy(rows, key)
  return (head: Target & Pick<HeadRow, "headJson">) => listedMembers(head, members[key(head)] ?? [])
}

/** Group what one transaction read by immutable child identity.
 * Renames can move a member to another slot without changing its ref. */
export function tree(image: MigrationImage) {
  const heads = new Map(image.heads.map((h) => [key(h), h]))
  const edges = new Map(image.ownership.map((o) => [key(o), o]))
  const children = Arr.groupBy(image.births, (b) => key(parent(b)))
  return { heads, edges, children, entries: indexMembers(image.members) }
}

/** Each machine's last receipt among these. */
export function latest(receipts: readonly MigrationReceiptRow[]) {
  const rows = new Map<string, MigrationReceiptRow>()
  for (const row of receipts) if (row.seq > (rows.get(key(row))?.seq ?? 0)) rows.set(key(row), row)
  return rows
}
