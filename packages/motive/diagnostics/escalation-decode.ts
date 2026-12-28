import { Effect, Schema } from "effect"
import { parent } from "@radiantops/motive-proof-cases/Failures"
import { DecodeRevision } from "@radiantops/motive-proof-cases/Send"
const decode = Schema.decodeUnknownEffect(parent.result)({})
const bare: Effect.Effect<unknown, Schema.SchemaError> = decode
