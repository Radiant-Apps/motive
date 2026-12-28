import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Inspect = Schema.TaggedStruct("Inspect", { specifier: Schema.NonEmptyString })
const core = Effect.succeed("@radiantops/motive")
const rules = Rules.of<typeof ImportPath>()
export class ImportPath extends State.Atomic<ImportPath>()("ImportPath", {
  specifier: Schema.String.pipe(Schema.withConstructorDefault(core)),
}) {
  static rules = rules(this, ({ on }) => [
    on(Inspect).update(ImportPath, ({ event }) => ({ specifier: event.specifier })),
  ])
}
export const chart = Statechart.make(ImportPath, { accepts: [Inspect] })
