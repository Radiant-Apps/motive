import { expect, it } from "@effect/vitest"
import { Effect, Schedule, Schema } from "effect"
import { Activity, Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { inProcess, runs, starts } from "./failing-setup.js"

for (const one of [...starts, ...inProcess])
  it.live(one.title, () => runs(one, () => StatechartEngine.layerMemory), 20000)

const Work = Activity.make("Work", { success: Schema.Never })
class Leaf extends State.Atomic<Leaf>()("Leaf") {
  static rules = Rules.of<typeof Leaf>()(this, ({ invoke }) => [invoke(Work)])
}
const leaf = Statechart.make(Leaf)
const Leaving = Schema.TaggedStruct("Leaving", {})
class Middle extends State.Atomic<Middle>()("Middle") {
  static rules = Rules.of<typeof Middle>()(this, ({ spawn, exit }) => [spawn(leaf), exit().emit(Leaving)])
}
const middle = Statechart.make(Middle)
class Top extends State.Atomic<Top>()("Top", {
  catches: Schema.Boolean,
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Top>()(this, ({ spawn, on }) => [
    spawn(middle),
    on(middle.emits.Leaving).update(Top, ({ state }) => ({
      catches: !state.catches,
      log: state.log + "left ",
    })),
    on(middle.Defect)
      .when(({ state }) => state.catches)
      .update(Top, ({ state }) => ({ log: state.log + "caught" })),
  ])
}
const top = Statechart.make(Top, {
  input: Schema.Boolean,
  init: ({ input }) => [new Top({ catches: input })],
})

// The event decides whether the rule applies. So nobody can tell in advance whether
// a rule handles the failure, and the machine in between has to leave first.
for (const catches of [false, true])
  it.live(
    `a machine whose child cannot be set up leaves before ${catches ? "its failure parks the root" : "a rule above handles its failure"}`,
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const ops = yield* Engine.StatechartOps
        let builds = 0
        let left = 0
        yield* leaf.register(
          Effect.suspend(() => {
            builds++
            return Effect.die(new Error("no connection"))
          }),
        )
        yield* middle.register({
          emits: {
            Leaving: () =>
              Effect.sync(() => {
                left++
              }),
          },
        })
        yield* top.register()
        yield* engine.start(top.name, "one", Engine.StartInput.make({ input: catches }))
        const seen = Effect.gen(function* () {
          const [incident] = yield* ops.listParked(top.name)
          if (incident) return incident
          return yield* Effect.map(engine.snapshot(top.name, "one"), ({ states }) => states)
        })
        const found = yield* seen.pipe(
          Effect.repeat({
            until: (now) => "incidentId" in now || JSON.stringify(now).includes("caught"),
            schedule: Schedule.spaced("10 millis"),
          }),
          Effect.timeout("5 seconds"),
        )
        if ("incidentId" in found) {
          expect(catches).toBe(true)
          const { target, incidentId: expectedIncidentId } = found
          expect(yield* ops.redriveParked({ target, expectedIncidentId })).toMatchObject({
            outcome: "StillParked",
          })
        } else expect(found).toMatchObject([{ log: "left caught" }])
        expect([builds, left]).toEqual([1, 1])
      }).pipe(Effect.provide(StatechartEngine.layerMemory)),
  )
