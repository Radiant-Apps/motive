import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const Write = Schema.TaggedStruct("Write", { text: Schema.String })
class Note extends State.Atomic<Note>()("Note", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("a".repeat(2000)))),
}) {
  static rules = Rules.of<typeof Note>()(this, ({ on }) => [
    on(Write).update(Note, ({ event }) => ({ text: event.text })),
  ])
}
const note = Statechart.make(Note, { accepts: [Write] })

// While servers are being replaced, some of them already run the next release.
it.live("works beside what a later release sends and saves", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const engine = yield* Engine.StatechartEngine
    const mailbox = yield* Mailbox
    const who = { chartName: note.name, instanceId: "one" }
    yield* note.register()
    yield* engine.start(note.name, "one")

    const unknown = { kind: "SendMany" } as unknown as Parameters<typeof mailbox.request>[1]
    const refused = yield* Effect.flip(mailbox.request(who, unknown))
    expect(refused).toMatchObject({ _tag: "StorageError", operation: "UnknownCommand" })

    // A value that is kept for history, and is about to be saved again.
    const text = "b".repeat(2000)
    const saved = { digest: Identity.digest(JSON.stringify(text)), value_json: JSON.stringify(text) }
    yield* db.sql`INSERT INTO ${db.table("head_fields")}(chart_name,instance_id,digest,value_json)
      VALUES (${who.chartName},${who.instanceId},${saved.digest},${saved.value_json})`
    yield* engine.send(note.name, "one", Write.make({ text }))
    const { data } = yield* engine.snapshot(note.name, "one")
    expect(JSON.stringify(data)).toContain(text)
  }).pipe(
    Effect.provide(
      layerSingle({ clusterPrefix: "later_rpc" }).pipe(Layer.provideMerge(database({ prefix: "later" }))),
    ),
  ),
)
