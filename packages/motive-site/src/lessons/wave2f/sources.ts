// Generated from wave2f/charts. Refresh with wave2f.test.ts --update.
export const sources = {
  authority: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Permit = Schema.TaggedStruct("Permit", { api: Schema.Boolean, identity: Schema.Boolean })
const rules = Rules.of<typeof Revision>()
export class Revision extends State.Atomic<Revision>()("Revision", {
  api: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
  identity: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Permit).update(Revision, ({ event }) => ({
      api: event.api,
      identity: event.identity,
    })),
  ])
}
export const chart = Statechart.make(Revision, { accepts: [Permit] })`,
  badge: `import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Effect, Layer, Option, Schema, Stream } from "effect"

const Publish = Schema.TaggedStruct("Publish", { text: Schema.String })
const AccessDenied = Schema.TaggedStruct("AccessDenied", {})
const rules = Rules.of<typeof Board>()
export class Board extends State.Atomic<Board>()("Board", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Open"))),
}) {
  static rules = rules(this, ({ on }) => [on(Publish).update(Board, ({ event }) => ({ text: event.text }))])
}
export const chart = Statechart.make(Board, { accepts: [Publish] })
const text = chart.select(
  Query.gen(function* () {
    return (yield* Board).text
  }),
)

export function policy(canRead: () => boolean) {
  return View.make(chart)
    .withView("badge", text, {
      schema: Schema.String,
      error: AccessDenied,
      authorize: () => (canRead() ? Effect.void : Effect.fail(AccessDenied.make({}))),
    })
    .withSend(Publish)
}
const live = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export function compare(next: string, revoke: boolean, otherBoard: boolean) {
  return Effect.gen(function* () {
    let allowed = true
    const surface = policy(() => allowed)
    const id: string = "main"
    const board = (yield* chart.client)(Statechart.id(id))
    yield* board.start()
    const writer = View.bind(surface, yield* StatechartEngine.StatechartEngine, id)
    const reader = yield* View.client(surface, id)
    const before = yield* board.snapshot
    const observed: string[] = []
    const publish = Effect.gen(function* () {
      allowed = !revoke
      const receipt = yield* writer.send.Publish({ text: next })
      const after = otherBoard ? { ...receipt.position, instance: "annex" } : receipt.position
      const read = yield* reader.read("badge", { after, positioned: true }).pipe(Effect.result)
      return { receipt, read, frame: yield* board.snapshot }
    })
    const writes: Effect.Success<typeof publish>[] = []
    // Commit inside the first delivery, with the subscription already open.
    // Close after the next frame by interrupting the private instance.
    const stream = yield* reader.observe("badge", { positioned: true }).pipe(
      Stream.runForEach((frame) =>
        Effect.gen(function* () {
          observed.push(Option.getOrElse(frame.value, () => "absent") + " #" + frame.position.seq)
          if (writes.length) return
          writes.push(yield* publish)
          yield* board.interrupt
        }),
      ),
      Effect.result,
    )
    const write = writes[0]
    if (!write) throw Error("No initial delivery")
    return { before, observed, stream, ...write }
  }).pipe(Effect.provide(live))
}`,
  batch: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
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
export const AuditChart = Statechart.make(Audit)`,
  cohort: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const Select = Schema.TaggedStruct("Select", { keys: Schema.Array(Schema.String) })
export const Watch = Activity.make("Watch", {
  input: Schema.String,
  success: Schema.Void,
})
export const Watches = Watch.each("Watches")
const rules = Rules.of<typeof Inbox>()
export class Inbox extends State.Atomic<Inbox>()("Inbox", {
  keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["a", "b"]))),
}) {
  static rules = rules(this, ({ on, invoke }) => [
    invoke(Watches, ({ state }) => new Map(state.keys.map((key) => [key, key]))),
    on(Select).update(Inbox, ({ event }) => ({ keys: event.keys })),
    on(Watches.Settled),
    on(Watches.Empty),
  ])
}
export const InboxChart = Statechart.make(Inbox, { accepts: [Select] })`,
  confirmation: `import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import type * as ChartAdapter from "@radiantops/motive-ui-effect"
