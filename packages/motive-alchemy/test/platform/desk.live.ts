import * as AWS from "@alchemy.run/aws"
import * as Motive from "@radiantops/motive-alchemy"
import { AccessDenied } from "@radiantops/motive-rpc"
import { Config, Context, Effect, Layer, Redacted } from "effect"
import { Archive, Desk, TicketChart, TicketSurface } from "./desk.js"

class Member extends Context.Service<Member, Redacted.Redacted<string>>()("desk/Member") {}
export const counts = { constructions: 0, runtimeLayers: 0, activities: 0 }
export const app = Motive.make({
  name: "desk",
  registrations: TicketChart.toLayer({
    activities: {
      ArchiveAssignment: ({ input, idempotencyKey }) =>
        Effect.gen(function* () {
          counts.activities++
          yield* (yield* Archive)("tickets/" + idempotencyKey, input)
        }),
    },
  }),
  rpc: [
    Motive.expose(TicketSurface, {
      authorize: ({ payload }, headers) =>
        Effect.flatMap(Member, (token) =>
          payload.instanceId === "42" && headers.authorization === "Bearer " + Redacted.value(token)
            ? Effect.void
            : Effect.fail(new AccessDenied()),
        ),
    }),
  ],
})

export const build = Effect.gen(function* () {
  counts.constructions++
  const bucket = yield* AWS.S3.Bucket("Archive", {})
  const put = yield* AWS.S3.PutObject(bucket).pipe(Effect.provide(AWS.S3.PutObjectHttp))
  const token = yield* Config.Redacted("TICKET_TOKEN")
  return Layer.merge(
    Layer.sync(Member, () => {
      counts.runtimeLayers++
      return token
    }),
    Layer.succeed(Archive, (key, body) =>
      put({ Key: key, Body: body }).pipe(
        Effect.asVoid,
        Effect.mapError(() => "ArchiveUnavailable" as const),
      ),
    ),
  )
})

export default Desk.make({ main: import.meta.url, app }, build)
