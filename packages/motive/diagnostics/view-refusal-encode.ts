import { Query, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { closed } from "@radiantops/motive-proof-cases/Boundaries"
import { DecodeRevision, EncodeRevision, Revision } from "@radiantops/motive-proof-cases/Send"
import { Effect, Schema, Stream } from "effect"
const surface = View.make(closed).withView("n", closed.select(Query.of<number>(7)), { schema: Schema.Finite, error: Revision })
declare const remote: View.Handle<typeof surface>
const decoded: Stream.Stream<unknown, number, DecodeRevision> = remote.observe("n")
declare const driver: Engine.Driver
const first = Stream.runHead(View.bind(surface, driver, "42").observe("n", { positioned: true }))
const bare: Effect.Effect<unknown, Effect.Error<typeof first>, DecodeRevision> = first