import { Effect, Layer, Schema } from "effect"

const Audit = Schema.TaggedStruct("Audit", {})
const rules = Rules.of<typeof Counter>()
export class Counter extends State.Atomic<Counter>()("Counter") {
  static rules = rules(this, ({ on }) => [on(Audit)])
}
export const chart = Statechart.make(Counter, { accepts: [Audit] })
const label = chart.select(Query.of<string>("Open"))
const surface = View.make(chart)
  .withView("label", label, { schema: Schema.String, error: Schema.Never })
  .withSend(Audit)
const live = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const confirm = ({ fromClient, fromView }: typeof ChartAdapter) =>
  Effect.gen(function* () {
    const id = Statechart.id("front")
    const client = (yield* chart.client)(id)
    yield* client.start()
    const before = yield* client.snapshot
    const local = fromClient(client)
    const handle = yield* View.client(surface, id)
    const badge = fromView(surface, handle, "label")
    const receipt = yield* badge.send.Audit()
    const confirmed = yield* badge.readAfter(receipt.position)
    return {
      before,
      confirmed,
      receipt,
      key: local.key,
      frame: yield* client.snapshot,
      restore: badge.restore,
      dropPrevious: badge.dropPrevious,
    }
  }).pipe(Effect.provide(live))`,
  deadline: `import { Activity, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"
export const Lookup = Activity.make("Lookup", { success: Schema.String })
export const Deadline = Timer.relative("Deadline")
const rules = Rules.of<typeof Search>()
export class Search extends State.Compound<Search>()("Search") {
  static states = States.make(() => [Waiting, Found, Expired])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ invoke, arm, on }) => [
    invoke(Lookup),
    arm(Deadline),
    on(Lookup.Done, Found, ({ event }) => ({ name: event.value })),
    on(Deadline.Done, Expired),
  ])
}
export class Found extends State.Atomic<Found>()("Found", { name: Schema.String }) {}
export class Expired extends State.Atomic<Expired>()("Expired") {}
export const SearchChart = Statechart.make(Search)
const timers = { Deadline: 1000 }
export const start = Simulator.make(SearchChart, { timers })
export const fork = (run: Simulator.Simulator<typeof SearchChart>) =>
  Simulator.fromSnapshot(SearchChart, run.snapshot, { timers, startAt: run.now })`,
  desk: `import { type Migration, Component, Namespace, Rules, State, Statechart, States } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"
