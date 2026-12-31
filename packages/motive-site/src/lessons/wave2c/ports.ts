import { Effect, Schema } from "effect"
import { demonstration } from "../authoring.js"
import { readout } from "../runtime.js"
import { lab, control } from "./lab.js"
import * as ports01 from "./charts/ports01.js"
import * as ports02 from "./charts/ports02.js"
import * as ports03 from "./charts/ports03.js"

function authorize(m: typeof ports02 | typeof ports03) {
  return demonstration(
    m.OrderChart,
    lab(m.OrderChart, (run) => {
      const receipts: string[] = []
      const record = (receipt: string) => receipts.push(receipt)
      const binding =
        "fixedGateway" in m ? m.fixedGateway(record) : m.Gateway.toLayer(m.handlers("demo", record))
      let perOrder = false
      const execute = (useId: boolean) => {
        perOrder = useId
        const layer = perOrder && "perOrderGateway" in m ? m.perOrderGateway(record) : binding
        run.execute(run.frame.activities[0]!, m.OrderChart.registration().pipe(Effect.provide(layer)))
      }
      return () => {
        const member = run.frame.activities[0]
        const site = member ? run.frame.program.mounts[member.mount]!.name : "None"
        return {
          rows: [
            readout("Next occurrence", site),
            readout("Jobs remaining", run.frame.activities.length),
            readout("Gateway.audit", receipts.join(" → ") || "—"),
          ],
          controls: [
            control("authorize", "Authorize " + site, !!member, () => execute(perOrder), "resolve"),
            ...("perOrderGateway" in m
              ? [
                  control(
                    "perOrder",
                    "Use order ID for " + site,
                    run.frame.activities.length === 2,
                    () => execute(true),
                    "resolve",
                  ),
                ]
              : []),
          ],
        }
      }
    }),
  )
}
export const ports = {
  ports01: demonstration(
    ports01.OrderChart,
    lab(ports01.OrderChart, (run) => () => {
      const fact = run.plan.find((item) => item._tag === "Emit")
      return {
        rows: [
          readout("Job", ports01.Gateway.authorize.tag),
          readout("Fact", fact?.address ?? "—"),
          readout(
            "Receipt",
            fact ? Schema.decodeUnknownSync(ports01.Gateway.audit)(fact.event).receipt : "—",
          ),
        ],
        controls: [
          control(
            "authorize",
            "Authorize order",
            run.frame.activities.length > 0,
            () => run.accept(run.sim.resolve(ports01.Gateway.authorize, "order-42"), "authorize.Done"),
            "resolve",
          ),
        ],
      }
    }),
  ),
  ports02: authorize(ports02),
  ports03: authorize(ports03),
}
