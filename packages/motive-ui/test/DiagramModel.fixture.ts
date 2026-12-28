import {
  Activity,
  Timer,
  Retry as RetryPolicy,
  Query,
  State,
  Statechart,
  States,
  Rules,
} from "@radiantops/motive"
import { Cause, DateTime, Option, Schema } from "effect"
import * as ReadModel from "../src/ReadModel.js"

class Start extends Schema.TaggedClass<Start, { readonly brand: unique symbol }>()("Start", {}) {}
class Stay extends Schema.TaggedClass<Stay, { readonly brand: unique symbol }>()("Stay", {}) {}
class Finish extends Schema.TaggedClass<Finish, { readonly brand: unique symbol }>()("Finish", {}) {}
class WorkError extends Schema.TaggedError<WorkError, { readonly brand: unique symbol }>()("WorkError", {
  reason: Schema.String,
}) {}

const Retry = Timer.relative("Retry")
const WorkRetry = RetryPolicy.make("WorkRetry")
const Work = Activity.make("Work", {
  input: Schema.Struct({ job: Schema.String }),
  success: Schema.Struct({ ok: Schema.Boolean }),
  error: WorkError,
})

const canStart = Query.gen(function* () {
  yield* Geometry
  return true
})

const rules = Rules.of<typeof Geometry>()
class Geometry extends State.Compound<Geometry>()("Geometry") {
  static states = States.make(() => [Idle, Running, Done])
  static rules = rules(this, ({ on }) => [on(State.done(Running), Done).reenter()])
}

class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Start, [LeftWorking, RightWorking]).when(canStart), on(Stay)])
}

class Running extends State.Parallel<Running>()("Running") {
  static states = States.make(() => [Left, Right])
}

class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [LeftWorking, LeftDone, LeftFailed])
}

class LeftWorking extends State.Atomic<LeftWorking>()("LeftWorking") {
  static rules = rules(this, ({ arm, invoke, on }) => [
    arm(Retry),
    on(Retry.Done, LeftDone),
    invoke(Work, () => ({ job: "layout" })).retry(WorkRetry),
    on(Finish, LeftDone),
    on(Work.Done, LeftDone),
    on(Work.Error, LeftFailed, ({ event }) => Option.getOrThrow(Cause.findErrorOption(event.cause))),
  ])
}

class LeftDone extends State.Done<LeftDone>()("LeftDone") {}
class LeftFailed extends State.Error<LeftFailed>()("LeftFailed", WorkError) {}

class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [RightWorking, RightDone])
}

class RightWorking extends State.Atomic<RightWorking>()("RightWorking") {
  static rules = rules(this, ({ on }) => [on(Finish, RightDone)])
}

class RightDone extends State.Done<RightDone>()("RightDone") {}
class Done extends State.Done<Done>()("Done") {}

export const geometryChart = Statechart.make(Geometry, { accepts: [Start, Stay, Finish] })
export const geometry = ReadModel.exportStatechart(geometryChart)
export const geometryModel = ReadModel.projectStatechart(geometryChart.name, geometry)

export const selectedMacrostep = (input?: {
  readonly transitions?: ReadonlyArray<ReadModel.ExecutedTransition>
  readonly configuration?: ReadonlyArray<string>
  readonly enteredPaths?: ReadonlyArray<string>
  readonly exitedPaths?: ReadonlyArray<string>
}): ReadModel.SelectedMacrostep => {
  const configuration = [
    ...(input?.configuration ?? [
      "",
      "Running",
      "Running.Left",
      "Running.Left.LeftWorking",
      "Running.Right",
      "Running.Right.RightWorking",
    ]),
  ]
  return new ReadModel.SelectedMacrostep({
    identity: new ReadModel.StepIdentity({
      chartName: geometryChart.name,
      instanceId: "geometry",
      seq: 1,
    }),
    occurredAt: DateTime.makeUnsafe(0),
    event: new ReadModel.EventFact({
      event: { _tag: "Authored", event: { _tag: "Start" } },
      messageId: "geometry/1",
      receivedAt: DateTime.makeUnsafe(0),
    }),
    snapshot: {
      _tag: "Running",
      configuration,
      facets: {},
      seq: 1,
      history: [],
      timers: [],
      activities: [],
      children: [],
    },
    configuration,
    matchesChart: true,
    microsteps: [
      new ReadModel.MicrostepFact({
        position: 0,
        transitions: [...(input?.transitions ?? [{ traceId: "Idle#0" }])],
        exitedPaths: [...(input?.exitedPaths ?? ["Idle"])],
        enteredPaths: [
          ...(input?.enteredPaths ?? ["Running.Left.LeftWorking", "Running.Right.RightWorking"]),
        ],
      }),
    ],
    effects: [],
    retry: Option.none(),
    schedule: new ReadModel.ScheduleFact({
      armed: [],
      canceledTimerKeys: [],
      started: [],
      stoppedActivityKeys: [],
    }),
    families: new ReadModel.FamilyFact({ armedKeys: [], canceledKeys: [] }),
  })
}