const Approve = Schema.TaggedStruct("Approve", {})
const Review = Component.make(({ namespace }) => {
  const events = namespace(Schema.Union([Approve]))
  const rules = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting, Approved])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [on(events.Approve, Approved)])
  }
  class Approved extends State.Atomic<Approved>()("Approved") {}
  return Review
})
export class Desk extends State.Parallel<Desk>()("Desk") {
  static stableId = "review-desk"
  static states = States.make(() => [Legal, Editorial])
}
export class Legal extends Review.as<Legal>()("Legal") {}
export class Editorial extends Review.as<Editorial>()("Editorial") {}
export const DeskChart = Statechart.make(Desk, {
  accepts: [Legal.events.Approve, Editorial.events.Approve],
})
export const manifest: Migration.Manifest = compile(DeskChart).manifest
export const legal = Namespace.prepare(Legal.events.Approve, Approve.make({}))
export const editorial = Namespace.prepare(Editorial.events.Approve, Approve.make({}))`,
  drain: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Drain = Schema.TaggedStruct("Drain", {})
export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Pipeline>()
export class Pipeline extends State.Compound<Pipeline>()("Pipeline") {
  static states = States.make(() => [Ready, FirstHop, SecondHop, Settled])
}
export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Drain, FirstHop).raise(Finish)])
}
export class FirstHop extends State.Atomic<FirstHop>()("FirstHop") {
  static rules = rules(this, ({ always }) => [always(SecondHop)])
}
export class SecondHop extends State.Atomic<SecondHop>()("SecondHop") {
  static rules = rules(this, ({ on }) => [on(Finish, Settled)])
}
export class Settled extends State.Atomic<Settled>()("Settled") {}
export const PipelineChart = Statechart.make(Pipeline, { accepts: [Drain] })`,
  editor: `import { HistoryDefault, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Schema } from "effect"
export const Events = Schema.TaggedUnion({
  Edit: {},
  Write: { text: Schema.String },
  Pause: {},
  Ordinary: {},
  Shallow: {},
  Deep: {},
})
const { Edit, Write, Pause, Ordinary, Shallow, Deep } = Events.cases
export const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()
export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Workspace, Away])
}
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Browsing, Editing, LastTab, LastDraft])
  static rules = rules(this, ({ on }) => [on(Pause, Away)])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(Edit, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing") {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ arm, on }) => [arm(Autosave), on(Autosave.Done)])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(Write, Body, ({ event }) => ({ text: event.text }))])
}
export class Body extends State.Atomic<Body>()("Body", { text: Schema.String }) {}
export class LastTab extends State.ShallowHistory()("LastTab") {
  static default = HistoryDefault.make(this, () => Browsing)
}
export class LastDraft extends State.DeepHistory()("LastDraft") {
  static default = HistoryDefault.make(this, () => Browsing)
}
export class Away extends State.Atomic<Away>()("Away") {
  static rules = rules(this, ({ on }) => [
    on(Ordinary, Workspace),
    on(Shallow, LastTab),
    on(Deep, LastDraft),
  ])
}
export const EditorChart = Statechart.make(Editor, { accepts: Events })
export const timers = { Autosave: 30_000 }`,
  host: `import { StatechartEngine, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Open, Assigned])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })
const registrations = TicketChart.toLayer()
const beforeServe = Effect.gen(function* () {
  const ticket = (yield* TicketChart.client)(Statechart.id("ticket-42"))
  return yield* ticket.start()
})
const local = registrations.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const rehearsal = beforeServe.pipe(Effect.provide(local), Effect.scoped)`,
  imports: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Inspect = Schema.TaggedStruct("Inspect", { specifier: Schema.NonEmptyString })
const core = Effect.succeed("@radiantops/motive")
const rules = Rules.of<typeof ImportPath>()
export class ImportPath extends State.Atomic<ImportPath>()("ImportPath", {
  specifier: Schema.String.pipe(Schema.withConstructorDefault(core)),
}) {
  static rules = rules(this, ({ on }) => [
    on(Inspect).update(ImportPath, ({ event }) => ({ specifier: event.specifier })),
  ])
}
export const chart = Statechart.make(ImportPath, { accepts: [Inspect] })`,
  join: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Approve = Schema.TaggedStruct("Approve", {})
export const Reject = Schema.TaggedStruct("Reject", {})
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checks, Report])
}
export class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Legal, Editorial])
  static rules = rules(this, ({ on }) => [
    on(State.done(Checks), Report, ({ event }) => ({
      legal: event.value.Legal._tag,
      editorial: event.value.Editorial._tag,
    })),
  ])
}
export class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [Reading, Approved])
}
export class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = rules(this, ({ on }) => [on(Approve, Approved)])
}
export class Approved extends State.Done<Approved>()("Approved") {}
export class Editorial extends State.Compound<Editorial>()("Editorial") {
  static states = States.make(() => [Editing, Rejected])
}
export class Editing extends State.Atomic<Editing>()("Editing") {
  static rules = rules(this, ({ on }) => [on(Reject, Rejected, () => "typo")])
}
export class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
export class Report extends State.Atomic<Report>()("Report", {
  legal: Schema.String,
  editorial: Schema.String,
}) {}
export const ReviewChart = Statechart.make(Review, { accepts: [Approve, Reject] })`,
  lifecycle: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Finish = Schema.TaggedStruct("Finish", {})
