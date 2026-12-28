import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Migration, Simulator, StatechartEngine as Engine } from "@radiantops/motive"
import type { Snapshot } from "@radiantops/motive/driver"
import { ok } from "./contract.js"
import {
  numbersWithoutExpiry,
  rack,
  replaces,
  settleOrder,
  type Charts,
  type Move,
} from "./settle-order.js"

const host = (_: string, charts: Charts) => Layer.provideMerge(charts, Engine.layerMemory)
settleOrder(host)
numbersWithoutExpiry(host)

const [first, second] = [rack("first"), rack("second")]
const closed = Effect.gen(function* () {
  const open = ok((yield* Simulator.make(first.chart)).send({ _tag: "Erase" }))
  return ok(open.send({ _tag: "Close" })).snapshot
})
const prepare = ({ declaration }: Move) =>
  Effect.gen(function* () {
    const snapshot: Snapshot.Frame = yield* closed
    return yield* Migration.prepare(declaration, Migration.source({ chart: declaration.from, snapshot }))
  })
for (const to of ["Open", "Closed"] as const)
  it.effect(`preparing a migration to ${to} keeps the count of an idle provider`, () =>
    Effect.gen(function* () {
      const { snapshot } = yield* prepare(replaces(first.chart, second, to))
      const moved = yield* Simulator.fromSnapshot(second.chart, snapshot)
      const open = to === "Open" ? moved : ok(moved.send({ _tag: "Reopen" }))
      const orders = ok(open.send({ _tag: "Erase" })).trace.flatMap((row) =>
        (row.step?.plan ?? []).flatMap((item) => (item._tag === "Settle" ? [item.operation.order] : [])),
      )
      expect(orders).toEqual([2])
    }),
  )
it("rejects an invalid closed provider profile before migration", () => {
  expect(() => rack("second", "not second")).toThrow("InvalidResourceProviderProfile")
})
