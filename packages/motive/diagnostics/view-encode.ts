import { Query, StatechartEngine as Engine, View } from "@radiantops/motive"
import { closed } from "@radiantops/motive-proof-cases/Boundaries"
import { Context, Effect, Schema, SchemaGetter } from "effect"
class Format extends Context.Service<Format, (n: number) => string>()("Format") {}
const Code = Schema.String.pipe(Schema.decodeTo(Schema.Finite, {
  decode: SchemaGetter.transform((s: string) => Number(s.slice(1))),
  encode: SchemaGetter.transformEffect((n: number) => Effect.map(Format, (f) => f(n))),
}))
const surface = View.make(closed).withView("n", closed.select(Query.of<number>(7)), { schema: Code, error: Schema.Never })
declare const remote: View.Handle<typeof surface>
const decoded: Effect.Effect<unknown> = remote.read("n")
const read = Effect.flatMap(View.client(surface, "42"), (viewer) => viewer.read("n")).pipe(Effect.provide(Engine.layerMemory))
const bare: Effect.Effect<unknown, Effect.Error<typeof read>> = read