export const Fail = Schema.TaggedStruct("Fail", {})
export const Crash = Schema.TaggedStruct("Crash", {})
export const Watch = Activity.make("Watch", { success: Schema.Void })
const rules = Rules.of<typeof Job>()
export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Active, Published, Rejected])
}
export class Active extends State.Compound<Active>()("Active") {
  static states = States.make(() => [Working, Broken])
  static rules = rules(this, ({ on }) => [on(State.error(Active)).escalate()])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watch),
    on(Watch.Done),
    on(Finish, Published),
    on(Fail, Rejected, () => "invalid"),
    on(Crash, Broken, () => "lost connection"),
  ])
}
export class Broken extends State.Error<Broken>()("Broken", Schema.String) {}
export class Published extends State.Done<Published>()("Published") {}
export class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
export const JobChart = Statechart.make(Job, { accepts: [Finish, Fail, Crash] })`,
  loop: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Drain = Schema.TaggedStruct("Drain", {})
const rules = Rules.of<typeof Pipeline>()
export class Pipeline extends State.Compound<Pipeline>()("Pipeline") {
  static states = States.make(() => [Ready, FirstHop, SecondHop])
}
export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Drain, FirstHop)])
}
export class FirstHop extends State.Atomic<FirstHop>()("FirstHop") {
  static rules = rules(this, ({ always }) => [always(SecondHop)])
}
export class SecondHop extends State.Atomic<SecondHop>()("SecondHop") {
  static rules = rules(this, ({ always }) => [always(FirstHop)])
}
export const PipelineChart = Statechart.make(Pipeline, { accepts: [Drain] })`,
  order01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", {})

const rules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Reviewing, Confirmed])
}

export class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ on }) => [on(ConfirmOrder, Confirmed)])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {}
export const OrderChart = Statechart.make(Order, { accepts: [ConfirmOrder] })`,
  order02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", { orderId: Schema.String })

const rules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pending"))),
}) {
  static states = States.make(() => [Reviewing, Confirmed])
}

export class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ on }) => [
    on(ConfirmOrder, Confirmed).update(Order, ({ event }) => ({
      orderId: event.orderId,
    })),
  ])
}

export class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {}
export const OrderChart = Statechart.make(Order, { accepts: [ConfirmOrder] })`,
  order03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", { orderId: Schema.String })
export const Rush = Schema.TaggedStruct("Rush", {})
const rules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pending"))),
  audit: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Checks, Confirmed])
}
export class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Reviewing, Stock])
}
export class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ on, exit }) => [
    exit().update(Order, ({ target }) => ({ audit: [...target.audit, "exit"] })),
    on(Rush, Confirmed),
    on(ConfirmOrder, Confirmed).update(Order, ({ event, target }) => ({
      orderId: event.orderId,
      audit: [...target.audit, "transition"],
    })),
  ])
}
export class Stock extends State.Atomic<Stock>()("Stock", {
  held: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [on(Rush).update(Stock, () => ({ held: true }))])
}
export class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {
  static rules = rules(this, ({ entry }) => [
    entry().update(Order, ({ target }) => ({ audit: [...target.audit, "entry"] })),
  ])
}
export const OrderChart = Statechart.make(Order, { accepts: [ConfirmOrder, Rush] })`,
  pair: `import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Events = Schema.TaggedUnion({ Forward: {}, Pause: {}, Shallow: {}, Deep: {} })
