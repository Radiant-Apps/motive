// Verbatim Playground programs from ./charts, checked by wave2b.test.ts.
export const sources = {
  activityDone01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ApprovalObserved = Schema.TaggedStruct("ApprovalObserved", { approvalCode: Schema.String })

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
})
const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted).emit(ApprovalObserved, ({ event }) => event.value),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted") {}

export const ReviewChart = Statechart.make(Review)`,
  activityDone02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ApprovalObserved = Schema.TaggedStruct("ApprovalObserved", { approvalCode: Schema.String })

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
})
const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted, ({ event }) => ({ approvalCode: event.value.approvalCode })).emit(
      ApprovalObserved,
      ({ event }) => event.value,
    ),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted", { approvalCode: Schema.String }) {}

export const ReviewChart = Statechart.make(Review)`,
  activityError01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { reason: Schema.String })
export const FailureObserved = Schema.TaggedStruct("FailureObserved", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
})

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
  error: ReviewUnavailable,
})
const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted, NeedsReview])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted),
    on(ReviewOrder.Error, NeedsReview).emit(FailureObserved, ({ event }) => ({
      error: event.error,
      cause: event.cause,
    })),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted") {}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview") {}

export const ReviewChart = Statechart.make(Review)`,
  activityError02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { reason: Schema.String })
export const FailureObserved = Schema.TaggedStruct("FailureObserved", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
})

export const ReviewOrder = Activity.make("ReviewOrder", {
  input: Schema.Struct({ orderId: Schema.String }),
  success: Schema.Struct({ approvalCode: Schema.String }),
  error: ReviewUnavailable,
})
const rules = Rules.of<typeof Review>()

export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, Accepted, NeedsReview])
}
export class Checking extends State.Atomic<Checking>()("Checking", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-42"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder, ({ state }) => ({ orderId: state.orderId })),
    on(ReviewOrder.Done, Accepted),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ reason: event.error.reason })).emit(
      FailureObserved,
      ({ event }) => ({ error: event.error, cause: event.cause }),
    ),
  ])
}
export class Accepted extends State.Atomic<Accepted>()("Accepted") {}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", { reason: Schema.String }) {}

export const ReviewChart = Statechart.make(Review)`,
  always01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Continue = Schema.TaggedStruct("Continue", {})

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Idle, Preparing, Ready])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Begin, Preparing)])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ on }) => [on(Continue, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const CheckoutChart = Statechart.make(Checkout, { accepts: [Begin, Continue] })`,
  always02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Idle, Preparing, Ready])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Begin, Preparing)])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ always }) => [always(Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const CheckoutChart = Statechart.make(Checkout, { accepts: Begin })`,
  always03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Idle, Preparing, Validating, Ready])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Begin, Preparing)])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ always }) => [always(Validating)])
}
export class Validating extends State.Atomic<Validating>()("Validating") {
  static rules = rules(this, ({ always }) => [always(Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const CheckoutChart = Statechart.make(Checkout, { accepts: Begin })`,
  emit01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", { orderId: Schema.String })
export const ReceiptRequested = Schema.TaggedStruct("ReceiptRequested", { orderId: Schema.String })

const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Pending, Approved])
}
export class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [on(Approve, Approved)])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}

export const OrderChart = Statechart.make(Order, { accepts: Approve })`,
  emit02: `import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Deferred, Effect, Layer, Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", { orderId: Schema.String })
export const ReceiptRequested = Schema.TaggedStruct("ReceiptRequested", { orderId: Schema.String })

const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Pending, Approved])
}
export class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [
    on(Approve, Approved).emit(ReceiptRequested, ({ event }) => ({ orderId: event.orderId })),
  ])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}

export const OrderChart = Statechart.make(Order, { accepts: Approve })

export interface Delivery {
  readonly event: typeof ReceiptRequested.Type
  readonly idempotencyKey: string
  readonly redelivery: "fresh" | "reclaimed" | "redriven"
}

export function receiptDesk() {
  const receipts = new Map<string, string>()
  const calls: Delivery[] = []
  function receive(delivery: Delivery) {
    return Effect.sync(() => {
      calls.push(delivery)
      if (!receipts.has(delivery.idempotencyKey))
        receipts.set(delivery.idempotencyKey, delivery.event.orderId)
    })
  }
  return { receipts, calls, receive }
}

export function approve(orderId: string, bound: boolean) {
  return Effect.gen(function* () {
    const desk = receiptDesk()
    const delivered = yield* Deferred.make<void>()
    const registration = bound
      ? OrderChart.toLayer({
          emits: {
            ReceiptRequested: ({ event, idempotencyKey, redelivery }) =>
              desk
                .receive({ event, idempotencyKey, redelivery })
                .pipe(Effect.andThen(Deferred.succeed(delivered, undefined))),
          },
        })
      : OrderChart.toLayer()
    const live = registration.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
    const snapshot = yield* Effect.gen(function* () {
      const order = (yield* OrderChart.client)(Statechart.id(orderId))
      yield* order.start()
      yield* order.send.Approve({ orderId })
      if (bound) yield* Deferred.await(delivered)
      return yield* order.snapshot
    }).pipe(Effect.provide(live), Effect.scoped)
    return { desk, snapshot }
  })
}`,
  entry01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const VisitGiftShop = Schema.TaggedStruct("VisitGiftShop", {})
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})

const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  lobbyEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Lobby, Gallery, GiftShop])
}
export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery), on(VisitGiftShop, GiftShop)])
}
export class Gallery extends State.Atomic<Gallery>()("Gallery") {
  static rules = rules(this, ({ on }) => [on(ReturnToLobby, Lobby)])
}
export class GiftShop extends State.Atomic<GiftShop>()("GiftShop") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, VisitGiftShop, ReturnToLobby],
})`,
  entry02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const VisitGiftShop = Schema.TaggedStruct("VisitGiftShop", {})
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})

const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  lobbyEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Lobby, Gallery, GiftShop])
}
export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ entry, on }) => [
    entry().update(Museum, ({ target }) => ({ lobbyEntries: target.lobbyEntries + 1 })),
    on(EnterGallery, Gallery),
    on(VisitGiftShop, GiftShop),
  ])
}
export class Gallery extends State.Atomic<Gallery>()("Gallery") {
  static rules = rules(this, ({ entry, on }) => [
    entry().update(Museum, ({ target }) => ({ galleryEntries: target.galleryEntries + 1 })),
    on(ReturnToLobby, Lobby),
  ])
}
export class GiftShop extends State.Atomic<GiftShop>()("GiftShop") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, VisitGiftShop, ReturnToLobby],
})`,
  eventSchemas01: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Refresh = Schema.TaggedStruct("Refresh", {})

