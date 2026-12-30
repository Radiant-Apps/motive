import { Cause, Result } from "effect"
import { demonstration } from "../authoring.js"
import { readout } from "../runtime.js"
import { lab, control } from "./lab.js"
import * as activity01 from "./charts/activity01.js"
import * as activity02 from "./charts/activity02.js"

function activity(m: typeof activity01 | typeof activity02) {
  return demonstration(
    m.InvoiceChart,
    lab(m.InvoiceChart, (run) => {
      const original = run.frame.activities[0]!
      let failure = "—"
      return () => {
        const member = run.frame.activities[0]
        return {
          rows: [
            readout("Render", member?.status ?? "Retired"),
            readout("Reference", member?.ref ?? "—"),
            readout("Occurrence", member ? (member.ref === original.ref ? "Original" : "Fresh") : "Absent"),
            readout("Producer", failure),
          ],
          controls: [
            control(
              "die",
              "Fail inside Render",
              !!member,
              () => run.accept(run.sim.reject(m.Render, Cause.die("No font")), "Render.Defect"),
              "reject",
            ),
            control("refresh", "Refresh invoice", run.state === "Rendering", () =>
              run.accept(run.sim.send(m.Refresh.make({}))),
            ),
            control("restart", "Reenter Rendering", run.state === "Rendering", () =>
              run.accept(run.sim.send(m.Restart.make({}))),
            ),
            ...("Recalculate" in m
              ? [
                  control(
                    "throw",
                    "Throw in producer",
                    !!member,
                    () => {
                      const result = run.sim.send(m.Recalculate.make({ divisor: 0 }))
                      if (Result.isFailure(result)) failure = result.failure._tag
                      else run.accept(result)
                    },
                    "reject",
                  ),
                ]
              : []),
          ],
        }
      }
    }),
  )
}

export const supervision = {
  activity01: activity(activity01),
  activity02: activity(activity02),
}
