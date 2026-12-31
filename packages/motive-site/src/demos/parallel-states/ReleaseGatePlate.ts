import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, isometric, type Flat, type Footprint, type Spot } from "../../components/isometric.js"
import { parts } from "../concepts/kit.js"
import { regionParts } from "./kit.js"
import { type Audit, Command, input, join, opening, payloads, read, Reading, type Scan } from "./reading.js"
import { ReleaseChart } from "./release-gate.js"
import { plateStyles } from "./styles.js"

const Run = Schema.Int
class Send extends Job.Service<Send>()("@radiantops/motive-site/ReleaseGateSend", {
  args: { run: Run, command: Command },
  mode: "queue",
  success: Schema.Struct({ run: Run, reading: Reading }),
}) {}

/** Every run is a new Release on the page's own memory engine. The first command it gets starts it. */
const desk = Layer.unwrap(
  Effect.gen(function* () {
    const connect = yield* ReleaseChart.client
    return Send.toLayer(({ run, command }) => {
      const release = connect(Statechart.id("release-" + run))
      const commands = {
        PassScan: release.send.PassScan(payloads.PassScan),
        FailScan: release.send.FailScan(payloads.FailScan),
        SignAudit: release.send.SignAudit(payloads.SignAudit),
        Abort: release.send.Abort(payloads.Abort),
      }
      return release.start(input).pipe(
        // A second click can meet a release that has shipped. It changes nothing, so read it again.
        Effect.andThen(Effect.ignore(commands[command])),
        Effect.andThen(release.snapshot),
        Effect.map((snapshot) => ({ run, reading: read(snapshot) })),
        Effect.orDie,
      )
    })
  }),
).pipe(
  Layer.provide(ReleaseChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))),
  Layer.orDie,
)

type Tile = Required<Footprint>
const slab = 0.8
const tall = 0.8
const top = slab + tall
const ball = 0.38
const sheet = { scale: 34, x: 410, y: 264 }

const base: Tile = { x: 0, z: 0, hx: 12, hz: 4.25, r: 0.42 }
const cancelled: Tile = { x: -9.45, z: -1.9, hx: 2.1, hz: 1.75, r: 0.34 }
const gate: Tile = { x: -0.65, z: 0, hx: 5.85, hz: 3.7, r: 0.36 }
const outcome = (z: number): Tile => ({ x: 9.55, z, hx: 2, hz: 1.55, r: 0.34 })
const shipped = outcome(-2)
const blocked = outcome(2)
/** The two regions, side by side with a channel between them. A lit one is active. */
const security: Tile = { x: -0.375, z: -1.525, hx: 4.975, hz: 1.925, r: 0.24 }
const compliance: Tile = { x: -0.375, z: 2.15, hx: 4.975, hz: 1.3, r: 0.24 }
/** Security's fork: the well, where it splits, and its two ends. */
const scan = { well: -1.65, fork: -0.95, passed: -2.6, failed: -0.7 }
const audit = 2.12
const start = -4.3
const end = 3.72
const dish = 0.68
/** Gate's own way out runs past both regions, because leaving it leaves them both. */
const exit = { x: -6, z: -0.95 }
/** The join spans both regions. A detent lights as each one settles, and the marble leaves from the mouth. */
const bridge = { x: 6.05, hx: 0.85, detent: 5.62, mouth: 6.42 }

const scans: Readonly<Record<Scan, readonly Flat[]>> = {
  ScanPending: [[start, scan.well]],
  ScanPassed: [
    [start, scan.well],
    [scan.fork, scan.well],
    [scan.fork, scan.passed],
    [end, scan.passed],
  ],
  ScanFailed: [
    [start, scan.well],
    [scan.fork, scan.well],
    [scan.fork, scan.failed],
    [end, scan.failed],
  ],
}
const audits: Readonly<Record<Audit, readonly Flat[]>> = {
  AuditPending: [[start, audit]],
  AuditSigned: [
    [start, audit],
    [end, audit],
  ],
}
const exits = {
  Cancelled: [
    [exit.x, 0.6],
    [exit.x, exit.z],
    [-8.25, exit.z],
  ],
  Shipped: [
    [bridge.mouth, shipped.z],
    [shipped.x, shipped.z],
  ],
  Blocked: [
    [bridge.mouth, blocked.z],
    [blocked.x, blocked.z],
  ],
} as const satisfies Readonly<Record<string, readonly Flat[]>>