const rules = Rules.of<typeof Board>()

export class Board extends State.Atomic<Board>()("Board") {
  static rules = rules(this, ({ on }) => [on(Refresh)])
}

export const BoardChart = Statechart.make(Board, { accepts: Refresh })`,
  eventSchemas02: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChangeMessage = Schema.TaggedStruct("ChangeMessage", {
  message: Schema.Trim.check(Schema.isNonEmpty()),
})

const rules = Rules.of<typeof Board>()

export class Board extends State.Atomic<Board>()("Board", {
  message: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Welcome"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(ChangeMessage).update(Board, ({ event }) => ({ message: event.message })),
  ])
}

export const BoardChart = Statechart.make(Board, { accepts: ChangeMessage })`,
  exit01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const WriteNote = Schema.TaggedStruct("WriteNote", { note: Schema.String })
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})
export const StepOutside = Schema.TaggedStruct("StepOutside", {})

const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  galleryExits: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  lastNote: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Lobby, Gallery, Courtyard])
}
export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}
export class Gallery extends State.Atomic<Gallery>()("Gallery", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ entry, on }) => [
    entry().update(Museum, ({ target }) => ({ galleryEntries: target.galleryEntries + 1 })),
    on(WriteNote).update(Gallery, ({ event }) => ({ note: event.note })),
    on(ReturnToLobby, Lobby),
    on(StepOutside, Courtyard),
  ])
}
export class Courtyard extends State.Atomic<Courtyard>()("Courtyard") {
  static rules = rules(this, ({ on }) => [on(ReturnToLobby, Lobby)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, WriteNote, ReturnToLobby, StepOutside],
})`,
  exit02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterGallery = Schema.TaggedStruct("EnterGallery", {})
export const WriteNote = Schema.TaggedStruct("WriteNote", { note: Schema.String })
export const ReturnToLobby = Schema.TaggedStruct("ReturnToLobby", {})
export const StepOutside = Schema.TaggedStruct("StepOutside", {})

const rules = Rules.of<typeof Museum>()

export class Museum extends State.Compound<Museum>()("Museum", {
  galleryEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  galleryExits: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  lastNote: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Lobby, Gallery, Courtyard])
}
export class Lobby extends State.Atomic<Lobby>()("Lobby") {
  static rules = rules(this, ({ on }) => [on(EnterGallery, Gallery)])
}
export class Gallery extends State.Atomic<Gallery>()("Gallery", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ entry, exit, on }) => [
    entry().update(Museum, ({ target }) => ({ galleryEntries: target.galleryEntries + 1 })),
    exit().update(Museum, ({ state, target }) => ({
      galleryExits: target.galleryExits + 1,
      lastNote: state.note,
    })),
    on(WriteNote).update(Gallery, ({ event }) => ({ note: event.note })),
    on(ReturnToLobby, Lobby),
    on(StepOutside, Courtyard),
  ])
}
export class Courtyard extends State.Atomic<Courtyard>()("Courtyard") {
  static rules = rules(this, ({ on }) => [on(ReturnToLobby, Lobby)])
}

export const MuseumChart = Statechart.make(Museum, {
  accepts: [EnterGallery, WriteNote, ReturnToLobby, StepOutside],
})`,
  internalDescendantTransitions01: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
