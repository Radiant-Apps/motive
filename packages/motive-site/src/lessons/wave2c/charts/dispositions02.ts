import { Activity, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Publish = Activity.make("Publish", { success: Schema.String, error: Schema.String })
export const Index = Activity.make("Index", { success: Schema.Never })
const rules = Rules.of<typeof Release>()
export class Release extends State.Compound<Release>()("Release") {
  static states = States.make(() => [Publishing, Live, NeedsChanges, Blocked, Halted, IndexOffline])
  static rules = rules(this, ({ on }) => [on(State.defect(Release), IndexOffline)])
}
export class Publishing extends State.Atomic<Publishing>()("Publishing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Publish),
    on(Publish.Done, Live),
    on(Publish.Error, ({ match }) =>
      match
        .when(
          ({ event }) => event.error === "typo",
          (then) => then(NeedsChanges),
        )
        .orElse((then) => then(Blocked)),
    ),
    invoke(Index),
    on(Publish.Defect, Halted),
  ])
}
export class Live extends State.Atomic<Live>()("Live") {}
export class NeedsChanges extends State.Atomic<NeedsChanges>()("NeedsChanges") {}
export class Blocked extends State.Atomic<Blocked>()("Blocked") {}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export class IndexOffline extends State.Atomic<IndexOffline>()("IndexOffline") {}
export const ReleaseChart = Statechart.make(Release)
export const resolveIncident = (incidentId: string, choice: "redrive" | "interrupt") =>
  Effect.gen(function* () {
    const ops = yield* StatechartEngine.StatechartOps
    const incident = (yield* ops.listParked(ReleaseChart.name)).find(
      (item) => item.incidentId === incidentId,
    )
    if (!incident) return
    const request = { target: incident.target, expectedIncidentId: incident.incidentId }
    return choice === "redrive" ? yield* ops.redriveParked(request) : yield* ops.interruptParked(request)
  })
