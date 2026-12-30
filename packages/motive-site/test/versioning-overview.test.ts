import { createRequire } from "node:module"
import { join } from "node:path"
import { issues, Migration } from "@radiantops/motive"
import { Effect, References, Result } from "effect"
import { expect, it } from "vitest"
import { checkSource } from "./checkLessonSource.js"
import { activate } from "../src/demos/versioning/activation.js"
import { compare, presets, variants } from "../src/demos/versioning/orders.js"
import { advise, checkpoint, duties, policies, route, storage } from "../src/demos/versioning/routing.js"
import { versioningOverview } from "../src/lessons/versioningOverview.js"

const requireBrowser = createRequire(join(import.meta.dirname, "../../motive-browser/package.json"))
const { IDBFactory } = requireBrowser("fake-indexeddb") as { IDBFactory: new () => IDBFactory }

it("compares compiled state and mount addresses independently of codecs and rule structure", () => {
  const { before, after, rules } = compare("control")
  expect(before.mounts[0]?.id).toBe("mount:parcel/Timer/PackTimeout")
  expect(Migration.canonical(before)).toBe(Migration.canonical(after))
  expect(rules[0]).not.toEqual(rules[1])
  expect(compare("type").same).toBe(true)
  expect(compare("type").rules[1]).toBe(rules[0])
  const stable = compare("stable").after
  expect(stable.states[1]).toMatchObject({ id: "parcel", path: "Boxed" })
  expect(stable.mounts).toEqual(before.mounts)
  expect(compare("unmarked").after.mounts[0]?.id).toBe("mount:state:Order%2fBoxed/Timer/PackTimeout")
  expect(compare("field").after.states[1]?.fields).toEqual(["count"])
  expect(compare("topology").after.states[1]?.kind).toBe("Compound")
})
it.each(presets)("opens a V1 IndexedDB checkpoint on %s and dispatches on V2", async (key) => {
  expect(issues(variants[key])).toEqual([])
  const db = new IDBFactory()
  await Effect.runPromise(
    Effect.gen(function* () {
      const run = yield* activate(db, key)
      expect(run.head).toMatchObject({ seq: 1, lineage: { lineage: { release: "1", build: "order-1" } } })
      const control = key === "control"
      const refused = { _tag: "CheckpointIncompatible", artifact: "Head", seq: 1 }
      expect(run.read).toMatchObject(
        control ? { success: { seq: 1 } } : { failure: { ...refused, phase: "Read" } },
      )
      const failed = run.write && Result.isFailure(run.write) ? run.write.failure : run.write
      const expected = expect.objectContaining({ ...refused, phase: "BeforeCommit" })
      expect(failed).toEqual(control ? undefined : expected)
      const migration = control ? undefined : yield* run.migrate
      const receipt = { _tag: "Migrated", sourceSeq: 1, seq: 2, epoch: expect.any(String) }
      const committed = expect.objectContaining(receipt)
      expect(migration?.receipt).toEqual(control ? undefined : committed)
      const target = expect.objectContaining({ release: "2", build: "order-2-" + key })
      expect(migration?.migrated.lineage.lineage).toEqual(control ? undefined : target)
      const live = migration?.after ?? Result.getOrThrow(run.read)
      expect(live.timers[0]).toMatchObject({
        ref: run.before.timers[0]!.ref,
        deadline: run.before.timers[0]!.deadline,
      })
      expect(live.states[1]).toMatchObject(
        key === "field" ? { count: 2 } : { units: key === "type" ? "2" : 2 },
      )
      expect(live.configuration.includes("Packed.Sealed")).toBe(key === "topology")
      const { ack, shipped } = yield* run.dispatch
      expect(ack.outcome).toBe("Handled")
      expect(shipped).toMatchObject({ seq: live.seq + 1, configuration: ["", "Shipped"], value: 2 })
    }).pipe(Effect.scoped, Effect.provideService(References.MinimumLogLevel, "None")),
  )
})

it("publishes a four-section hub with both inbound anchors, live labs and checked listings", () => {
  const { lesson, examples } = versioningOverview
  expect(lesson.pageLayout).toBe("hub")
  expect(examples).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "ship-or-migrate",
    "lineage",
    "rollback",
    "error-phases",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  expect(blocks.flatMap((b) => (b._tag === "Code" ? [b.filename] : []))).toEqual([
    "release-check.ts",
    "rolling-runner.ts",
    "phase-recovery.ts",
  ])
  for (const block of blocks) if (block._tag === "Code") checkSource(block.filename!, block.code)
  expect(JSON.stringify(lesson)).not.toContain("\u2014")
})

it.each([true, false])(
  "decodes before checking lineage and never gates cleanup (rollback %s)",
  (rollback) => {
    for (const duty of duties)
      for (const policy of policies)
        for (const compatible of [true, false]) {
          const result = route({ rollback, duty, policy, compatible })
          expect(rollback ? result.backward : result.forward).toBe(policy === "listed")
          expect(rollback ? result.forward : result.backward).toBe(rollback && policy !== "unversioned")
          const control = duty === "Stop" || duty === "Expiry"
          const sender = { release: rollback ? "2" : "1", build: rollback ? "order-2" : "order-1" }
          expect("sender" in result.wire ? result.wire.sender : undefined).toEqual(
            control ? undefined : sender,
          )
          const expected = control
            ? { outcome: "Control" }
            : compatible
              ? { outcome: "Delivered" }
              : policy === "unlisted"
                ? {
                    outcome: "CheckpointIncompatible",
                    error: { phase: "BeforeCommit", seq: 2 },
                    delays: [200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200, 60000],
                  }
                : { outcome: "Contract", error: { _tag: "SchemaError" } }
          expect(result).toMatchObject(expected)
        }
  },
)
it("distinguishes lost replies from a confirmed commit", () => {
  expect(advise(checkpoint("Reply"))).toMatchObject({ committed: "Yes", retry: "No" })
  expect(advise(storage("AfterCommit")).committed).toBe("Yes")
  for (const phase of ["Unknown", "ReplyUnavailable"] as const)
    expect(advise(storage(phase))).toMatchObject({ committed: "Unknown", retry: "No" })
  for (const phase of ["BeforeCommit", "Read"] as const)
    for (const error of [checkpoint(phase), storage(phase)])
      expect(advise(error)).toMatchObject({ committed: "No", retry: "Only after fix" })
})
