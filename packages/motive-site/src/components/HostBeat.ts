import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { SiteRoute } from "../contracts.js"
import { deployTargets, type DeployTargetId } from "../data/deployTargets.js"
import { tokenizeTypeScript } from "./CodeFrame.js"
import type { SiteView } from "./Html.js"
import { cartridge, isometric, type Flat, type Isometric, type Shapes } from "./isometric.js"
import { tabList } from "./Tabs.js"

const targets = ["local", "docker", "fly", "aws"] as const satisfies readonly DeployTargetId[]
const Target = Schema.Literals(targets)
type Target = typeof Target.Type
// Nothing slides in until the first choice, so the server's page is already at rest.
const Model = Schema.Struct({ target: Target, moved: Schema.Boolean })

const outcomes: Readonly<
  Record<Target, { readonly name: string; readonly rows: ReadonlyArray<readonly [string, string]> }>
> = {
  local: {
    name: "Local SQLite",
    rows: [
      ["Compute", "One process on your laptop"],
      ["Storage", "A SQLite file in your project"],
      ["If it stops", "A restart picks up where it was"],
    ],
  },
  docker: {
    name: "Docker + Postgres",
    rows: [
      ["Compute", "Two containers on one machine"],
      ["Storage", "Postgres 18.4 on a named volume"],
      ["If one stops", "The other container takes over once the lease expires (35 s default)"],
    ],
  },
  fly: {
    name: "Fly.io",
    rows: [
      ["Compute", "Two Fly machines in one region"],
      ["Storage", "Fly Postgres 18 with its own volume"],
      ["If one stops", "The other machine takes over once the lease expires (35 s default)"],
    ],
  },
  aws: {
    name: "AWS ECS + RDS",
    rows: [
      ["Compute", "Two Fargate tasks behind HTTPS"],
      ["Storage", "Managed Postgres 18.4 on RDS"],
      ["If one stops", "The other task takes over once the lease expires (35 s default)"],
    ],
  },
}

/** The lines of the compiled deploy file that name the host, and the line that takes it. */
export function hostLayer(id: DeployTargetId) {
  const { code } = deployTargets[id]
  const start = code.indexOf("const host = ")
  const live = code.indexOf("const live = ")
  return {
    host: code.slice(start, live).trimEnd(),
    live: code.slice(live, code.indexOf("\n", live)),
  }
}

const app = 10.7
const compute = 4.7

