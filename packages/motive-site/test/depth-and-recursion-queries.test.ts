import { Option } from "effect"
import { expect, it } from "vitest"
import { inspect, start, step } from "../src/demos/depthRecursion/engine.js"
import { depthAndRecursionQueries } from "../src/lessons/wave2d/depthAndRecursionQueries.js"

const { proseSections } = depthAndRecursionQueries.lesson

it("opens on the first WorkNode and lets the reader inspect its unrelated wrapper", () => {
  const session = start()
  expect(session).toMatchObject({ mode: "guarded", rootKind: "wrapper", focus: 1 })
  expect(session.chain.map(({ snapshot }) => snapshot.chartName)).toEqual(["Wrapper", "WorkNode"])
  expect(inspect(session.chain[session.focus]!.snapshot, session.mode)).toMatchObject({
    ancestryDepth: 1,
    strict: 0,
    optional: Option.some(0),
  })
  const parent = step(session, session.chain[0]!.snapshot.instanceId)
  expect(inspect(parent.chain[parent.focus]!.snapshot, parent.mode)).toMatchObject({
    ancestryDepth: 0,
    strict: "ContractDepthRequiresRecursiveGroup",
    optional: Option.none(),
  })
})

it("puts the inspector after the query table and opens all three examples", () => {
  const intro = proseSections[0]!.blocks
  expect(intro.slice(-3).map((block) => block._tag)).toEqual(["Table", "Explorable", "Code"])
  const blocks = proseSections.flatMap((section) => section.blocks)
  expect(blocks.filter((block) => block._tag === "Code").map((block) => block.expand)).toEqual([
    true,
    true,
    true,
  ])
})

it("distinguishes simulator escalation, live supervision and refused identities for every spawn mode", () => {
  const table = proseSections
    .find((s) => s.id === "refusal-channels")!
    .blocks.find((b) => b._tag === "Table")!
  expect(table.rows).toHaveLength(3)
  for (const row of table.rows) {
    const clients = row[table.headers.indexOf("Child instance & client")]
    expect(clients).toContain(
      "`engine.snapshot(chartName, Identity.child(row))` fails `InstanceNotStarted`",
    )
    expect(clients).toMatch(
      /client[.]childOption.*Option[.]none.*client[.]child[(].*ChildClientTargetMustExist/u,
    )
    expect(row[table.headers.indexOf("If unhandled")]).toBe(
      "In Simulator, parent ends `Escalated` with `Cause.die(defect)`. On live engines, a child propagates up as the outer parent's `Defect` / `MemberDefect` (parking an unhandled root); a root's own refusal commits `Escalated` at birth, and on a post-boot step parks in `Memory` or commits `Escalated` on Cluster and Browser.",
    )
  }
})

it("locates the full cause and provenance on separate incident fields", () => {
  const narrowing = proseSections.find((s) => s.id === "narrowing-defect")!
  expect(narrowing.blocks).toContainEqual(
    expect.objectContaining({
      text: expect.stringContaining(
        "read `event.incident.cause`; for incident provenance, read `event.incident.provenance`.",
      ),
    }),
  )
})
