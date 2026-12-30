import { expect, it } from "vitest"
import { Bench, type Scenario } from "../src/demos/publication/runner.js"
import { done } from "../src/demos/publication/simulate.js"

function start(scenario: Scenario, ...ids: string[]) {
  const bench = new Bench(scenario)
  for (const id of ids) {
    bench.dispatch(id)
    expect(bench.leaks).toBe(0)
  }
  return bench
}

it.each([true, false])("holds Done until every field confirms, distinct keys %s", (distinct) => {
  const b = start("success", ...(distinct ? ["keys"] : []), "prepare")
  expect(b.store.staged.size).toBe(1)
  expect(b.status).toBe("Running")
  b.dispatch("commit")
  expect(b.duties.map((d) => d.op.key)).toEqual(["evidence-1", distinct ? "evidence-2" : "evidence-1"])
  expect(b.run.member.publications).toHaveLength(2)
  expect(b.leaks).toBe(0)
  b.dispatch("settle")
  const partial = b.run.snapshot.seq
  b.dispatch("duplicate")
  expect(b.store.log.at(-1)).toContain("Duplicate")
  expect(b.run.snapshot.seq).toBe(partial)
  expect(b.run.member.confirmed).toHaveLength(1)
  expect(b.status).toBe("Publishing")
  expect(b.issuing?.result).toBeUndefined()
  b.dispatch("settle")
  expect(b.issuing?.result).toBe("Done · evidence-1")
  expect(b.store.staged.size).toBe(0)
  expect(b.store.visible.size).toBe(2)
  expect(done.pendingPublications).toHaveLength(0)
})

it.each(["fail", "crash"])("retires all staging under the grant on %s", (action) => {
  const b = start("failure", "prepare")
  expect(b.store.staged.size).toBe(1)
  b.dispatch(action)
  expect(b.store.log.filter((row) => row.startsWith("abandon"))).toEqual(["abandon(path: []) → cleared 1"])
  expect(b.store.staged.size).toBe(0)
  expect(b.store.visible.size).toBe(0)
  expect(b.duties).toEqual([])
  expect(b.issuing?.result).toBe(action === "fail" ? "Error · PreparationFailed" : undefined)
  expect(b.open).toBe(action === "fail")
})

it("publishes modeled errors at Cause paths and redacts a dying handler", () => {
  const b = start("error", "prepare", "commit", "settle")
  expect(b.duties.map((d) => d.row.path)).toEqual([
    ["cause", 0, "rejection"],
    ["cause", 0, "audit"],
  ])
  expect(b.status).toBe("Publishing")
  b.dispatch("settle")
  expect(b.issuing?.result).toBe("Error · rejection-1")
  const died = start("error", "die")
  expect(died.store.log).toEqual(["Effect.die → ActivityHandlerDefect", "IssueToken.Defect"])
  expect(died.duties).toEqual([])
})

it("redrives exactly the committed operation after a lost reply", () => {
  const b = start("lost", "prepare", "commit", "drop")
  const op = b.duties[0]!.op
  expect(b.store.visible.get(op.commit.id)).toMatchObject(op)
  expect(b.status).toBe("Publishing")
  b.dispatch("replay")
  expect(b.store.replays).toEqual([op.commit.id])
  expect(b.store.visible.size).toBe(1)
  b.dispatch("settle")
  expect(b.issuing?.result).toBe("Done · evidence-1")
  expect(b.store.log.filter((l) => l.startsWith("prepare"))).toHaveLength(2)
})

it("finishes the committed audit after Leave closes the provider", () => {
  const b = start("leave", "prepare", "settle", "exit")
  expect(b.open).toBe(false)
  expect(b.status).toBe("Retired")
  const closed = b.run.snapshot.seq
  b.dispatch("settle")
  expect(b.run.snapshot.seq).toBe(closed)
  expect(b.store.visible.size).toBe(2)
  expect(b.store.log.at(-1)).toContain("Stale")
  expect(b.store.log.join(" ")).not.toMatch(/abandon|Done/)
})
it("cancels a suspended host on reset without leaking either staged path", () => {
  const b = start("success", "prepare")
  b.dispose()
  expect(b.store.staged.size).toBe(0)
  expect(b.store.log.at(-1)).toContain("cleared 2")
})
