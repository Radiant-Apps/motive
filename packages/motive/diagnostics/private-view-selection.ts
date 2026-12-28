import { Statechart, View, Query } from "@radiantops/motive"
import { Schema } from "effect"
import { ByOrigin, Request, Cancel, Verified, forgotten, byList, inferred, reader, Denied, privateReason } from "@radiantops/motive-proof-cases/Boundaries"
import { desk, Legal } from "@radiantops/motive-proof-cases"
reader.withView("legal", desk.at(Legal.Waiting).select(), { schema: Schema.Unknown, error: Denied })
