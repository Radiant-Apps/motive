import { Statechart } from "@radiantops/motive"
import { Execute, boundary } from "@radiantops/motive-proof-cases/PlannerExecutor"
const missing = Statechart.contract({ name: "Executor", ...boundary, resources: [] })
missing.make(Execute)
