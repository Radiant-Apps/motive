export const panel = `import { type Statechart } from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { Effect, Exit } from "effect"
import { TicketChart, selectOwner } from "./triage.js"

export function ticketPanel(client: Statechart.Client<typeof TicketChart>,
  record: (receipt: string) => void) {
  const ticket = fromClient(client)
  return ChartUI.view({
    name: "TicketHeader",
    chart: ticket,
    reads: { owner: ticket.observe(selectOwner) },
    onResult: exit => Effect.sync(() => {
      if (Exit.isFailure(exit)) return record("Failed")
      const receipt = exit.value
      record(receipt._tag === "Handled"
        ? "Handled #" + receipt.position.seq : receipt._tag)
    }),
    view: (h, send) => h.div.children(
      ChartUI.render(h.reads.owner, {
        initial: () => "Loading",
        failure: () => "Unavailable",
        absent: () => "Unassigned",
        present: ({ id, who }) => id + ": " + who,
      }),
      h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign Sam"),
      h.button.on("click", send.Pause({ reason: "review" })).children("Pause"),
    ),
  })
}`

export const children = `import { Rules, State, Statechart, StatechartEngine, type StatechartClient }
  from "@radiantops/motive"
import { ChartUI, type ChartSource, fromClient } from "@radiantops/motive-ui-effect"
import { Effect, Layer } from "effect"
import { TicketChart, TriageNoteChart, input, selectOwner } from "./triage.js"

const open = TriageNoteChart.toLayer()
const closed = open.pipe(Layer.provide(StatechartEngine.layerMemory))
export const Note = ChartUI.mounted({
  name: "LocalScratchpad", chart: TriageNoteChart, input: undefined,
  /*
  // @ts-expect-error MountedLayerMustRequireStatechartEngine
  layer: closed,
  */
  layer: open,
  reads: { draft: TriageNoteChart.select() },
  view: (h, send) => h.button.on("click", send.ClearNote()).children(
    ChartUI.render(h.reads.draft, {
      initial: () => "Loading", failure: () => "Unavailable",
      absent: () => "Inactive", present: draft => draft.note || "Empty",
    }),
  ),
})

const Nodes = TicketChart.each("Nodes")
const rules = Rules.of<typeof Inbox>()
class Inbox extends State.Atomic<Inbox>()("Inbox") {
  static rules = rules(this, ({ spawn }) => [spawn(Nodes, () => ({ "N-001": input }))])
}
const InboxChart = Statechart.make(Inbox)
type TicketSource = ChartSource<StatechartClient.ChildClient<typeof Nodes>>
const makeCard = (child: TicketSource) => ChartUI.view({
  name: "Card", chart: child, reads: { owner: child.observe(selectOwner) },
  view: h => h.div(ChartUI.render(h.reads.owner, {
    initial: () => "Loading", failure: () => "Unavailable",
    absent: () => "Unassigned", present: owner => owner.who,
  })),
})

export const cards = Effect.gen(function* () {
  yield* TicketChart.register()
  yield* InboxChart.register()
  const inbox = (yield* InboxChart.client)(Statechart.id("inbox"))
  yield* inbox.start()
  yield* inbox.child(Nodes, "N-001")
  const source = fromClient(inbox)
  const cache = new WeakMap<TicketSource, ReturnType<typeof makeCard>>()
  return ChartUI.view({
    name: "Tickets", chart: source,
    reads: {
      all: source.children(Nodes),
      selected: { provider: source.member(Nodes), select: () => "N-001" },
    },
    view(h) {
      const all = h.reads.all
      if (all._tag !== "Success") return h.p(all._tag)
      return h.section.children(Array.from(all.value.values(), child => {
        let Card = cache.get(child)
        if (!Card) {
          Card = makeCard(child)
          cache.set(child, Card)
        }
        return Card(h, { key: child.key, props: {} })
      }))
    },
  })
})`

