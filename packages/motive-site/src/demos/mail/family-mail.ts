import { Query, Rules, Send, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { RenderJobChart } from "./export-mail.js"

export const DispatchNext = Schema.TaggedStruct("DispatchNext", {})
export const FinishPrimary = Schema.TaggedStruct("FinishPrimary", {})
export const FinishFormat = Schema.TaggedStruct("FinishFormat", {
  format: Schema.String,
})

const Workers = RenderJobChart.batch("Workers")
const rules = Rules.of<typeof BatchExport>()

const finishPrimary = Query.gen(function* () {
  const { primaryFormat } = yield* Batching
  return Send.to(primaryFormat)
})

export class BatchExport extends State.Compound<BatchExport>()("BatchExport") {
  static states = States.make(() => [Batching, Complete])
}

export class Batching extends State.Atomic<Batching>()("Batching", {
  primaryFormat: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("pdf")),
  ),
  documentId: Schema.NonEmptyString.pipe(
    Schema.withConstructorDefault(Effect.succeed("guide-42")),
  ),
  queue: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["pdf", "epub"])),
  ),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Workers, ({ state }) => state.queue),
    // Read the first key before removing it from the queue.
    on(DispatchNext)
      .when(({ state }) => state.queue.length > 0)
      .send(Workers.events.Render, ({ state, to }) =>
        to(state.queue[0]!, { documentId: state.documentId }),
      )
      .update(Batching, ({ target }) => ({ queue: target.queue.slice(1) })),
    on(FinishFormat).send(Workers.events.Finish, ({ event, to }) =>
      to(event.format),
    ),
    on(FinishPrimary).send(Workers.events.Finish, finishPrimary),
    on(Workers.Done, Complete),
  ])
}

export class Complete extends State.Atomic<Complete>()("Complete") {}

export const BatchExportChart = Statechart.make(BatchExport, {
  accepts: [DispatchNext, FinishPrimary, FinishFormat],
})
