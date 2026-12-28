import { Config, Effect, Layer } from "effect"
import { Desk } from "./desk.ts"
import { app, InspectToken, MemberToken } from "./server.ts"

export default Desk.make(
  { main: import.meta.url, app },
  Effect.gen(function* () {
    const member = yield* Config.Redacted("TICKET_TOKEN")
    const inspector = yield* Config.Redacted("INSPECT_TOKEN")
    return Layer.merge(Layer.succeed(MemberToken, member), Layer.succeed(InspectToken, inspector))
  }),
)
