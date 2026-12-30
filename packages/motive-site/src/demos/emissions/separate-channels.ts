import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { RenderProgress, Renderer } from "./render-emissions.js"

const exportRules = Rules.of<typeof ExportJob>()

export class ExportJob extends State.Compound<ExportJob>()("ExportJob", {
  fromChild: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  fromExternal: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Exporting, Published])
}

export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = exportRules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.emits.RenderProgress).update(ExportJob, ({ event }) => ({
      fromChild: event.percent,
    })),
    on(RenderProgress).update(ExportJob, ({ event }) => ({
      fromExternal: event.percent,
    })),
    on(Renderer.Done, Published, ({ event }) => ({ file: event.value.file })),
  ])
}

export class Published extends State.Done<Published>()(
  "Published",
  Schema.Struct({ file: Schema.String }),
) {}

export const ExportJobChart = Statechart.make(ExportJob, {
  accepts: [RenderProgress],
})
