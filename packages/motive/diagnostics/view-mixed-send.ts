import { Statechart, View, Query } from "@radiantops/motive"
import { Schema } from "effect"
import { ByOrigin, Request, Cancel, Verified, forgotten, byList, inferred, reader, Denied, privateReason } from "@radiantops/motive-proof-cases/Boundaries"
import { Assign } from "@radiantops/motive-proof-cases/Ticket"
declare const maybe: typeof Assign | typeof Verified
reader.withSend(maybe)
