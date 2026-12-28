import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Html } from "effect/ui/html"
import { Query, Rules, State, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { layer, Locator, play, TestHost } from "@radiantops/motive-ui-effect/testing"

const Rename = Schema.TaggedStruct("Rename", { name: Schema.String })
const Replace = Schema.TaggedStruct("Replace", {})
const Refresh = Schema.TaggedStruct("Refresh", {})
class Decision extends State.Atomic<Decision>()("Decision") {}
const DecisionChart = Statechart.make(Decision)
const DecisionSite = DecisionChart.as("ReviewDecision")
const nodeRules = Rules.of<typeof Node>()
class Node extends State.Atomic<Node>()("Node", { name: Schema.String }) {
  static rules = nodeRules(this, ({ spawn, on }) => [
    spawn(DecisionSite),
    on(Rename).update(Node, ({ event }) => ({ name: event.name })),
  ])
}
const NodeChart = Statechart.make(Node, {
  input: Schema.Struct({ name: Schema.String }),
  accepts: [Rename],
  init: ({ input }) => [new Node(input)],
})
const Nodes = NodeChart.each("Nodes")
const graphRules = Rules.of<typeof Graph>()
class Graph extends State.Atomic<Graph>()("Graph") {
  static rules = graphRules(this, ({ spawn, on }) => [
    spawn(Nodes, () => ({ "N-001": { name: "First" } })),
    on(Refresh),
    on(Replace, Graph).reenter(),
  ])
}
const GraphChart = Statechart.make(Graph, { accepts: [Refresh, Replace] })
const Live = Engine.layerMemory.pipe(Layer.provideMerge(layer))
const open = Effect.gen(function* () {
  yield* DecisionChart.register()
  yield* NodeChart.register()
  yield* GraphChart.register()
  const graph = (yield* GraphChart.client)(Statechart.id("review"))
  yield* graph.start()
  const node = yield* graph.child(Nodes, "N-001")
  return { graph, node }
})

it.effect(
  "shares nine independent selections on one Node and releases only the final reader per registry",
  () =>
    Effect.gen(function* () {
      const { node } = yield* open
      const released = yield* Deferred.make<void>()
      let opened = 0
      let closed = 0
      const measured = {
        ...node,
        changes: Stream.suspend(() => {
          opened++
          return node.changes.pipe(
            Stream.ensuring(
              Effect.suspend(() => (++closed === 2 ? Deferred.succeed(released, undefined) : Effect.void)),
            ),
          )
        }),
      }
      const nodeSource = fromClient(measured)
      const badge = (index: number) =>
        fromClient(measured).observe(
          NodeChart.select(
            Query.gen(function* () {
              return (yield* Node).name + index
            }),
          ),
        )
      const Badges = ChartUI.view({
        name: "Badges",
        chart: nodeSource,
        reads: {
          a: badge(1),
          b: badge(2),
          c: badge(3),
          d: badge(4),
          e: badge(5),
          f: badge(6),
          g: badge(7),
          h: badge(8),
          i: badge(9),
        },
        view: (h, send) =>
          h.div.children(
            Object.values(h.reads)
              .map((read) =>
                ChartUI.render(read, {
                  initial: () => "-",
                  failure: () => "!",
                  absent: () => "?",
                  present: (text) => text,
                }),
              )
              .join(" "),
            h.button.on("click", send.Rename({ name: "Next" })).children("Rename"),
          ),
      })
      const mount = Effect.gen(function* () {
        const ui = yield* play(Badges, {})
        yield* TestHost.settle
        expect(ui.root.text()).toContain("First1 First2 First3 First4 First5 First6 First7 First8 First9")
        return ui
      })
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* mount
          expect(opened).toBe(1)
          yield* Effect.scoped(mount)
          yield* TestHost.settle
          expect([opened, closed]).toEqual([1, 0])
          yield* Effect.scoped(mount).pipe(Effect.provide(Layer.fresh(AtomRegistry.layer)))
          yield* TestHost.settle
          expect([opened, closed]).toEqual([2, 1])
          yield* ui.click("Rename")
          yield* ui
            .expect(Locator.tag("div"))
            .toHaveText("Next1 Next2 Next3 Next4 Next5 Next6 Next7 Next8 Next9Rename")
        }),
      )
      yield* TestHost.settle
      yield* Deferred.await(released)
      expect([opened, closed]).toEqual([2, 2])
    }).pipe(Effect.provide(Live)),
)

