import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Logger, Option, Queue, Schema } from "effect"
import { RpcClientError } from "effect/rpc"
import { TestClock } from "effect/testing"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { AccessDenied } from "@radiantops/motive-rpc"
import * as App from "@radiantops/motive-alchemy"
import { connect, RequestTooLarge } from "@radiantops/motive-alchemy/client"
import * as Node from "@radiantops/motive-alchemy/node"
import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { layer, play, TestHost } from "@radiantops/motive-ui-effect/testing"

const Write = Schema.TaggedStruct("Write", { text: Schema.String })
const rules = Rules.of<typeof Note>()
class Note extends State.Atomic<Note>()("Note", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("empty"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Write).update(Note, ({ event }) => ({ text: event.text.slice(0, 10) })),
  ])
}
const chart = Statechart.make(Note, { accepts: [Write] })
const surface = View.make(chart)
  .withView(
    "text",
    chart.select(
      Query.gen(function* () {
        return (yield* Note).text
      }),
    ),
    { schema: Schema.String, error: Schema.Never },
  )
  .withSend(Write)
const app = App.make({
  name: "notes",
  registrations: chart.toLayer(),
  rpc: [App.expose(surface, { authorize: () => Effect.void })],
  beforeServe: Effect.gen(function* () {
    yield* (yield* chart.client)(Statechart.id("1")).start()
  }),
})

const connected = Effect.fnUntraced(function* (limits: {
  readonly client?: number
  readonly server?: number
}) {
  const server = yield* Node.serve(app, {
    host: "127.0.0.1",
    port: 0,
    storage: { kind: "sqlite", sqlitePath: ":memory:" },
    ...(limits.server && { maxRequestSize: limits.server }),
  })
  const client = yield* connect(
    [surface],
    server.rpcUrl,
    limits.client ? { maxRequestSize: limits.client } : {},
  )
  // The error belongs to sends, so the View does not have to declare it.
  const note = fromView(surface, client.Note("1"), "text", {
    fault: Schema.Union([AccessDenied, RpcClientError.RpcClientError]),
  })
  return { note, read: client.Note("1").read("text"), url: server.rpcUrl }
})
type Source = Effect.Success<ReturnType<typeof connected>>["note"]
const editor = (note: Source, onResult?: (exit: Exit.Exit<unknown, unknown>) => Effect.Effect<void>) =>
  ChartUI.view({
    name: "Editor",
    chart: note,
    queries: { text: note },
    ...(onResult && { onResult }),
    view: (h, send) =>
      h.div.children(
        ChartUI.render(h.queries.text, {
          initial: () => "Loading",
          failure: () => "Failed",
          absent: () => "Absent",
          present: (text, waiting) => "Text: " + text + (waiting ? " (reconnecting)" : ""),
        }),
        h.button.on("click", send.Write({ text: "ü".repeat(40000) })).children("Too long"),
        h.button.on("click", send.Write({ text: "short" })).children("Short"),
      ),
  })
const shows = (ui: { readonly root: { text(): string } }, text: string) =>
  Effect.gen(function* () {
    while (!ui.root.text().includes(text)) {
      yield* TestHost.settle
      yield* Effect.sleep("10 millis")
    }
  })
const live = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(Effect.scoped, Effect.provide(layer), Effect.timeout("20 seconds"), TestClock.withLive)

it.effect("tells the component that sent a request that is too large, and keeps the open Views", () =>
  Effect.gen(function* () {
    const { note, read } = yield* connected({ client: 65536 })
    const results = yield* Queue.unbounded<Exit.Exit<unknown, unknown>>()
    const ui = yield* play(
      editor(note, (exit) => Effect.asVoid(Queue.offer(results, exit))),
      {},
    )
    yield* shows(ui, "Text: empty")
    yield* ui.click("Too long")
    const failed = yield* Queue.take(results)
    expect(Exit.isFailure(failed) && Cause.squash(failed.cause)).toBeInstanceOf(RequestTooLarge)
    yield* TestHost.settle
    expect(ui.root.text()).toContain("Text: empty")
    expect(ui.root.text()).not.toContain("reconnecting")
    expect(yield* read).toEqual(Option.some("empty"))
    // The open View goes on.
    yield* ui.click("Short")
    expect(Exit.isSuccess(yield* Queue.take(results))).toBe(true)
    yield* shows(ui, "Text: short")
  }).pipe(live),
)

it.effect("reopens a View after another call's request was too large for the server", () =>
  Effect.gen(function* () {
    const { note, url } = yield* connected({ server: 65536 })
    const results = yield* Queue.unbounded<Exit.Exit<unknown, unknown>>()
    const ui = yield* play(
      editor(note, (exit) => Effect.asVoid(Queue.offer(results, exit))),
      {},
    )
    yield* shows(ui, "Text: empty")
    yield* ui.click("Too long")
    const failed = yield* Queue.take(results)
    expect(Exit.isFailure(failed) && Cause.squash(failed.cause)).toMatchObject({
      _tag: "RpcClientError",
      reason: { _tag: "SocketCloseError", code: 1009 },
    })
    yield* TestHost.settle
    expect(ui.root.text()).toContain("Text: empty")
    const other = (yield* connect([surface], url)).Note("1")
    yield* other.send.Write({ text: "later" })
    yield* shows(ui, "Text: later")
    expect(ui.root.text()).not.toContain("reconnecting")
  }).pipe(live),
)

it.effect("keeps the page and logs a request that is too large if nobody handles it", () => {
  const logs: unknown[] = []
  const logger = Logger.make(({ logLevel, message }) => logs.push([logLevel, message]))
  return Effect.gen(function* () {
    const { note } = yield* connected({ client: 65536 })
    const ui = yield* play(editor(note), {})
    yield* shows(ui, "Text: empty")
    yield* ui.click("Too long")
    yield* ui.click("Short")
    yield* shows(ui, "Text: short")
    expect(logs).toEqual([
      ["Warn", [expect.stringContaining("too large"), expect.objectContaining({ maxBytes: 65536 })]],
    ])
  }).pipe(live, Effect.provide(Logger.layer([logger])))
})
