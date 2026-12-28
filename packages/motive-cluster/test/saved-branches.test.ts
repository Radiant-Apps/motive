import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { DateTime, Effect, Layer, Result, Schema } from "effect"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartInspect, StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import * as ReadModel from "../../motive-ui/src/ReadModel.js"
import { layerSingle } from "../src/index.js"

const first = "first".repeat(400)
const second = "second".repeat(400)
const reason = "offline".repeat(300)
const Edit = Schema.TaggedStruct("Edit", { text: Schema.String })
const Submit = Schema.TaggedStruct("Submit", {})
const Send = Activity.make("Send", { success: Schema.Never, error: Schema.String })
const rules = Rules.of<typeof Letter>()
class Letter extends State.Compound<Letter>()("Letter", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(first))),
  looks: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Writing, Sending])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = rules(this, ({ on }) => [
    // Both branches stay, so only the saved number can tell which one ran.
    on(Edit, ({ match }) =>
      match
        .when(
          ({ event }) => event.text !== "",
          (then) => then().update(Letter, ({ event }) => ({ text: event.text })),
        )
        .orElse((then) => then().update(Letter, ({ target }) => ({ looks: target.looks + 1 }))),
    ),
    on(Submit, Sending),
  ])
}
class Sending extends State.Atomic<Sending>()("Sending") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Send),
    on(Send.Error, ({ match }) => match.when(() => false).orElse((then) => then.escalate())),
  ])
}
const letter = Statechart.make(Letter, { accepts: [Edit, Submit] })
/** The same states and moves, but an edit no longer changes anything. */
function edited() {
  const rules = Rules.of<typeof Letter>()
  class Letter extends State.Compound<Letter>()("Letter", {
    text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(first))),
    looks: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Writing, Sending])
  }
  class Writing extends State.Atomic<Writing>()("Writing") {
    static rules = rules(this, ({ on }) => [
      on(Edit, ({ match }) =>
        match
          .when(
            ({ event }) => event.text !== "",
            (then) => then(),
          )
          .orElse((then) => then()),
      ),
      on(Submit, Sending),
    ])
  }
  class Sending extends State.Atomic<Sending>()("Sending") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Send),
      on(Send.Error, ({ match }) => match.when(() => false).orElse((then) => then.escalate())),
    ])
  }
  return Statechart.make(Letter, { accepts: [Edit, Submit] })
}
const target = { chartName: letter.name, instanceId: "one" }

/** Cluster saves an answer as JSON inside the JSON of its reply. */
const Answer = Schema.fromJsonString(Schema.Struct({ trace: Schema.Array(Schema.Unknown) }))
const readReply = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ value: Answer })))

const folder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-branches-"))),
  (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
)

