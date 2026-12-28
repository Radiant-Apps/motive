import { expect, it } from "vitest"
import { Effect, Schema } from "effect"
import { Activity, Migration, Rules, State, Statechart, States, Timer, check } from "@radiantops/motive"
import { Kernel, Snapshot, compile } from "@radiantops/motive/driver"

const Reminder = Timer.relative("Reminder")
const Earlier = Timer.relative("Earlier")
const original = Rules.of<typeof V1>()
class V1 extends State.Compound<V1>()("Project") {
  static states = States.make(() => [Open, Done])
}
class Open extends State.Atomic<Open>()("Open") {
  static stableId = "work"
  static rules = original(this, ({ arm, on }) => [arm(Reminder), on(Reminder.Done, Done)])
}
class Done extends State.Done<Done>()("Done") {}
const revised = Rules.of<typeof V2>()
class V2 extends State.Compound<V2>()("Project") {
  static states = States.make(() => [Pending, Reviewing, Done])
}
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = revised(this, ({ arm, on }) => [arm(Earlier), on(Earlier.Done, Reviewing)])
}
class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static stableId = "work"
  static rules = revised(this, ({ arm, on }) => [arm(Reminder), on(Reminder.Done, Done)])
}
it("a preceding sibling and a state rename move the flat indices without redirecting an old deadline", () => {
  const before = check(Statechart.make(V1))
  const after = check(Statechart.make(V2))
  expect(before.locate(Reminder)).toBe(0)
  expect(after.locate(Reminder)).toBe(1)
  expect(before.manifest.states[1]!.id).toBe("work")
  expect(after.manifest.states[2]!.id).toBe("work")
  expect(after.manifest.mounts[1]).toEqual(before.manifest.mounts[0])
  expect(after.manifest.mounts[0]!.id).not.toBe(before.manifest.mounts[0]!.id)
  expect(after.manifest.states[3]!.id).toBe(before.manifest.states[2]!.id)
  const copy = JSON.parse(Migration.canonical(after.manifest))
  expect(Migration.canonical(copy)).toBe(Migration.canonical(after.manifest))
  expect(Object.isFrozen(after.manifest.mounts[1])).toBe(true)
})

const Work = Activity.make("Task", { success: Schema.Never }).each("Workers")
const Add = Schema.TaggedStruct("Add", { keys: Schema.Array(Schema.String) })
const Reset = Schema.TaggedStruct("Reset", { key: Schema.String })
const manage = Rules.of<typeof Team>()
class Team extends State.Atomic<Team>()("Team", {
  keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["b", "a", ""]))),
}) {
  static rules = manage(this, ({ invoke, on }) => [
    invoke(Work, ({ state }) => state.keys),
    on(Add).update(Team, ({ event }) => ({ keys: event.keys })),
    on(Reset).restart(Work, ({ event }) => event.key),
  ])
}
const crew = compile(Statechart.make(Team, { accepts: [Add, Reset] }))
it("extracts only affected keyed rows, including cursor-only writes, replacements and deletes", () => {
  const born = Kernel.boot(crew)
  expect(Kernel.memberDeltas(born).map((d) => d.key)).toEqual(["", "a", "b"])
  const m = Snapshot.member(born.snapshot, 0, "b")!
  const begin = {
    ...m,
    _tag: "Progress" as const,
    packet: { ...m.delivery!, _tag: "Begin" as const, delivery: 1 },
  }
  const running = Kernel.step(crew, born.snapshot, begin)
  expect(running.family).toEqual([])
  const update = Kernel.memberDeltas(running, born.snapshot, begin)
  expect(update).toMatchObject([
    {
      mountId: crew.manifest.mounts[0]!.id,
      key: "b",
      before: { delivery: { delivery: 0 } },
      after: { delivery: { delivery: 1 } },
    },
  ])
  const reset = { _tag: "Event" as const, event: Reset.make({ key: "b" }) }
  const changed = Kernel.step(crew, running.snapshot, reset)
  const replacements = Kernel.memberDeltas(changed, running.snapshot, reset)
  expect(replacements).toHaveLength(1)
  expect(replacements[0]!.before!.ref).not.toBe(replacements[0]!.after!.ref)
  const revise = { _tag: "Event" as const, event: Add.make({ keys: ["b", "__proto__", ""] }) }
  const next = Kernel.step(crew, changed.snapshot, revise)
  expect(Kernel.memberDeltas(next, changed.snapshot, revise)).toMatchObject([
    { key: "__proto__", before: undefined, after: { key: "__proto__" } },
    { key: "a", before: { key: "a" }, after: undefined },
  ])
  expect(() => Kernel.memberDeltas(next, born.snapshot, revise)).toThrow("MemberDeltaNeedsPredecessor")
  const stale = Kernel.step(crew, next.snapshot, begin)
  expect(Kernel.memberDeltas(stale, next.snapshot, begin)).toEqual([])
})
