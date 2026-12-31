// Generated from wave2a/charts. Refresh with wave2a.test.ts --update.
export const sources = {
  editorDeep: `import {
  HistoryDefault,
  Rules,
  Simulator,
  type Snapshot,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
export const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Recent)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing, Recent])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Autosave),
    on(Autosave.Done),
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}
export class Recent extends State.DeepHistory()("Recent") {
  static default = HistoryDefault.make(this, () => Browsing)
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })
const timers = { Autosave: 30_000 }
export const start = Simulator.make(EditorChart, { timers })
export const fork = (saved: Snapshot.Of<typeof EditorChart>) =>
  Simulator.fromSnapshot(EditorChart, saved, { timers })`,
  editorOrdinary: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Workspace)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ on }) => [
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })`,
  editorShallow: `import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Recent)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing, Recent])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ on }) => [
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}
export class Recent extends State.ShallowHistory()("Recent") {
  static default = HistoryDefault.make(this, () => Browsing)
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })`,
  editorTimed: `import {
  HistoryDefault,
  Rules,
  Simulator,
  type Snapshot,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
export const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Recent)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing, Recent])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Autosave),
    on(Autosave.Done),
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}
export class Recent extends State.ShallowHistory()("Recent") {
  static default = HistoryDefault.make(this, () => Browsing)
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })
const timers = { Autosave: 30_000 }
export const start = Simulator.make(EditorChart, { timers })
export const fork = (saved: Snapshot.Of<typeof EditorChart>) =>
  Simulator.fromSnapshot(EditorChart, saved, { timers })`,
  facets: `import { Rules, Simulator, type Snapshot, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-123"))),
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["label", "seal"]))),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, { accepts: FinishPacking })

export function facets(snapshot: Snapshot.Frame) {
  return { list: snapshot.at(PackingList), collecting: snapshot.at(Collecting) }
}

export const finish = Effect.gen(function* () {
  const start = yield* Simulator.make(PackingListChart)
  const next = Result.getOrThrow(start.send(FinishPacking.make({})))
  return { before: facets(start.snapshot), after: facets(next.snapshot) }
})`,
  jobAlternate: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [on(State.error(this)).escalate()])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  jobAtomic: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Failed])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed)])
}
export class Failed extends State.Atomic<Failed>()("Failed") {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  jobNested: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt, NeedsAttention])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [
    on(State.error(this), NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  jobTerminal: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Failed])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  orderFlat: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const OrderEvent = Schema.TaggedUnion({ OpenDoor: {}, CloseDoor: {}, Pay: {}, Refund: {} })
const { OpenDoor, CloseDoor, Pay, Refund } = OrderEvent.cases
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [ClosedUnpaid, OpenUnpaid, ClosedPaid, OpenPaid])
}
export class ClosedUnpaid extends State.Atomic<ClosedUnpaid>()("ClosedUnpaid") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, OpenUnpaid), on(Pay, ClosedPaid)])
}
export class OpenUnpaid extends State.Atomic<OpenUnpaid>()("OpenUnpaid") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, ClosedUnpaid), on(Pay, OpenPaid)])
}
export class ClosedPaid extends State.Atomic<ClosedPaid>()("ClosedPaid") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, OpenPaid), on(Refund, ClosedUnpaid)])
}
export class OpenPaid extends State.Atomic<OpenPaid>()("OpenPaid") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, ClosedPaid), on(Refund, OpenUnpaid)])
}

export const OrderChart = Statechart.make(Order, { accepts: OrderEvent })`,
  packingList: `import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: FinishPacking,
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Collecting({ items: input.initialItems }),
  ],
})

export const order = { orderId: "order-123", initialItems: ["label", "seal"] }
export const start = Simulator.make(PackingListChart, { input: order })

export const collecting = Query.gen(function* () {
  return yield* Collecting
})
export const itemCount = Query.map(collecting, ({ items }) => items.length)
export const count = PackingListChart.at(Collecting).select(itemCount)

export const packingList = Query.gen(function* () {
  return yield* PackingList
})
export const summary = Query.zipWith(
  packingList,
  collecting,
  ({ orderId }, { items }) => \`\${orderId} · \${items.length} items\`,
)
export const label = PackingListChart.at(Collecting).select(summary)
export const root = PackingListChart.at(PackingList).select()
export const ready = PackingListChart.at(Ready).select()`,
  reportAlternate: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Publishing])
}
export class Publishing extends State.Compound<Publishing>()("Publishing") {
  static states = States.make(() => [Drafting, Completed])
  static rules = rules(this, ({ on }) => [on(State.done(this))])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  reportAtomic: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Drafting, Completed])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed)])
}
export class Completed extends State.Atomic<Completed>()("Completed") {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  reportNested: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Publishing, Archived])
}
export class Publishing extends State.Compound<Publishing>()("Publishing") {
  static states = States.make(() => [Drafting, Completed])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Archived, ({ event }) => ({ summary: event.value })),
  ])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}