const { Forward, Pause, Shallow, Deep } = Events.cases
const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Pair, Hidden])
}
export class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [A, B, ShallowPair, DeepPair])
  static rules = rules(this, ({ on }) => [on(Pause, Hidden)])
}
export class A extends State.Compound<A>()("A") {
  static states = States.make(() => [A0, A1])
}
export class A0 extends State.Atomic<A0>()("A0") {
  static rules = rules(this, ({ on }) => [on(Forward, A1)])
}
export class A1 extends State.Atomic<A1>()("A1") {}
export class B extends State.Compound<B>()("B") {
  static states = States.make(() => [B0, B1])
}
export class B0 extends State.Atomic<B0>()("B0") {
  static rules = rules(this, ({ on }) => [on(Forward, B1)])
}
export class B1 extends State.Atomic<B1>()("B1") {}
export class ShallowPair extends State.ShallowHistory()("ShallowPair") {
  static default = HistoryDefault.make(this, () => A0)
}
export class DeepPair extends State.DeepHistory()("DeepPair") {
  static default = HistoryDefault.make(this, () => B0)
}
export class Hidden extends State.Atomic<Hidden>()("Hidden") {
  static rules = rules(this, ({ on }) => [on(Shallow, ShallowPair), on(Deep, DeepPair)])
}
export const DeskChart = Statechart.make(Desk, { accepts: Events })`,
  panel: `import { Query, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import type * as ChartAdapter from "@radiantops/motive-ui-effect"
import type * as Testing from "@radiantops/motive-ui-effect/testing"
import { Cause, Effect, Layer, Option, Schema } from "effect"
import type * as Reactivity from "effect/reactivity"

const Assign = Schema.TaggedStruct("Assign", {})
const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Vacant, Assigned])
}
class Vacant extends State.Atomic<Vacant>()("Vacant") {
  static rules = rules(this, ({ on }) => [on(Assign, Assigned)])
}
class Assigned extends State.Atomic<Assigned>()("Assigned") {}
export const chart = Statechart.make(Desk, { accepts: [Assign] })
const owner = chart.at(Assigned).select(Query.of<string>("Sam"))
const cases = {
  initial: () => "Loading",
  failure: () => "Unavailable",
  absent: () => "Assign",
  present: (name: string) => name,
}
// Both components read the same selection but own different lifetimes.
export function connect(
  { ChartUI, fromClient }: typeof ChartAdapter,
  { AsyncResult, AtomRegistry }: typeof Reactivity,
  { expectSend, layer, play, scene }: typeof Testing,
) {
  function render(status: "initial" | "failure" | "absent" | "present") {
    const success = AsyncResult.success(Option.some("Sam"))
    const result =
      status === "failure"
        ? AsyncResult.failure(Cause.fail("Denied"), {
            previousSuccess: Option.some(success),
          })
        : status === "initial"
          ? AsyncResult.initial()
          : status === "absent"
            ? AsyncResult.success(Option.none<string>())
            : success
    return ChartUI.render(result, cases)
  }

  const panels = Effect.gen(function* () {
    const id = Statechart.id("ui")
    const client = (yield* chart.client)(id)
    yield* client.start()
    const desk = fromClient(client)
    const Borrowed = ChartUI.view({
      name: "Borrowed",
      chart: desk,
      reads: { owner: desk.observe(owner) },
      view: (h, send) => {
        const label = ChartUI.render(h.reads.owner, cases)
        return h.button.on("click", send.Assign()).children(label)
      },
    })
    const stopped: string[] = []
    const watch = Layer.effectDiscard(
      Effect.gen(function* () {
        const engine = yield* StatechartEngine.StatechartEngine
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            const last = yield* engine.snapshot(chart.name, id).pipe(Effect.orDie)
            stopped.push(last._tag)
          }),
        )
      }),
    )
    const registration = chart.toLayer()
    const Private = ChartUI.mounted({
      name: "Private",
      chart,
      layer: Layer.merge(registration, watch),
      reads: { owner },
      view: (h, send) => {
        const label = ChartUI.render(h.reads.owner, cases)
        return h.button.on("click", send.Assign()).children(label)
      },
    })
    return { client, Private, Borrowed, stopped, desk }
  })
  const live = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

  type PanelLayer = Layer.Layer<never, Error, Reactivity.AtomRegistry.AtomRegistry>
  const unmount = Effect.gen(function* () {
    const { client, Private, Borrowed, stopped, desk } = yield* panels
    const initial = yield* client.snapshot
    const local: PanelLayer = Private.layer!({}, [])
    const shared: PanelLayer = Borrowed.layer!({}, [])
    yield* Effect.scoped(Layer.build(local))
    yield* Effect.scoped(Effect.provide(desk.send.Assign(), shared))
    return {
      initial,
      stopped,
      frame: yield* client.snapshot,
      deferred: !Private.layerOnServer,
      restore: Borrowed.definition.restore,
    }
  }).pipe(Effect.provide(Layer.merge(live, AtomRegistry.layer)))

  const compare = Effect.gen(function* () {
    const { client, Private, Borrowed, stopped } = yield* panels
    const initial = yield* client.snapshot
    const preview = yield* scene(Private, {}, initial)
    expectSend(preview.click("Assign"), Assign.make({})).expectNone()
    const mounted = yield* Effect.scoped(
      Effect.gen(function* () {
        const local = yield* play(Private, {})
        yield* local.click("Assign")
        return local.root.text()
      }),
    )
    const untouched = yield* client.snapshot
    const model = yield* Effect.scoped(
      Effect.gen(function* () {
        const shared = yield* play(Borrowed, {})
        yield* shared.click("Assign")
        return shared.root.model()
      }),
    )
    return {
      initial,
      mounted,
      stopped,
      untouched,
      model,
      restore: Borrowed.definition.restore,
      frame: yield* client.snapshot,
    }
  }).pipe(Effect.provide(live.pipe(Layer.provideMerge(layer))), Effect.scoped)

  return { chart, render, unmount, compare }
}`,
  probe: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Probe = Schema.TaggedStruct("Probe", { local: Schema.Boolean, fallback: Schema.Boolean })
export const Refuse = Schema.TaggedStruct("Refuse", {})
const rules = Rules.of<typeof Receiver>()
export class Receiver extends State.Compound<Receiver>()("Receiver") {
  static states = States.make(() => [Listening, Routed])
  static rules = rules(this, ({ on }) => [on(Probe, Routed).when(({ event }) => event.fallback)])
}
export class Listening extends State.Atomic<Listening>()("Listening") {
  static rules = rules(this, ({ on }) => [on(Probe).when(({ event }) => event.local)])
}
export class Routed extends State.Atomic<Routed>()("Routed") {
  static rules = rules(this, ({ on }) => [on(Refuse, Listening)])
}
export const ReceiverChart = Statechart.make(Receiver, { accepts: [Probe, Refuse] })`,
  retry: `import { Activity, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"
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
  ])
}
export class Sent extends State.Done<Sent>()("Sent") {}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const MailChart = Statechart.make(Mail)
export const binding = (record: (attempt: number) => void) =>
  MailChart.registration({
    activities: {
      Deliver: Deliver.of(() =>
        Effect.gen(function* () {
          const attempt = yield* Runtime.CurrentAttempt
          record(attempt)
          return yield* Effect.fail("unavailable")
        }),
      ),
    },
    retries: { RetryOnce: () => ({ times: 1 }) },
  })`,
  routes: `import { StatechartEngine, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import { type Component, Route, Router } from "effect/ui"
import { BrowserRouter, type Html, HtmlHydrate } from "effect/ui/html"
export const Routes = Route.union({
  Inbox: Route.make("/tickets"),
  Detail: Route.make("/tickets/:id", { params: { id: Schema.String } }),
  Notes: Route.make("/tickets/:id/notes", {
    params: { id: Schema.String },
    search: { filter: Schema.optionalKey(Schema.String) },
  }),
})
export const server = (url: string) => Router.static({ routes: Routes, url })
export const browser = (host: Window) =>
  BrowserRouter.layer({ routes: Routes, window: host, restore: false })

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
export const TypeNote = Schema.TaggedStruct("TypeNote", {})
const rules = Rules.of<typeof Page>()
export class Page extends State.Compound<Page>()("Page") {
  static states = States.make(() => [Clean, Dirty])
}
export class Clean extends State.Atomic<Clean>()("Clean") {
  static rules = rules(this, ({ on }) => [on(TypeNote, Dirty)])
}
export class Dirty extends State.Atomic<Dirty>()("Dirty") {}
export const PageChart = Statechart.make(Page, { accepts: [TypeNote] })
export const pageLive = PageChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const mountPage = Effect.gen(function* () {
  const page = (yield* PageChart.client)(Statechart.id("notes"))
  yield* page.start()
  return page
})
const ticketRules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Open, Assigned])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = ticketRules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })

export function hydrate<M, Msg, Events>(
  app: Component.Members<
    string,
    { route: typeof Routes.Type },
    M,
    Msg,
    Events,
    Router.Services,
    Html.Elements,
    unknown
  >,
  container: Element,
  host: Window,
  state: Readonly<Record<string, unknown>>,
) {
  return Effect.gen(function* () {
    const services = yield* Layer.build(browser(host))
    const { route } = yield* Router.props(Routes).pipe(Effect.provideContext(services))
    const root = yield* HtmlHydrate.hydrateEffect(app, Effect.succeed({ route }), container, state).pipe(
      Effect.provideContext(services),
    )
    yield* root.adopted
    return root
  })
}

export default TicketChart`,
  scxml: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Advance = Schema.TaggedStruct("Advance", {})
