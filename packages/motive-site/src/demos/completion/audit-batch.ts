import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Check = Activity.make("Check", { success: Schema.Void, error: Schema.String })
export const Checks = Check.batch("Checks")

const rules = Rules.of<typeof Audit>()
export class Audit extends State.Atomic<Audit>()("Audit", {
  keys: Schema.Array(Schema.String),
  report: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Exit(Schema.Void, Schema.String, Schema.Defect())),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Checks, ({ state }) => state.keys),
    on(Checks.Done).update(Audit, ({ event }) => ({ report: event.value })),
  ])
}
export const AuditChart = Statechart.make(Audit, {
  input: Schema.Array(Schema.String),
  init: ({ input }) => [new Audit({ keys: input })],
})
