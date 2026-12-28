import type { Statechart } from "@radiantops/motive"
import type { desk } from "@radiantops/motive-proof-cases"
declare const client: Statechart.Client<typeof desk>
client.send.Legal.Recorded()