export const Leave = Schema.TaggedStruct("Leave", {})
const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Pair, Sent, Archived])
}
export class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Left, Right])
}
export class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [Draft, Ready])
  static rules = rules(this, ({ on }) => [on(Leave, Sent)])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [on(Advance, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}
export class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Cold, Warm])
  static rules = rules(this, ({ on }) => [on(Leave, Archived)])
}
export class Cold extends State.Atomic<Cold>()("Cold") {
  static rules = rules(this, ({ on }) => [on(Advance, Warm)])
}
export class Warm extends State.Atomic<Warm>()("Warm") {}
export class Sent extends State.Atomic<Sent>()("Sent") {}
export class Archived extends State.Atomic<Archived>()("Archived") {}
export const DeskChart = Statechart.make(Desk, { accepts: [Advance, Leave] })`,
  shed01: `import { State, Statechart } from "@radiantops/motive"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed") {}

// The panel assembles this single declaration for inspection.
export const ShedChart = Statechart.make(Bikeshed)`,
  shed02: `import { State, Statechart } from "@radiantops/motive"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed") {}

// An empty list means callers cannot send commands yet.
export const ShedChart = Statechart.make(Bikeshed, { accepts: [] })`,
  shed03: `import { State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed") {}

export const ShedChart = Statechart.make(Bikeshed)
export const live = ShedChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const start = Effect.gen(function* () {
  const client = yield* ShedChart.client
  const east = client(Statechart.id("east"))
  const west = client(Statechart.id("west"))
  const first = yield* east.start()
  yield* west.start()
  return { east, west, first }
})`,
  shed04: `import { Simulator, type Snapshot, State, Statechart } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"

export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed", {
  color: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pine"))),
}) {}

