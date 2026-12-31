// Generated from wave2f/charts. Refresh with wave2f.test.ts --update.
export const sources = {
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
  deployGate: `import { Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

export const GateMode = Schema.Literals(["open", "canary", "frozen"])
export const SetMode = Schema.TaggedStruct("SetMode", {
  mode: GateMode,
  reason: Schema.String,
})

const rules = Rules.of<typeof DeployGate>()

export class DeployGate extends State.Atomic<DeployGate>()("DeployGate", {
  mode: GateMode.pipe(Schema.withConstructorDefault(Effect.succeed("open" as const))),
  reason: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Ready"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(SetMode).update(DeployGate, ({ event }) => ({
      mode: event.mode,
      reason: event.reason,
    })),
  ])
}

export const DeployGateChart = Statechart.make(DeployGate, {
  accepts: [SetMode],
})

export const live = DeployGateChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))`,
  draftSession: `import { HistoryDefault, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Events = Schema.TaggedUnion({
  OpenOrdinary: {},
  OpenShallow: {},
  OpenDeep: {},
  SwitchBranch: {},
  BeginEditing: {},
  RenameDraft: {},
  FocusBody: { paragraph: Schema.String },
  Pause: {},
})
const { OpenOrdinary, OpenShallow, OpenDeep, SwitchBranch, BeginEditing, RenameDraft, FocusBody, Pause } =
  Events.cases
const FallbackUsed = Schema.TaggedStruct("FallbackUsed", {})
const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  editingEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  fallbackRuns: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Standby, Workspace])
}

class Standby extends State.Atomic<Standby>()("Standby") {
  static rules = rules(this, ({ on }) => [
    on(OpenOrdinary, Workspace),
    on(OpenShallow, LastSection),
    on(OpenDeep, LastCursor),
  ])
}

export class Workspace extends State.Compound<Workspace>()("Workspace", {
  branch: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("main"))),
}) {
  static states = States.make(() => [Overview, Editing, LastSection, LastCursor])
  static rules = rules(this, ({ on }) => [
    on(Pause, Standby),
    on(SwitchBranch).update(Workspace, () => ({ branch: "release-notes" })),
  ])
}

class Overview extends State.Atomic<Overview>()("Overview") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}

export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Outline, Body])
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Editor, ({ target }) => ({ editingEntries: target.editingEntries + 1 })),
    arm(Autosave),
    on(Autosave.Done),
    on(RenameDraft).update(Editing, () => ({ draftTitle: "Topology guide" })),
  ])
}

class Outline extends State.Atomic<Outline>()("Outline") {
  static rules = rules(this, ({ on }) => [
    on(FocusBody, Body, ({ event }) => ({ paragraph: event.paragraph })),
  ])
}

export class Body extends State.Atomic<Body>()("Body", { paragraph: Schema.String }) {}

class LastSection extends State.ShallowHistory()("LastSection") {
  static default = HistoryDefault.make(this, () => Editing)
}

class LastCursor extends State.DeepHistory()("LastCursor") {
  static default = HistoryDefault.make(
    this,
    () => Body,
    () => ({ paragraph: "First-visit fallback" }),
  )
    .update(Editor, ({ target }) => ({ fallbackRuns: target.fallbackRuns + 1 }))
    .emit(FallbackUsed)
}

export const DraftSession = Statechart.make(Editor, { accepts: Events })
export const timers = { Autosave: 30_000 }`,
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
  releaseDesk: `import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Events = Schema.TaggedUnion({
  ResumeOrdinary: {},
  ResumeShallow: {},
  ResumeDeep: {},
  AdvanceLegal: {},
  AdvanceSecurity: {},
  Pause: {},
})
const { ResumeOrdinary, ResumeShallow, ResumeDeep, AdvanceLegal, AdvanceSecurity, Pause } = Events.cases
const rules = Rules.of<typeof ReleaseDesk>()

class ReleaseDesk extends State.Compound<ReleaseDesk>()("ReleaseDesk") {
  static states = States.make(() => [Intake, Reviewing, Suspended])
}

class Intake extends State.Atomic<Intake>()("Intake") {
  static rules = rules(this, ({ on }) => [
    on(ResumeOrdinary, Reviewing),
    on(ResumeShallow, ShallowDesk),
    on(ResumeDeep, DeepDesk),
  ])
}

class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Security, ShallowDesk, DeepDesk])
  static rules = rules(this, ({ on }) => [on(Pause, Suspended)])
}

export class Legal extends State.Compound<Legal>()("Legal", {
  reviewer: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("unassigned"))),
}) {
  static states = States.make(() => [LegalQueue, LegalReview])
}

class LegalQueue extends State.Atomic<LegalQueue>()("LegalQueue") {
  static rules = rules(this, ({ on }) => [
    on(AdvanceLegal, LegalReview, () => ({ note: "NDA checked" })).update(Legal, () => ({
      reviewer: "Ada",
    })),
  ])
}

export class LegalReview extends State.Atomic<LegalReview>()("LegalReview", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Pending review"))),
}) {}

export class Security extends State.Compound<Security>()("Security", {
  profile: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("baseline"))),
}) {
  static states = States.make(() => [SecurityQueue, SecurityAudit])
}

class SecurityQueue extends State.Atomic<SecurityQueue>()("SecurityQueue") {
  static rules = rules(this, ({ on }) => [
    on(AdvanceSecurity, SecurityAudit, () => ({ ticket: "SEC-14" })).update(Security, () => ({
      profile: "strict",
    })),
  ])
}

export class SecurityAudit extends State.Atomic<SecurityAudit>()("SecurityAudit", {
  ticket: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("SEC-00"))),
}) {}

class ShallowDesk extends State.ShallowHistory()("ShallowDesk") {
  static default = HistoryDefault.make(this, () => LegalReview)
}

class DeepDesk extends State.DeepHistory()("DeepDesk") {
  static default = HistoryDefault.make(this, () => SecurityAudit)
}

class Suspended extends State.Atomic<Suspended>()("Suspended") {
  static rules = rules(this, ({ on }) => [
    on(ResumeOrdinary, Reviewing),
    on(ResumeShallow, ShallowDesk),
    on(ResumeDeep, DeepDesk),
  ])
}

class LegalFirst extends State.Compound<LegalFirst>()("LegalFirst") {
  static states = States.make(() => [Intake, Reviewing, Suspended], {
    initial: () => LegalReview,
  })
}

class BothReviews extends State.Compound<BothReviews>()("BothReviews") {
  static states = States.make(() => [Intake, Reviewing, Suspended], {
    initial: () => [LegalReview, SecurityAudit],
  })
}

export const desks = {
  Default: Statechart.make(ReleaseDesk, { accepts: Events }),
  Single: Statechart.make(LegalFirst, { accepts: Events }),
  Both: Statechart.make(BothReviews, { accepts: Events }),
}`,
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
  ticketView: `import { Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Effect, PrimaryKey, Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const LogNote = Schema.TaggedStruct("LogNote", { note: Schema.String })
const Resolve = Schema.TaggedStruct("Resolve", { summary: Schema.String })
const FlagEscalated = Schema.TaggedStruct("FlagEscalated", {})
class ApproveCredit
  extends Schema.TaggedClass<ApproveCredit, { readonly brand: unique symbol }>()("ApproveCredit", {
    creditId: Schema.NonEmptyString,
    amount: Schema.Int,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.creditId
  }
}

const AccessRevoked = Schema.TaggedStruct("AccessRevoked", {})

const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", { internalNote: Schema.String }) {
  static states = States.make(() => [Working, Paused, Resolved])
  static rules = rules(this, ({ on }) => [
    on(LogNote).update(Ticket, ({ event }) => ({ internalNote: event.note })),
    on(ApproveCredit)
      .when(({ event }) => event.amount > 200)
      .raise(FlagEscalated),
    on(ApproveCredit),
  ])
}
class Working extends State.Compound<Working>()("Working") {
  static states = States.make(() => [Unassigned, Assigned])
  static rules = rules(this, ({ on }) => [
    on(FlagEscalated, Paused, () => ({ reason: "Credit needs review" })),
  ])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee })),
    on(Resolve, Resolved, ({ state, event }) => ({ assignee: state.assignee, summary: event.summary })),
  ])
}
class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.String }) {}
class Resolved extends State.Done<Resolved>()(
  "Resolved",
  Schema.Struct({ assignee: Schema.String, summary: Schema.String }),
) {}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Void,
  init: () => [new Ticket({ internalNote: "VIP tier, credit cap $200" })],
  accepts: [Assign, LogNote, ApproveCredit, Resolve],
})

export const assignee = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)

export function ticketView(canRead: (position: View.Access["position"]) => boolean) {
  return View.make(TicketChart)
    .withView("assignee", assignee, {
      schema: Schema.String, // A type mismatch triggers ViewCodecMustMatchSelection.
      error: AccessRevoked,
      authorize: ({ position }) => (canRead(position) ? Effect.void : Effect.fail(AccessRevoked.make({}))),
    })
    .withSend([Assign, LogNote, ApproveCredit, Resolve]) // FlagEscalated would fail ViewSendMustBePublic.
}`,
}
