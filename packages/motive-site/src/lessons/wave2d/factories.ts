import { Migration } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { readout } from "../runtime.js"
import { control, lab, law, Run, type Chart } from "./lab.js"
import * as canonical from "./charts/identity01.js"
import * as repeat from "./charts/identity02.js"
import * as release from "./charts/identity03.js"
import * as collision from "./charts/identity04.js"

function paths(chart: Chart) {
  return [...chart.paths.values()].filter(Boolean).join(" · ")
}
const identity01 = lab(canonical.chart, () => {
  const run = new Run(canonical.chart)
  let selected: string | undefined
  return () => ({
    run,
    controls: [
      control("inspect", "Decode standard", !selected, () => {
        selected = Migration.canonical(compile(canonical.assemble("standard")).manifest)
      }),
    ],
    rows: [
      readout("Format", canonical.manifest.formatVersion),
      readout("States", paths(run.chart)),
      readout("Canonical", selected ?? "Hidden"),
    ],
  })
})
const identity02 = lab(repeat.chart, () => {
  const run = new Run(repeat.chart)
  let fresh: Chart | undefined
  return () => ({
    run,
    controls: [
      control("rebuild", "Build fresh classes", true, () => {
        fresh = repeat.assemble("standard")
      }),
    ],
    rows: [
      readout("Same root", fresh ? String(fresh.root === repeat.chart.root) : "Pending"),
      readout(
        "Same representation",
        fresh ? String(Migration.canonical(compile(fresh).manifest) === repeat.representation) : "Pending",
      ),
    ],
  })
})
const identity03 = lab(release.chart, () => {
  let run = new Run(release.chart)
  let changed = false
  return () => {
    const current = changed ? release.next : release.manifest
    const added = current.states.filter((s) => !release.manifest.states.some((p) => p.id === s.id))
    return {
      run,
      controls: [
        control("switch", "Switch to escalated", !changed, () => {
          run = new Run(release.successor)
          changed = true
        }),
      ],
      rows: [
        readout("Added path", added.map((s) => s.path).join(", ") || "None"),
        readout(
          "Added event",
          current.accepts.filter((e) => !release.manifest.accepts.includes(e)).join(", ") || "None",
        ),
        readout("Release", current.lineage?.release ?? "Unversioned"),
        readout("Lineage", JSON.stringify(current.lineage)),
      ],
    }
  }
})
const identity04 = lab(collision.chart, () => {
  let run = new Run(collision.chart)
  let choice = "reuse",
    issue = "Accepted",
    repair = "None"
  const remedies = {
    sibling: "Give the second region a distinct tag",
    mount: "Place Secondary under Right",
    event: "Share the Approve schema",
    activity: "Share RecordVote",
    shadow: "Use Reset on the host",
  }
  type Fault = keyof typeof remedies
  let fault: Fault | undefined
  function probe(id: Fault) {
    choice = id
    fault = id
    repair = "Pending"
    issue = law(() => (id === "sibling" || id === "mount" ? collision.hierarchy(id) : collision.pair(id)))
  }
  return () => ({
    run,
    controls: [
      ...(["reuse", "fresh"] as const).map((id) =>
        control(id, id === "reuse" ? "Reuse Approval" : "Mint two definitions", choice !== id, () => {
          run = new Run(collision.pair(id))
          choice = id
          issue = "Accepted"
          repair = "None"
          fault = undefined
        }),
      ),
      ...(["sibling", "mount", "event", "activity", "shadow"] as const).map((id, i) =>
        control(
          id,
          ["Duplicate sibling", "Reuse a state", "Split Approve", "Duplicate Activity", "Shadow Approve"][
            i
          ]!,
          true,
          () => probe(id),
        ),
      ),
      control("repair", fault ? remedies[fault] : "Repair", !!fault, () => {
        repair = law(() =>
          fault === "sibling" || fault === "mount" ? collision.hierarchy("fixed") : collision.pair("fresh"),
        )
        fault = undefined
      }),
    ],
    rows: [
      readout("Construction", choice),
      readout("Probe", issue),
      readout("Repair", repair),
      readout("Last valid pair", paths(run.chart)),
    ],
  })
})
export const factories = {
  identity01,
  identity02,
  identity03,
  identity04,
}
