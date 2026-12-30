import { StatechartEngine as Engine, View } from "@radiantops/motive"
import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { layer, Locator, play, TestHost } from "@radiantops/motive-ui-effect/testing"
import { Cause, Clock, Effect, Layer, Queue, Schema, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import * as TestClock from "effect/testing/TestClock"
import { Query as UiQuery } from "effect/ui"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { makeNoteChart, makeSurface, openTicket, Paused, TicketChart } from "./model.js"
import { renderedText } from "./testingBench.js"

type Driver = Engine.StatechartEngine["Service"]
const clock = TestClock.layer({ warningDelay: Infinity })
const stopped = new Engine.RuntimeStopped({ chartName: "Ticket", instanceId: "ticket-42" })
const unavailable = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause)
  return (
    "Unavailable · failure (" +
    (typeof error === "object" && error && "_tag" in error ? String(error._tag) : "error") +
    ")"
  )
}
const waitingText = (waiting: boolean) =>
  waiting ? " · waiting: true (reconnecting)" : " · waiting: false"

// The fault injector surrounds only the transport. Authorization, projection,
// retry delays, the expiry timer and the UI branches all run in the library.
const connect = Effect.gen(function* () {
  const client = yield* openTicket
  const engine = yield* Engine.StatechartEngine
  let allowed = true
  let outage: number | undefined
  let assignedOffline: number | undefined
  let opensAtRevoke = 0
  let opens = 0
  let frames = 0
  let floor = 0
  let after: number | undefined
  let confirmation: string | undefined
  const drop = yield* Queue.bounded<Engine.ViewError>(2)
  const driver: Driver = {
    ...engine,
    observeView: (surface, id, name, options) =>
      Stream.suspend(() => {
        if (name === "status") {
          opens++
          after = options?.after?.seq
        }
        if (outage !== undefined) return Stream.fail(stopped)
        return Stream.merge(
          engine.observeView(surface, id, name, options).pipe(
            Stream.tap((frame) =>
              Effect.sync(() => {
                if (name === "status") {
                  frames++
                  floor = Math.max(floor, frame.position.seq)
                }
              }),
            ),
          ),
          Stream.fromEffect(Effect.flip(Queue.take(drop))),
        )
      }),
  }
  const surface = makeSurface(() => allowed)
  const session = {}
  const handle = View.bind(surface, driver, client.id)
  const owner = fromView(surface, handle, "owner", { session })
  const status = fromView(surface, handle, "status", { session })
  const Panel = ChartUI.view({
    name: "ProjectedTicket",
    chart: status,
    queries: { owner, status },
    view: (h) =>
      h.div.children(
        h.strong(
          ChartUI.render(h.queries.owner, {
            initial: () => "Loading",
            failure: unavailable,
            absent: (waiting) => "Unassigned · absent" + waitingText(waiting),
            present: (value, waiting) => value.who + " · present" + waitingText(waiting),
          }),
        ),
        h.span(
          ChartUI.render(h.queries.status, {
            initial: () => "Loading",
            failure: unavailable,
            absent: (waiting) => "Inactive" + waitingText(waiting),
            present: (value, waiting) => value + (waiting ? " (reconnecting)" : ""),
          }),
        ),
      ),
  })
  const ui = yield* play(Panel, {})
  yield* TestHost.settle
  return (action: string) =>
    Effect.gen(function* () {
      switch (action) {
        case "assign":
          yield* client.send.Assign({ assignee: "Sam" })
          break
        case "pause":
          yield* client.send.Pause({ reason: "review" })
          break
        case "resume":
          yield* client.send.Resume()
          break
        case "audit": {
          const before = frames
          const receipt = yield* status.send.LogAudit()
          const confirmed = yield* status.readAfter(receipt.position)
          floor = Math.max(floor, confirmed.position.seq)
          yield* TestHost.settle
          confirmation =
            "Last readAfter: seq #" +
            confirmed.position.seq +
            " (" +
            (frames - before) +
            " extra stream frames)"
          break
        }
        case "drop":
          outage = yield* Clock.currentTimeMillis
          yield* Queue.offerAll(drop, [stopped, stopped])
          break
        case "offline": {
          const receipt = yield* client.send.Assign({ assignee: "Ada" })
          if (receipt._tag === "Handled") assignedOffline = receipt.position.seq
          break
        }
        case "15":
        case "30":
          yield* TestClock.adjust(Number(action) * 1000)
          break
        case "restore":
          assignedOffline = undefined
          outage = undefined
          yield* TestClock.adjust("7 seconds")
          break
        case "revoke":
          opensAtRevoke = opens
          allowed = false
          // Trigger a delivery check on both streams, even for equal values.
          yield* client.send.LogAudit()
          yield* TestHost.settle
          yield* TestClock.adjust("10 seconds")
          break
      }
      yield* TestHost.settle
      const now = yield* Clock.currentTimeMillis
      // Read the rendered nodes, including the actual failure and waiting branches.
      const rendered = (tag: string) => renderedText(ui.root.get(Locator.tag(tag)))
      const ownerText = rendered("strong")
      const statusText = rendered("span")
      return {
        owner: ownerText,
        paused: allowed && TicketChart.at(Paused).isPresent(yield* client.snapshot),
        assignedOffline,
        status: statusText,
        opens,
        retriesAfterRevoke: allowed ? undefined : opens - opensAtRevoke,
        frames,
        floor,
        after,
        confirmation: statusText.includes("failure") ? undefined : confirmation,
        elapsed: outage === undefined ? undefined : (now - outage) / 1000,
        allowed,
      }
    })
})

