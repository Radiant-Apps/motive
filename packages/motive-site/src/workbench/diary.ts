import { ReadModel, WorkbenchChart as W } from "@radiantops/motive-ui"
import type { WorkbenchCursor } from "@radiantops/motive-workbench/Workbench"
import { Effect } from "effect"
import { historySize } from "./models.js"

const pageSize = 100
type Row = ReadModel.InspectStepRow
type Cursor = Pick<WorkbenchCursor, "selectedSeq" | "liveHeadSeq" | "retainedStartSeq" | "requestedWindow">

/** A historical fork resumes *after* a retained cursor. Reserve the preceding
 * row for that cursor, except at birth, which the simulator can reproduce. */
export function retainedStart(firstStored: number, head: number) {
  return Math.max(head - historySize + 1, firstStored === 1 ? 1 : firstStored + 1)
}

function neighborhood(center: number, size: number, start: number, end: number) {
  const fromSeq = Math.max(start, Math.min(center - Math.floor(size / 2), end - size + 1))
  return { fromSeq, toSeq: Math.min(end, fromSeq + size - 1) }
}

// The controller needs the live row even at a distant pin. A virtual list
// scroll can also ask for a page far from both the pin and the live row.
function windows({ selectedSeq, retainedStartSeq: start, liveHeadSeq: end, requestedWindow }: Cursor) {
  if (end - start < pageSize) return [{ fromSeq: start, toSeq: end }]
  const pages = [neighborhood(selectedSeq, requestedWindow ? 49 : 99, start, end)]
  if (requestedWindow) {
    const center = Math.ceil((requestedWindow.fromSeq + requestedWindow.toSeq) / 2)
    pages.push(neighborhood(center, 50, start, end))
  }
  pages.push({ fromSeq: end, toSeq: end })
  const merged: typeof pages = []
  for (const page of pages.sort((a, b) => a.fromSeq - b.fromSeq)) {
    const last = merged.at(-1)
    if (last && page.fromSeq <= last.toSeq + 1) last.toSeq = Math.max(last.toSeq, page.toSeq)
    else merged.push(page)
  }
  return merged
}

type Facts = ReadModel.TemporalReadModel["states"]
function combine(before: Facts, suffix: Facts) {
  const result = new Map(Object.entries(before))
  for (const [id, next] of Object.entries(suffix)) {
    const old = result.get(id)
    if (!old) {
      result.set(id, next)
      continue
    }
    const branches = { ...old.branches }
    for (const [branch, count] of Object.entries(next.branches ?? {}))
      branches[branch] = (branches[branch] ?? 0) + count
    result.set(
      id,
      new ReadModel.TemporalFact({
        count: old.count + next.count,
        latestSeq: next.latestSeq,
        ...((old.branches || next.branches) && { branches }),
      }),
    )
  }
  return Object.fromEntries(result)
}

export function makeDiary<E>(
  model: ReadModel.StatechartReadModel,
  fetch: (fromSeq: number, limit: number) => Effect.Effect<readonly Row[], E>,
) {
  let cache = new Map<number, Row>()
  const read = Effect.fnUntraced(function* (fromSeq: number, toSeq: number) {
    const cached = cache
    const rows: Row[] = []
    for (let seq = fromSeq; seq <= toSeq;) {
      const hit = cached.get(seq)
      if (hit) {
        rows.push(hit)
        seq++
        continue
      }
      let limit = 1
      while (limit < pageSize && seq + limit <= toSeq && !cached.has(seq + limit)) limit++
      const page = yield* fetch(seq, limit)
      if (page.length !== limit || page.some((row, i) => row.seq !== seq + i))
        return yield* new W.RowResolutionError({ seq, reason: "resolution" })
      rows.push(...page)
      seq += limit
    }
    return rows
  })

  const window = Effect.fnUntraced(function* (cursor: Cursor) {
    const pages = windows(cursor)
    const rows: Row[] = []
    for (const { fromSeq, toSeq } of pages) rows.push(...(yield* read(fromSeq, toSeq)))
    cache = new Map(rows.map((row) => [row.seq, row]))
    return { rows, pages }
  })

  // Keep the aggregate and one predecessor to validate the next suffix.
  let previous: { index: ReadModel.TemporalReadModel; head: Row } | undefined
  const temporal = Effect.fnUntraced(function* (retainedStartSeq: number, coherentHeadSeq: number) {
    const prior = previous?.index.retainedStartSeq === retainedStartSeq ? previous : undefined
    if (prior?.index.coherentHeadSeq === coherentHeadSeq) return prior.index
    const start = prior ? prior.head.seq + 1 : retainedStartSeq
    const rows = yield* read(start, coherentHeadSeq)
    const suffix = yield* Effect.fromResult(
      ReadModel.projectTemporalIndex({
        model,
        rows,
        retainedStartSeq: start,
        coherentHeadSeq,
      }),
    )
    if (prior) {
      if (prior.index.instanceId !== suffix.instanceId)
        return yield* new W.RowResolutionError({ seq: start, reason: "resolution" })
      yield* Effect.fromResult(
        ReadModel.projectMacrostepPosition({
          model,
          row: rows[0]!,
          predecessor: prior.head,
          selectedSeq: start,
          retainedStartSeq,
          coherentHeadSeq,
        }),
      )
    }
    const index = prior
      ? new ReadModel.TemporalReadModel({
          chartName: suffix.chartName,
          instanceId: suffix.instanceId,
          coherentHeadSeq,
          retainedStartSeq,
          states: combine(prior.index.states, suffix.states),
          transitions: combine(prior.index.transitions, suffix.transitions),
        })
      : suffix
    previous = { index, head: rows.at(-1)! }
    if (!prior) cache = new Map(rows.slice(-pageSize).map((row) => [row.seq, row]))
    else {
      for (const row of rows) {
        cache.set(row.seq, row)
        if (cache.size > pageSize) cache.delete(cache.keys().next().value!)
      }
    }
    return index
  })
  return { window, temporal, read }
}
