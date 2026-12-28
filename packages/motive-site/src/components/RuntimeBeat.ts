import { Effect, Schema } from "effect"
import { Command, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { SiteRoute } from "../contracts.js"
import type { SiteView } from "./Html.js"
import { cartridge, isometric, type Rest, type Shapes } from "./isometric.js"

/** Running, then a stop, then what each engine does next. */
const Phase = Schema.Literals(["Running", "Stopped", "Restarted"])
type Phase = typeof Phase.Type

class Restart extends Command.Service<Restart>()("@radiantops/motive-site/RestartEngines", {
  args: {},
  mode: "switch",
  success: Phase,
}) {}
// Long enough to see what stayed lit.
const restart = Restart.toLayer(() => Effect.as(Effect.sleep(1300), "Restarted" as const))

const engines = [
  {
    id: "memory",
    name: "In memory",
    survives: "Ends with the process.",
    use: "For interactive UI (pairs seamlessly with Effect UI), tests, and simulations.",
    layer: "StatechartEngine.layerMemory",
    before: "in this process",
    after: ["Unassigned", "starts over"],
  },
  {
    id: "browser",
    name: "Browser worker",
    survives: "Survives reloads and closed tabs.",
    use: "For drafts, offline apps, and several tabs that share one live machine.",
    layer: "BrowserStatechartEngine.layer",
    before: "in a shared worker",
    after: ["Assigned", "picks up from IndexedDB"],
  },
  {
    id: "cluster",
    name: "Durable cluster",
    survives: "Survives crashes and deploys.",
    use: "With shared PostgreSQL, another runner takes over automatically when the shard lease expires.",
    layer: 'ClusterStatechartEngine.layerSingle({ runnerStorage: "sql", shardingConfig })',
    before: "on runner 1",
    after: ["Assigned", "runner 2 takes over"],
  },
] as const
type EngineId = (typeof engines)[number]["id"]

const deck = 178
const scale = 32
const slab = 0.36

/** Each drawing keeps its machine at one height. Only what stands underneath it differs. */
function drawing(h: SiteView<Phase>, engine: EngineId, phase: Phase) {
  const width = { memory: 368, browser: 423, cluster: 534 }[engine]
  const base = { memory: 1.5, browser: 1.5, cluster: 2.3 }[engine]
  const iso = isometric(h, {
    scale,
    x: width / 2,
    y: deck + base * scale * Math.cos((33 * Math.PI) / 180),
    id: h.id("iso", engine),
  })
  const stopped = phase === "Stopped"
  const runner = (name: string, x: number, z: number, lit: boolean, live = lit, rest: Rest = "second") =>
    h.g
      .class("iso-process")
      .attr("data-lit", lit ? "true" : "false")
      .children(
        ...iso.shadow({ x, z, hx: 3.2, hz: 2.55 }, base),
        ...iso.solid({ x, z, y: base, hx: 3.2, hz: 2.55, h: slab, r: 0.3 }),
        cartridge(h, iso, name, { x, z, y: base + slab }, rest, live),
      )
  const parts: Record<EngineId, () => Shapes<Phase>> = {
    memory: () => [
      iso.ghost({ hx: 3.7, hz: 3.05, h: base, r: 0.3 }),
      iso.engrave("Nothing saved", [-3.3, 0.3, 3.05], 0.5),
      // It is back at the start before the lights return. Nothing remembers where it was.
      runner("memory", 0, 0, !stopped, !stopped, phase === "Running" ? "second" : "first"),
    ],
    browser: () => {
      const tabs = [-3.75, -0.35].map((x) => iso.pane({ x, y: base, z: -3.1, w: 3.05, h: 2.6 }))
      return [
        ...iso.shadow({ hx: 4.2, hz: 3.8 }),
        ...iso.solid({ hx: 4.1, hz: 3.7, h: base }),
        ...iso.screw([3.7, base, -3.3]),
        h.g
          .class("iso-process")
          .attr("data-lit", stopped ? "false" : "true")
          .children(
            tabs.flatMap(({ body, mark }) => [
              ...body,
              mark({ x: 1.52, z: 1.05, hx: 1.34, hz: 0.86, r: 0.1 }, "iso-screen"),
              ...[0.3, 0.52, 0.74].map((x) => mark({ x, z: 2.25, hx: 0.06, hz: 0.06, r: 0.06 }, "iso-dot")),
              mark({ x: 0.62, z: 1.55, hx: 0.14, hz: 0.14, r: 0.14 }, "iso-signal"),
              mark({ x: 1.7, z: 1.55, hx: 0.75, hz: 0.07, r: 0.07 }, "iso-dot"),
            ]),
          ),
        runner("browser", 0, -0.3, !stopped),
        ...iso.tape({ from: -3.3, to: 4.1, z: 2.98, y: base, hang: 0.95, stamps: [-1.9, 0.6] }),
        iso.engrave("IndexedDB", [-3.6, base * 0.34, 3.7], 0.62),
      ]
    },
    cluster: () => [
      ...iso.shadow({ hx: 7.2, hz: 4 }),
      ...iso.solid({ hx: 7, hz: 3.8, h: base }),
      ...iso.screw([-6.6, base, -3.4]),
      ...iso.screw([6.6, base, -3.4]),
      // The one further back goes first, so the nearer one can stand in front of it.
      runner("runner-1", -3.42, -0.4, phase === "Running"),
      runner("runner-2", 3.42, -0.4, !stopped, phase === "Restarted"),
      ...iso.tape({ from: -6.1, to: 7, z: 3.02, y: base, hang: 1.5, stamps: [-4.7, -2.2] }),
      iso.engrave("Postgres", [-6.5, base * 0.42, 3.8], 0.8),
    ],
  }
  return h.svg
    .class("iso")
    .attrs({ viewBox: "0 0 " + width + " 372", "aria-hidden": "true", "data-engine": engine })
    .children(iso.defs, ...parts[engine]())
}

/** Where a machine runs is one decision, so it gets one question and one switch. */
export const RuntimeBeat = Component.provide(
  Html.component({
    name: "MotiveRuntimeBeat",
    props: Schema.Struct({}),
    model: Phase,
    message: Phase,
    restore: false,
  }).make({
    init: () => "Running" as const,
    update: ($, next) => (next === "Stopped" ? $.set(next).run(Restart.make({})) : next),
    view(h, phase) {
      const stopped = phase === "Stopped"
      return h.section
        .class("ms-beat", "ms-engines")
        .attrs({ "aria-labelledby": h.id("title"), "data-phase": phase })
        .children(
          h.header
            .class("ms-beat-head")
            .children(
              h.h2
                .attr("id", h.id("title"))
                .children(h.span("Same machine. "), h.span("You choose what it survives.")),
              h.p(
                "The definition never changes. Pick the engine under it by deciding what should happen when the process stops.",
              ),
            ),
          h.div.class("ms-engine-bench").children(
            h.ul.class("ms-engine-list").children(
              engines.map(({ id, name, survives, use, layer, before, after }) => {
                const [state, how] =
                  phase === "Running" ? ["Assigned", before] : stopped ? ["Stopped", ""] : after
                return h.li
                  .key(id)
                  .attr("data-engine", id)
                  .children(
                    drawing(h, id, phase),
                    h.p
                      .class("ms-engine-state")
                      .attr("data-lost", id === "memory" && phase === "Restarted" ? "" : undefined)
                      .children(h.strong(state), how && h.span(how)),
                    h.h3(name),
                    h.p.class("ms-engine-survives").children(survives),
                    h.p(
                      use,
                      id === "cluster" && " ",
                      id === "cluster" &&
                        h.a
                          .attr(
                            "href",
                            SiteRoute.DocsLesson.href({
                              params: { section: "deployment", slug: "overview" },
                            }) + "#single-sqlclient-architecture",
                          )
                          .children("Set up the cluster →"),
                    ),
                    h.code(layer),
                  )
              }),
            ),
            h.div.class("ms-engine-switch").children(
              h.button
                .class("ms-chip")
                .attrs({ type: "button", "aria-disabled": stopped ? "true" : undefined })
                .on("click", () =>
                  stopped ? undefined : phase === "Running" ? ("Stopped" as const) : ("Running" as const),
                )
                .children(
                  h.span.class("ms-beacon").attr("aria-hidden", "true"),
                  phase === "Restarted" ? "Run it again" : stopped ? "Restarting" : "Stop every process",
                ),
              h.span
                .class("ms-sr-only")
                .attr("role", "status")
                .children(
                  phase === "Restarted"
                    ? engines
                        .map(({ name, after: [state, how] }) => name + ": " + state + ", " + how + ".")
                        .join(" ")
                    : stopped
                      ? "Every process stopped."
                      : "",
                ),
            ),
          ),
          h.p
            .class("ms-beat-foot")
            .children(
              "Durable engines share the same inspection contract, so the same Workbench attaches to a browser worker, a SQLite file, or a live Postgres cluster. ",
              h.a
                .attr("href", SiteRoute.Workbench.href({ search: { scenario: "ticket" } }))
                .children("Try the Workbench →"),
            ),
        )
    },
  }),
  restart,
)
