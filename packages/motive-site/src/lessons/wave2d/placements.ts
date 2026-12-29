import { Namespace, Simulator } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Effect, Option, Result } from "effect"
import { readout } from "../runtime.js"
import { control, lab, law, Run, type Chart } from "./lab.js"
import { enact } from "./recursion.js"
import * as inline from "./charts/playback01.js"
import * as placed from "./charts/playback02.js"
import * as extended from "./charts/playback03.js"
import * as single from "./charts/indicator01.js"
import * as both from "./charts/indicator02.js"
import * as precise from "./charts/indicator03.js"

const playback01 = lab(inline.chart, () => {
  const run = new Run(inline.chart)
  return () => ({
    run,
    controls: [
      control("toggle", "Toggle", true, () =>
        run.step({ _tag: "Event", event: inline.Toggle.make({}) }, "Toggle"),
      ),
    ],
    rows: [
      readout("Active path", run.snapshot.configuration.at(-1)!),
      readout("Sequence", run.snapshot.seq),
    ],
  })
})
const playback02 = lab(
  placed.chart,
  () => {
    const run = new Run(placed.chart)
    const remote = new Run(placed.remote)
    const child = enact(remote.snapshot, placed.transport)
    let mail: unknown
    return () => ({
      run,
      controls: [
        control("toggle", "Toggle both hosts", !mail, () => {
          const packet = { _tag: "Event", event: placed.Toggle.make({}) } as const
          run.step(packet, "Toggle")
          const command = remote.step(packet, "Toggle").plan.find((i) => i._tag === "Send")!
          mail = command.event
        }),
        control("deliver", "Deliver child mail", !!mail, () => {
          child.step({ _tag: "Event", event: mail }, "Toggle")
          mail = undefined
        }),
      ],
      rows: [
        readout("One instance", run.snapshot.configuration.at(-1) + " · #" + run.snapshot.seq),
        readout(
          "Two instances",
          "RemoteApp #" +
            remote.snapshot.seq +
            " → " +
            child.snapshot.configuration.at(-1) +
            " #" +
            child.snapshot.seq,
        ),
        readout("Mailbox", mail ? "Toggle queued" : "Empty"),
        readout("chart.paths", [...placed.chart.paths.values()].filter(Boolean).join(", ")),
        readout("Separate child", child.snapshot.instanceId),
      ],
    })
  },
  [placed.transport],
)
const playback03 = lab(extended.chart, () => {
  const run = new Run(extended.chart)
  let collision = "Unchecked"
  return () => ({
    run,
    controls: [
      control("toggle", "Toggle", true, () =>
        run.step({ _tag: "Event", event: extended.Toggle.make({}) }, "Toggle"),
      ),
      control("reset", "Reset player", Option.isSome(run.snapshot.at(extended.Player.Playing)), () =>
        run.step({ _tag: "Event", event: extended.Reset.make({}) }, "Reset"),
      ),
      control("shadow", "Duplicate Toggle", true, () => {
        collision = law(extended.duplicateToggle)
      }),
    ],
    rows: [readout("Host rule", collision), readout("Last command", run.trace.at(-1)!.op)],
  })
})
const indicator01 = lab(single.chart, () => {
  let run = Effect.runSync(single.simulation)
  return () => ({
    run,
    controls: [
      control("ping", "Left.Ping", true, () => {
        run = Result.getOrThrow(run.send(Namespace.prepare(single.Left.events.Ping, single.Ping.make({}))))
      }),
      control("tick", "Advance 5 s", !!run.snapshot.timers.length, () => {
        run = Result.getOrThrow(run.advance("5 seconds"))
      }),
    ],
    rows: [
      readout("Pings", Option.getOrThrow(run.snapshot.at(single.Left)).count),
      readout("Armed", run.snapshot.timers.length),
    ],
  })
})
function dashboard(module: typeof both | typeof precise) {
  return lab(module.chart, () => {
    const chart: Chart = module.chart
    let run = Effect.runSync(Simulator.make(chart, { timers: { Pulse: 5000 } }))
    const { Left, Right, Global, Ping, Pulse } = module
    const left = Left.Waiting.timers.Pulse
    const right = Right.Waiting.timers.Pulse
    const mount = compile(module.chart).locate(left)
    const original = run.snapshot.timers.find((m) => m.mount === mount)!.ref
    let outcome = "Pending"
    function apply(result: ReturnType<typeof run.fireTimer>) {
      if (Result.isFailure(result)) {
        outcome = result.failure._tag
        return
      }
      run = result.success
      const entry = run.trace.at(-1)!
      outcome = entry.reason ? entry.outcome + " · " + entry.reason : entry.outcome
    }
    return () => ({
      run,
      controls: [
        control("left", "Left.Ping", true, () =>
          apply(run.send(Namespace.prepare(Left.events.Ping, Ping.make({})))),
        ),
        control("right", "Right.Ping", true, () =>
          apply(run.send(Namespace.prepare(Right.events.Ping, Ping.make({})))),
        ),
        control("global", "Global.Ping", true, () =>
          apply(run.send(Namespace.prepare(Global.Ping, Ping.make({})))),
        ),
        control("tick", "Advance 5 s", !!run.snapshot.timers.length, () => apply(run.advance("5 seconds"))),
        ...(module === precise
          ? [
              control("bare", "Bare Pulse", true, () => apply(run.fireTimer(Pulse))),
              control("fireLeft", "Fire Left", true, () => apply(run.fireTimer(left))),
              control("fireRight", "Fire Right", true, () => apply(run.fireTimer(right))),
              control("old", "Original left ref", true, () =>
                apply(run.fireTimer(left, { ref: original })),
              ),
            ]
          : []),
      ],
      rows: [
        readout("Last delivery", outcome),
        readout("Left", Option.getOrThrow(run.snapshot.at(Left)).count),
        readout("Right", Option.getOrThrow(run.snapshot.at(Right)).count),
        readout("Armed", run.snapshot.timers.length),
        readout("Accepted addresses", compile(module.chart).manifest.accepts.join(", ")),
        readout("Left ref", run.snapshot.timers.find((m) => m.mount === mount)?.ref ?? "Inactive"),
        readout("Original ref", original),
      ],
    })
  })
}
export const placements = {
  playback01,
  playback02,
  playback03,
  indicator01,
  indicator02: dashboard(both),
  indicator03: dashboard(precise),
}
