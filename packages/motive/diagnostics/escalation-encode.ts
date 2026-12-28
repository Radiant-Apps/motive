import { Effect, Schema } from "effect"
import { worker } from "@radiantops/motive-proof-cases/Failures"
import { EncodeRevision } from "@radiantops/motive-proof-cases/Send"
const encode = Schema.encodeEffect(worker.boundaryError)({ _tag: "Changed", revision: 1 })
const bare: Effect.Effect<unknown, Schema.SchemaError> = encode
