import { Activity, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schedule, Schema } from "effect"
export const Deliver = Activity.make("Deliver", { success: Schema.Void, error: Schema.String })
export const RetryOnce = Retry.make("RetryOnce")
const rules = Rules.of<typeof Mail>()
export class Mail extends State.Compound<Mail>()("Mail") {
  static states = States.make(() => [Sending, Sent, Failed])
}
export class Sending extends State.Atomic<Sending>()("Sending") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Deliver).retry(RetryOnce),
    on(Deliver.Done, Sent),
    on(Deliver.Error, Failed, ({ event }) => event.error),
    on(Deliver.Defect).escalate(),
  ])
}
export class Sent extends State.Done<Sent>()("Sent") {}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const MailChart = Statechart.make(Mail)
export const binding = (record: (attempt: number) => void, defect: () => boolean) =>
  MailChart.registration({
    activities: {
      Deliver: Deliver.of(() =>
        Effect.gen(function* () {
          const attempt = yield* Runtime.CurrentAttempt
          record(attempt)
          if (defect()) return yield* Effect.die("broken transport")
          return yield* Effect.fail("unavailable")
        }),
      ),
    },
    retries: { RetryOnce: () => ({ times: 1, schedule: Schedule.spaced("1 second") }) },
  })
