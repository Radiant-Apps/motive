import { expect, it } from "vitest"
import { Option } from "effect"
import { Appending, Submission, ThreadChart } from "../src/lessons/wave2d/charts/overview01.js"
import {
  blob,
  producer,
  ResourceRun,
  revision,
  scan,
  sentinel,
  submission,
} from "../src/lessons/wave2d/crashSeam.js"
import { DirectRun } from "../src/lessons/wave2d/directWrite.js"

function prepared() {
  const host = new ResourceRun()
  host.next()
  host.next()
  return host
}

it("runs the actual claim and scans the complete serialized simulator frame", () => {
  const host = new ResourceRun()
  expect(ThreadChart.resourceRequirements).toHaveLength(0)
  const active = Option.getOrThrow(host.run.snapshot.at(Appending))
  const claim = producer.make({ submission: Submission.acquire(active.submission) })
  expect(claim.submission).toMatchObject({ _tag: "ResourceClaim", key: submission })
  expect(host.input).toEqual({ key: submission, permits: 1, contention: "FailFast" })
  const saved = host.checkpoint
  expect(JSON.parse(saved)).toMatchObject({
    facets: { work: expect.any(Object), providers: expect.any(Array) },
  })
  expect(saved).toContain(submission)
  host.next()
  expect(host.local?.text).toBe(sentinel)
  expect(host.checkpoint).toBe(saved)
  expect(scan(saved)).toBe(0)
  expect(scan(JSON.stringify({ accidentalCopy: host.local }))).toBe(1)
  host.next()
  expect(host.checkpoint).toBe(saved)
  expect(saved).not.toContain(revision)
  expect([...host.staged.values()]).toEqual([{ encryptedBlob: blob, key: revision }])
})

it("skips the dead scope’s release and reopens a fresh value under the held grant", () => {
  const host = new ResourceRun()
  host.next()
  const first = host.local
  host.power()
  expect(host.local).toBeUndefined()
  expect(host.held).toBe(true)
  expect(host.trace.map((e) => e.name)).toEqual(["acquire"])
  host.power()
  expect(host.local).toEqual(first)
  expect(host.local).not.toBe(first)
  expect(host.acquisitions).toEqual([host.initialGrant, host.initialGrant])
  expect(host.trace.map((e) => e.process)).toEqual([1, 2])
})

it("repeats prepare under one identity without abandoning a live attempt", () => {
  const host = prepared()
  const [id] = host.preparations
  const before = host.checkpoint
  const [staged] = host.staged.values()
  host.power()
  expect(host.key).toBeUndefined()
  expect(host.staged.size).toBe(1)
  host.power()
  expect(host.key).toBe(revision)
  expect(host.preparations).toEqual([id, id])
  expect([...host.staged.values()][0]).toBe(staged)
  expect(host.staged.size).toBe(1)
  expect(host.checkpoint).toBe(before)
  expect(host.trace.map((e) => e.name)).toEqual([
    "acquire",
    "release",
    "prepare",
    "acquire",
    "release",
    "prepare",
  ])
  expect(host.trace.map((e) => e.process)).toEqual([1, 1, 1, 2, 2, 2])
  host.next()
  expect(host.run.pendingPublications).toHaveLength(1)
})

it.each([1, 2])("exits at stage %i and releases only the resources already acquired", (phase) => {
  const host = new ResourceRun()
  if (phase === 2) host.next()
  host.cancel()
  expect(host.state).toBe("Idle")
  expect(host.local).toBeUndefined()
  expect(host.held).toBe(false)
  expect(host.head).toBeUndefined()
  expect(host.submissions.size).toBe(2)
  expect(host.trace.map((e) => e.name)).toEqual(
    phase === 1 ? ["releaseGrant"] : ["acquire", "release", "releaseGrant"],
  )
  expect(host.releases).toEqual(["Cancelled"])
  host.power()
  expect(host.killed).toBe(false)
})

it("commits exit before abandoning the whole preparation scope and retains both submissions", () => {
  const host = prepared()
  host.cancel()
  expect(host.state).toBe("Idle")
  expect(host.trace.map((e) => e.name)).toEqual([
    "acquire",
    "release",
    "prepare",
    "abandon",
    "releaseGrant",
  ])
  expect(host.releases).toEqual(["Cancelled"])
  expect(host.held).toBe(false)
  expect(host.staged.size).toBe(0)
  expect(host.visible).toBe(false)
  expect(host.submissions.size).toBe(2)
  expect(host.run.pendingPublications).toHaveLength(0)
  host.power()
  host.power()
  expect(host.preparations).toHaveLength(1)
})

