import { Effect, Schema } from "effect"
import {
  Activity,
  HistoryDefault,
  Query,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"

const Pack = Activity.make("Pack", { success: Schema.String })
const parcelRules = Rules.of<typeof Parcel>()
class Parcel extends State.Compound<Parcel>()("Parcel") {
  static states = States.make(() => [Packing, Packed])
}
class Packing extends State.Atomic<Packing>()("Packing") {
  static rules = parcelRules(this, ({ invoke, on }) => [
    invoke(Pack),
    on(Pack.Done, Packed, ({ event }) => event.value),
  ])
}
class Packed extends State.Done<Packed>()("Packed", Schema.String) {}
export const parcel = Statechart.make(Parcel)

export const Hold = Schema.TaggedStruct("Hold", {})
export const Resume = Schema.TaggedStruct("Resume", {})
export const Close = Schema.TaggedStruct("Close", {})
const Charge = Activity.make("Charge", {
  input: Schema.Struct({ customer: Schema.String }),
  success: Schema.FiniteFromString,
})
const Remind = Timer.relative("Remind")
const orderRules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order", {
  customer: Schema.String,
  reminded: Schema.Boolean,
}) {
  static states = States.make(() => [Open, Held, Closed])
}
export class Open extends State.Parallel<Open>()("Open") {
  static states = States.make(() => [Payment, Delivery, Before])
  static rules = orderRules(this, ({ on }) => [on(Hold, Held)])
}
class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = orderRules(this, ({ invoke, on }) => [
    invoke(
      Charge,
      Query.gen(function* () {
        return { customer: (yield* Order).customer }
      }),
    ),
    on(Charge.Done, Paid, ({ event }) => ({ amount: event.value, receipt })),
  ])
}
export const receipt = "payment".repeat(256)
export class Paid extends State.Atomic<Paid>()("Paid", {
  amount: Schema.FiniteFromString,
  receipt: Schema.String,
}) {
  static rules = orderRules(this, ({ on }) => [on(Close, Closed, ({ state }) => state.amount)])
}
class Delivery extends State.Compound<Delivery>()("Delivery") {
  static states = States.make(() => [Preparing, Delivered])
}
class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = orderRules(this, ({ arm, spawn, on }) => [
    arm(Remind),
    spawn(parcel),
    on(Remind.Done).update(Order, () => ({ reminded: true })),
    on(parcel.Done, Delivered, ({ event }) => ({ label: event.value })),
  ])
}
export class Delivered extends State.Atomic<Delivered>()("Delivered", { label: Schema.String }) {}
class Before extends State.DeepHistory()("Before") {
  static default = HistoryDefault.make(this, () => Charging)
}
class Held extends State.Atomic<Held>()("Held") {
  static rules = orderRules(this, ({ on }) => [on(Resume, Before)])
}
class Closed extends State.Done<Closed>()("Closed", Schema.FiniteFromString) {}
export const order = Statechart.make(Order, {
  accepts: [Hold, Resume, Close],
  input: Schema.String,
  init: ({ input }) => [new Order({ customer: input, reminded: false })],
})

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Use = Activity.make("Use", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Holders = Use.each("Holders")
const deskRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Lending, Returned])
}
class Lending extends State.Atomic<Lending>()("Lending") {
  static rules = deskRules(this, ({ provide, invoke, on }) => [
    provide(Pool, { capacity: 1 }),
    invoke(Holders, () => ({
      first: { permit: Pool.acquire("first") },
      second: { permit: Pool.acquire("second") },
    })),
    on(Holders.MemberDone),
    on(Holders.MemberError),
    invoke(Use, () => ({ permit: Pool.acquire("third") })),
    on(Use.Done, Returned),
    on(Use.Error),
  ])
}
class Returned extends State.Done<Returned>()("Returned") {}
export const desk = Statechart.make(Desk)

