import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schedule, Schema } from "effect"
import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { keyLimits, longest, tooLong } from "../../motive/test/key-limits.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const services = (prefix: string, options: { logParkedCauses?: boolean } = {}) =>
  layerSingle({ clusterPrefix: prefix + "_c", ...options }).pipe(Layer.provideMerge(database({ prefix })))
// Even with original errors enabled, KeyTooLong must never print the key.
keyLimits((prefix, charts) => Layer.provideMerge(charts, services(prefix, { logParkedCauses: true })))

const Notice = Activity.make("Notice", { success: Schema.Void })
class Post extends State.Atomic<Post>()("Post") {
  static rules = Rules.of<typeof Post>()(this, ({ invoke, on }) => [invoke(Notice), on(Notice.Done)])
}
const post = Statechart.make(Post)
it.live("a request ID that did not pass the operator's client is checked before it is saved", () =>
  Effect.gen(function* () {
    const store = yield* driverStorage
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const mailbox = yield* Mailbox
    yield* post.register({ activities: { Notice: () => Effect.die("broken") } })
    yield* engine.start(post.name, "one")
    const [incident] = yield* ops
      .listParked(post.name)
      .pipe(
        Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced(20) }),
        Effect.timeout("8 seconds"),
      )
    const { target, incidentId: expectedIncidentId } = incident!
    const before = yield* store.head(target)
    const resolve = (requestId: string, interrupt: boolean) =>
      mailbox.request(target, {
        kind: "Resolve",
        request: { target, expectedIncidentId, requestId },
        interrupt,
      })
    for (const interrupt of [false, true]) {
      // JavaScript callers can pass a number here. A stored head needs nonempty text.
      // @ts-expect-error The public TypeScript API requires a string.
      expect(yield* Effect.flip(resolve(23, interrupt))).toMatchObject({ law: "RequestIdRequired" })
      expect(yield* Effect.flip(resolve("", interrupt))).toMatchObject({ law: "RequestIdRequired" })
      expect(yield* Effect.flip(resolve(tooLong, interrupt))).toMatchObject({ kind: "RequestId" })
    }
    expect(yield* store.head(target)).toEqual(before)
    const { answer } = yield* resolve(longest, true)
    expect(answer).toMatchObject({ disposition: { outcome: "Interrupted", requestId: longest } })
  }).pipe(Effect.provide(services("mailbox"))),
)