export class Archived extends State.Atomic<Archived>()("Archived", { summary: Schema.String }) {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  reportTerminal: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Drafting, Completed])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  sibling: `import { Query, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const warehouse = Query.gen(function* () {
  return (yield* Ready).warehouse
})

export class PackingList extends State.Compound<PackingList>()("PackingList") {
  static states = States.make(() => [Packing])
}
export class Packing extends State.Compound<Packing>()("Packing") {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting") {}
export class Ready extends State.Atomic<Ready>()("Ready", {
  warehouse: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("West"))),
}) {}

export const PackingListChart = Statechart.make(PackingList)
export const valid = PackingListChart.at(Ready).select(warehouse)

// StrictReadMustBeProvablyActive<"Ready", "perspective">
// export const illegal = PackingListChart.at(Collecting).select(warehouse)`,
  warehouse: `import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  warehouse: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Packing])
}
export class Packing extends State.Compound<Packing>()("Packing", {
  warehouse: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: FinishPacking,
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Packing({ warehouse: input.warehouse }),
    new Collecting({ items: input.initialItems }),
  ],
})

export const order = { orderId: "order-123", warehouse: "West", initialItems: ["label", "seal"] }
export const start = Simulator.make(PackingListChart, { input: order })

const packingList = Query.gen(function* () {
  return yield* PackingList
})
const packing = Query.gen(function* () {
  return yield* Packing
})
const collecting = Query.gen(function* () {
  return yield* Collecting
})
export const callbackSummary = Query.zipWith(
  packingList,
  Query.zipWith(packing, collecting, ({ warehouse }, { items }) => ({ warehouse, count: items.length })),
  ({ orderId }, { warehouse, count }) => \`\${orderId} · \${warehouse} · \${count} items\`,
)
export const callback = PackingListChart.at(Collecting).select(callbackSummary)

export const packingSummary = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return \`\${orderId} · \${warehouse} · \${items.length} items\`
})
export const generator = PackingListChart.at(Collecting).select(packingSummary)

export const compactStatus = Query.gen(function* () {
  yield* PackingList
  yield* Packing
  const { items } = yield* Collecting
  return \`\${items.length} left\`
})
export const detailedStatus = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return \`\${orderId} · \${warehouse} · \${items.length} items remaining\`
})
export const compact = PackingListChart.at(Collecting).select(compactStatus)
export const detailed = PackingListChart.at(Collecting).select(detailedStatus)

type StatusFormat = "compact" | "detailed"
export const packingStatus = Query.fn(function* (format: StatusFormat) {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return format === "compact"
    ? \`\${items.length} left\`
    : \`\${orderId} · \${warehouse} · \${items.length} items remaining\`
})
export const warehouseLabel = Query.fn(function* (prefix: string) {
  return prefix + (yield* Packing).warehouse
})
export const short = PackingListChart.at(Collecting).select(packingStatus("compact"))
export const long = PackingListChart.at(Collecting).select(packingStatus("detailed"))
export const location = PackingListChart.at(Packing).select(warehouseLabel("Warehouse "))

export const packingView = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return \`\${orderId} · \${warehouse} · \${items.length} items · packing\`
})
export const original = PackingListChart.at(Collecting).select(packingView)

const phase = Query.of("packing")
const orderId = Query.gen(function* () {
  return (yield* PackingList).orderId
})
const warehouse = Query.gen(function* () {
  return (yield* Packing).warehouse
})
const itemCount = Query.gen(function* () {
  return (yield* Collecting).items.length
})
export const fields = Query.all({ phase, orderId, warehouse, itemCount })
export const pair = Query.all([orderId, itemCount])
export const formatted = Query.map(
  fields,
  ({ phase, orderId, warehouse, itemCount }) => \`\${orderId} · \${warehouse} · \${itemCount} items · \${phase}\`,
)
export const itemLabel = Query.flatMap(itemCount, (count) =>
  count === 0 ? Query.of("Empty") : Query.map(warehouse, (name) => \`\${count} items in \${name}\`),
)
export const record = PackingListChart.at(Collecting).select(formatted)
export const tuple = PackingListChart.at(Collecting).select(pair)
export const label = PackingListChart.at(Collecting).select(itemLabel)`,
}
