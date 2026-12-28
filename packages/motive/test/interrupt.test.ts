import { expect, it } from "@effect/vitest"
import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Cause, Context, Effect, Exit, Layer, Schema, SchemaGetter } from "effect"
import { journal } from "./author-errors.js"

const Note = Context.Reference("test/PrivateNote", { defaultValue: () => "" })
const interrupted = Effect.failCause(
  Cause.annotate(
    Cause.fromReasons<never>([Cause.makeInterruptReason(71), Cause.makeInterruptReason(72)]),
    Context.make(Note, "annotation-secret"),
  ),
)
const failedCleanup = interrupted.pipe(Effect.ensuring(Effect.die(new Error("cleanup-secret"))))

const Check = Schema.TaggedStruct("Check", {
  value: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect(() => failedCleanup),
      encode: SchemaGetter.transform((value: string) => value),
    }),
  ),
})
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", {
  label: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((value: string) => value),
      encode: SchemaGetter.transformEffect(() => failedCleanup),
    }),
    Schema.withConstructorDefault(Effect.succeed("open")),
  ),
}) {
  static rules = rules(this, ({ on }) => [on(Check)])
}
const desk = Statechart.make(Desk, { accepts: [Check] })
const label = desk.select(Query.of<string>("open"))
const spec = { schema: Schema.String, error: Schema.Never }
const views = View.make(desk)
  .withView("stopped", label, { ...spec, authorize: () => interrupted })
  .withView("mixed", label, { ...spec, authorize: () => failedCleanup })

for (const operation of ["stopped", "mixed", "send", "timeline"] as const)
  it.effect(
    "memory keeps interruption private and reports only a failed cleanup during " + operation,
    () => {
      const log = journal()
      return Effect.gen(function* () {
        yield* desk.register()
        const engine = yield* StatechartEngine.StatechartEngine
        const client = (yield* desk.client)(Statechart.id("one"))
        yield* client.start()
        const local = yield* View.client(views, "one")
        const exit = yield* Effect.exit<unknown, object, never>(
          operation === "send"
            ? engine.send(desk.name, "one", { _tag: "Check", value: "x" })
            : operation === "timeline"
              ? client.timeline()
              : local.read(operation),
        )
        const errors = log.entries.filter((entry) => entry.level === "ERROR")
        expect(errors).toHaveLength(operation === "stopped" ? 0 : 1)
        if (operation !== "stopped") expect(errors[0]!.cause).toContain("cleanup-secret")
        if (Exit.isSuccess(exit)) throw new Error("Expected interruption")
        expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        expect(Cause.interruptors(exit.cause)).toEqual(new Set([71, 72]))
        for (const reason of exit.cause.reasons) expect(reason.annotations.has(Note.key)).toBe(false)
        expect(Cause.pretty(exit.cause)).not.toContain("secret")
      }).pipe(Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(log.logger))))
    },
  )
