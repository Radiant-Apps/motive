import { expect, it } from "@effect/vitest"
import { Effect, Layer, Option, Schedule, Schema } from "effect"
import { Migration, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import { StatechartMigration as SM } from "@radiantops/motive-storage"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Stop = Schema.TaggedStruct("Stop", {})
const kidRules = Rules.of<typeof Kid>()
class Kid extends State.Compound<Kid>()("Kid", { text: Schema.String }) {
  static states = States.make(() => [Up, Down])
}
class Up extends State.Atomic<Up>()("Up") {
  static rules = kidRules(this, ({ on }) => [on(Stop, Down, () => "stopped")])
}
class Down extends State.Error<Down>()("Down", Schema.String) {}
const kid = Statechart.make(Kid, {
  accepts: [Stop],
  input: Schema.String,
  init: ({ input }) => [new Kid({ text: input }), new Up()],
})
const One = kid.as("One")
const Many = kid.each("Many")
const Later = Retry.make("Later", { version: "1" })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", { text: Schema.String }) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(One, ({ state }) => state.text).retry(Later),
    on(One.Error),
    spawn(Many, ({ state }) => ({ [state.text]: state.text })),
    on(Many.MemberError),
  ])
}
const desk = Statechart.make(Desk, {
  input: Schema.String,
  init: ({ input }) => [new Desk({ text: input })],
})
const newKid = Migration.make({
  from: kid,
  to: kid,
  migrationId: "new-kid",
  rejection: Schema.Never,
  migrate: () =>
    kid.restore({ _tag: "Running", configuration: [new Kid({ text: "new" }), new Up()], dispositions: [] }),
})
const newDesk = Migration.make({
  from: desk,
  to: desk,
  migrationId: "new-desk",
  rejection: Schema.Never,
  migrate: (source) => {
    const [text = ""] = source.snapshot.children.flatMap(({ key }) => key ?? [])
    return desk.restore({
      _tag: "Running",
      configuration: [new Desk({ text })],
      dispositions: [
        Migration.retain(Option.getOrThrow(source.child(One)), One),
        Migration.retain(Option.getOrThrow(source.child(Many, text)), Many),
      ],
    })
  },
})
const poll = { schedule: Schedule.spaced("20 millis"), times: 250 }

// Saved JSON has an escape for each of these, and PostgreSQL's jsonb refuses it.
for (const [what, name, text] of [
  ["a NUL", "nul", "a\0b"],
  ["half of an emoji", "half", "a\ud83d"],
] as const)
  it.live(`migrates a tree with ${what} in its keys and data`, () =>
    Effect.gen(function* () {
      yield* kid.register()
      yield* desk.register({
        retries: { Later: () => ({ times: 1, schedule: Schedule.spaced("1 hour") }) },
      })
      const engine = yield* Engine.StatechartEngine
      const owner = (yield* desk.client)(Statechart.id("desk"))
      yield* owner.start(text)
      for (const member of (yield* owner.snapshot).children) {
        const id = Identity.child(member)
        yield* engine
          .snapshot(kid.name, id)
          .pipe(Effect.retry({ ...poll, while: (e) => e._tag === "InstanceNotStarted" }))
        if (member.key === undefined) yield* engine.send(kid.name, id, Stop.make({}))
      }
      // The first child waits for its next attempt, so only the parent's record says that it belongs to the tree.
      yield* owner.snapshot.pipe(
        Effect.repeat({ ...poll, until: (s) => s.children.some((m) => m.status === "Retrying") }),
      )
      const result = yield* SM.migrateTree({
        declaration: newDesk,
        rootId: owner.id,
        child: ({ status }) => (status === "Running" ? Option.some(SM.child(newKid)) : Option.none()),
      })
      expect(result.committed.map((r) => r.chartName)).toEqual(["Kid", "Desk"])
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: `mt_${name}_c`, recoveryIntervalMillis: 50 }).pipe(
          Layer.provideMerge(database({ prefix: `mt_${name}` })),
        ),
      ),
    ),
  )
