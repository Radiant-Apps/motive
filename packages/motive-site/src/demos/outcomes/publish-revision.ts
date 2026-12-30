import { Activity, Resource, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const Rewrite = Schema.TaggedStruct("Rewrite", {})
const Revision = Resource.make("Revision", { key: Schema.Int, resource: Schema.String })
export const Write = Activity.make("Write", {
  success: Schema.Struct({ head: Revision.Output }),
})

const rules = Rules.of<typeof Document>()
class Document extends State.Compound<Document>()("Document") {
  static states = States.make(() => [Writing, Saved])
  static rules = rules(this, ({ provide }) => [provide(Revision)])
}
class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Write),
    on(Rewrite, Writing).reenter(),
    on(Write.Done, Saved, ({ event }) => ({ head: event.value.head })),
    on(Write.Error),
  ])
}
export class Saved extends State.Atomic<Saved>()("Saved", { head: Schema.Int }) {}
export const DocumentChart = Statechart.make(Document, { accepts: Rewrite })

export const start = Simulator.make(DocumentChart, { publication: "manual" })

export const compare = Effect.gen(function* () {
  const sim = yield* start
  const waiting = Result.getOrThrow(sim.resolve(Write, { head: 7 }))
  const recovered = Result.getOrThrow(waiting.crash())
  const { ref, attempt, provider, path, keyId } = recovered.pendingPublications[0]!
  const reply = { ref, attempt, provider, path, keyId }

  const saved = recovered.confirmPublication(reply)
  const replaced = Result.getOrThrow(recovered.send(Rewrite.make({})))
  const late = replaced.confirmPublication(reply)
  return { saved, late }
})