it("exits after commit and publishes without delivering Done or erasing either submission", () => {
  const host = prepared()
  host.next()
  host.cancel()
  expect(host.run.trace.at(-1)).toMatchObject({
    op: "Published",
    outcome: "Stale",
    reason: "Superseded",
    publication: { key: revision },
  })
  expect(host.visible).toBe(true)
  expect(host.run.pendingPublications).toEqual([])
  expect(host.state).toBe("Idle")
  expect(host.head).toBeUndefined()
  expect(host.staged.size).toBe(0)
  expect(host.submissions.size).toBe(2)
  expect(host.releases).toEqual(["Succeeded"])
  expect(host.trace.map((e) => e.name)).toEqual([
    "acquire",
    "release",
    "prepare",
    "Publish",
    "releaseGrant",
  ])
  expect(host.duties).toEqual([])
  host.power()
  expect(host.killed).toBe(false)
})

it("publishes only after commit and erases only the exact acknowledged input, even on redelivery", () => {
  const host = prepared()
  host.next()
  expect(host.held).toBe(false)
  expect(host.visible).toBe(false)
  expect(host.checkpoint).toContain(revision)
  expect(host.head).toBeUndefined()
  expect(host.duties.map((d) => d.name)).toEqual(["releaseGrant", "Publish"])
  const publish = host.duties[1]!
  expect(publish).toMatchObject({ provider: "Transcript", detail: "rev-42 · order 1" })
  host.next()
  expect(host.visible).toBe(true)
  expect(host.head).toBe(revision)
  expect(host.state).toBe("Idle")
  expect(host.exists).toBe(true)
  expect(host.duties.map((d) => d.name)).toEqual(["releaseGrant", "Acknowledge"])
  const ack = host.duties[1]!
  // Submission's grant and settlement share its ledger counter.
  expect(host.grantOrder).toBe(1)
  expect(ack).toMatchObject({ provider: "Submission", detail: "sub-a · order 2" })
  host.next()
  const visible = host.published.get(revision)
  const deleted = host.erased.get(submission)
  expect(visible).toMatchObject({ _tag: "Published", value: blob })
  expect(deleted).toMatchObject({ _tag: "Deleted" })
  publish.deliver()
  ack.deliver()
  expect(host.published.get(revision)).toBe(visible)
  expect(host.erased.get(submission)).toBe(deleted)
  expect([...host.submissions.keys()]).toEqual(["sub-b"])
  expect(host.releases).toEqual(["Succeeded"])
})

it.each([1, 2, 3, 4, 5, 6])(
  "recovers from stage %i without leaking material or repeating committed work",
  (stage) => {
    const host = new ResourceRun()
    for (let i = 1; i < stage; i++) host.next()
    const before = host.checkpoint
    const trace = host.trace.length
    host.power()
    expect(host.killed).toBe(stage < 6)
    expect(host.checkpoint).toBe(before)
    host.power()
    for (let i = host.phase; i < 6; i++) host.next()
    const calls = host.trace.slice(trace).map((e) => e.name)
    expect(host.trace.slice(trace).every((e) => e.process === 2)).toBe(true)
    expect(calls).toEqual([
      ...(stage < 4 ? ["acquire", "release", "prepare"] : []),
      ...(stage < 5 ? ["Publish"] : []),
      ...(stage < 6 ? ["Acknowledge", "releaseGrant"] : []),
    ])
    expect(host.visible).toBe(true)
    expect(host.exists).toBe(false)
    expect(host.head).toBe(revision)
    expect(host.duties).toHaveLength(0)
    for (const row of host.run.trace) {
      expect(JSON.stringify(row.step?.snapshot.facets.work ?? {})).not.toContain(blob)
      expect(JSON.stringify(row.step?.snapshot.data ?? {})).not.toContain(sentinel)
    }
  },
)

it.each([2, 3, 4])("exposes the lock or early write of the example service at stage %i", (stage) => {
  const host = new DirectRun()
  for (let i = 1; i < stage; i++) host.next()
  host.power()
  host.power()
  expect(host.head).toBeUndefined()
  expect(host.cancelled).toBe(true)
  expect(host.held).toBe(stage < 4)
  expect(host.visible).toBe(stage >= 3)
  expect(host.exists).toBe(stage < 4)
  expect(host.submissions.has("sub-b")).toBe(true)
  host.power()
  expect(host.killed).toBe(false)
})
