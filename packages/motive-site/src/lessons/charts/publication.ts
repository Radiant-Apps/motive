import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Report = Resource.make("Report", {
  key: Schema.NonEmptyString,
  resource: Schema.String,
  material: Schema.String,
})
export const Publish = Activity.make("Publish", {
  success: Schema.Struct({ document: Report.Output }),
  error: Schema.Struct({ rejection: Report.Output }),
})
const rules = Rules.of<typeof Revision>()

export class Revision extends State.Atomic<Revision>()("Revision", {
  key: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Report),
    invoke(Publish),
    on(Publish.Done).update(Revision, ({ event }) => ({ key: event.value.document })),
    on(Publish.Error).update(Revision, ({ event }) =>
      "rejection" in event.error ? { key: event.error.rejection } : {},
    ),
  ])
}

export const RevisionChart = Statechart.make(Revision)
