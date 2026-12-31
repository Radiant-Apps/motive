import { Simulator, Statechart, StatechartEngine } from "@radiantops/motive"
import { Deferred, Effect, Layer, Option, Queue, Result, Schema, Stream } from "effect"
import { Command as Job, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import { camera, isometric, type Flat, type Footprint } from "../../components/isometric.js"
import { CodeScanChart, FileChecked, RateLimited, RunScan } from "./code-scan.js"
import { parts } from "./kit.js"
import { Command, input, type Leaf, opening, read, Reading } from "./reading.js"
import { plateStyles } from "./styles.js"

const Life = Schema.Int
const StaleReason = Schema.Literals(["NotArmed", "Superseded"])
class Send extends Job.Service<Send>()("@radiantops/motive-site/CodeScanPlateSend", {
  args: { life: Life, command: Command, retired: Schema.NullOr(Schema.String) },
  mode: "queue",
  success: Schema.Struct({ life: Life, reading: Reading, stale: Schema.NullOr(StaleReason) }),
}) {}

type Step = "FileChecked" | "Done" | "Error"

/** Every life is a new CodeScan on the page's own memory engine. The first command it gets starts it. */
const desk = Layer.unwrap(
  Effect.sync(() => {
    // Each run opens its own inbox and leaves it here under its own identity.
    const inboxes = new Map<string, Deferred.Deferred<Queue.Queue<Step>>>()
    const inboxOf = (ref: string) => {
      const inbox = inboxes.get(ref) ?? Deferred.makeUnsafe<Queue.Queue<Step>>()
      inboxes.set(ref, inbox)
      return inbox
    }
    const handler = RunScan.of(({ send, subject }) =>
      Effect.gen(function* () {
        // The page waits for each step to commit before it offers another.
        const inbox = yield* Queue.bounded<Step>(1)
        yield* Deferred.succeed(inboxOf(subject.ref), inbox)
        for (let checked = 1; ; checked++) {
          const step = yield* Queue.take(inbox)
          if (step === "Done") return { findings: 0 }
          if (step === "Error") return yield* Effect.fail(RateLimited.make({ reason: "429 quota" }))
          yield* send(FileChecked, { checked })
        }
      }).pipe(Effect.ensuring(Effect.sync(() => inboxes.delete(subject.ref)))),
    )
    const commands = Layer.unwrap(
      Effect.gen(function* () {
        const connect = yield* CodeScanChart.client
        return Send.toLayer(({ life, command, retired }) =>
          Effect.gen(function* () {
            const scan = connect(Statechart.id("scan-" + life))
            yield* scan.start(input)
            const before = yield* scan.snapshot
            const { ref } = read(before)
            const answer = (snapshot: typeof before, stale: typeof StaleReason.Type | null = null) => ({
              life,
              reading: read(snapshot),
              stale,
            })
            switch (command) {
              // A second click can find that the first one has already moved on. It changes nothing.
              case "Start":
                yield* Effect.ignore(scan.send.Start({ sha: "a1b2c3" }))
                return answer(yield* scan.snapshot)
              case "Cancel":
                yield* Effect.ignore(scan.send.Cancel())
                return answer(yield* scan.snapshot)
              case "Late Done": {
                if (retired === null) return answer(before)
                const sim = yield* Simulator.fromSnapshot(CodeScanChart, before)
                const late = Result.getOrThrow(sim.resolve(RunScan, { findings: 0 }, { ref: retired }))
                const row = late.trace.at(-1)
                return answer(before, row?.outcome === "Stale" ? (row.reason ?? null) : null)
              }
              default: {
                if (ref === null) return answer(before)
                yield* Queue.offer(yield* Deferred.await(inboxOf(ref)), command)
                const next = yield* scan.changes.pipe(
                  Stream.filter(({ seq }) => seq > before.seq),
                  Stream.runHead,
                )
                return answer(Option.getOrElse(next, () => before))
              }
            }
          }).pipe(Effect.orDie),
        )
      }),
    )
    return commands.pipe(
      Layer.provide(
        CodeScanChart.toLayer({ activities: { RunScan: handler } }).pipe(
          Layer.provideMerge(StatechartEngine.layerMemory),
        ),
      ),
    )
  }),
).pipe(Layer.orDie)

const slab = 0.8
const tall = 0.8
const top = slab + tall
/** Failed sits on the rail at the back. The lane in front runs from Queued through to Reviewed. */
const rail = -2.1
const lane = 1.45
const ball = 0.4
const sheet = { scale: 36, x: 386, y: 262 }

type Tile = Required<Footprint>
const base: Tile = { x: 0.175, z: 0, hx: 11.575, hz: 3.45, r: 0.42 }
const failed: Tile = { x: -8.55, z: rail, hx: 2.6, hz: 1.06, r: 0.34 }
const queued: Tile = { x: -7.29, z: lane, hx: 1.46, hz: 1.06, r: 0.34 }
const scanning: Tile = { x: 0.55, z: -0.05, hx: 6, hz: 2.8, r: 0.36 }
const reviewed: Tile = { x: 9.25, z: -0.05, hx: 1.95, hz: 2.8, r: 0.34 }
const wells: Readonly<Record<Leaf, Flat>> = {
  Queued: [-7.15, lane],
  Failed: [-6.9, rail],
  Scanning: [-3.85, lane],
  Reviewed: [reviewed.x, lane],
}
const pod: Tile = { x: 3.55, z: -1.05, hx: 2.35, hz: 1.3, r: 0.3 }
/** Whatever RunScan reports leaves its housing here, and comes back into Scanning at the shutter. */
const port: Flat = [-2.5, 0.52]
const outlet = 1.95

/** The marble gathers speed out of one well and settles into the next, so it never slows in a corner. */
const place = camera(sheet)
const rolls = (
  [
    ["Queued", "Scanning"],
    ["Scanning", "Queued"],
    ["Scanning", "Failed"],
    ["Failed", "Scanning"],
    ["Scanning", "Reviewed"],
  ] as const
).map(([from, to]) => {
  const [a, b] = [wells[from], wells[to]]
  // Failed is on the rail, so its corner is where the stem behind Scanning's well meets it.
  const corner: readonly Flat[] = from === "Failed" || to === "Failed" ? [[wells.Scanning[0], rail]] : []
  const stops = [a, ...corner, b]
  const legs = stops.slice(1).map(([x, z], i) => Math.hypot(x - stops[i]![0], z - stops[i]![1]))
  const length = legs.reduce((sum, leg) => sum + leg, 0)
  let run = 0
  const frames = stops.map(([x, z], i) => {
    const [px, py] = place([x, top + ball * 0.5, z])
    const share = Math.round((run / length) * 1000) / 10
    run += legs[i] ?? 0
    const ease =
      corner.length === 0
        ? "cubic-bezier(.5, 0, .25, 1)"
        : i === 0
          ? "cubic-bezier(.333, 0, .667, .333)"
          : "cubic-bezier(.333, .667, .667, 1)"
    return `${share}% { transform: translate(${px.toFixed(1)}px, ${py.toFixed(1)}px); animation-timing-function: ${ease}; }`
  })
  const name = "sc-roll-" + from + "-" + to
  return `@keyframes ${name} { ${frames.join(" ")} }
@scope ([data-explorable="code-scan-plate"]) {
  .iso-ball[data-roll="${from}-${to}"] { animation: ${name} ${Math.round(320 + length * 62)}ms backwards; }
}`
})

const Model = Schema.Struct({
  life: Life,
  reading: Reading,
  /** The Snapshot before this one, for the marble and the blocks that are on their way out. */
  from: Schema.NullOr(Reading),
  /** How many runs this CodeScan has armed. */
  runs: Schema.Int,
  /** The last run that Cancel interrupted. */
  retired: Schema.NullOr(Schema.Struct({ ref: Schema.String, run: Schema.Int })),
  /** Why the last command was refused, if it was, and how many have been. */
  stale: Schema.NullOr(StaleReason),
  refusals: Schema.Int,
})
type Model = typeof Model.Type
const Message = Schema.Union([Command, Schema.Literal("Reset"), Send.success])
type Message = typeof Message.Type
const fresh = (life: number): Model => ({
  life,
  reading: opening,
  from: null,
  runs: 0,
  retired: null,
  stale: null,
  refusals: 0,
})
const accepted = ({ reading, retired }: Model, command: Command) =>
  command === "Late Done"
    ? retired !== null && reading.leaf !== "Reviewed"
    : reading.accepts.includes(command)

function drawing(h: SiteView<Message>, { reading, from, retired, stale, refusals }: Model) {
  const id = h.id("iso")
  const iso = isometric(h, { ...sheet, id })
  const { defs, field, pod: housing } = parts(h, iso, id)
  const { leaf } = reading
  const armed = reading.ref !== null
  const tile = (at: Tile, name: Leaf, inset = 0.38) => [
    ...iso.shadow({ ...at, hx: at.hx + 0.1, hz: at.hz + 0.1 }, slab),
    ...iso.solid({ ...at, y: slab, h: tall }),
    iso.engrave(name, [at.x - at.hx + inset, slab + 0.18, at.z + at.hz], 0.66),
  ]
  const bridge = (left: Tile, right: Tile, z: number) => {
    const x = (left.x + left.hx + right.x - right.hx) / 2
    return {
      block: iso.solid({ x, z, hx: 0.5, hz: 0.6, y: slab, h: tall, r: 0.02, material: "brass" }),
      key: iso.dovetail([x, top, z]),
    }
  }
  const bridges = {
    failed: bridge(failed, scanning, rail),
    queued: bridge(queued, scanning, lane),
    reviewed: bridge(scanning, reviewed, lane),
  }
  const [wx, wz] = wells.Scanning
  const well = (name: Leaf): readonly [Flat, Flat, number] => [wells[name], wells[name], 0.58]
  const conduit = (name: string) =>
    iso.rule(
      name,
      [outlet, top, pod.z + pod.hz],
      [outlet, top, port[1]],
      [port[0], top, port[1]],
      [wx + 0.42, top, wz - 0.4],
    )
  // Each report plays once, and a turn that alternates lets the next one play it again.
  const tick =
    leaf === "Scanning" && from?.leaf === "Scanning" ? String((reading.checked ?? 0) % 2) : undefined
  return h.svg
    .class("iso")
    .attrs({ viewBox: "0 0 782 486", "aria-hidden": "true", "data-leaf": leaf })
    .children(
      iso.defs,
      defs,
      ...iso.shadow(base),
      ...iso.solid({ ...base, h: slab }),
      ...[-3, 3].flatMap((z) => iso.screw([base.x + base.hx - 0.3, slab, z])),
      iso.engrave("CodeScan", [base.x - base.hx + 0.45, 0.17, base.hz], 0.66),
      ...tile(failed, "Failed"),
      ...field([-10.2, slab, lane + 0.3], { name: "prId", value: reading.prId, hx: 1.02, size: 0.48 }),
      ...tile(queued, "Queued", 0.26),
      ...bridges.failed.block,
      ...bridges.queued.block,
      ...tile(scanning, "Scanning"),
      ...bridges.reviewed.block,
      ...tile(reviewed, "Reviewed"),
      iso
        .score({ ...scanning, hx: scanning.hx - 0.2, hz: scanning.hz - 0.2, r: 0.24 }, top, "sc-score")
        .attr("data-on", leaf === "Scanning" ? "" : undefined),
      ...Object.values(bridges).map(({ key }) => key),
      ...iso.groove("track", top, 0.38, [
        [wells.Failed, [wx, rail]],
        [[wx, rail], wells.Scanning],
        [wells.Queued, wells.Reviewed],
        well("Failed"),
        well("Queued"),
        well("Scanning"),
      ]),
      ...iso.bowl([wells.Reviewed[0], top, lane], 0.95),
      ...field([-9.42, top, rail], {
        name: "reason",
        value: reading.reason,
        last: from?.reason,
        hx: 1.55,
        size: 0.4,
      }),
      ...field([-1.3, top, -1.05], {
        name: "checked",
        value: reading.checked,
        last: from?.checked,
        hx: 1.24,
      }),
      h.g
        .class("sc-pod")
        .attrs({
          "data-armed": armed ? "" : undefined,
          "data-retired": retired && !armed ? "" : undefined,
          "data-stale": stale ? String(refusals % 2) : undefined,
          "data-tick": tick,
        })
        .children(
          conduit("sc-conduit-bed"),
          conduit("sc-conduit"),
          conduit("sc-pulse").attr("pathLength", "100"),
          ...housing(pod, top, 0.86, "RunScan"),
          iso.ring([port[0], top, port[1]], 0.27, "sc-port"),
          iso.ring([port[0], top, port[1]], 0.27, "sc-shutter"),
          iso.rule("sc-shutter sc-bar", [port[0], top, port[1] - 0.2], [port[0], top, port[1] + 0.2]),
          iso.ring([port[0], top, port[1]], 0.4, "sc-refusal"),
        ),
      ...field([9.25, top, -1.55], {
        name: "findings",
        value: reading.findings,
        last: from?.findings,
        hx: 1.4,
      }),
      iso
        .ball([wells[leaf][0], top, wells[leaf][1]], ball)
        .attr("data-roll", from ? from.leaf + "-" + leaf : undefined),
    )
}

/** What has become of RunScan: the name it goes by, and what is to be said of it. */
function status({ reading, runs, retired, stale }: Model): readonly [name: string, state: string] {
  if (stale) return ["Late Done", `refused · Stale (${stale})`]
  if (reading.leaf === "Scanning") return ["RunScan", `armed (run #${runs} · checked ${reading.checked})`]
  if (reading.leaf === "Failed") return ["RunScan", `Error · "${reading.reason}"`]
  if (reading.leaf === "Reviewed") return ["RunScan", `Done · findings ${reading.findings}`]
  return ["RunScan", retired ? `interrupted (run #${retired.run} retired)` : "idle"]
}

export const CodeScanPlate = Component.provide(
  Html.component({
    name: "MotiveCodeScanPlate",
    props: Schema.Struct({ title: Schema.String }),
    model: Model,
    message: Message,
    restore: false,
  }).make({
    init: () => fresh(0),
    update($, message) {
      const { life, reading, runs, retired, refusals } = $.model
      if (message === "Reset") return fresh(life + 1)
      if (typeof message === "string")
        return $.run(Send.make({ life, command: message, retired: retired?.ref ?? null }))
      // An answer from the CodeScan before a Reset has nothing left to say.
      if (message.life !== life) return $.model
      const { stale, reading: next } = message
      if (stale) return { ...$.model, stale, refusals: refusals + 1 }
      if (next.seq === reading.seq) return $.model
      return {
        ...$.model,
        reading: next,
        from: reading,
        runs: next.ref !== null && next.ref !== reading.ref ? runs + 1 : runs,
        retired: next.leaf === "Queued" && reading.ref !== null ? { ref: reading.ref, run: runs } : retired,
        stale: null,
      }
    },
    head: () => [HtmlHead.style([plateStyles, ...rolls].join("\n"))],
    view(h, model) {
      const { reading } = model
      const [name, state] = status(model)
      const chip = (label: Command | "Reset", enabled: boolean) =>
        h.button
          .key(label)
          .class("ms-chip")
          .attrs({ type: "button", "data-command": label, "aria-disabled": enabled ? undefined : "true" })
          .on("click", () => (enabled ? label : undefined))
          .children(label)
      return h.div
        .class("sc-plate")
        .attrs({ "data-explorable": "code-scan-plate", role: "group", "aria-label": h.props.title })
        .children(
          drawing(h, model),
          h.div.class("sc-chips").children(
            Command.literals.map((command) => chip(command, accepted(model, command))),
            reading.leaf === "Reviewed" && chip("Reset", true),
          ),
          h.p
            .class("sc-readout")
            .attr("role", "status")
            .children(
              h.span.children("#" + reading.seq + " · " + reading.path),
              h.span.children(h.span(name + " "), state),
            ),
        )
    },
  }),
  desk,
  { local: true },
)