/** What a target runs on, and what it keeps its state in. */
function hardware<Msg>(h: SiteView<Msg>, iso: Isometric<Msg>, target: Target) {
  const vents = (x: number, z: number, y: number, hx: number, levels: readonly number[]) =>
    levels.map((level) => iso.rule("iso-vent", [x - hx, y + level, z], [x + hx, y + level, z]))
  const ribs = (x: number, z: number, y: number, hx: number, tall: number) =>
    Array.from({ length: 7 }, (_, i) => x - hx + ((i + 0.5) * 2 * hx) / 7).map((at) =>
      iso.rule("iso-vent", [at, y + 0.16, z], [at, y + tall - 0.16, z]),
    )
  const plate = (y: number) => [
    ...iso.shadow({ hx: 4.5, hz: 3.7 }, y - 0.3),
    ...iso.solid({ y, hx: 4.4, hz: 3.6, h: 0.34 }),
    ...iso.screw([-4, y + 0.34, 3.2]),
    ...iso.screw([4, y + 0.34, 3.2]),
    ...iso.screw([4, y + 0.34, -3.2]),
  ]
  const floor = compute + 0.34
  const machine = (x: number, z: number) => [
    ...iso.shadow({ x, z, hx: 1.15, hz: 1.15 }, floor),
    ...iso.solid({ x, z, y: floor, hx: 1.05, hz: 1.05, h: 1.5, r: 0.36 }),
    ...vents(x, z + 1.05, floor, 0.55, [0.42, 0.66, 0.9]),
    iso.ring([x, floor + 1.5, z], 0.3, "iso-bezel"),
    iso.ring([x, floor + 1.5, z], 0.17, "iso-lamp"),
  ]
  const units: Record<Target, () => Shapes<Msg>> = {
    local: () => {
      const screen = iso.pane({ x: -0.75, y: floor + 0.24, z: 0.05, w: 3.7, h: 2.1 })
      return [
        ...iso.shadow({ x: 1.1, z: 1.4, hx: 2.05, hz: 1.5 }, floor),
        ...iso.solid({ x: 1.1, z: 1.4, y: floor, hx: 1.95, hz: 1.42, h: 0.24, r: 0.2, material: "steel" }),
        ...screen.body,
        screen.mark({ x: 1.85, z: 1.05, hx: 1.67, hz: 0.87, r: 0.1 }, "iso-screen"),
        ...[1.5, 1.18, 0.86].map((v, i) =>
          screen.mark({ x: 1.0 + i * 0.22, z: v, hx: 0.6 + i * 0.1, hz: 0.06, r: 0.06 }, "iso-dot"),
        ),
        screen.mark({ x: 3.05, z: 0.56, hx: 0.15, hz: 0.15, r: 0.15 }, "iso-signal"),
        ...[0.9, 1.3, 1.7].map((z) =>
          iso.rule("iso-vent", [-0.4, floor + 0.24, z], [2.6, floor + 0.24, z]),
        ),
      ]
    },
    docker: () =>
      [-0.95, 1.65].flatMap((z) => [
        ...iso.shadow({ x: 0.5, z, hx: 2.6, hz: 1.05 }, floor),
        ...iso.solid({ x: 0.5, z, y: floor, hx: 2.5, hz: 0.92, h: 1.3, r: 0.1 }),
        ...ribs(0.5, z + 0.92, floor, 2.3, 1.3),
      ]),
    fly: () => [
      iso.ring([0.6, floor, 0.4], 3.05, "iso-scribe"),
      iso.ring([0.6, floor, 0.4], 2.7, "iso-scribe"),
      ...machine(2.1, -1),
      ...machine(-0.5, 1.6),
    ],
    aws: () => [
      ...[-1.75, 1.35].flatMap((z) => [
        ...iso.shadow({ x: -0.5, z, hx: 1.9, hz: 1.2 }, floor),
        ...iso.solid({ x: -0.5, z, y: floor, hx: 1.8, hz: 1.1, h: 1.05, r: 0.22 }),
        ...vents(-0.5, z + 1.1, floor, 1.2, [0.34, 0.56]),
        iso.ring([-1.7, floor + 1.05, z], 0.26, "iso-bezel"),
        iso.ring([-1.7, floor + 1.05, z], 0.15, "iso-lamp"),
        iso.rule("iso-lead", [1.3, floor + 0.02, z], [2.6, floor + 0.02, z]),
      ]),
      ...iso.shadow({ x: 3, z: -0.2, hx: 0.5, hz: 2.9 }, floor),
      ...iso.solid({ x: 3, z: -0.2, y: floor, hx: 0.4, hz: 2.8, h: 0.5, r: 0.2, material: "steel" }),
    ],
  }
  const drum = (x: number, z: number, r: number, tall: number) => [
    ...iso.shadow({ x, z, hx: r + 0.12, hz: r + 0.12, r: r + 0.12 }, 0.34),
    ...iso.drum({ x, z, r, y: 0.34, h: tall }),
  ]
  const store: Record<Target, () => Shapes<Msg>> = {
    local: () => [
      ...iso.shadow({ x: 1, z: 1, hx: 1.7, hz: 2 }, 0.34),
      ...iso.solid({ x: 1, z: 1, y: 0.34, hx: 1.6, hz: 1.9, h: 0.16, r: 0.1, material: "paper" }),
      ...[-0.1, 0.35, 0.8, 1.25, 1.7].map((z, i) =>
        iso.rule("iso-print", [-0.2, 0.5, z], [i === 4 ? 1.2 : 2.2, 0.5, z]),
      ),
    ],
    docker: () => drum(1.1, 1.1, 1.75, 1.15),
    fly: () => drum(1.1, 1.1, 1.75, 1.15),
    aws: () => drum(0.9, 0.9, 2.3, 1),
  }
  return {
    compute: [...plate(compute), ...units[target]()],
    storage: [...plate(0), ...store[target]()],
  }
}