export const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
export const DraftTimer = Timer.relative("DraftTimer")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Workspace])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Overview, Profile])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(DraftTimer),
    on(DraftTimer.Done),
    on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
  ])
}
export class Overview extends State.Atomic<Overview>()("Overview") {
  static rules = rules(this, ({ on }) => [on(SelectProfile, Profile)])
}
export class Profile extends State.Atomic<Profile>()("Profile") {}

export const EditorChart = Statechart.make(Editor, { accepts: [SaveDraft, SelectProfile] })

export const start = Simulator.make(EditorChart, { timers: { DraftTimer: "5 minutes" } })`,
  internalDescendantTransitions02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
export const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
export const DraftTimer = Timer.relative("DraftTimer")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Workspace])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Overview, Profile])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(DraftTimer),
    on(DraftTimer.Done),
    on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
    on(SelectProfile, Profile),
  ])
}
export class Overview extends State.Atomic<Overview>()("Overview") {}
export class Profile extends State.Atomic<Profile>()("Profile") {}

export const EditorChart = Statechart.make(Editor, { accepts: [SaveDraft, SelectProfile] })

export const start = Simulator.make(EditorChart, { timers: { DraftTimer: "5 minutes" } })`,
  match01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })

const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked, Denied])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [
    on(EnterCode, Unlocked).when(({ event }) => event.code === "1234"),
  ])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}
export class Denied extends State.Atomic<Denied>()("Denied") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: EnterCode })`,
  match02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
export const NewAttempt = Schema.TaggedStruct("NewAttempt", {})

const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked, Denied, Maintenance])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [
    on(EnterCode, ({ match }) =>
      match
        .when(
          ({ event }) => event.code === "9999",
          (then) => then(Maintenance),
        )
        .when(
          ({ event }) => event.code === "1234" || event.code === "9999",
          (then) => then(Unlocked),
        )
        .orElse((then) => then(Denied)),
    ),
  ])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {
  static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
}
export class Denied extends State.Atomic<Denied>()("Denied") {
  static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
}
export class Maintenance extends State.Atomic<Maintenance>()("Maintenance") {
  static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode, NewAttempt] })`,
  namedTimerOccurrences01: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})

