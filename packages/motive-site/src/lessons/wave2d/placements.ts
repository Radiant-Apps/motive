import { Option } from "effect"
import { readout } from "../runtime.js"
import { control, lab, law, Run } from "./lab.js"
import { enact } from "./recursion.js"
import * as inline from "./charts/playback01.js"
import * as placed from "./charts/playback02.js"
import * as extended from "./charts/playback03.js"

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
export const placements = { playback01, playback02, playback03 }