const Send = Activity.make("Send", { success: Schema.FiniteFromString, error: Schema.String })
const Backoff = Retry.make("Backoff", { version: "one" })
const uploadRules = Rules.of<typeof Upload>()
class Upload extends State.Compound<Upload>()("Upload") {
  static states = States.make(() => [Sending, Sent, Failed])
}
class Sending extends State.Atomic<Sending>()("Sending") {
  static rules = uploadRules(this, ({ invoke, on }) => [
    invoke(Send).retry(Backoff),
    on(Send.Done, Sent, ({ event }) => event.value),
    on(Send.Error, Failed, ({ event }) => event.error),
  ])
}
class Sent extends State.Done<Sent>()("Sent", Schema.FiniteFromString) {}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const upload = Statechart.make(Upload)

export const Add = Schema.TaggedStruct("Add", { n: Schema.FiniteFromString })
export const Finish = Schema.TaggedStruct("Finish", {})
const tallyRules = Rules.of<typeof Tally>()
class Tally extends State.Compound<Tally>()("Tally") {
  static states = States.make(() => [Counting, Total])
}
class Counting extends State.Atomic<Counting>()("Counting", {
  n: Schema.FiniteFromString.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = tallyRules(this, ({ on }) => [
    on(Add).update(Counting, ({ state, event }) => ({ n: state.n + event.n })),
    on(Finish, Total, ({ state }) => state.n),
  ])
}
class Total extends State.Done<Total>()("Total", Schema.FiniteFromString) {}
export const tally = Statechart.make(Tally, {
  accepts: [Add, Finish],
})

const Alert = Schema.TaggedStruct("Alert", {})
const alarmRules = Rules.of<typeof Alarm>()
export const detail = "alert".repeat(256)
class Alarm extends State.Atomic<Alarm>()("Alarm", {
  detail: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(detail))),
}) {
  static rules = alarmRules(this, ({ entry }) => [entry().emit(Alert)])
}
export const alarm = Statechart.make(Alarm)

export const Write = Schema.TaggedStruct("Write", { text: Schema.String })
const noteRules = Rules.of<typeof Note>()
class Note extends State.Atomic<Note>()("Note", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  blanks: Schema.FiniteFromString.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = noteRules(this, ({ on }) => [
    // Both branches stay, so only the saved number tells which one ran.
    on(Write, ({ match }) =>
      match
        .when(
          ({ event }) => event.text !== "",
          (then) => then().update(Note, ({ event }) => ({ text: event.text })),
        )
        .orElse((then) => then().update(Note, ({ state }) => ({ blanks: state.blanks + 1 }))),
    ),
  ])
}
export const note = Statechart.make(Note, { accepts: [Write] })
export const text = "written".repeat(256)

export const Leaflet = Resource.make("Leaflet", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.eraseOnAcknowledged(Schema.String),
)
export const Read = Schema.TaggedStruct("Read", {})
const Print = Activity.make("Print", { success: Schema.Struct({ leaflet: Leaflet.Output }) })
const pressRules = Rules.of<typeof Press>()
class Press extends State.Atomic<Press>()("Press") {
  static rules = pressRules(this, ({ provide, invoke, on }) => [
    provide(Leaflet),
    invoke(Print),
    on(Print.Done),
    on(Print.Error),
    on(Read).acknowledge(Leaflet, () => ({ key: "leaflet", evidence: "read" })),
  ])
}
export const press = Statechart.make(Press, { accepts: [Read] })

export const Booth = Resource.make("Booth", { key: Schema.String, resource: Schema.String }).classify(
  Resource.ServiceClass.make(["gold", "basic"]),
)
const Take = Activity.make("Take", {
  input: Schema.Struct({ booth: Booth.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Takes = Take.each("Takes")
const studioRules = Rules.of<typeof Studio>()
class Studio extends State.Atomic<Studio>()("Studio") {
  static rules = studioRules(this, ({ provide, invoke, on }) => [
    provide(Booth, {
      capacity: 1,
      discipline: Resource.Discipline.weightedFair({ weights: { gold: 2, basic: 1 } }),
    }),
    // The second gold request arrives before the basic one, and its turn comes after it.
    invoke(Takes, () => ({
      first: { booth: Booth.acquire("first", { serviceClass: "gold" }) },
      second: { booth: Booth.acquire("second", { serviceClass: "gold" }) },
      third: { booth: Booth.acquire("third", { serviceClass: "basic" }) },
    })),
    on(Takes.MemberDone),
    on(Takes.MemberError),
  ])
}
export const studio = Statechart.make(Studio)
