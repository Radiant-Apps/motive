import { Activity, type Child, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Cause, Effect, Result, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Replace = Schema.TaggedStruct("Replace", {})
const indexer = Rules.of<typeof Indexer>()
export class Indexer extends State.Compound<Indexer>()("Indexer") {
  static states = States.make(() => [Indexing, Finished, Failed])
}
export class Indexing extends State.Atomic<Indexing>()("Indexing") {
  static rules = indexer(this, ({ on }) => [
    on(Finish, Finished, () => "indexed"),
    on(Fail, Failed, () => "offline"),
  ])
}
export class Finished extends State.Done<Finished>()("Finished", Schema.String) {}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const IndexerChart = Statechart.make(Indexer, { accepts: [Finish, Fail] })

export const FetchRecord = Activity.make("FetchRecord", { success: Schema.String, error: Schema.String })
export const IndexerSite: Child.Named<typeof IndexerChart.spec, "IndexerSite", "single"> =
  IndexerChart.as("IndexerSite")
const rules = Rules.of<typeof Coordinator>()
export class Coordinator extends State.Parallel<Coordinator>()("Coordinator") {
  static states = States.make(() => [ActivityLane, ChildLane])
}
export class ActivityLane extends State.Compound<ActivityLane>()("ActivityLane") {
  static states = States.make(() => [Fetching, Fetched, Unavailable])
}
export class Fetching extends State.Atomic<Fetching>()("Fetching") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(FetchRecord),
    on(Replace, Fetching).reenter(),
    on(FetchRecord.Done, Fetched, ({ event }) => ({ record: event.value })),
    on(FetchRecord.Error, Unavailable, ({ event }) => ({ reason: event.error })),
  ])
}
export class Fetched extends State.Atomic<Fetched>()("Fetched", {
  record: Schema.String,
}) {}
export class Unavailable extends State.Atomic<Unavailable>()("Unavailable", { reason: Schema.String }) {}
export class ChildLane extends State.Compound<ChildLane>()("ChildLane") {
  static states = States.make(() => [Delegating, Indexed, Blocked])
}
export class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(IndexerSite),
    on(IndexerSite.Done, Indexed, ({ event }) => ({ result: event.value })),
    on(IndexerSite.Error, Blocked, ({ event }) => ({ reason: event.error })),
  ])
}
export class Indexed extends State.Atomic<Indexed>()("Indexed", { result: Schema.String }) {}
export class Blocked extends State.Atomic<Blocked>()("Blocked", { reason: Schema.String }) {}
export const CoordinatorChart = Statechart.make(Coordinator, { accepts: Replace })
export default CoordinatorChart

export const start = Simulator.make(CoordinatorChart)
export const alternatives = Effect.gen(function* () {
  const sim = yield* start
  const ref = sim.snapshot.activities[0]!.ref
  const success = sim.resolve(FetchRecord, "record 42", { ref })
  const failure = sim.reject(FetchRecord, Cause.fail("timeout"), { ref })
  const replaced = Result.getOrThrow(sim.send(Replace.make({})))
  const late = replaced.resolve(FetchRecord, "old record", { ref })
  const indexed = sim.resolveChild(IndexerSite, "indexed")
  const blocked = sim.rejectChild(IndexerSite, Cause.fail("offline"))
  return { success, failure, late, indexed, blocked }
})
