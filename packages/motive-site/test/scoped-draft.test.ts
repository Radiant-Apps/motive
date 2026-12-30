import { Option } from "effect"
import { expect, it } from "vitest"
import { Grants } from "../src/demos/scopedDraft/grants.js"
import { Desk } from "../src/demos/scopedDraft/desk.js"
import { Idle, Publishing } from "../src/lessons/charts/acknowledgeDraftStep.js"
import { DraftReviewChart } from "../src/lessons/charts/draftReview.js"
import { DraftDeliveryChart } from "../src/lessons/charts/draftDelivery.js"
import { ReviewDeskChart } from "../src/lessons/charts/draftReaders.js"

it("assembles both related examples", () => {
  expect(DraftDeliveryChart.resourceRequirements).toHaveLength(0)
  expect(ReviewDeskChart.resourceRequirements).toHaveLength(0)
})
it.each([
  ["complete", "Success", "Succeeded", "Checked", "Done"],
  ["cancel", "Interrupted", "Cancelled", "Closed", "Running"],
  ["crash", undefined, "Interrupted", "Checking", "Interrupted"],
  ["missing", undefined, "Failed", "Unavailable", "Running"],
] as const)(
  "compares the local finalizer and committed grant on %s",
  (action, exit, disposition, leaf, status) => {
    const lab = new Grants()
    expect(DraftReviewChart.resourceRequirements).toHaveLength(0)
    if (action !== "missing") lab.dispatch("acquire")
    expect(lab.provider.handles.size).toBe(action === "missing" ? 0 : 1)
    expect(lab.release).toBeUndefined()
    expect(JSON.stringify(lab.run.snapshot.states)).not.toContain("Confidential copy")
    lab.dispatch(action)
    expect(lab.release).toMatchObject({ disposition, commit: { seq: 2 } })
    expect(lab.provider.handles.size).toBe(0)
    expect(lab.provider.exits).toEqual(exit ? [exit] : [])
    expect(lab.provider.closed.size).toBe(1)
    const { snapshot } = lab.run
    expect(snapshot.program.nodes[snapshot.active.at(-1)!]!.tag).toBe(leaf)
    expect(snapshot._tag).toBe(status)
    expect(lab.primaryAction).toBe("replay")
    lab.dispatch("replay")
    expect(lab.primaryAction).toBe("reset")
    expect(lab.provider.replays).toBe(1)
    expect(lab.provider.closed.size).toBe(1)
    expect(lab.run.snapshot).toBe(snapshot)
  },
)
it("cancels an open check only once on disposal", () => {
  const lab = new Grants()
  lab.dispatch("acquire")
  lab.dispose()
  lab.dispose()
  expect(lab.provider.exits).toEqual(["Interrupted"])
  expect(lab.release?.disposition).toBe("Cancelled")
})
it("abandons only the displaced preparation and erases only the acknowledged key", () => {
  const lab = new Desk()
  const first = lab.run.snapshot.activities[0]!.ref
  expect(lab.primaryAction).toBe("reject")
  lab.dispatch("stage")
  expect(lab.primaryAction).toBe("reject")
  expect(lab.run.snapshot.activities[0]!.ref).not.toBe(first)
  expect(Option.isSome(lab.run.snapshot.at(Publishing))).toBe(true)
  expect(lab.provider.staged.size).toBe(0)
  expect(lab.provider.cells.size).toBe(0)
  expect(lab.drafts.size).toBe(2)
  lab.dispatch("publish")
  expect(lab.primaryAction).toBe("reset")
  expect(Option.isSome(lab.run.snapshot.at(Idle))).toBe(true)
  expect(lab.desk).toMatchObject({ headRevision: 1, latestKey: "rev-1", queue: [{ draftKey: "draft-43" }] })
  expect([...lab.drafts.keys()]).toEqual(["draft-43"])
  expect(lab.provider.cells.get("rev-1")).toMatchObject({ _tag: "Published", value: ["First draft"] })
})
it("publishes the rejection before blocking, then ignores its late replay after a successful revision", () => {
  const lab = new Desk()
  lab.dispatch("reject")
  expect(lab.primaryAction).toBe("publish")
  expect(lab.blocked?.rejectionKey).toBe("rev-1")
  expect(lab.drafts.size).toBe(2)
  expect(lab.desk.headRevision).toBe(0)
  const old = lab.provider.cells.get("rev-1")!
  expect(old).toMatchObject({ value: ["Changes requested"] })
  lab.dispatch("publish")
  const current = lab.provider.cells.get("rev-1")!
  expect(current.order).toBeGreaterThan(old.order)
  expect(lab.primaryAction).toBe("stale")
  lab.dispatch("stale")
  expect(lab.primaryAction).toBe("reset")
  expect(lab.provider.ignored).toBe(1)
  expect(lab.provider.cells.get("rev-1")).toBe(current)
  expect([...lab.drafts.keys()]).toEqual(["draft-43"])
})
