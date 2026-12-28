import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const Check = Activity.make("Check", {
  input: Schema.String,
  success: Schema.Void,
  error: Schema.String,
})
export const Checks = Check.batch("Checks")
const rules = Rules.of<typeof Audit>()
export class Audit extends State.Atomic<Audit>()("Audit", {
  report: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pending"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Checks,
      () =>
        new Map([
          ["legal", "terms"],
          ["editorial", "copy"],
        ]),
    ),
    on(Checks.Done).update(Audit, ({ event }) => ({
      report: Object.entries(event.value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => k + " " + v._tag)
        .join(", "),
    })),
  ])
}
export const AuditChart = Statechart.make(Audit)