export const Deadline = Timer.relative("Deadline", { input: Schema.Struct({ milliseconds: Milliseconds }) })

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Deadline, () => ({ milliseconds: 1400 })),
    on(Deadline.Done, Expired),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, {
  timers: {
    Deadline: ({ input }) => input.milliseconds,
  },
})`,
  namedTimerOccurrences02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {
  reminderMs: Milliseconds,
  expirationMs: Milliseconds,
})

export const Deadline = Timer.relative("Deadline", { input: Schema.Struct({ milliseconds: Milliseconds }) })
export const Reminder = Deadline.as("Reminder")
export const Expiration = Deadline.as("Expiration")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(BeginWaiting, Waiting, ({ event }) => ({
      reminderMs: event.reminderMs,
      expirationMs: event.expirationMs,
      reminded: false,
    })),
  ])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting", {
  reminderMs: Milliseconds,
  expirationMs: Milliseconds,
  reminded: Schema.Boolean,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder, ({ state }) => ({ milliseconds: state.reminderMs })),
    arm(Expiration, ({ state }) => ({ milliseconds: state.expirationMs })),
    on(Reminder.Done).update(Waiting, () => ({ reminded: true })),
    on(Expiration.Done, Expired),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, {
  timers: {
    Deadline: ({ input }) => input.milliseconds,
  },
})`,
  on01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const UnlockDoor = Schema.TaggedStruct("UnlockDoor", {})

const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {
  static rules = rules(this, ({ on }) => [on(UnlockDoor)])
}

export const DoorChart = Statechart.make(Door, { accepts: UnlockDoor })`,
  on02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const UnlockDoor = Schema.TaggedStruct("UnlockDoor", {})

const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(UnlockDoor, Unlocked)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const DoorChart = Statechart.make(Door, { accepts: UnlockDoor })`,
  raise01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Submit = Schema.TaggedStruct("Submit", { orderId: Schema.String })
export const RecordSubmission = Schema.TaggedStruct("RecordSubmission", { orderId: Schema.String })

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout", {
  recordedIds: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Editing, Submitted])
}
export class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [on(Submit, Submitted)])
}
export class Submitted extends State.Atomic<Submitted>()("Submitted") {
  static rules = rules(this, ({ on }) => [
    on(RecordSubmission).update(Checkout, ({ target, event }) => ({
      recordedIds: [...target.recordedIds, event.orderId],
    })),
  ])
}

export const CheckoutChart = Statechart.make(Checkout, { accepts: [Submit, RecordSubmission] })`,
  raise02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Submit = Schema.TaggedStruct("Submit", { orderId: Schema.String })
export const RecordSubmission = Schema.TaggedStruct("RecordSubmission", { orderId: Schema.String })

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout", {
  recordedIds: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Editing, Submitted])
}
export class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [
    on(Submit, Submitted).raise(RecordSubmission, ({ event }) => ({ orderId: event.orderId })),
  ])
}
export class Submitted extends State.Atomic<Submitted>()("Submitted") {
  static rules = rules(this, ({ on }) => [
    on(RecordSubmission).update(Checkout, ({ target, event }) => ({
      recordedIds: [...target.recordedIds, event.orderId],
    })),
  ])
}

export const CheckoutChart = Statechart.make(Checkout, { accepts: Submit })`,
  raise03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Submit = Schema.TaggedStruct("Submit", { orderId: Schema.String })
export const RecordSubmission = Schema.TaggedStruct("RecordSubmission", { orderId: Schema.String })

const rules = Rules.of<typeof Checkout>()

export class Checkout extends State.Compound<Checkout>()("Checkout", {
  recordedIds: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Editing, Submitted])
}
export class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [
    on(Submit, Submitted)
      .raise(RecordSubmission, ({ event }) => ({ orderId: event.orderId }))
      .raise(RecordSubmission, ({ event }) => ({ orderId: "audit:" + event.orderId })),
  ])
}
export class Submitted extends State.Atomic<Submitted>()("Submitted") {
  static rules = rules(this, ({ on }) => [
    on(RecordSubmission).update(Checkout, ({ target, event }) => ({
      recordedIds: [...target.recordedIds, event.orderId],
    })),
  ])
}

export const CheckoutChart = Statechart.make(Checkout, { accepts: Submit })`,
  reenter01: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
export const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
export const DraftTimer = Timer.relative("DraftTimer")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Workspace])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Overview, Profile])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(DraftTimer),
    on(DraftTimer.Done),
    on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
    on(SelectProfile, Profile),
  ])
}
export class Overview extends State.Atomic<Overview>()("Overview") {}
export class Profile extends State.Atomic<Profile>()("Profile") {}

export const EditorChart = Statechart.make(Editor, { accepts: [SaveDraft, SelectProfile] })

export const start = Simulator.make(EditorChart, { timers: { DraftTimer: "5 minutes" } })`,
  reenter02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
