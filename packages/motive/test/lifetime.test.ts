import { expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Schema, SchemaGetter } from "effect"
import { Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { whileOpen } from "@radiantops/motive/internal"
import { inProcess, lives, ownProvider } from "./lifetime.js"

it.live(inProcess.title, () => lives(inProcess).pipe(Effect.provide(StatechartEngine.layerMemory)), 20000)

class Reader extends Context.Service<Reader, string>()("Reader") {}
const Text = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((text: string) => Effect.map(Reader, (name) => name + text)),
    encode: SchemaGetter.transform((text: string) => text),
  }),
)
const Put = Schema.TaggedStruct("Put", { text: Text })
const rules = Rules.of<typeof Book>()
class Book extends State.Atomic<Book>()("Book", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Put).update(Book, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
const book = Statechart.make(Book, { accepts: [Put] })

it.effect("the in-process engine reads a send with the registration of its machine", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const register = (name: string) => Effect.provideService(book.register(), Reader, name)
    const send = Effect.gen(function* () {
      yield* engine.send(book.name, "one", { _tag: "Put", text: "1" })
      return (yield* engine.snapshot(book.name, "one")).at(Book)
    })
    yield* register("a")
    yield* engine.start(book.name, "one")
    yield* Effect.scoped(register("b"))
    expect(yield* send).toMatchObject({ value: { log: "a1" } })
    yield* register("c")
    expect(yield* send).toMatchObject({ value: { log: "a1a1" } })
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.live("the in-process engine asks one registration for a Resource and its policy", () =>
  lives(ownProvider).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("a failure of the database keeps its name after a registration has closed", () =>
  Effect.gen(function* () {
    const who = { chartName: "Desk", instanceId: "one" }
    const lost = new Engine.StorageError({
      ...who,
      phase: "BeforeCommit",
      operation: "Write",
      evidence: [],
    })
    const own = new Engine.InputMismatch(who)
    const end = (closed: boolean, cause: Cause.Cause<Engine.Fault>) =>
      Effect.exit(whileOpen(() => (closed ? who : undefined), Effect.failCause(cause)))
    expect(yield* end(true, Cause.fail(lost))).toEqual(Exit.fail(lost))
    expect(yield* end(false, Cause.fail(own))).toEqual(Exit.fail(own))
    const stopped = Exit.fail(expect.objectContaining({ _tag: "RuntimeStopped" }))
    expect(yield* end(true, Cause.fail(own))).toEqual(stopped)
    expect(yield* end(true, Cause.interrupt())).toEqual(stopped)
  }),
)