export const ShedChart = Statechart.make(Bikeshed)
export const pair = Effect.gen(function* () {
  const east = yield* Simulator.make(ShedChart, { name: "east" })
  const west = yield* Simulator.make(ShedChart, { name: "west" })
  const saved = east.snapshot
  return { east, west, saved }
})
export const color = (snapshot: Snapshot.Frame) => {
  return Option.getOrThrow(snapshot.at(Bikeshed)).color
}`,
  shed05: `import { Simulator, type Snapshot, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
export const PaintColor = Schema.Literals(["cobalt", "amber", "sage"])
export const Paint = Schema.TaggedStruct("Paint", { color: PaintColor })
const rules = Rules.of<typeof Bikeshed>()
export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed", {
  color: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pine"))),
}) {
  static rules = rules(this, ({ on }) => [on(Paint)])
}

export const ShedChart = Statechart.make(Bikeshed, { accepts: [Paint] })
export const pair = Effect.gen(function* () {
  const east = yield* Simulator.make(ShedChart, { name: "east" })
  const west = yield* Simulator.make(ShedChart, { name: "west" })
  const saved = east.snapshot
  return { east, west, saved }
})
export const color = (snapshot: Snapshot.Frame) => Option.getOrThrow(snapshot.at(Bikeshed)).color`,
  shed06: `import { Simulator, type Snapshot, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Option, Schema, Result } from "effect"