const sheet = { width: 640, height: 600 }
function figure(h: SiteView<Target>, target: Target, moved: boolean) {
  const iso = isometric(h, { scale: 36, x: 330, y: 478, id: h.id("iso") })
  const { compute: runners, storage } = hardware(h, iso, target)
  const rod = (x: number, z: number, from: number, to: number) =>
    iso.rule("iso-rod", [x, from, z], [x, to, z])
  // The same ring and hairline that point into the machine upstairs.
  const tip = (y: number) => iso.place([4, y, -2.3])
  const [stays, runs, keeps] = [app + 1.05, compute + 0.34, 0.34].map(tip) as [Flat, Flat, Flat]
  const lead = (d: string, name = "iso-callout") => h.path.class(name).attr("d", d)
  return h.div
    .class("ms-host-figure")
    .attr("aria-hidden", "true")
    .children(
      h.svg
        .class("iso")
        .attrs({ viewBox: "0 0 " + sheet.width + " " + sheet.height })
        .children(
          iso.defs,
          h.g
            .key(target)
            .class("ms-host-swap")
            .attrs({ "data-moved": moved ? "" : undefined, "data-host-target": target })
            .children(
              h.g.children(storage),
              rod(-4, 3.2, compute, 0.34),
              rod(4, -3.2, compute, 0.34),
              h.g.children(runners),
              rod(4, 3.2, compute, 0.34),
            ),
          h.g
            .class("ms-host-app")
            .children(
              rod(-4, 3.2, app, compute + 0.34),
              rod(4, -3.2, app, compute + 0.34),
              ...iso.shadow({ hx: 4.2, hz: 3.4 }, app - 0.8),
              cartridge(h, iso, "app", { y: app, size: 1.5, thick: 1.05 }, "second"),
              iso.engrave("Your app", [-3.9, app + 0.36, 3.45], 0.72),
              rod(4, 3.2, app, compute + 0.34),
            ),
          lead(`M${stays.join(" ")}H590V92`),
          lead("M590 92V64", "iso-callout iso-callout-reach"),
          lead(`M${runs.join(" ")}H590V528M590 ${keeps[1]}H${keeps[0]}`),
          ...[stays, runs, keeps].map(([cx, cy]) =>
            h.circle.class("iso-tip").attrs({ cx: String(cx), cy: String(cy), r: "4" }),
          ),
        ),
      h.p.class("ms-host-tag", "ms-host-stays").children(h.strong("Your app"), h.span("0 lines changed")),
      h.p
        .class("ms-host-tag", "ms-host-swaps")
        .children(h.strong("Host Layer"), h.span("the part you swap")),
    )
}

/** Tokens in place of a frame. This card has one job, so it has no line numbers and no toolbar. */
const code = <Msg>(h: SiteView<Msg>, source: string, swapped: boolean) =>
  h.span
    .class("ms-passage")
    .attr("data-lit", swapped ? "" : undefined)
    .children(
      tokenizeTypeScript(source).map((line) =>
        h.span.class("ms-row").children(
          line.map(({ kind, text }) => h.span.attr("data-token", kind).children(text)),
          "\n",
        ),
      ),
    )

/** One app over four hosts. The app is drawn once and never redrawn. */
export const HostBeat = Html.component({
  name: "MotiveHostBeat",
  props: Schema.Struct({}),
  model: Model,
  message: Target,
  restore: false,
}).make({
  init: () => ({ target: "local" as const, moved: false }),
  update: ($, target) => (target === $.model.target ? $.model : { target, moved: true }),
  view(h, { target, moved }) {
    const { host, live } = hostLayer(target)
    return h.section
      .class("ms-beat", "ms-host")
      .attrs({ "aria-labelledby": h.id("title"), "data-host-beat": "" })
      .children(
        h.header
          .class("ms-beat-head")
          .children(
            h.h2.attr("id", h.id("title")).children("Swap one Layer. Your app stays put."),
            h.p(
              "Start on local SQLite. When you need Docker, Fly.io, or AWS ECS + RDS, swap one Infrastructure as Effects host Layer. Your state machines, handlers, and HTTP/RPC routes stay untouched.",
            ),
          ),
        tabList(h, {
          label: "Where it runs",
          tabs: targets.map((id) => [id, [outcomes[id].name]] as const),
          selected: target,
        }),
        figure(h, target, moved),
        h.div
          .class("ms-host-panel")
          .attrs({ id: h.id("panel"), role: "tabpanel", "aria-labelledby": h.id("tab", target) })
          .children(
            h.figure
              .class("ms-excerpt")
              .children(
                h.figcaption("alchemy.run.ts"),
                h.pre.children(h.code.children(code(h, host, true), code(h, live, false))),
              ),
            h.dl
              .class("ms-outcomes")
              .children(
                outcomes[target].rows.map(([term, detail]) => h.div.children(h.dt(term), h.dd(detail))),
              ),
          ),
        h.p
          .class("ms-beat-foot")
          .children(
            "Databases, queues, secrets, and runtime wiring are typed Effect Layers, so staging and production stay structurally identical. ",
            h.a
              .attr(
                "href",
                SiteRoute.DocsLesson.href({ params: { section: "deployment", slug: "overview" } }) +
                  "#infrastructure-as-effects",
              )
              .children("Read Infrastructure as Effects →"),
          ),
      )
  },
})
