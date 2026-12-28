import { expect, it } from "@effect/vitest"
import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema, SchemaGetter } from "effect"
import { journal } from "./author-errors.js"

/** Work that waits, and whose cleanup throws once somebody really cancels it. */
let reached = Deferred.makeUnsafe<void>()
let failure: unknown
const waits = Effect.suspend(() => Deferred.succeed(reached, undefined)).pipe(
  Effect.andThen(Effect.never),
  Effect.ensuring(Effect.suspend(() => Effect.die(failure))),
)
const same = SchemaGetter.transform((value: string) => value)
const wait = SchemaGetter.transformEffect<string, string>(() => waits)
const Check = Schema.TaggedStruct("Check", {
  value: Schema.String.pipe(Schema.decodeTo(Schema.String, { decode: wait, encode: same })),
})
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", {
  label: Schema.String.pipe(
    Schema.decodeTo(Schema.String, { decode: same, encode: wait }),
    Schema.withConstructorDefault(Effect.succeed("open")),
  ),
}) {
  static rules = rules(this, ({ on }) => [on(Check)])
}
const desk = Statechart.make(Desk, { accepts: [Check] })
const label = desk.select(Query.of<string>("open"))
const views = View.make(desk).withView("policy", label, {
  schema: Schema.String,
  error: Schema.Never,
  authorize: () => waits,
})
for (const [what, thrown] of [
  ["an error", () => new Error("cleanup-secret")],
  [
    "an error of Motive's own",
    () => new Engine.InputMismatch({ chartName: "cleanup-secret", instanceId: "x" }),
  ],
] as const)
  for (const operation of ["policy", "send", "timeline"] as const)
    it.effect(`cancelling a ${operation} reports cleanup that throws ${what}`, () => {
      const log = journal()
      return Effect.gen(function* () {
        reached = Deferred.makeUnsafe<void>()
        failure = thrown()
        yield* desk.register()
        const engine = yield* StatechartEngine.StatechartEngine
        const client = (yield* desk.client)(Statechart.id("one"))
        yield* client.start()
        const local = yield* View.client(views, "one")
        const work: Effect.Effect<unknown, object> =
          operation === "send"
            ? engine.send(desk.name, "one", { _tag: "Check", value: "x" })
            : operation === "timeline"
              ? client.timeline()
              : local.read(operation)
        const fiber = yield* Effect.forkChild(work)
        yield* Deferred.await(reached)
        yield* Fiber.interrupt(fiber)
        const exit = yield* Fiber.await(fiber)
        const errors = log.entries.filter((entry) => entry.level === "ERROR")
        expect({
          interrupted: Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause),
          leaked: Exit.isFailure(exit) && Cause.pretty(exit.cause).includes("cleanup-secret"),
          logged: errors.length,
        }).toEqual({ interrupted: true, leaked: false, logged: 1 })
        expect(JSON.stringify(errors[0])).toContain(
          what === "an error" ? "cleanup-secret" : "InputMismatch",
        )
        expect(errors[0]!.annotations).toMatchObject({ chartName: desk.name, instanceId: "one" })
      }).pipe(Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(log.logger))))
    })
