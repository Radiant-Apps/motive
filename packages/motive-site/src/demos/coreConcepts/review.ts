import { Component, Namespace, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Cause, Effect, Exit, Option, Result, Schema } from "effect"

const Approve = Schema.TaggedStruct("Approve", {})
const Reject = Schema.TaggedStruct("Reject", { reason: Schema.String })
const verdict = Schema.Exit(Schema.String, Schema.String, Schema.Defect())
const Review = Component.make(({ namespace }) => {
  const events = namespace(Schema.Union([Approve, Reject]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved, Rejected])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [
      on(events.Approve, Approved, () => "ok"),
      on(events.Reject, Rejected, ({ event }) => event.reason),
    ])
  }
  class Approved extends State.Done<Approved>()("Approved", Schema.String) {}
  class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
  return Review
})
const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Reviewing, Decided])
}
class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Editorial])
  static rules = rules(this, ({ on }) => [on(State.done(Reviewing), Decided, ({ event }) => event.value)])
}
class Legal extends Review.as<Legal>()("Legal") {}
class Editorial extends Review.as<Editorial>()("Editorial") {}
class Decided extends State.Done<Decided>()(
  "Decided",
  Schema.Struct({ Legal: verdict, Editorial: verdict }),
) {}
const DeskChart = Statechart.make(Desk, {
  accepts: [Legal.events.Approve, Legal.events.Reject, Editorial.events.Approve, Editorial.events.Reject],
})
export const review = () => Effect.runSync(Simulator.make(DeskChart))
type Run = ReturnType<typeof review>
export function vote(run: Run, region: "Legal" | "Editorial", answer: "Approve" | "Reject") {
  const events = {
    Legal: {
      Approve: Namespace.prepare(Legal.events.Approve, Approve.make({})),
      Reject: Namespace.prepare(Legal.events.Reject, Reject.make({ reason: "policy-hold" })),
    },
    Editorial: {
      Approve: Namespace.prepare(Editorial.events.Approve, Approve.make({})),
      Reject: Namespace.prepare(Editorial.events.Reject, Reject.make({ reason: "needs-citation" })),
    },
  }
  return Result.getOrThrow(run.send(events[region][answer]))
}
export function decisions({ snapshot }: Run) {
  const result = Option.getOrUndefined(snapshot.at(Decided))?.value
  const lanes = (["Legal", "Editorial"] as const).map((region) => {
    const exit = result?.[region]
    const status = exit
      ? Exit.isSuccess(exit)
        ? "Approved"
        : "Rejected"
      : snapshot.configuration
          .find((s) => s.startsWith("Reviewing." + region + "."))
          ?.split(".")
          .at(-1)
    const text =
      exit &&
      (Exit.isSuccess(exit)
        ? "Exit.succeed(" + JSON.stringify(exit.value) + ")"
        : "Exit.fail(" + JSON.stringify(Option.getOrThrow(Cause.findErrorOption(exit.cause))) + ")")
    return { region, status, text }
  })
  return { lanes, settled: lanes.filter((l) => l.status !== "Waiting").length, result }
}
