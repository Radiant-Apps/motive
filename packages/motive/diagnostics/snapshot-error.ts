import type { Engine } from "@radiantops/motive/driver"
import type { Effect } from "effect"
type ReadError = Effect.Error<ReturnType<Engine.Driver["snapshot"]>>
const tag: ReadError["_tag"] = "ReceiptExpired"
