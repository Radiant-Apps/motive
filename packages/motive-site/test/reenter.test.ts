import { expect, it } from "vitest"
import { workspace, reassign } from "../src/demos/reenter/model.js"

it.each([false, true])("branches from the saved workspace with a self-target of %s", (self) => {
  const kept = workspace(false)
  const fresh = workspace(true)
  expect(kept.saved).toEqual(fresh.saved)
  expect(kept.saved).toMatchObject({
    seq: 2,
    clock: 2,
    entries: 1,
    exits: 0,
    value: "Q3 plan",
    active: "Editor → Workspace → Overview",
    timer: { revision: 1, deadline: 300000 },
    activity: { revision: 1, status: "Running" },
  })
  const tab = self ? "Overview" : "Profile"
  expect(kept.send(self).current).toMatchObject({
    ...kept.saved,
    active: "Editor → Workspace → " + tab,
    seq: 3,
    outcome: "Handled",
    exited: "Workspace.Overview",
    entered: "Workspace." + tab,
  })
  const first = fresh.send(self)
  expect(first.current).toMatchObject({
    seq: 3,
    entries: 2,
    exits: 1,
    value: "",
    active: "Editor → Workspace → " + tab,
    exited: "Workspace.Overview → Workspace",
    entered: "Workspace → Workspace." + tab,
    timer: { revision: 3, deadline: 420000 },
    activity: { revision: 3, status: "Running" },
  })
  expect(first.current.timer.ref).not.toBe(fresh.saved.timer.ref)
  expect(first.current.activity.ref).not.toBe(fresh.saved.activity.ref)
  const again = first.send(self)
  expect(again.current).toMatchObject({
    entries: 3,
    exits: 2,
    exited: "Workspace." + tab + " → Workspace",
    entered: "Workspace → Workspace." + tab,
    timer: { revision: 4 },
    activity: { revision: 4 },
  })
  for (const frame of [first, again])
    expect(frame.fire()).toEqual({
      op: "fireTimer",
      outcome: "Stale",
      reason: "Superseded",
      seq: frame.current.seq,
      timer: frame.current.timer,
    })
  expect(fresh.send(self).current).toEqual(first.current)
})

it("rejects the retained producer at assembly and preserves Sam's deadline only with update", () => {
  const rejected = reassign("missing", "Mina")
  expect(rejected).toMatchObject({ error: "TransitionPropsTargetMustBeEntered", path: "Working.Assigned" })
  expect(rejected.current).toBeUndefined()
  expect(rejected.saved).toMatchObject({
    active: "Ticket → Working → Assigned",
    seq: 2,
    clock: 12,
    value: "Sam",
    entries: 1,
    exits: 0,
    timer: { revision: 2, deadline: 1800000 },
  })
  for (const who of ["Mina", "Devon"]) {
    const patch = reassign("update", who)
    const fresh = reassign("reenter", who)
    expect(patch.saved).toEqual(rejected.saved)
    expect(fresh.saved).toEqual(rejected.saved)
    expect(patch.current).toMatchObject({
      value: who,
      seq: 3,
      exits: 0,
      entries: 1,
      timer: patch.saved.timer,
      exited: "None",
      entered: "None",
    })
    expect(fresh.current).toMatchObject({
      value: who,
      seq: 3,
      exits: 1,
      entries: 2,
      timer: { deadline: 2520000, revision: 3 },
      exited: "Working.Assigned",
      entered: "Working.Assigned",
    })
    expect(fresh.fire!()).toEqual({
      op: "fireTimer",
      outcome: "Stale",
      reason: "Superseded",
      seq: 3,
      timer: fresh.current!.timer,
    })
  }
})
