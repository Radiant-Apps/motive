import { Cause, Option, Schema } from "effect"
import { demonstration } from "../authoring.js"
import { readout } from "../runtime.js"
import { lab, Run, childRows, control, type Chart } from "./lab.js"
import * as done01 from "./charts/done01.js"
import * as done02 from "./charts/done02.js"
import * as error01 from "./charts/error01.js"
import * as error02 from "./charts/error02.js"

function pair(chart: Chart, worker: Chart, setup: Parameters<typeof lab>[1]) {
  return { ...demonstration(chart, lab(chart, setup)), relatedCharts: [worker] }
}
function publication(m: typeof done01 | typeof done02) {
  return pair(m.PublicationChart, m.RenderJobChart, (parent) => {
    const child = new Run(m.RenderJobChart, parent)
    const output = { artifact: "guide.pdf", pages: 12 }
    return () => {
      const published = "Published" in m ? Option.getOrUndefined(parent.frame.at(m.Published)) : undefined
      const pending = child.frame._tag === "Done" && parent.frame.children[0]?.status === "Running"
      return {
        relatedActivePaths: { 0: parent.childPaths(child) },
        rows: [
          ...childRows(parent, child),
          readout("Delivery", pending ? "Held" : child.frame._tag === "Done" ? "Committed" : "Waiting"),
          readout(
            "Child result",
            child.frame._tag === "Done"
              ? Schema.decodeSync(m.RenderResult)(child.frame.value).artifact
              : "—",
          ),
          readout(
            "Published",
            published ? published.artifact + " · " + published.pages + " pages" : "Absent",
          ),
        ],
        controls: [
          control(
            "render",
            "Finish rendering",
            child.frame._tag === "Running",
            () => child.accept(child.sim.resolve(m.RenderEdition, output)),
            "resolve",
          ),
          control(
            "deliver",
            "Deliver Renderer.Done",
            pending,
            () => parent.deliver(child, "Renderer.Done"),
            "resolve",
          ),
        ],
      }
    }
  })
}

function missing(m: typeof error01 | typeof error02) {
  return pair(m.PublicationChart, m.RenderJobChart, (parent) => {
    const child = new Run(m.RenderJobChart, parent)
    const cause = Cause.fromReasons(
      ["cover.svg", "map.png"].map((file) => Cause.makeFailReason(m.MissingAsset.make({ file }))),
    )
    const fail = () => child.accept(child.sim.reject(m.RenderEdition, cause))
    return () => {
      const saved =
        "NeedsRevision" in m ? Option.getOrUndefined(parent.frame.at(m.NeedsRevision)) : undefined
      const running = child.frame._tag === "Running"
      return {
        relatedActivePaths: { 0: parent.childPaths(child) },
        rows: [
          ...childRows(parent, child),
          readout("Activity reasons", running ? "—" : cause.reasons.length),
          readout("Boundary reasons", child.frame.cause?.reasons.length ?? "—"),
          readout("Saved error", saved?.error.file ?? "—"),
          readout("Saved reasons", saved?.cause.reasons.length ?? "—"),
        ],
        controls: [
          control("translate", "Translate missing assets", running, fail, "reject"),
          ...("Forward" in m
            ? [
                control(
                  "escalate",
                  "Escalate both failures",
                  running,
                  () => {
                    child.accept(child.sim.send(m.Forward.make({})))
                    fail()
                  },
                  "reject",
                ),
              ]
            : []),
          control(
            "deliver",
            "Deliver Renderer.Error",
            !running && parent.frame.children[0]?.status === "Running",
            () => parent.deliver(child, "Renderer.Error"),
            "reject",
          ),
        ],
      }
    }
  })
}

export const children = {
  done01: publication(done01),
  done02: publication(done02),
  error01: missing(error01),
  error02: missing(error02),
}