it.live(
  "reads each branch of a machine with large fields after a restart",
  () =>
    Effect.gen(function* () {
      const file = join(yield* folder, "motive.db")
      const prefix = "saved_branches"
      /** One runner, stopped again before the next one opens the same tables. */
      const run = <A, E>(
        body: Effect.Effect<A, E, Engine.StatechartEngine | StatechartStorage | StatechartInspect>,
      ) =>
        Effect.gen(function* () {
          yield* letter.register({ activities: { Send: () => Effect.fail(reason) } })
          return yield* body
        }).pipe(
          Effect.provide(
            layerSingle({ clusterPrefix: prefix + "_c" }).pipe(
              Layer.provideMerge(database({ prefix, stepRetention: "all" }, file)),
            ),
            { local: true },
          ),
        )
      const send = (event: typeof Edit.Type | typeof Submit.Type, messageId: string) =>
        Effect.flatMap(Engine.StatechartEngine, (engine) =>
          engine.send(target.chartName, target.instanceId, event, { messageId }),
        )
      const fields = Effect.gen(function* () {
        const { db } = yield* driverStorage
        const rows = yield* db.sql<{
          value_json: string
        }>`SELECT value_json FROM ${db.table("head_fields")}`
        const [head] = yield* db.sql<{ head_json: string }>`SELECT head_json FROM ${db.table("heads")}`
        return { values: rows.map((row) => row.value_json).sort(), head: head!.head_json }
      })
      const history = Effect.flatMap(Engine.StatechartEngine, (engine) =>
        Effect.map(engine.timeline(target.chartName, target.instanceId), ({ entries }) => entries),
      )

      /** The complete answers that Cluster saved for the messages it delivered. */
      const answers = Effect.gen(function* () {
        const { db } = yield* driverStorage
        const rows = yield* db.sql<{ payload: string }>`SELECT payload FROM ${db.sql(prefix + "_c_replies")}
          WHERE payload LIKE '%winners%'`
        return rows.map(({ payload }) => readReply(payload).value.trace)
      })

      const before = yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(target.chartName, target.instanceId)
          yield* send(Edit.make({ text: "" }), "look")
          expect((yield* fields).values).toEqual([JSON.stringify(first)])
          yield* send(Edit.make({ text: second }), "replace")
          return yield* history
        }),
      )

      yield* run(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          expect(yield* history).toEqual(before)
          expect(yield* send(Edit.make({ text: second }), "replace")).toMatchObject({
            position: { seq: 3 },
          })
          yield* send(Edit.make({ text: "" }), "again")
          yield* send(Submit.make({}), "submit")
          const end = yield* engine.awaitTerminal(target.chartName, target.instanceId)
          expect(end._tag).toBe("Escalated")
        }),
      )

      const { head, members, steps, traces } = yield* run(
        Effect.gen(function* () {
          const inspect = yield* StatechartInspect
          const { values, head } = yield* fields
          // The text and the error are both saved outside the compact head.
          expect(values).toHaveLength(2)
          expect(values).toContain(JSON.stringify(second))
          expect(head).not.toContain(second)
          expect(head).not.toContain(reason)
          const entries = yield* history
          const traces = entries.map(({ trace }) => trace)
          expect(yield* answers).toEqual(expect.arrayContaining(traces.slice(1, 5)))
          return {
            head: (yield* inspect.headCheckpoint(target))!,
            members: yield* inspect.members(target),
            steps: yield* inspect.steps(target),
            traces,
          }
        }),
      )
      const model = ReadModel.projectStatechart(letter)
      const rows = Result.getOrThrow(ReadModel.inspectSteps({ head, members, steps, model }))
      expect(rows.map(({ trace }) => trace)).toEqual(traces)
      const letters = [
        [first, 0],
        [first, 1],
        [second, 1],
        [second, 2],
        [second, 2],
        [second, 2],
      ] as const
      expect(rows.map(({ snapshot }) => snapshot.facets)).toMatchObject(
        letters.map(([text, looks]) => ({ "": { text, looks } })),
      )
      const ran = rows.map((selected, i) => {
        const { views } = Result.getOrThrow(
          ReadModel.projectInspection({
            model,
            selected,
            predecessor: rows[i - 1],
            armingRows: rows.slice(0, i),
            referenceTime: DateTime.makeUnsafe(selected.occurredAt),
          }),
        )
        return views.step.microsteps.flatMap(({ transitions }) =>
          transitions.map(({ transition, branch, movement }) => [
            transition.identity.traceId,
            branch,
            movement,
          ]),
        )
      })
      expect(ran).toEqual([
        [],
        [["Writing#0", 1, "Stay"]],
        [["Writing#0", 0, "Stay"]],
        [["Writing#0", 1, "Stay"]],
        [["Writing#1", undefined, "Move"]],
        [["Sending#1", 1, "Escalate"]],
      ])
      // An edited chart, or a step saved without the digest, gives no rules.
      const other = ReadModel.projectStatechart(edited())
      const matches = (chart: ReadModel.StatechartReadModel, row: ReadModel.InspectStepRow) =>
        Result.getOrThrow(ReadModel.projectSelectedMacrostep(row, chart)).matchesChart
      for (const [i, row] of rows.entries()) {
        expect(steps[i]!.rules).toMatch(/^[0-9a-f]{16}$/)
        expect(matches(model, row)).toBe(true)
        expect(matches(other, row)).toBe(false)
        expect(matches(model, { ...row, rules: null })).toBe(false)
      }
    }),
  20000,
)
