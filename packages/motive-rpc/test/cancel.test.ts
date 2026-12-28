import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Layer, Schema } from "effect"
import { RpcServer } from "effect/rpc"
import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { ViewRpc } from "@radiantops/motive-rpc"
import { journal } from "../../motive/test/author-errors.js"

const Go = Schema.TaggedStruct("Go", {})
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = rules(this, ({ on }) => [on(Go)])
}
const desk = Statechart.make(Desk, { accepts: [Go] })
const views = View.make(desk).withView("name", desk.select(Query.of("desk")), {
  schema: Schema.String,
  error: Schema.Never,
})
const endpoint = ViewRpc.make(views)
for (const how of ["is cancelled", "interrupts itself"] as const)
  for (const [what, thrown] of [
    ["an error", () => new Error("cleanup-secret")],
    [
      "an error of Motive's own",
      () => new Engine.InputMismatch({ chartName: "cleanup-secret", instanceId: "x" }),
    ],
  ] as const)
    it.live(`a policy that ${how} and whose cleanup throws ${what}`, () => {
      const log = journal()
      const waiting = Deferred.makeUnsafe<void>()
      const done = Deferred.makeUnsafe<{ readonly exit: Exit.Exit<unknown, unknown> }>()
      const policy = endpoint.toLayer({
        authorize: () =>
          Deferred.succeed(waiting, undefined).pipe(
            Effect.andThen(how === "is cancelled" ? Effect.never : Effect.interrupt),
            Effect.ensuring(Effect.suspend(() => Effect.die(thrown()))),
          ),
      })
      return Effect.gen(function* () {
        yield* desk.register()
        // @effect-diagnostics-next-line unstableApiUsage:off
        const server = yield* RpcServer.makeNoSerialization(endpoint.group, {
          onFromServer: (message) =>
            message._tag === "Exit" ? Deferred.succeed(done, message) : Effect.void,
        })
        const write = (message: object) => server.write(0, message as Parameters<typeof server.write>[1])
        const payload = { instanceId: "one", view: "name" }
        yield* write({ _tag: "Request", id: "1", tag: "Statechart/Desk/read", payload, headers: {} })
        yield* Deferred.await(waiting)
        if (how === "is cancelled") yield* write({ _tag: "Interrupt", requestId: "1", interruptors: [] })
        const { exit } = yield* Effect.timeout(Deferred.await(done), "3 seconds")
        const errors = log.entries.filter((entry) => entry.level === "ERROR")
        expect({
          interrupted: Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause),
          leaked: Exit.isFailure(exit) && Cause.pretty(exit.cause).includes("cleanup-secret"),
          logged: errors.map((e) => e.message),
        }).toMatchObject({ interrupted: true, leaked: false, logged: [expect.anything()] })
      }).pipe(
        Effect.scoped,
        Effect.provide(
          policy.pipe(Layer.provideMerge(StatechartEngine.layerMemory), Layer.provideMerge(log.logger)),
        ),
      )
    })