export const PaintColor = Schema.Literals(["cobalt", "amber", "sage"])
export const Paint = Schema.TaggedStruct("Paint", { color: PaintColor })
const rules = Rules.of<typeof Bikeshed>()
export class Bikeshed extends State.Atomic<Bikeshed>()("Bikeshed", {
  color: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("pine"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Paint).update(Bikeshed, ({ event }) => ({ color: event.color })),
  ])
}

export const ShedChart = Statechart.make(Bikeshed, { accepts: [Paint] })
export const pair = Effect.gen(function* () {
  const east = yield* Simulator.make(ShedChart, { name: "east" })
  const west = yield* Simulator.make(ShedChart, { name: "west" })
  const saved = east.snapshot
  return { east, west, saved }
})
export const color = (snapshot: Snapshot.Frame) => Option.getOrThrow(snapshot.at(Bikeshed)).color
export const repaint = Effect.gen(function* () {
  const { east, west, saved } = yield* pair
  const next = Result.getOrThrow(east.send(Paint.make({ color: "cobalt" })))
  return [color(saved), color(next.snapshot), color(west.snapshot)]
})`,
  style: `import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Pay = Schema.TaggedStruct("Pay", {})
export const Stamp = Component.make(() => {
  class Stamp extends State.Atomic<Stamp>()("Stamp") {}
  return Stamp
})
const rules = Rules.of<typeof Invoice>()
export class Invoice extends State.Compound<Invoice>()("Invoice") {
  static states = States.make(() => [Pending, Paid])
}
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ on }) => [on(Pay, Paid)])
}
class Paid extends State.Atomic<Paid>()("Paid") {}
export const chart = Statechart.make(Invoice, { accepts: [Pay] })`,
  switch: `import { StatechartEngine, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Effect, Layer, Option, Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})
const rules = Rules.of<typeof Switch>()
export class Switch extends State.Compound<Switch>()("Switch") {
  static states = States.make(() => [Off, On])
}
export class Off extends State.Atomic<Off>()("Off") {
  static rules = rules(this, ({ on }) => [on(Toggle, On)])
}
export class On extends State.Atomic<On>()("On") {
  static rules = rules(this, ({ on }) => [on(Toggle, Off)])
}
const isOn = Query.map(Query.option(On), Option.isSome)
export const SwitchChart = Statechart.make(Switch, { accepts: [Toggle] })
export const lit = SwitchChart.at(Switch).select(isOn)
export const surface = View.make(SwitchChart)
  .withView("lit", lit, { schema: Schema.Boolean, error: Schema.Never })
  .withSend(Toggle)
const memory = Layer.provideMerge(StatechartEngine.layerMemory)
export const live = SwitchChart.toLayer().pipe(memory)
export const connect = Effect.gen(function* () {
  const engine = yield* StatechartEngine.StatechartEngine
  const id = Statechart.id("porch")
  const client = (yield* SwitchChart.client)(id)
  yield* client.start()
  const view = View.bind(surface, engine, id)
  return { client, view, ledger: engine.resourceLedger(SwitchChart.name, id) }
})`,
  ticket: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Open, Assigned, Paused])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [on(Pause, Paused)])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Open)])
}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign, Pause, Resume] })`,
  ticketHistory: `import { HistoryDefault, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Working, Paused])
}
export class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Open, Assigned, LastAssignment])
  static rules = rules(this, ({ on }) => [on(Pause, Paused)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {}
export class LastAssignment extends State.DeepHistory()("LastAssignment") {
  static default = HistoryDefault.make(this, () => Open)
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, LastAssignment)])
}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign, Pause, Resume] })
export const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)`,
}