// A transient detail disclosure makes incorrect reconciliation visible. The
// key determines whether the host reuses this particular child component.
const Expand = Schema.TaggedStruct("Expand", {})
const Card = Html.component({ name: "Card", model: Schema.Boolean, message: Expand, restore: false }).make({
  init: () => false,
  update: ($) => $.set(true),
  view: (h, expanded) => h.button.on("click", Expand.make({})).children(expanded ? "Expanded" : "Expand"),
})

it.effect(
  "keys a replaced N-001 by incarnation and resets the child component without retargeting captured clients",
  () =>
    Effect.gen(function* () {
      const { graph, node } = yield* open
      const source = fromClient(graph)
      const nodeSource = fromClient(node)
      const cards = source.children(Nodes)
      const decision = nodeSource.child(DecisionSite)
      const registry = yield* AtomRegistry.AtomRegistry
      const Board = ChartUI.view({
        name: "Graph",
        chart: source,
        props: Schema.Struct({ selected: Schema.String }),
        reads: {
          cards,
          selected: { provider: source.member(Nodes), select: (_, props) => props.selected },
        },
        view(h, send) {
          const result = h.reads.cards
          return h.section.children(
            ChartUI.render(h.reads.selected, {
              initial: () => "Loading",
              failure: () => "Error",
              absent: () => "Absent",
              present: (child) => child.key,
            }),
            h.button.on("click", send.Refresh()).children("Refresh"),
            h.button.on("click", send.Replace()).children("Replace"),
            result._tag === "Success"
              ? Array.from(result.value, ([, child]) => Card(h, { props: {}, key: child.key }))
              : "Loading",
          )
        },
      })
      const ui = yield* play(Board, { selected: "N-001" })
      yield* TestHost.settle
      const getCard = () => {
        const result = registry.get(cards.atom)
        if (result._tag !== "Success") throw new Error("Missing Node")
        return result.value.get("N-001")!
      }
      const old = getCard()
      expect(old.key).toBe(node.id)
      expect(ui.root.text()).toContain(old.key)
      const selected = registry.get(source.member(Nodes).family("N-001"))
      expect(selected._tag === "Success" && Option.getOrThrow(selected.value)).toBe(old)
      const nested = registry.get(decision.atom)
      const child = yield* node.child(DecisionSite)
      expect(nested._tag === "Success" && Option.getOrThrow(nested.value).key).toBe(child.id)
      yield* ui.click("Expand")
      yield* ui.click("Refresh")
      expect(ui.root.text()).toContain("Expanded")
      expect(getCard()).toBe(old)
      yield* ui.click("Replace")
      yield* TestHost.settle
      const replacement = getCard()
      expect(replacement.key).not.toBe(old.key)
      expect(ui.root.text()).toContain(replacement.key)
      expect(ui.root.text()).not.toContain(old.key)
      expect(replacement.key).toBe((yield* graph.child(Nodes, "N-001")).id)
      expect(ui.root.text()).not.toContain("Expanded")
      expect(ui.root.text()).toContain("Expand")
      expect((yield* Effect.flip(old.send.Rename({ name: "Stale" })))._tag).toBe("InstanceEnded")
      expect((yield* replacement.send.Rename({ name: "Fresh" }))._tag).toBe("Handled")
    }).pipe(Effect.provide(Live)),
)