export const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
export const DraftTimer = Timer.relative("DraftTimer")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Workspace])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Overview, Profile])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(DraftTimer),
    on(DraftTimer.Done),
    on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
    on(SelectProfile, Profile).reenter(),
  ])
}
export class Overview extends State.Atomic<Overview>()("Overview") {}
export class Profile extends State.Atomic<Profile>()("Profile") {}

export const EditorChart = Statechart.make(Editor, { accepts: [SaveDraft, SelectProfile] })

export const start = Simulator.make(EditorChart, { timers: { DraftTimer: "5 minutes" } })`,
  restartAndCancel01: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
export const RestartDeadline = Schema.TaggedStruct("RestartDeadline", {})

export const Deadline = Timer.relative("Deadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Deadline),
    on(Deadline.Done, Expired),
    on(RestartDeadline).restart(Deadline),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: [BeginWaiting, RestartDeadline] })

export const start = Simulator.make(SessionChart, { timers: { Deadline: 1600 } })`,
  restartAndCancel02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
export const RestartDeadline = Schema.TaggedStruct("RestartDeadline", {})
export const CancelDeadline = Schema.TaggedStruct("CancelDeadline", {})

export const Deadline = Timer.relative("Deadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Deadline),
    on(Deadline.Done, Expired),
    on(RestartDeadline).restart(Deadline),
    on(CancelDeadline).cancel(Deadline),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, {
  accepts: [BeginWaiting, RestartDeadline, CancelDeadline],
})

export const start = Simulator.make(SessionChart, { timers: { Deadline: 1600 } })`,
  targetlessOn01: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Heartbeat = Schema.TaggedStruct("Heartbeat", {})
export const StartStream = Schema.TaggedStruct("StartStream", {})
export const Keepalive = Timer.relative("Keepalive")
const rules = Rules.of<typeof Connection>()

export class Connection extends State.Compound<Connection>()("Connection", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Connected, Disconnected])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Idle, Streaming])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Connection, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Keepalive),
    on(Keepalive.Done),
  ])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(StartStream, Streaming)])
}
export class Streaming extends State.Atomic<Streaming>()("Streaming") {}
export class Disconnected extends State.Atomic<Disconnected>()("Disconnected") {
  static rules = rules(this, ({ on }) => [on(Heartbeat)])
}

export const ConnectionChart = Statechart.make(Connection, { accepts: [Heartbeat, StartStream] })

export const start = Simulator.make(ConnectionChart, { timers: { Keepalive: "1 minute" } })`,
  targetlessOn02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Heartbeat = Schema.TaggedStruct("Heartbeat", {})
export const StartStream = Schema.TaggedStruct("StartStream", {})
export const Keepalive = Timer.relative("Keepalive")
const rules = Rules.of<typeof Connection>()

export class Connection extends State.Compound<Connection>()("Connection", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Connected, Disconnected])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Idle, Streaming])
  static rules = rules(this, ({ arm, entry, on }) => [
    entry().update(Connection, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Keepalive),
    on(Keepalive.Done),
    on(Heartbeat),
  ])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(StartStream, Streaming)])
}
export class Streaming extends State.Atomic<Streaming>()("Streaming") {}
export class Disconnected extends State.Atomic<Disconnected>()("Disconnected") {
  static rules = rules(this, ({ on }) => [on(Heartbeat)])
}

export const ConnectionChart = Statechart.make(Connection, { accepts: [Heartbeat, StartStream] })

export const start = Simulator.make(ConnectionChart, { timers: { Keepalive: "1 minute" } })`,
  timerDone01: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})

export const IdleDeadline = Timer.relative("IdleDeadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [arm(IdleDeadline), on(IdleDeadline.Done)])
}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, { timers: { IdleDeadline: 1300 } })`,
  timerDone02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})

export const IdleDeadline = Timer.relative("IdleDeadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [arm(IdleDeadline), on(IdleDeadline.Done, Expired)])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, { timers: { IdleDeadline: 1300 } })`,
  timerInputs01: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})

