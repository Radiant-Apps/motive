import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

/** Every way a `match` can choose, in one chart. */
export const Decide = Schema.TaggedStruct("Decide", { amount: Schema.Int })
export const Settle = Schema.TaggedStruct("Settle", { rush: Schema.Boolean })
export const Ask = Schema.TaggedStruct("Ask", { ready: Schema.Boolean })
export const Score = Schema.TaggedStruct("Score", { points: Schema.Int })
export const Reset = Schema.TaggedStruct("Reset", {})
export const Paid = Schema.TaggedStruct("Paid", { fee: Schema.Int })

const rules = Rules.of<typeof Loan>()
export class Loan extends State.Parallel<Loan>()("Loan") {
  static states = States.make(() => [Request, Ledger])
}
export class Request extends State.Compound<Request>()("Request") {
  static states = States.make(() => [Open, Approved, Rejected])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    // Different targets.
    on(Decide, ({ match }) =>
      match
        .when(
          ({ event }) => event.amount < 100,
          (then) => then(Approved),
        )
        .orElse((then) => then(Rejected)),
    ),
    // One target, and actions that take input.
    on(Settle, ({ match }) =>
      match
        .when(
          ({ event }) => event.rush,
          (then) => then(Approved).emit(Paid, () => ({ fee: 25 })),
        )
        .orElse((then) => then(Approved).emit(Paid, () => ({ fee: 5 }))),
    ),
    // A branch that stays.
    on(Ask, ({ match }) =>
      match
        .when(
          ({ event }) => event.ready,
          (then) => then(Approved),
        )
        .orElse(),
    ),
  ])
}
export class Approved extends State.Compound<Approved>()("Approved") {
  static states = States.make(() => [Checking, Small, Large])
  static rules = rules(this, ({ on }) => [on(Reset, Open)])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  // Nested, and without an event.
  static rules = rules(this, ({ always }) => [
    always(({ match }) =>
      match
        .when(
          ({ meta }) => meta.seq > 100,
          (then) => then(Large),
        )
        .orElse((then) => then(Small)),
    ),
  ])
}
export class Small extends State.Atomic<Small>()("Small") {}
export class Large extends State.Atomic<Large>()("Large") {}
export class Rejected extends State.Atomic<Rejected>()("Rejected") {
  static rules = rules(this, ({ on }) => [on(Reset, Open)])
}
export class Ledger extends State.Atomic<Ledger>()("Ledger", {
  total: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    // Every branch stays, in a region beside the request.
    on([Decide, Score], ({ match }) =>
      match
        .tag("Decide", (then) =>
          then().update(Ledger, ({ state, event }) => ({ total: state.total + event.amount })),
        )
        .when(
          ({ event }) => event.points > 10,
          (then) =>
            then().update(Ledger, ({ state, event }) => ({ total: state.total + event.points * 2 })),
        )
        .orElse((then) =>
          then().update(Ledger, ({ state, event }) => ({ total: state.total + event.points })),
        ),
    ),
  ])
}
export const LoanChart = Statechart.make(Loan, { accepts: [Decide, Settle, Ask, Score, Reset] })

/** Commands in order, each with the winners of its microsteps. */
export const branchWitness = [
  { event: Ask.make({ ready: false }), winners: [["Request.Open#2/1"]] },
  { event: Score.make({ points: 20 }), winners: [["Ledger#0/1"]] },
  { event: Score.make({ points: 3 }), winners: [["Ledger#0/2"]] },
  {
    event: Decide.make({ amount: 5 }),
    winners: [["Request.Open#0/0", "Ledger#0/0"], ["Request.Approved.Checking#0/1"]],
  },
  { event: Reset.make({}), winners: [["Request.Approved#0"]] },
  { event: Decide.make({ amount: 500 }), winners: [["Request.Open#0/1", "Ledger#0/0"]] },
  { event: Reset.make({}), winners: [["Request.Rejected#0"]] },
  {
    event: Settle.make({ rush: false }),
    winners: [["Request.Open#1/1"], ["Request.Approved.Checking#0/1"]],
  },
  { event: Reset.make({}), winners: [["Request.Approved#0"]] },
  {
    event: Settle.make({ rush: true }),
    winners: [["Request.Open#1/0"], ["Request.Approved.Checking#0/1"]],
  },
] as const