/**
 * A marble gathers speed out of one well, keeps it round the corners and settles into the next. Each
 * state has one way in, so where a marble rests is enough to say which roll brought it there.
 */
const place = camera(sheet)
const rolls = Object.entries({ ...scans, ...audits, ...exits })
  .filter(([, line]) => line.length > 1)
  .map(([name, line]) => {
    const legs = line.slice(1).map(([x, z], i) => Math.hypot(x - line[i]![0], z - line[i]![1]))
    const last = legs.length - 1
    const times = legs.map((leg, i) => (last === 0 ? leg * 1.5 : i === 0 || i === last ? leg * 2 : leg))
    const total = times.reduce((sum, time) => sum + time, 0)
    let run = 0
    const frames = line.map(([x, z], i) => {
      const [px, py] = place([x, top + ball * 0.5, z])
      const share = Math.round((run / total) * 1000) / 10
      run += times[i] ?? 0
      const ease =
        last === 0
          ? "cubic-bezier(.5, 0, .25, 1)"
          : i === 0
            ? "cubic-bezier(.333, 0, .667, .333)"
            : i === last
              ? "cubic-bezier(.333, .667, .667, 1)"
              : "linear"
      return `${share}% { transform: translate(${px.toFixed(1)}px, ${py.toFixed(1)}px); animation-timing-function: ${ease}; }`
    })
    // The join waits for the last region's marble to arrive.
    const wait = name === "Shipped" || name === "Blocked" ? 820 : 0
    return `@keyframes ps-roll-${name} { ${frames.join(" ")} }
@scope ([data-explorable="release-gate"]) {
  .iso-ball[data-rest="${name}"] { animation: ps-roll-${name} ${Math.round(320 + total * 34)}ms ${wait}ms backwards; }
}`
  })

/** `from` is the Snapshot before this one, for the marbles that Gate takes with it. */
const Model = Schema.Struct({ run: Run, reading: Reading, from: Schema.NullOr(Reading) })
type Model = typeof Model.Type
const Message = Schema.Union([Command, Schema.Literal("Reset"), Send.success])
type Message = typeof Message.Type

