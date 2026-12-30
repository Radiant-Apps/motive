import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { RenderJobChart } from "./render-emissions.js"

export const Renderers = RenderJobChart.each("Renderers")

const bookRules = Rules.of<typeof BookExport>()

export class BookExport extends State.Compound<BookExport>()("BookExport", {
  chapters: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["ch-1", "ch-2"])),
  ),
  progressByChapter: Schema.Record(Schema.String, Schema.Int).pipe(
    Schema.withConstructorDefault(Effect.succeed({})),
  ),
  completedFiles: Schema.Record(Schema.String, Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed({})),
  ),
}) {
  static states = States.make(() => [RenderingChapters, Complete])
}

export class RenderingChapters extends State.Atomic<RenderingChapters>()("RenderingChapters") {
  static rules = bookRules(this, ({ spawn, on }) => [
    spawn(
      Renderers,
      Query.gen(function* () {
        return (yield* BookExport).chapters
      }),
    ),
    on(Renderers.emits.RenderProgress).update(BookExport, ({ target, event }) => ({
      progressByChapter: {
        ...target.progressByChapter,
        [event.payload.key]: event.payload.event.percent,
      },
    })),
    on(Renderers.MemberDone).update(BookExport, ({ target, event }) => ({
      completedFiles: {
        ...target.completedFiles,
        [event.key]: event.value.file,
      },
    })),
    on(Renderers.Settled, Complete),
  ])
}

export class Complete extends State.Done<Complete>()("Complete") {}

export const BookExportChart = Statechart.make(BookExport)
