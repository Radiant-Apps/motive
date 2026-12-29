// Generated from comparison/examples. Refresh with comparison.test.ts --update.
export const sources = {
  actor: `import { assign, createActor, setup, SimulatedClock } from "xstate"

export interface Context {
  ticketId: string
  assignee?: string | undefined
  savedAssignee?: string | undefined
  reason?: string | undefined
  summary?: string | undefined
}
type Event =
  | { type: "Assign"; assignee: string }
  | { type: "Pause"; reason: string }
  | { type: "Resume" }
  | { type: "Resolve"; summary: string }

export function createTicket(manual: boolean) {
  const clock = new SimulatedClock()
  let reminders = 0
  let timer = "Not armed"
  const ticketMachine = setup({
    types: { context: {} as Context, events: {} as Event },
  }).createMachine({
    id: "ticket",
    context: { ticketId: "42" },
    initial: "working",
    states: {
      working: {
        initial: "unassigned",
        states: {
          unassigned: {
            on: {
              Assign: {
                target: "assigned",
                actions: assign({ assignee: ({ event }) => event.assignee }),
              },
            },
          },
          assigned: {
            entry: () => {
              timer = "Armed"
            },
            exit: () => {
              if (timer === "Armed") timer = "Cancelled"
            },
            after: {
              300000: {
                actions: () => {
                  timer = "Fired"
                  reminders++
                },
              },
            },
            on: {
              Resolve: {
                target: "#ticket.resolved",
                actions: assign({ summary: ({ event }) => event.summary }),
              },
            },
          },
          last: { type: "history", history: "deep" },
        },
        on: {
          Pause: {
            target: "paused",
            actions: assign(({ context, event }) => ({
              reason: event.reason,
              ...(manual && { savedAssignee: context.assignee, assignee: undefined }),
            })),
          },
        },
      },
      paused: {
        on: {
          Resume: {
            target: "working.last",
            actions: assign(({ context }) => ({
              reason: undefined,
              ...(manual && {
                assignee: context.savedAssignee,
                savedAssignee: undefined,
              }),
            })),
          },
        },
      },
      resolved: { type: "final" },
    },
  })
  const actor = createActor(ticketMachine, { clock }).start()
  return { actor, clock, reminder: () => ({ reminders, timer }) }
}`,
  checkpoint: `import { Engine } from "@radiantops/motive/driver"
import {
  BrowserInspect,
  BrowserStatechartEngine,
  IndexedDbStorage,
} from "@radiantops/motive-browser"
import { Clock, Effect, Layer, Option } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { TicketChart } from "./ticket.js"

// Keep the virtual clock outside the engine so it survives a restart.
export const clock = TestClock.layer({ warningDelay: Infinity })

export function generation(database: string, indexedDB: IDBFactory, first: boolean) {
  const live = BrowserStatechartEngine.layer(
    TicketChart.toLayer({ timers: { SlaReminder: () => 300_000 } }),
    { beforeReady: Effect.void },
  ).pipe(
    Layer.provide(
      IndexedDbStorage.layer({ database, namespace: "comparison", indexedDB }),
    ),
  )

  return Effect.gen(function* () {
    const services = yield* Layer.build(live)
    const engine = yield* Engine.StatechartEngine.pipe(Effect.provide(services))
    const inspect = yield* BrowserInspect.pipe(Effect.provide(services))
    if (first)
      yield* engine.start(
        "Ticket",
        "42",
        Engine.StartInput.make({ input: { ticketId: "42" } }),
      )

    const read = Effect.gen(function* () {
      const frame = yield* engine.snapshot("Ticket", "42")
      const head = Option.getOrThrow(
        yield* inspect.headCheckpoint({ chartName: "Ticket", instanceId: "42" }),
      )
      return { frame, head, now: yield* Clock.currentTimeMillis }
    })
    const advance = (ms: number) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(ms)
        // Wait for the due reminder's IndexedDB transaction before reading the diary.
        return yield* read.pipe(
          Effect.repeat({
            while: ({ frame, head, now }) =>
              frame.seq !== head.seq ||
              frame.timers.some(
                (timer) => timer.deadline !== undefined && timer.deadline <= now,
              ),
          }),
        )
      })
    return {
      read,
      advance,
      assign: engine
        .send("Ticket", "42", { _tag: "Assign", assignee: "Ada" })
        .pipe(Effect.andThen(read)),
    }
  })
}`,
  eventLoop: `import { Effect, Schema } from "effect"
import { DurableDeferred, Workflow } from "effect/workflow"

export const Command = Schema.TaggedUnion({
  Assign: { assignee: Schema.NonEmptyString },
  Pause: { reason: Schema.NonEmptyString },
  Resume: {},
  Resolve: { summary: Schema.NonEmptyString },
})
export const Ticket = Workflow.make("Ticket", {
  payload: { id: Schema.String },
  idempotencyKey: ({ id }) => id,
  success: Schema.String,
})

export const waitFor = (n: number) =>
  DurableDeferred.make("ticket-cmd-" + n, { success: Command })

export const ticketLoop = Ticket.toLayer(() =>
  Effect.gen(function* () {
    let assignee: string | undefined
    let paused = false
    for (let n = 1; ; n++) {
      const command = yield* DurableDeferred.await(waitFor(n))
      switch (command._tag) {
        case "Assign":
          if (!paused) assignee = command.assignee
          break
        case "Pause":
          paused = true
          break
        case "Resume":
          paused = false
          break
        case "Resolve":
          if (!paused && assignee) return command.summary
          break
      }
    }
  }),
)`,
  flat: `import { Match, Schema } from "effect"

const Ticket = Schema.TaggedUnion({
  Unassigned: {},
  Assigned: { assignee: Schema.NonEmptyString },
})
const Command = Schema.TaggedUnion({ Assign: { assignee: Schema.NonEmptyString } })

export function step(ticket: typeof Ticket.Type, command: typeof Command.Type) {
  return Match.value(command).pipe(
    Match.tag("Assign", ({ assignee }) =>
      ticket._tag === "Unassigned"
        ? Ticket.cases.Assigned.make({ assignee })
        : ticket,
    ),
    Match.exhaustive,
  )
}`,
  flatChart: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", {
  assignee: Schema.NonEmptyString,
})
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Unassigned, Assigned])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {}

