import { Statechart, View, Query } from "@radiantops/motive"
import { Schema } from "effect"
import { ByOrigin, Request, Cancel, Verified, forgotten, byList, inferred, reader, Denied, privateReason } from "@radiantops/motive-proof-cases/Boundaries"
declare const client: Statechart.Client<typeof inferred>
client.send.Verified()
