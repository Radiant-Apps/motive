import { Statechart } from "@radiantops/motive"
import { ByList, Request, Cancel } from "@radiantops/motive-proof-cases/Boundaries"
Statechart.make(ByList, { accepts: [Request, Request, Cancel] })