export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })`,
  fulfill: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Deferred, Effect, Schema } from "effect"

const ChargeCard = Activity.make("ChargeCard", { success: Schema.String })
const ReserveInventory = Activity.make("ReserveInventory", {
  success: Schema.Void,
  error: Schema.String,
})
const Notify = Activity.make("Notify", { success: Schema.Void })
const Refund = Activity.make("Refund", { input: Schema.String, success: Schema.Void })
const rules = Rules.of<typeof Order>()

class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [
    Charging,
    Reserving,
    Notifying,
    Compensating,
    Done,
    Refunded,
  ])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard),
    on(ChargeCard.Done, Reserving, ({ event }) => ({ chargeId: event.value })),
  ])
}
export class Reserving extends State.Atomic<Reserving>()("Reserving", {
  chargeId: Schema.String,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReserveInventory),
    on(ReserveInventory.Done, Notifying),
    on(ReserveInventory.Error, Compensating, ({ state }) => ({
      chargeId: state.chargeId,
    })),
  ])
}
class Notifying extends State.Atomic<Notifying>()("Notifying") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Notify),
    on(Notify.Done, Done),
  ])
}
class Compensating extends State.Atomic<Compensating>()("Compensating", {
  chargeId: Schema.String,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Refund, ({ state }) => state.chargeId),
    on(Refund.Done, Refunded),
  ])
}
class Done extends State.Done<Done>()("Done") {}
class Refunded extends State.Done<Refunded>()("Refunded") {}

export const OrderChart = Statechart.make(Order)

export function orderLayer(
  trace: string[],
  fail: boolean,
  resume?: Deferred.Deferred<void>,
) {
  return OrderChart.toLayer({
    activities: {
      ChargeCard: () =>
        Effect.sync(() => {
          trace.push("ChargeCard")
          return "charge-42"
        }),
      ReserveInventory: () =>
        Effect.gen(function* () {
          if (resume) yield* Deferred.await(resume)
          trace.push(fail ? "ReserveInventory · failed" : "ReserveInventory")
          if (fail) return yield* Effect.fail("Sold out")
        }),
      Notify: () =>
        Effect.sync(() => {
          trace.push("Notify")
        }),
      Refund: ({ input }) =>
        Effect.sync(() => {
          trace.push("Refund " + input)
        }),
    },
  })
}`,
  reducer: `import { Match, Schema } from "effect"

const Working = Schema.TaggedUnion({
  Unassigned: {},
  Assigned: { assignee: Schema.NonEmptyString },
})
const Paused = Schema.TaggedStruct("Paused", {
  reason: Schema.NonEmptyString,
  saved: Working,
})
type Ticket = typeof Working.Type | typeof Paused.Type

const Command = Schema.TaggedUnion({
  Assign: { assignee: Schema.NonEmptyString },
  Pause: { reason: Schema.NonEmptyString },
  Resume: {},
})

export function step(ticket: Ticket, command: typeof Command.Type): Ticket {
  return Match.value(command).pipe(
    Match.tag("Assign", ({ assignee }) =>
      ticket._tag === "Unassigned"
        ? Working.cases.Assigned.make({ assignee })
        : ticket,
    ),
    Match.tag("Pause", ({ reason }) =>
      ticket._tag === "Paused" ? ticket : Paused.make({ reason, saved: ticket }),
    ),
    Match.tag("Resume", () => (ticket._tag === "Paused" ? ticket.saved : ticket)),
    Match.exhaustive,
  )
}`,
  review: `import { Match, Schema } from "effect"

export const Review = Schema.TaggedUnion({
  PendingPending: {},
  PendingApproved: {},
  PendingRejected: {},
  ApprovedPending: {},
  ApprovedApproved: {},
  ApprovedRejected: {},
  RejectedPending: {},
  RejectedApproved: {},
  RejectedRejected: {},
})
const Paused = Schema.TaggedStruct("Paused", { saved: Review })
type Status = typeof Review.Type | typeof Paused.Type
const Command = Schema.TaggedUnion({
  ApproveLegal: {},
  RejectEditorial: {},
  Pause: {},
  Resume: {},
})

export function step(status: Status, command: typeof Command.Type): Status {
  return Match.value(command).pipe(
    Match.tag("ApproveLegal", () => {
      switch (status._tag) {
        case "PendingPending":
          return Review.cases.ApprovedPending.make({})
        case "PendingApproved":
          return Review.cases.ApprovedApproved.make({})
        case "PendingRejected":
          return Review.cases.ApprovedRejected.make({})
        default:
          return status
      }
    }),
    Match.tag("RejectEditorial", () => {
      switch (status._tag) {
        case "PendingPending":
          return Review.cases.PendingRejected.make({})
        case "ApprovedPending":
          return Review.cases.ApprovedRejected.make({})
        case "RejectedPending":
          return Review.cases.RejectedRejected.make({})
        default:
          return status
      }
    }),
    Match.tag("Pause", () =>
      status._tag === "Paused" ? status : Paused.make({ saved: status }),
    ),
    Match.tag("Resume", () => (status._tag === "Paused" ? status.saved : status)),
    Match.exhaustive,
  )
}`,
  reviewChart: `import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ApproveLegal = Schema.TaggedStruct("ApproveLegal", {})
export const RejectEditorial = Schema.TaggedStruct("RejectEditorial", {})
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
const rules = Rules.of<typeof Review>()

class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Reviewing, Paused])
}
class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Editorial, LastReview])
  static rules = rules(this, ({ on }) => [on(Pause, Paused)])
}
class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [LegalPending, LegalApproved, LegalRejected])
}
class LegalPending extends State.Atomic<LegalPending>()("LegalPending") {
  static rules = rules(this, ({ on }) => [on(ApproveLegal, LegalApproved)])
}
class LegalApproved extends State.Atomic<LegalApproved>()("LegalApproved") {}
class LegalRejected extends State.Atomic<LegalRejected>()("LegalRejected") {}
class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [
    EditorialPending,
    EditorialApproved,
    EditorialRejected,
  ])
}
class EditorialPending extends State.Atomic<EditorialPending>()("EditorialPending") {
  static rules = rules(this, ({ on }) => [on(RejectEditorial, EditorialRejected)])
}
class EditorialApproved extends State.Atomic<EditorialApproved>()(
  "EditorialApproved",
) {}
class EditorialRejected extends State.Atomic<EditorialRejected>()(
  "EditorialRejected",
) {}
class LastReview extends State.DeepHistory()("LastReview") {
  static default = HistoryDefault.make(this, () => LegalPending)
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, LastReview)])
}
export const ReviewChart = Statechart.make(Review, {
  accepts: [ApproveLegal, RejectEditorial, Pause, Resume],
})`,
  ticket: `import {
  HistoryDefault,
  Query,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", {
  assignee: Schema.NonEmptyString,
})
export const Pause = Schema.TaggedStruct("Pause", { reason: Schema.NonEmptyString })
export const Resume = Schema.TaggedStruct("Resume", {})
export const Resolve = Schema.TaggedStruct("Resolve", {
  summary: Schema.NonEmptyString,
})
const SlaReminder = Timer.relative("SlaReminder")
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket", {
  ticketId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Working, Paused, Resolved])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned, LastWorking])
  static rules = rules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({ reason: event.reason })),
  ])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(SlaReminder),
    on(SlaReminder.Done),
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
    on(Resolve, Resolved, ({ event }) => event.summary),
  ])
}
class LastWorking extends State.DeepHistory()("LastWorking") {
  static default = HistoryDefault.make(this, () => Unassigned)
}
export class Paused extends State.Atomic<Paused>()("Paused", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [on(Resume, LastWorking)])
}
class Resolved extends State.Done<Resolved>()("Resolved", Schema.NonEmptyString) {}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ ticketId: Schema.NonEmptyString }),
  accepts: [Assign, Pause, Resume, Resolve],
  init: ({ input }) => [new Ticket(input)],
})
export const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const pausedOwner = TicketChart.at(Paused).select(Query.option(Assigned))`,
  timer: `import { Deferred, Effect, Fiber } from "effect"
import { step } from "./reducer.js"

export function manualClock() {
  const manualTimers = new Map<
    string,
    { deadline: number; wake: Deferred.Deferred<void>; fiber: Fiber.Fiber<void> }
  >()
  let ticket: ReturnType<typeof step> = { _tag: "Unassigned" }
  let now = 0
  let fired = false

  function arm() {
    const wake = Deferred.makeUnsafe<void>()
    const fiber = Effect.runFork(
      Deferred.await(wake).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            fired = true
            manualTimers.delete("SlaReminder")
          }),
        ),
      ),
    )
    fired = false
    manualTimers.set("SlaReminder", { deadline: now + 300_000, wake, fiber })
  }
  function cancel() {
    const timer = manualTimers.get("SlaReminder")
    if (timer) timer.fiber.interruptUnsafe()
    manualTimers.clear()
  }
  return {
    send(command: Parameters<typeof step>[1]) {
      const before = ticket
      ticket = step(ticket, command)
      if (before._tag === "Assigned" && ticket._tag !== "Assigned") cancel()
      if (before._tag !== "Assigned" && ticket._tag === "Assigned") arm()
    },
    advance(ms: number) {
      now += ms
      const timer = manualTimers.get("SlaReminder")
      if (!timer || timer.deadline > now) return Effect.void
      return Deferred.succeed(timer.wake, undefined).pipe(
        Effect.andThen(Fiber.join(timer.fiber)),
      )
    },
    read: () => ({
      ticket,
      deadline: manualTimers.get("SlaReminder")?.deadline,
      fired,
    }),
    cancel,
  }
}`,
  workflow: `import { Effect, Schema } from "effect"
import { Activity, DurableDeferred, Workflow } from "effect/workflow"

export const Fulfill = Workflow.make("Fulfill", {
  payload: { orderId: Schema.String },
  idempotencyKey: ({ orderId }) => orderId,
  error: Schema.String,
})
export const proceed = DurableDeferred.make("AfterCharge")

export function fulfillment(trace: string[], fail: boolean, replay: boolean) {
  const charge = Activity.make({
    name: "ChargeCard",
    success: Schema.String,
    execute: Effect.sync(() => {
      trace.push("ChargeCard")
      return "charge-42"
    }),
  })
  const reserve = Activity.make({
    name: "ReserveInventory",
    error: Schema.String,
    execute: Effect.gen(function* () {
      trace.push(fail ? "ReserveInventory · failed" : "ReserveInventory")
      if (fail) return yield* Effect.fail("Sold out")
    }),
  })
  const notify = Activity.make({
    name: "Notify",
    execute: Effect.sync(() => {
      trace.push("Notify")
    }),
  })
  const refund = (id: string) =>
    Effect.sync(() => {
      trace.push("Refund " + id)
    })
  return Fulfill.toLayer(() =>
    Effect.gen(function* () {
      const before = trace.length
      yield* Workflow.withCompensation(charge, refund)
      if (replay) {
        if (trace.length === before) trace.push("ChargeCard · memoized")
        yield* DurableDeferred.await(proceed)
      }
      yield* reserve
      yield* notify
    }),
  )
}`,
}