function drawing(h: SiteView<Message>, { reading, from }: Model) {
  const id = h.id("iso")
  const iso = isometric(h, { ...sheet, id })
  const { defs, field, glow } = parts(h, iso, id)
  const { fault, glaze } = regionParts(h, iso, id)
  const { phase } = reading
  const joined = phase === "Shipped" || phase === "Blocked"
  // Where each region last stood. Gate joins only from settled regions, and Abort leaves them as they were.
  const scanned: Scan =
    phase === "Shipped"
      ? "ScanPassed"
      : phase === "Blocked"
        ? "ScanFailed"
        : (reading.scan ?? from?.scan ?? "ScanPending")
  const audited: Audit = joined ? "AuditSigned" : (reading.audit ?? from?.audit ?? "AuditPending")
  const tile = (at: Tile, name: string) => [
    ...iso.shadow({ ...at, hx: at.hx + 0.1, hz: at.hz + 0.1 }, slab),
    ...iso.solid({ ...at, y: slab, h: tall }),
    iso.engrave(name, [at.x - at.hx + 0.38, slab + 0.18, at.z + at.hz], 0.66),
  ]
  const rim = (at: Tile, name: typeof phase) =>
    iso
      .score({ ...at, hx: at.hx - 0.17, hz: at.hz - 0.17, r: at.r - 0.1 }, top, "ps-score ps-rim")
      .attrs({ "data-on": phase === name ? "" : undefined, "data-rim": name })
  const bay = (at: Tile) =>
    iso.score(at, top, "ps-score ps-bay").attr("data-on", phase === "Gate" ? "" : undefined)
  const brass = (x: number, z: number, hx: number, hz: number) =>
    iso.solid({ x, z, hx, hz, y: slab, h: tall, r: 0.02, material: "brass" })
  const lead = (settled: boolean, tone: string, ...line: readonly Flat[]) =>
    iso
      .rule("ps-lead", ...line.map(([x, z]): Spot => [x, top, z]))
      .attrs({ "data-on": settled ? "" : undefined, "data-tone": tone })
  const detent = (z: number, settled: boolean, tone: string) =>
    h.g
      .class("ps-detent")
      .attrs({ "data-on": settled ? "" : undefined, "data-tone": tone })
      .children(
        glow([bridge.detent, top, z], 0.5),
        iso.ring([bridge.detent, top, z], 0.24, "iso-bezel"),
        iso.ring([bridge.detent, top, z], 0.16, "iso-lamp"),
      )
  const well = (x: number, z: number, half = 0.56): readonly [Flat, Flat, number] => [[x, z], [x, z], half]
  const marble = (region: string, line: readonly Flat[], rest: string, live: boolean) => {
    const [x, z] = line.at(-1)!
    return iso.ball([x, top, z], ball, live).attrs({ "data-region": region, "data-rest": rest })
  }
  const settled = {
    scan: phase !== "Cancelled" && scanned !== "ScanPending",
    audit: phase !== "Cancelled" && audited === "AuditSigned",
  }
  const tone = scanned === "ScanFailed" ? "error" : "done"
  const [leave, arrive] = [-6.925, 7.225]
  const elbow = 4.86
  return h.svg
    .class("iso")
    .attrs({ viewBox: "0 0 820 500", "aria-hidden": "true", "data-phase-at": phase })
    .children(
      iso.defs,
      defs,
      glaze,
      ...iso.shadow(base),
      ...iso.solid({ ...base, h: slab }),
      ...[-3.78, 3.78].flatMap((z) => iso.screw([base.hx - 0.4, slab, z])),
      iso.engrave("Release", [-base.hx + 0.45, 0.17, base.hz], 0.66),
      ...tile(cancelled, "Cancelled"),
      rim(cancelled, "Cancelled"),
      ...field([-9.55, slab, 2.2], { name: "version", value: reading.version, hx: 1.42 }),
      ...brass(leave, exit.z, 0.5, 0.95),
      ...tile(gate, "Gate"),
      bay(security),
      bay(compliance),
      ...iso.groove("channel", top, 0.13, [
        [
          [-5.1, 0.62],
          [4.35, 0.62],
        ],
      ]),
      // Gate's rule is Gate's own, so its way out is cut outside both regions.
      iso.dovetail([leave, top, exit.z], "iso-key ps-key"),
      ...iso.groove("exit", top, 0.3, [
        [
          [exit.x, -2.9],
          [exit.x, 2.9],
        ],
        [exits.Cancelled[2], [exit.x, exit.z]],
        well(...exits.Cancelled[2]),
      ]),
      ...iso.groove("security", top, 0.32, [
        [
          [start, scan.well],
          [scan.fork, scan.well],
        ],
        [
          [scan.fork, scan.passed],
          [scan.fork, scan.failed],
        ],
        [
          [scan.fork, scan.passed],
          [end, scan.passed],
        ],
        [
          [scan.fork, scan.failed],
          [end, scan.failed],
        ],
        well(start, scan.well),
      ]),
      ...iso.groove("compliance", top, 0.32, [
        [
          [start, audit],
          [end, audit],
        ],
        well(start, audit),
      ]),
      ...brass(bridge.x, 0, bridge.hx, gate.hz),
      lead(
        settled.scan && tone === "done",
        "done",
        [end, scan.passed],
        [elbow, scan.passed],
        [elbow, scan.well],
        [bridge.detent, scan.well],
      ),
      lead(
        settled.scan && tone === "error",
        "error",
        [end, scan.failed],
        [elbow, scan.failed],
        [elbow, scan.well],
        [bridge.detent, scan.well],
      ),
      lead(settled.audit, "done", [end, audit], [bridge.detent, audit]),
      ...iso.bowl([end, top, scan.passed], dish),
      ...fault([end, top, scan.failed], 0.6),
      ...iso.bowl([end, top, audit], dish),
      iso.inscribe("Security", [-4.15, top, -2.72], 0.58, "iso-engraving iso-flat ps-head"),
      iso.inscribe("ScanPending", [-5.12, top, -0.5], 0.56),
      iso.inscribe("ScanPassed", [-0.4, top, -1.46], 0.56),
      iso.inscribe("ScanFailed", [-0.4, top, 0.14], 0.56),
      iso.inscribe("Compliance", [-4.1, top, 1.38], 0.58, "iso-engraving iso-flat ps-head"),
      iso.inscribe("AuditPending", [-5.12, top, 3.24], 0.56),
      iso.inscribe("AuditSigned", [-0.4, top, 3.02], 0.56),
      detent(scan.well, settled.scan, tone),
      detent(audit, settled.audit, "done"),
      iso.inscribe("done", [5.38, top, 0.6], 0.56, "iso-engraving ps-on-brass"),
      ...[shipped, blocked].flatMap(({ z }) => brass(arrive, z, 0.42, 0.6)),
      ...tile(shipped, "Shipped"),
      ...tile(blocked, "Blocked"),
      rim(shipped, "Shipped"),
      rim(blocked, "Blocked"),
      ...iso.groove("shipped", top, 0.32, [exits.Shipped, well(...exits.Shipped[0], 0.42)]),
      ...iso.groove("blocked", top, 0.32, [
        exits.Blocked,
        well(...exits.Blocked[0], 0.42),
        well(...exits.Blocked[1]),
      ]),
      ...iso.bowl([shipped.x, top, shipped.z], 0.92),
      ...field([-9.5, top, -2.72], {
        name: "reason",
        value: reading.reason,
        last: payloads.Abort.reason,
        hx: 1.78,
        size: 0.44,
      }),
      marble("Security", scans[scanned], scanned, phase === "Gate"),
      marble("Compliance", audits[audited], audited, phase === "Gate"),
      phase !== "Gate" && marble("Release", exits[phase], phase, true),
    )
}