export const IdleDeadline = Timer.relative("IdleDeadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [arm(IdleDeadline), on(IdleDeadline.Done, Expired)])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, { timers: { IdleDeadline: 1600 } })`,
  timerInputs02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Milliseconds = Schema.Finite.check(Schema.isGreaterThan(0))
export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", { milliseconds: Milliseconds })
export const ChangeDelay = Schema.TaggedStruct("ChangeDelay", { milliseconds: Milliseconds })
export const RestartDeadline = Schema.TaggedStruct("RestartDeadline", {})

export const IdleDeadline = Timer.relative("IdleDeadline", {
  input: Schema.Struct({ milliseconds: Milliseconds }),
})

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(BeginWaiting, Waiting, ({ event }) => ({ milliseconds: event.milliseconds })),
  ])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting", { milliseconds: Milliseconds }) {
  static rules = rules(this, ({ arm, on }) => [
    arm(IdleDeadline, ({ state }) => ({ milliseconds: state.milliseconds })),
    on(IdleDeadline.Done, Expired),
    on(ChangeDelay).update(Waiting, ({ event }) => ({ milliseconds: event.milliseconds })),
    on(RestartDeadline).restart(IdleDeadline),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, {
  accepts: [BeginWaiting, ChangeDelay, RestartDeadline],
})

export const start = Simulator.make(SessionChart, {
  timers: {
    IdleDeadline: ({ input }) => input.milliseconds,
  },
})`,
  timersAndArm01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
export const Expire = Schema.TaggedStruct("Expire", {})

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ on }) => [on(Expire, Expired)])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}

export const SessionChart = Statechart.make(Session, { accepts: [BeginWaiting, Expire] })`,
  timersAndArm02: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})

export const IdleDeadline = Timer.relative("IdleDeadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [arm(IdleDeadline), on(IdleDeadline.Done)])
}

export const SessionChart = Statechart.make(Session, { accepts: BeginWaiting })

export const start = Simulator.make(SessionChart, { timers: { IdleDeadline: 1600 } })`,
  timersAndArm03: `import { Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginWaiting = Schema.TaggedStruct("BeginWaiting", {})
export const Complete = Schema.TaggedStruct("Complete", {})

export const IdleDeadline = Timer.relative("IdleDeadline")

const rules = Rules.of<typeof Session>()

export class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired, Completed])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(BeginWaiting, Waiting)])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(IdleDeadline),
    on(IdleDeadline.Done, Expired),
    on(Complete, Completed),
  ])
}
export class Expired extends State.Atomic<Expired>()("Expired") {}
export class Completed extends State.Atomic<Completed>()("Completed") {}

export const SessionChart = Statechart.make(Session, { accepts: [BeginWaiting, Complete] })

export const start = Simulator.make(SessionChart, { timers: { IdleDeadline: 1600 } })`,
  update01: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChangeMessage = Schema.TaggedStruct("ChangeMessage", { message: Schema.String })

const rules = Rules.of<typeof Sign>()

export class Sign extends State.Atomic<Sign>()("Sign", {
  message: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Welcome"))),
  revision: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  foldedMessage: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [on(ChangeMessage)])
}

export const SignChart = Statechart.make(Sign, { accepts: ChangeMessage })`,
  update02: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChangeMessage = Schema.TaggedStruct("ChangeMessage", { message: Schema.String })

const rules = Rules.of<typeof Sign>()

export class Sign extends State.Atomic<Sign>()("Sign", {
  message: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Welcome"))),
  revision: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  foldedMessage: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(ChangeMessage).update(Sign, ({ event }) => ({ message: event.message })),
  ])
}

export const SignChart = Statechart.make(Sign, { accepts: ChangeMessage })`,
  update03: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChangeMessage = Schema.TaggedStruct("ChangeMessage", { message: Schema.String })

const rules = Rules.of<typeof Sign>()

export class Sign extends State.Atomic<Sign>()("Sign", {
  message: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Welcome"))),
  revision: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  foldedMessage: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(ChangeMessage)
      .update(Sign, ({ event }) => ({ message: event.message }))
      .update(Sign, ({ target }) => ({ foldedMessage: target.message, revision: target.revision + 1 })),
  ])
}

export const SignChart = Statechart.make(Sign, { accepts: ChangeMessage })`,
}
