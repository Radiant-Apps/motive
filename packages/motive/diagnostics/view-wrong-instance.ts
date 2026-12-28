import { Statechart, View, Query } from "@radiantops/motive"
import { Schema } from "effect"
import { ByOrigin, Request, Cancel, Verified, forgotten, byList, inferred, reader, Denied, privateReason } from "@radiantops/motive-proof-cases/Boundaries"
import type { Reader } from "@radiantops/motive-proof-cases/Boundaries"
declare const handle: Reader
handle.read("banner", { after: { chart: "Ticket", instance: "43", seq: 1 } })
