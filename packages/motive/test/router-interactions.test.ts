import { expect, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import {
  Activity,
  Namespace,
  Port,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
} from "@radiantops/motive"
import { waitFor } from "./contract.js"

// The router extension is a separate package. This fixture lowers the original
// miss, participant and history protocol to the native rules it depends on.
const Request = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  language: Schema.String,
  tab: Schema.String,
})
const Navigate = Schema.TaggedStruct("Navigate", Request.fields)
const Update = Schema.TaggedStruct("Update", { ...Request.fields, expected: Schema.String })
const Resolve = Schema.TaggedStruct("Resolve", { path: Schema.String })
const Public = Namespace.make("Router", [Resolve])
const Local = Namespace.make("Site", [Resolve])
const Language = Schema.TaggedStruct("Language", { value: Schema.String })
const Tab = Schema.TaggedStruct("Tab", { value: Schema.String })
const Host = Port.make("History", {
  observe: Port.activity({ success: Schema.Never }),
  commit: Port.activity({ input: Request, success: Schema.Void }),
})
const Apply = Activity.make("Apply", {
  input: Request,
  success: Schema.Void,
  error: Schema.String,
  sends: [Language, Tab],
})
const rules = Rules.of<typeof Site>()
class Site extends State.Compound<Site>()("Site", {
  latest: Request.pipe(
    Schema.withConstructorDefault(Effect.succeed({ id: "", path: "/", language: "fr", tab: "open" })),
  ),
  committed: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  language: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("fr"))),
  tab: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("open"))),
}) {
  static states = States.make(() => [Idle, Resolving, Applying, Committing, Settled, Failed])
  static rules = rules(this, ({ on, invoke }) => [
    invoke(Host.observe),
    on(Navigate, Resolving)
      .update(Site, ({ event }) => ({ latest: event }))
      .raise(Local.Resolve, ({ event }) => ({ path: event.path })),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {}
class Resolving extends State.Atomic<Resolving>()("Resolving") {
  static rules = rules(this, ({ extend, on }) => [
    extend(
      Rules.extension("Router", ({ on }) => ({
        edges: [
          on(Local.Resolve, Applying).when(({ event }) => event.path === "/"),
          on(Local.Resolve, Applying).when(({ event }) => event.path === "/settings"),
        ],
        exports: { paths: ["/", "/settings"] },
      })),
    ),
    // This arm is public. It cannot consume the local raise above.
    on(Public.Resolve, Failed, () => ({ message: "Unmatched" })),
  ])
}
const request = Query.gen(function* () {
  return (yield* Site).latest
})
class Applying extends State.Atomic<Applying>()("Applying") {
  static rules = rules(this, ({ on, invoke }) => [
    invoke(Apply, request),
    on(Language).update(Site, ({ event }) => ({ language: event.value })),
    on(Tab)
      .when(({ event }) => event.value !== "blocked")
      .update(Site, ({ event }) => ({ tab: event.value })),
    on(Apply.Done, Committing),
    on(Apply.Error, Failed, ({ event }) => ({ message: event.error })),
  ])
}
class Committing extends State.Atomic<Committing>()("Committing") {
  static rules = rules(this, ({ on, invoke }) => [
    invoke(Host.commit, request),
    on(Host.commit.Done, Settled).update(Site, ({ target }) => ({ committed: target.latest.id })),
  ])
}
class Settled extends State.Atomic<Settled>()("Settled") {
  static rules = rules(this, ({ on }) => [
    on(Update, Applying)
      .when(({ event }) =>
        Query.gen(function* () {
          const site = yield* Site
          return site.committed === event.expected && site.latest.path === event.path
        }),
      )
      .update(Site, ({ event }) => ({ latest: event })),
  ])
}
class Failed extends State.Atomic<Failed>()("Failed", { message: Schema.String }) {}
const chart = Statechart.make(Site, { accepts: [Navigate, Update, Public.Resolve] })
const start = Effect.fn("router.start")(function* (id: string, history: string[]) {
  const engine = yield* Engine.StatechartEngine
  yield* chart
    .register({
      activities: {
        Apply: ({ input, send }) =>
          Effect.gen(function* () {
            yield* send(Language, { value: input.language })
            if ((yield* send(Tab, { value: input.tab })).outcome === "Refused")
              return yield* Effect.fail("Location application: Unhandled")
          }),
      },
    })
    .pipe(
      Effect.provide(
        Host.toLayer(
          Host.of({
            observe: () => Effect.never,
            commit: ({ input }) =>
              Effect.sync(() => {
                history.push(input.path + "#" + input.id)
              }),
          }),
        ),
      ),
    )
  const client = (yield* chart.client)(Statechart.id(id))
  yield* client.start()
  const at = (phase: string) => waitFor(engine, "Site", id, (s) => s.configuration.includes(phase))
  return { client, at }
})
const visit = { id: "visit", path: "/", language: "fr", tab: "open" }

it.effect("keeps an unclaimed local Resolve pending while a fresh navigation can settle", () =>
  Effect.gen(function* () {
    for (const [id, path] of ["missing", "settings/deeper"].entries()) {
      const history: string[] = []
      const { client, at } = yield* start("miss" + id, history)
      expect((yield* client.send.Navigate({ ...visit, path: "/" + path }))._tag).toBe("Handled")
      expect((yield* client.snapshot).configuration).toEqual(["", "Resolving"])
      yield* Effect.yieldNow
      expect((yield* client.snapshot).configuration).toEqual(["", "Resolving"])
      expect(history).toEqual([])
      yield* client.send.Navigate(visit)
      yield* at("Settled")
      expect(history).toEqual(["/#visit"])
    }
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("commits exact matches for both control paths", () =>
  Effect.gen(function* () {
    const history: string[] = []
    const { client, at } = yield* start("matched", history)
    for (const path of ["/", "/settings"]) {
      yield* client.send.Navigate({ ...visit, path })
      yield* at("Settled")
    }
    expect(history).toEqual(["/#visit", "/settings#visit"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("can apply language before tab refusal and recover without a history write for the failure", () =>
  Effect.gen(function* () {
    const history: string[] = []
    const { client, at } = yield* start("partial", history)
    yield* client.send.Navigate({ ...visit, language: "de", tab: "blocked" })
    const failed = yield* at("Failed")
    expect(Option.getOrThrow(failed.at(Failed))).toMatchObject({
      message: "Location application: Unhandled",
    })
    expect(Option.getOrThrow(failed.at(Site))).toMatchObject({ language: "de", tab: "open", committed: "" })
    expect(history).toEqual([])
    yield* client.send.Navigate({ ...visit, language: "de", tab: "closed" })
    expect(Option.getOrThrow((yield* at("Settled")).at(Site))).toMatchObject({
      language: "de",
      tab: "closed",
      committed: "visit",
    })
    expect(history).toEqual(["/#visit"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("rejects a stale visit only after the caller changes the committed transaction id", () =>
  Effect.gen(function* () {
    const history: string[] = []
    const { client, at } = yield* start("same", history)
    yield* client.send.Navigate(visit)
    yield* at("Settled")
    for (const id of ["visit", "next"]) {
      expect((yield* client.send.Update({ ...visit, id, expected: "visit" }))._tag).toBe("Handled")
      yield* at("Settled")
    }
    expect((yield* client.send.Update({ ...visit, id: "stale", expected: "visit" }))._tag).toBe("Refused")
    expect(history).toEqual(["/#visit", "/#visit", "/#next"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)