export const projected = `import { StatechartEngine, View } from "@radiantops/motive"
import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { Effect, Schema } from "effect"
import { Query as UiQuery } from "effect/ui"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { makeSurface } from "./triage.js"

function bind(engine: StatechartEngine.StatechartEngine["Service"],
  allowed: () => boolean) {
  const TicketSurface = makeSurface(allowed)
  const handle = View.bind(TicketSurface, engine, "ticket-42")
  const session = {}
  const fault = Schema.Never
  const owner = fromView(TicketSurface, handle, "owner", { session, fault })
  const status = fromView(TicketSurface, handle, "status", { session, fault })
  const label = (text: string, waiting: boolean) =>
    waiting ? text + " (reconnecting)" : text
  const Header = ChartUI.view({
    name: "TicketOwner", chart: owner, queries: { owner },
    view: h => h.p(ChartUI.render(h.queries.owner, {
      initial: () => "Loading", failure: () => "Unavailable",
      absent: waiting => label("Unassigned", waiting),
      present: (value, waiting) => label(value.who, waiting),
    })),
  })
  const audit = Effect.gen(function* () {
    const receipt = yield* status.send.LogAudit()
    const confirmed = yield* status.readAfter(receipt.position)
    return confirmed
  })
  return { Header, audit }
}

// One render per request. Give the browser its own handle and session.
export function handoff(container: HTMLElement, allowed: () => boolean) {
  return Effect.gen(function* () {
    const engine = yield* StatechartEngine.StatechartEngine
    const server = bind(engine, allowed)
    const rendered = yield* HtmlServer.renderToHtml(server.Header, {})
      .pipe(Effect.provide(UiQuery.layer()))
    const state = HtmlServer.serializeState(rendered.state)
    container.innerHTML = rendered.html
    const browser = bind(engine, allowed)
    const root = yield* HtmlHydrate.hydrateEffect(
      browser.Header, {}, container, JSON.parse(state),
    )
    yield* root.adopted
  }).pipe(Effect.provide(UiQuery.layer()))
}`

export const testing = `import { expect, it } from "@effect/vitest"
import { Simulator, StatechartEngine } from "@radiantops/motive"
import { ChartUI } from "@radiantops/motive-ui-effect"
import { expectSend, layer, Locator, play, scene, TestHost }
  from "@radiantops/motive-ui-effect/testing"
import { Effect, Layer, Result } from "effect"
import { TicketChart, Working, Pause, input, openTicket } from "./triage.js"
import { ticketPanel } from "./ticket-view-panel.js"

const Header = ChartUI.mounted({
  name: "Header", chart: TicketChart, layer: TicketChart.toLayer(), input,
  reads: { working: TicketChart.at(Working).select() },
  view: (h, send) => ChartUI.render(h.reads.working, {
    initial: () => h.p("Loading"), failure: () => h.p("Unavailable"),
    absent: () => h.p("Inactive"),
    present: () => h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign"),
  }),
})
it.effect("queues Assign and hides the paused header", () =>
  Effect.gen(function* () {
    const sim = yield* Simulator.make(TicketChart, { input })
    const steps = yield* scene(Header, {}, sim.snapshot)
    expectSend(steps.click("Assign"), { _tag: "Assign", assignee: "Sam" }).expectNone()
    const paused = Result.getOrThrow(sim.send(Pause.make({ reason: "review" })))
    const inactive = yield* scene(Header, {}, paused.snapshot)
    inactive.expect(Locator.tag("p")).toHaveText("Inactive")
  }))

const live = StatechartEngine.layerMemory.pipe(Layer.provideMerge(layer))
it.effect("reports a refused click and closes with no pending work", () =>
  Effect.scoped(Effect.gen(function* () {
    const receipts: string[] = []
    const Panel = ticketPanel(yield* openTicket, r => receipts.push(r))
    const ui = yield* play(Panel, {})
    yield* TestHost.settle
    yield* ui.click("Assign Sam")
    yield* ui.click("Pause")
    yield* ui.click("Assign Sam")
    yield* TestHost.settle
    expect(receipts).toEqual(["Handled #2", "Handled #3", "Refused"])
    expect(ui.root.pending()).toEqual([])
  })).pipe(Effect.provide(live)))`
