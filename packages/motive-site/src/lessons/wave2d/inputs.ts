import { ResourceProtocol } from "@radiantops/motive/driver"
import { Selection } from "@radiantops/motive"
import { Effect, Exit, Option } from "effect"
import { readout } from "../runtime.js"
import { control, lab, request, Run } from "./lab.js"
import { serialize } from "./serialize.js"
export { serialize } from "./serialize.js"
import * as unsafe from "./charts/private01.js"
import * as mount from "./charts/private02.js"
import * as words from "./charts/private03.js"

function matches(text: string) {
  return text.split(words.sentinel).length - 1
}
const private01 = lab(unsafe.chart, () => {
  let leak = false
  let run = new Run(unsafe.chart, false)
  return () => ({
    run,
    controls: [
      control("field", "Save text as state", !leak, () => {
        leak = true
        run = new Run(unsafe.chart, true)
      }),
      control("key", "Use only the key", leak, () => {
        leak = false
        run = new Run(unsafe.chart, false)
      }),
    ],
    rows: [
      readout("Durable input", JSON.stringify(run.member.input)),
      readout("State fields", JSON.stringify(run.snapshot.states)),
      readout("Snapshot matches", matches(serialize(run.snapshot))),
    ],
  })
})
const private02 = lab(mount.chart, () => {
  let run: Run | undefined
  return () => ({
    ...(run && { run }),
    controls: [
      control("mount", "Mount DraftFiles", !run, () => {
        run = new Run(mount.chart)
      }),
    ],
    rows: [
      readout("chart.resourceRequirements", (run ? mount.chart : mount.open).resourceRequirements.length),
      readout("Claim", run ? request(run.snapshot).key : "No provider"),
    ],
  })
})
const private03 = lab(words.chart, () => {
  const run = new Run(words.chart)
  const initial = run.snapshot
  const grant = request(initial)
  let seen = ""
  let result: ReturnType<Run["finish"]> | undefined
  function count() {
    const document = Effect.runSync(words.hooks.acquire({ ...grant }))
    seen = document.text
    const exit = Exit.succeed(words.count(document))
    Effect.runSync(words.hooks.release({ ...grant, value: document, exit }))
    result = run.finish(exit)
    const index = result.plan.findIndex((item) => item._tag === "Release")
    const release = result.plan[index]
    if (release?._tag !== "Release") throw new Error("Missing draft release")
    Effect.runSync(
      words.hooks.releaseGrant({
        ...grant,
        disposition: release.disposition,
        commit: ResourceProtocol.commit(result.snapshot, result.snapshot.seq, index),
      }),
    )
  }
  return () => {
    const projection = Selection.option(words.projection, run.snapshot)
    const scans = [
      serialize(initial) + serialize(run.snapshot),
      JSON.stringify(initial.activities[0]!.claims),
      JSON.stringify(result?.snapshot.states),
      JSON.stringify(projection),
    ]
    const labels = ["Snapshots", "Claims", "Outcome", "Projection"]
    return {
      run,
      controls: [control("count", "Count and scan", !result, count, "resolve")],
      rows: [
        readout("Handler input", seen || "Waiting"),
        readout("Word count", Option.getOrThrow(projection).words ?? "Pending"),
        ...labels.map((name, i) => readout(name, result ? matches(scans[i]!) : "Not scanned")),
        readout("Durable matches", result ? matches(scans.join("")) : "Not scanned"),
      ],
    }
  }
})
export const inputs = { private01, private02, private03 }