type StreamState = Effect.Success<ReturnType<Effect.Success<typeof connect>>>
export function streamActions(s: StreamState) {
  const down = s.elapsed !== undefined
  const online = s.allowed && !down
  return {
    assign: online && !s.paused,
    pause: online && !s.paused,
    resume: online && s.paused,
    audit: online,
    drop: online,
    "15": down,
    "30": down,
    restore: down,
    revoke: online,
    offline: down && !s.paused && !s.assignedOffline,
  }
}

export const openStream = Effect.gen(function* () {
  const services = yield* Layer.build(
    Engine.layerMemory.pipe(Layer.provideMerge(layer), Layer.provideMerge(clock)),
  )
  const dispatch = yield* connect.pipe(Effect.provide(services))
  const run = (action: string) => dispatch(action).pipe(Effect.provide(services))
  let state = yield* run("start")
  return Effect.fnUntraced(function* (action: string) {
    // Only live subscriptions can consume the two failures offered by a drop.
    const enabled: Record<string, boolean> = streamActions(state)
    if (enabled[action]) state = yield* run(action)
    return state
  })
})

function page(
  driver: Driver,
  surface: ReturnType<typeof makeSurface>,
  note: ReturnType<typeof makeNoteChart>,
) {
  const owner = fromView(surface, View.bind(surface, driver, "ticket-42"), "owner", { session: {} })
  const Header = ChartUI.view({
    name: "TicketOwnerView",
    chart: owner,
    queries: { owner },
    view: (h, send) =>
      ChartUI.render(h.queries.owner, {
        initial: () => h.p("Loading"),
        failure: (cause) => h.p(unavailable(cause)),
        absent: () => h.p("Unassigned"),
        present: (value) => h.button.on("click", send.Assign({ assignee: "Ada" })).children(value.who),
      }),
  })
  const Note = ChartUI.mounted({
    name: "LocalScratchpad",
    chart: note,
    input: undefined,
    layer: note.toLayer(),
    reads: { note: note.select() },
    view: (h) => h.span(h.reads.note._tag),
  })
  return Html.component({
    name: "TriagePage",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
    restore: false,
  }).make({
    init: () => null,
    update: () => null,
    view: (h) =>
      h.div.children(Header(h, { key: "ticket", props: {} }), Note(h, { key: "note", props: {} })),
  })
}
function patched(node: Element, before: string | null) {
  return Effect.callback<void>((resume) => {
    const check = () => {
      const text = node.querySelector("button, p")?.textContent
      if (
        text &&
        text !== before &&
        text !== "Loading" &&
        node.querySelector("span")?.textContent === "Success"
      )
        resume(Effect.void)
    }
    const observer = new MutationObserver(check)
    observer.observe(node, { childList: true, characterData: true, subtree: true })
    check()
    return Effect.sync(() => observer.disconnect())
  })
}
export function hydrate(scenario: string) {
  return Effect.gen(function* () {
    const client = yield* openTicket
    yield* client.send.Assign({ assignee: "Sam" })
    const engine = yield* Engine.StatechartEngine
    let allowed = true
    let checks = 0
    const surface = makeSurface(() => {
      checks++
      return allowed
    })
    let births = 0
    const note = makeNoteChart(() => {
      births++
    })
    let closed = false
    let frames = 0
    let serverSeq: number | undefined
    const server = page(
      {
        ...engine,
        observeView: (...args) =>
          engine.observeView(...args).pipe(
            Stream.tap((frame) =>
              Effect.sync(() => {
                frames++
                serverSeq = frame.position.seq
              }),
            ),
            Stream.ensuring(
              Effect.sync(() => {
                closed = true
              }),
            ),
          ),
      },
      surface,
      note,
    )
    const rendered = yield* HtmlServer.renderToHtml(server, {}).pipe(
      Effect.provide(Layer.merge(UiQuery.layer(), AtomRegistry.layer)),
    )
    if (rendered.failures.length) throw new Error("Server render failed")
    const state: typeof rendered.state = JSON.parse(HtmlServer.serializeState(rendered.state))
    const container = document.createElement("div")
    container.innerHTML = rendered.html
    const button = container.querySelector("button")!
    const before = button.textContent
    const html = button.outerHTML
    const serverBirths = births
    const commit = scenario === "advance" ? yield* client.send.Assign({ assignee: "Ada" }) : undefined
    checks = 0
    if (scenario === "denied") allowed = false
    let adopted = false
    let opens = 0
    let after: number | undefined
    let seq: number | undefined
    const browser = page(
      {
        ...engine,
        observeView: (source, id, name, opts) =>
          Stream.suspend(() => {
            // Hydrated queries reopen after adoption, before the first browser result.
            if (opens === 0) adopted = container.querySelector("button") === button
            opens++
            after = opts?.after?.seq
            return scenario === "fail"
              ? Stream.fail(stopped)
              : engine.observeView(source, id, name, opts).pipe(
                  Stream.tap((frame) =>
                    Effect.sync(() => {
                      seq = frame.position.seq
                    }),
                  ),
                )
          }),
      },
      surface,
      note,
    )
    const root = yield* HtmlHydrate.hydrateEffect(browser, {}, container, state)
    yield* root.adopted
    yield* patched(container, before)
    yield* TestClock.adjust("10 seconds")
    const current = container.querySelector("button, p")
    return {
      scenario,
      commit: commit?._tag === "Handled" ? commit.position.seq : undefined,
      checks,
      html,
      frames,
      serverSeq,
      closed,
      serverBirths,
      clientBirths: births - serverBirths,
      opens,
      after,
      seq,
      adopted,
      sameNode: current === button,
      text: current?.textContent,
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(Engine.layerMemory, UiQuery.layer(), AtomRegistry.layer).pipe(
        Layer.provideMerge(clock),
      ),
    ),
    Effect.timeout("6 seconds"),
  )
}