export const ReleaseGatePlate = Component.provide(
  Html.component({
    name: "MotiveReleaseGatePlate",
    props: Schema.Struct({ title: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => ({ run: 0, reading: opening, from: null }),
    update($, message) {
      const { run, reading } = $.model
      if (message === "Reset") return { run: run + 1, reading: opening, from: null }
      if (typeof message === "string") return $.run(Send.make({ run, command: message }))
      // An answer from the run before a Reset has nothing left to say.
      if (message.run !== run || message.reading.seq === reading.seq) return $.model
      return { run, reading: message.reading, from: reading }
    },
    head: () => [HtmlHead.style([plateStyles, ...rolls].join("\n"))],
    view(h, model) {
      const { reading } = model
      const chip = (label: Command | "Reset", accepted: boolean) =>
        h.button
          .key(label)
          .class("ms-chip")
          .attrs({ type: "button", "data-command": label, "aria-disabled": accepted ? undefined : "true" })
          .on("click", () => (accepted ? label : undefined))
          .children(label)
      const active = [reading.scan, reading.audit].filter((state) => state !== null)
      return h.div
        .class("ps-gate")
        .attrs({ "data-explorable": "release-gate", role: "group", "aria-label": h.props.title })
        .children(
          drawing(h, model),
          h.div.class("ps-chips").children(
            Command.literals.map((command) => chip(command, reading.accepts.includes(command))),
            reading.phase !== "Gate" && chip("Reset", true),
          ),
          h.p
            .class("ps-readout")
            .attr("role", "status")
            .children(
              h.span.children(
                `#${reading.seq} · ${reading.phase}${active.length ? ` [${active.join(", ")}]` : ""}`,
              ),
              h.span.children(h.span("join "), join(reading)),
            ),
        )
    },
  }),
  desk,
  { local: true },
)
