import { Statechart, View, Query } from "@radiantops/motive"
import { Schema } from "effect"
import { ByOrigin, Request, Cancel, Verified, forgotten, byList, inferred, reader, Denied, privateReason } from "@radiantops/motive-proof-cases/Boundaries"
Statechart.contract({
  name: "ByOrigin", output: Schema.Never, error: Schema.Never,
  accepts: [Request, Cancel], emits: [Verified],
}).make(ByOrigin)