/** Work whose results choose the branches, in the order that `batchBranches` lists. */
const Wake = Timer.relative("Wake")
const File = Resource.make("File", {
  key: Schema.String,
  resource: Schema.String,
  preparationError: Schema.String,
})
export const Write = Activity.make("Write", { success: Schema.Struct({ file: File.Output }) })
const taskRules = Rules.of<typeof Task>()
export class Task extends State.Compound<Task>()("Task") {
  static states = States.make(() => [Working, Finished])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = taskRules(this, ({ always }) => [always(Finished, () => ({ size: 7 }))])
}
export class Finished extends State.Done<Finished>()("Finished", Schema.Struct({ size: Schema.Int })) {}
export const TaskChart = Statechart.make(Task)

const batchRules = Rules.of<typeof Batch>()
export class Batch extends State.Compound<Batch>()("Batch") {
  static states = States.make(() => [Waiting, Writing, Delegating, Ready, Wrong])
  static rules = batchRules(this, ({ provide }) => [provide(File)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = batchRules(this, ({ arm, on }) => [
    arm(Wake),
    on(Wake.Done, ({ match }) =>
      match
        .when(
          () => false,
          (then) => then(Wrong),
        )
        .orElse((then) => then(Writing)),
    ),
  ])
}
export class Writing extends State.Atomic<Writing>()("Writing") {
  static rules = batchRules(this, ({ invoke, on }) => [
    invoke(Write),
    on(Write.Done, ({ match }) =>
      match
        .when(
          ({ event }) => event.value.file === "published",
          (then) => then(Delegating),
        )
        .orElse((then) => then(Wrong)),
    ),
    on(Write.Error, Wrong),
  ])
}
export class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = batchRules(this, ({ spawn, on }) => [
    spawn(TaskChart),
    on(TaskChart.Done, ({ match }) =>
      match
        .when(
          ({ event }) => event.value.size !== 7,
          (then) => then(Wrong),
        )
        .orElse((then) => then(Ready)),
    ),
  ])
}
export class Ready extends State.Done<Ready>()("Ready") {}
export class Wrong extends State.Done<Wrong>()("Wrong") {}
export const BatchChart = Statechart.make(Batch)
export const batchBranches = ["Waiting#1/1", "Writing#1/0", "Delegating#1/1"]
type Registered = Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
export const registerBatch: Registered = Effect.gen(function* () {
  yield* TaskChart.register()
  yield* BatchChart.register({
    timers: { Wake: () => 100 },
    activities: { Write: () => Effect.succeed({ file: "private" }) },
  }).pipe(
    Effect.provide(
      File.toLayer(
        File.of({
          prepare: ({ material }) => Effect.succeed(material === "private" ? "published" : "wrong"),
          abandon: () => Effect.void,
          settle: () => Effect.void,
        }),
      ),
    ),
  )
})

/** Both regions answer the same failure. Only the first one runs, because it escalates. */
export const Call = Activity.make("Call", { error: Schema.String, success: Schema.Never })
export const Audited = Schema.TaggedStruct("Audited", {})
const sessionRules = Rules.of<typeof Session>()
export class Session extends State.Parallel<Session>()("Session") {
  static states = States.make(() => [Left, Right])
  static rules = sessionRules(this, ({ invoke }) => [invoke(Call)])
}
export class Left extends State.Atomic<Left>()("Left") {
  static rules = sessionRules(this, ({ on }) => [
    on(Call.Error, ({ match }) =>
      match
        .when(
          ({ event }) => event.error === "stop",
          (then) => then.escalate(),
        )
        .orElse(),
    ),
  ])
}
export class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Pending, Fixed])
}
export class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = sessionRules(this, ({ on }) => [
    on(Call.Error, ({ match }) =>
      match.when(({ event }) => event.error === "ignore").orElse((then) => then(Fixed).emit(Audited)),
    ),
  ])
}
export class Fixed extends State.Atomic<Fixed>()("Fixed") {}
export const SessionChart = Statechart.make(Session)
