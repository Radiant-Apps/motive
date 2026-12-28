import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import type { Recorded } from "./cases.js"
import type { Row } from "./database.js"

// Compares two recordings of the same history. Each of them has its own times and names. Everything else has to
// be the same text, and what belongs together in one has to belong together in the other.

/** A row as text. Every second part is a name that this recording has made. */
interface Line {
  readonly store: string
  readonly parts: readonly string[]
}
/** A random ID, a digest or the ID of a start. */
const name =
  /([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|\b[0-9a-f]{64}\b|(?<![\w+/=])[\w+/=]{20}(?![\w+/=]))/

const at = ({ chartName, instanceId }: Row, what: unknown) =>
  JSON.stringify([chartName, instanceId, String(what)])

function linesOf({ database: { stores }, timelines }: Recorded): readonly Line[] {
  const rows = Object.entries(stores).flatMap(([store, { rows }]) => rows.map((row) => ({ store, row })))
  const starts = new Set<unknown>(
    [...stores.heads!.rows, ...stores.meta!.rows].map((r) => r.startId ?? r.storeId),
  )
  // The digest of something that holds no random name is the same in every recording.
  const fixed = new Set<unknown>()
  for (const { row } of rows) {
    for (const key of ["birthDigest", "manifestDigest", "contentDigest", "epoch"]) fixed.add(row[key])
    if (!name.test(String(row.valueJson))) fixed.add(row.digest)
  }
  const begun = new Map(stores.steps!.rows.map((step) => [at(step, step.seq), Number(step.occurredAt)]))
  // Retry schedules run before the step is submitted. This recording has one single-member retry.
  const retries = new Map<string, number>()
  for (const head of stores.heads!.rows) {
    if (typeof head.bodyJson !== "string") continue
    type Work = { single?: { ref: string; retryJournal?: { evaluations: { at: number }[] } } }
    const { work }: { work?: Record<string, Work> } = JSON.parse(head.bodyJson)
    for (const { single } of Object.values(work ?? {}))
      if (single?.retryJournal) retries.set(single.ref, single.retryJournal.evaluations.at(-1)!.at)
  }
  /** When the timers of a machine are due. The machine has saved the same time in its state or its pool. */
  const due = new Map(
    stores
      .duties!.rows.filter((duty) => ["Timer", "Retry", "Expiry"].includes(String(duty.kind)))
      .map((duty) => {
        const start =
          duty.kind === "Retry" ? retries.get(String(duty.destination)) : begun.get(at(duty, duty.seq))
        return [at(duty, duty.nextDeliverAt), `(delay ${Number(duty.nextDeliverAt) - start!} ms)`]
      }),
  )
  const line = (store: string, row: object, timeOf = (_time: string) => "(time)"): Line => {
    const parts = [""]
    // The undo log stores a deadline in the value beside its path.
    const clock =
      /("(?:committedAt|createdAt|updatedAt|receivedAt|occurredAt|nextDeliverAt|deadline|at|deadline\\*"\],\\*"value)\\*":)(\d{13}(?:\.\d+)?)\b/g
    const text = JSON.stringify(row).replaceAll(
      clock,
      (_, field: string, time: string) => field + timeOf(time),
    )
    for (const [n, part] of text.split(name).entries())
      if (n % 2 && (part.length === 20 ? starts.has(part) : !fixed.has(part))) {
        // Keep UUID, digest and start ID formats distinct even when they have identical uses.
        parts[parts.length - 1] += `(id:${part.length})`
        parts.push(part, "")
      } else parts[parts.length - 1] += part
    return { store, parts }
  }
  return [
    ...rows.map(({ store, row }) => {
      // Only a message to a parked parent is tried until the worker ends.
      const tried =
        row.chartName === "Caller" &&
        row.kind === "ChildEmit" &&
        typeof row.attempts === "number" &&
        Number.isSafeInteger(row.attempts) &&
        row.attempts > 0
      if (store === "receipts" && typeof row.expiresAt === "number")
        return line(store, {
          ...row,
          expiresAt: `(ttl ${row.expiresAt - begun.get(at(row, row.positionSeq))!} ms)`,
        })
      return line(
        store,
        tried ? { ...row, attempts: "(count)" } : row,
        (time) => due.get(at(row, time)) ?? "(time)",
      )
    }),
    ...Object.entries(timelines).map((entry) => {
      const [chartName, instanceId] = entry[0].split("/")
      return line("timelines", entry, (time) => due.get(at({ chartName, instanceId }, time)) ?? "(time)")
    }),
  ]
}

const write = ({ store, parts }: Line, nameOf: (own: string) => string) =>
  `${store}: ${parts.map((part, n) => (n % 2 ? nameOf(part) : part)).join("")}`

/** Name each random name after all the places that have it. If one place gets the name of another, both have
 * other names than before. */
function named(lines: readonly Line[]) {
  let names = new Map<string, string>()
  // The first round sees only the rows of a name, and each further one also the rows next to these.
  for (let round = 0; round < 4; round++) {
    const places = new Map<string, string[]>()
    for (const line of lines)
      for (const own of new Set(line.parts.filter((_, n) => n % 2))) {
        const place = write(line, (other) => (other === own ? "(this)" : (names.get(other) ?? "(name)")))
        places.set(own, [...(places.get(own) ?? []), place])
      }
    names = new Map(
      [...places].map(([own, found]) => [
        own,
        `(${createHash("sha256").update(found.sort().join("\n")).digest("hex").slice(0, 12)})`,
      ]),
    )
  }
  return (own: string) => names.get(own)!
}

/** What the new recording has and the saved one does not, and the other way round. */
export function differences(own: Recorded, saved: Recorded): readonly string[] {
  const shape = ({ database: { version, stores } }: Recorded) => [
    version,
    Object.entries(stores).map(([store, { keyPath, indexes }]) => [store, keyPath, indexes]),
  ]
  if (!isDeepStrictEqual(shape(own), shape(saved))) return ["The database is made in another way"]
  const lines = [linesOf(own), linesOf(saved)]
  const compare = (namesOf: (lines: readonly Line[]) => (own: string) => string) => {
    const [now, before] = lines.map((all) => {
      const nameOf = namesOf(all)
      return all.map((line) => write(line, nameOf))
    })
    const found: string[] = []
    for (const row of now!) {
      const n = before!.indexOf(row)
      if (n < 0) found.push(`only here, ${row}`)
      else before!.splice(n, 1)
    }
    return [...found, ...before!.map((row) => `missing, ${row}`)]
  }
  const found = compare(() => () => "(name)")
  return found.length ? found : compare(named).map((row) => `other names belong together: ${row}`)
}
