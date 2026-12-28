import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { expectResults } from "../src/ChildResults.js"
import { database } from "./backend.js"

const rounds = 25
let seed = 7
const pick = <A>(...options: readonly [A, ...A[]]) =>
  options[(seed = (seed * 48271) % 2147483647) % options.length]!
/** Three parents with four children each. A parent lists some of them, in its state or as members. */
const tree = () => ({
  parents: ["p0", "p1", "p2"].map((id) => ({ id, status: pick("running", "parked", "done") })),
  children: Array.from({ length: 12 }, (_, i) => ({
    id: "child-" + i,
    parent: "p" + (i % 3),
    ref: `["Ref/v1","Parent","p","It's \\"${i}\\"",null]`,
    family: pick(true, false),
    attempt: pick(1, 1, 2),
    listed: pick("Running", "Running", "Retrying", undefined),
    status: pick("unborn", "running", "done", "cancelled", "parked"),
    state: pick("Running", "Cancelled"),
    // Where a result waits. In the child's own line, it is one that the child itself has yet to hear.
    result: pick("child", "parent", "own", "none"),
  })),
})
type Tree = ReturnType<typeof tree>
type Child = Tree["children"][number]
/** The same rule in plain code. The parents list attempt 1. */
const stuck = (child: Child, { parents }: Tree) =>
  parents.some((p) => p.id === child.parent && p.status !== "done") &&
  child.listed === "Running" &&
  child.attempt === 1 &&
  ["done", "cancelled", "parked"].includes(child.status) &&
  (child.status !== "parked" || child.state !== "Running") &&
  ["own", "none"].includes(child.result)

it.live("finds a parent that waits for a result that never comes, and no other", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const { sql } = db
    const save = ({ parents, children }: Tree) =>
      Effect.gen(function* () {
        for (const table of ["heads", "births", "members", "duties"])
          yield* sql`DELETE FROM ${db.table(table)}`
        const text = "text"
        const listed = children.filter((c) => c.listed)
        const entry = (c: Child) => ({ ref: c.ref, attempt: 1, status: c.listed })
        const heads = [
          ...children.map((c) => ({ ...c, chart: "Child", json: JSON.stringify({ status: c.state }) })),
          ...parents.map((p) => {
            const own = listed.filter((c) => c.parent === p.id)
            const work = own.map((c) => [c.id, c.family ? {} : { single: entry(c) }])
            const json = JSON.stringify({ status: "Running", work: Object.fromEntries(work) })
            return { ...p, chart: "Parent", json }
          }),
        ]
        yield* sql`INSERT INTO ${db.table("heads")}(
            chart_name,instance_id,seq,epoch,start_id,status,head_json,updated_at)
          SELECT h.chart,h.id,1,1,'s',h.status,h.json,1 FROM (
            ${db.rows(heads, { chart: text, id: text, status: text, json: text })}) AS h`
        yield* sql`INSERT INTO ${db.table("births")}
          SELECT 'Parent',b.parent,'Child',b.id,b.id,'null',b.ref,b.attempt,'{}','{}','[]',1,1 FROM (
            ${db.rows(children, { id: text, parent: text, ref: text, attempt: "integer" })}) AS b`
        const members = listed
          .filter((c) => c.family)
          .map((c) => ({ ...c, json: JSON.stringify(entry(c)) }))
        yield* sql`INSERT INTO ${db.table("members")}(chart_name,instance_id,mount_id,member_key,member_json)
          SELECT 'Parent',m.parent,m.id,m.id,m.json FROM (
            ${db.rows(members, { id: text, parent: text, json: text })}) AS m`
        const duties = children
          .flatMap((c) => {
            const wait = (kind: string, place: Child["result"]) => ({
              ...(place === "parent" ? { chart: "Parent", id: c.parent } : { chart: "Child", id: c.id }),
              kind,
              source: place === "child" ? "Step" : "Held",
              origin: JSON.stringify({
                owner: { chartName: "Child", instanceId: place === "own" ? "child-of-" + c.id : c.id },
              }),
            })
            // An event of the child waits in both places too. It is no result.
            const events = [wait("ChildEmit", "child"), wait("ChildEmit", "parent")]
            return c.result === "none" ? events : [...events, wait("ChildOutcome", c.result)]
          })
          .map((duty, i) => ({ ...duty, i }))
        yield* sql`INSERT INTO ${db.table("duties")}(
            id,chart_name,instance_id,seq,action_index,kind,source,destination,payload_json,origin_json,status)
          SELECT 'd'||d.i,d.chart,d.id,1,d.i,d.kind,d.source,'x','{}',d.origin,'pending' FROM (
            ${db.rows(duties, { chart: text, id: text, i: "integer", kind: text, source: text, origin: text })}) AS d`
      })
    const target = (instanceId: string) => ({ chartName: "Parent", instanceId })
    for (let round = 0; round < rounds; round++) {
      const saved = tree()
      yield* db.transaction(save(saved))
      const ask = (parents: readonly string[], child?: Child) =>
        Effect.gen(function* () {
          const found = yield* expectResults(
            db,
            parents.map(target),
            child && { chartName: "Child", instanceId: child.id },
          ).pipe(
            Effect.as(undefined),
            Effect.catchTag("StorageError", (error) => Effect.succeed(error)),
          )
          const waiting = saved.children.filter(
            (c) => parents.includes(c.parent) && (!child || c === child) && stuck(c, saved),
          )
          const right = found
            ? found.operation === "ChildMigrationAcknowledgementMismatch" &&
              waiting.some((c) => c.parent === found.instanceId)
            : !waiting.length
          expect({ right, round, parents, child, found, saved }).toMatchObject({ right: true })
        })
      const ids = saved.parents.map((p) => p.id)
      yield* ask(ids)
      for (const id of ids) yield* ask([id])
      for (const child of saved.children) yield* ask([child.parent], child)
    }
  }).pipe(Effect.provide(database({ prefix: "child_results" }))),
)
