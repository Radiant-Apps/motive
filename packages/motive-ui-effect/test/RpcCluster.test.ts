import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Layer, Option, PrimaryKey, Schema } from "effect"
import { RpcClientError } from "effect/rpc"
import { TestClock } from "effect/testing"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { AccessDenied, ViewRpc } from "@radiantops/motive-rpc"
import { layerSingle } from "@radiantops/motive-cluster"
import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { layer, play, TestHost } from "@radiantops/motive-ui-effect/testing"
import { database } from "../../motive-storage/test/backend.js"
import { connect } from "../../motive-rpc/test/transport.js"
import { Assign, Assigned, Pause, Resume, TicketChart } from "../../motive/fixtures/Ticket.js"

// PostgreSQL keeps the machines of an earlier run.
const run = crypto.randomUUID().slice(0, 8)

const Denied = Schema.TaggedStruct("Denied", {})
const Fault = Schema.Union([AccessDenied, RpcClientError.RpcClientError])

const Banner = Schema.Struct({ id: Schema.String, who: Schema.String })
const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return { id: (yield* TicketChart.root).ticketId, who: (yield* Assigned).assignee }
  }),
)

class Submit
  extends Schema.TaggedClass<Submit, { readonly brand: unique symbol }>()("Submit", {
    id: Schema.NonEmptyString,
    note: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const boardRules = Rules.of<typeof Board>()
class Board extends State.Atomic<Board>()("Board", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = boardRules(this, ({ on }) => [
    on(Submit).update(Board, ({ state, event }) => ({ log: state.log + event.note })),
  ])
}
const boardChart = Statechart.make(Board, { accepts: [Submit] })
const boardLog = boardChart.select(
  Query.gen(function* () {
    return (yield* Board).log
  }),
)

function waitFor(check: () => boolean, label: string) {
  return Effect.gen(function* () {
    for (let i = 0; i < 200; i++) {
      yield* TestHost.settle
      if (check()) return
      yield* Effect.sleep("25 millis")
    }
    throw new Error("Timed out waiting for " + label)
  })
}

it.effect(
  "drives ChartUI.view over WebSocket ViewRpc and Cluster with live updates, readAfter and revocation",
  () => {
    let authorized = true
    const surface = View.make(TicketChart)
      .withView("banner", banner, {
        schema: Banner,
        error: Denied,
        authorize: () => (authorized ? Effect.void : Effect.fail(Denied.make({}))),
      })
      .withSend([Assign, Pause, Resume])
    const endpoint = ViewRpc.make(surface)
    const storage = database({ prefix: "rpc_ui_ws_" + run })
    const cluster = layerSingle({ clusterPrefix: "rpc_ui_ws_c_" + run }).pipe(Layer.provideMerge(storage))
    const live = endpoint
      .toLayer(ViewRpc.allowAll)
      .pipe(Layer.provideMerge(cluster), Layer.provideMerge(layer))

    return Effect.gen(function* () {
      yield* TicketChart.register()
      const local = (yield* TicketChart.client)(Statechart.id("42"))
      yield* local.start({ ticketId: "T-42" })

      const { rpc, upgrades, cut } = yield* connect("websocket", endpoint.group)
      const remoteHandle = endpoint.client(rpc, "42")
      const session = {}
      const view = fromView(surface, remoteHandle, "banner", { session, fault: Fault })

      const assigned = yield* Deferred.make<void>()
      const results: string[] = []
      const Panel = ChartUI.view({
        name: "ClusterRpcTicket",
        chart: view,
        queries: { banner: view },
        onResult: (exit, message) =>
          Effect.gen(function* () {
            results.push(message.address + ":" + (Exit.isSuccess(exit) ? exit.value._tag : "Fail"))
            if (message.address === "Assign") yield* Deferred.succeed(assigned, undefined)
          }),
        view: (h, send) =>
          h.div.children(
            ChartUI.render(h.queries.banner, {
              initial: () => "Loading",
              failure: () => "Revoked",
              absent: () => "Unassigned",
              present: ({ id, who }, waiting) => id + ":" + who + (waiting ? " (reconnecting)" : ""),
            }),
            h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign"),
          ),
      })

      const ui = yield* play(Panel, {})
      yield* waitFor(() => ui.root.text().includes("Unassigned"), "initial remote frame")
      expect(upgrades()).toBe(1)

      // Click dispatches Assign over WebSocket RPC -> commits on Cluster -> updates live UI.
      yield* ui.click("Assign")
      yield* Deferred.await(assigned)
      expect(results).toEqual(["Assign:Handled"])
      yield* waitFor(() => ui.root.text().includes("T-42:Sam"), "assigned frame over WebSocket")

      // Causal readAfter rejects seq: 0 and confirms a subsequent Cluster write at the receipt position.
      expect((yield* Effect.flip(view.readAfter({ chart: "Ticket", instance: "42", seq: 0 })))._tag).toBe(
        "PositionMismatch",
      )
      const paused = yield* view.send.Pause({ reason: "hold" })
      expect(paused.position.seq).toBe(3)
      const afterPause = yield* view.readAfter(paused.position)
      expect(afterPause.position.seq).toBeGreaterThanOrEqual(3)
      expect(afterPause.value).toEqual(Option.none())
      yield* waitFor(() => ui.root.text().includes("Unassigned"), "paused frame over WebSocket")

      const resumed = yield* view.send.Resume()
      expect(resumed.position.seq).toBe(4)
      yield* waitFor(() => ui.root.text().includes("T-42:Sam"), "resumed frame over WebSocket")

      // A cut WebSocket keeps the last frame, says so, and catches up on a new one.
      cut()
      yield* waitFor(() => ui.root.text().includes("T-42:Sam (reconnecting)"), "a reconnecting frame")
      yield* local.send.Assign({ assignee: "Ada" })
      yield* waitFor(() => ui.root.text().includes("T-42:Ada"), "the missed commit after reconnecting")
      expect(ui.root.text()).not.toContain("reconnecting")
      expect(upgrades()).toBe(2)

      // Revoking authorization immediately hides prior T-42:Sam success on the next frame.
      authorized = false
      yield* local.send.Pause({ reason: "revoke-trigger" })
      yield* waitFor(() => ui.root.text().includes("Revoked"), "revoked UI state")
      expect(ui.root.text()).not.toContain("T-42:Ada")
    }).pipe(Effect.scoped, Effect.provide(live), TestClock.withLive)
  },
)

it.effect("replays keyed commands idempotently through fromView over WebSocket RPC and Cluster", () => {
  const surface = View.make(boardChart)
    .withView("log", boardLog, { schema: Schema.String, error: Schema.Never })
    .withSend(Submit)
  const endpoint = ViewRpc.make(surface)
  const storage = database({ prefix: "rpc_ui_key_" + run })
  const cluster = layerSingle({ clusterPrefix: "rpc_ui_key_c_" + run }).pipe(Layer.provideMerge(storage))
  const live = endpoint
    .toLayer(ViewRpc.allowAll)
    .pipe(Layer.provideMerge(cluster), Layer.provideMerge(layer))

  return Effect.gen(function* () {
    yield* boardChart.register()
    const local = (yield* boardChart.client)(Statechart.id("b-1"))
    yield* local.start()

    const { rpc } = yield* connect("websocket", endpoint.group)
    const remoteHandle = endpoint.client(rpc, "b-1")
    const view = fromView(surface, remoteHandle, "log", { fault: Fault })

    const first = yield* view.send.Submit({ id: "k-1", note: "A" })
    const replay = yield* view.send.Submit({ id: "k-1", note: "A" })
    expect(replay).toEqual(first)
    expect(first.position.seq).toBe(2)

    const confirmed = yield* view.readAfter(first.position)
    expect(confirmed.value).toEqual(Option.some("A"))
    expect((yield* local.snapshot).seq).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(live), TestClock.withLive)
})
