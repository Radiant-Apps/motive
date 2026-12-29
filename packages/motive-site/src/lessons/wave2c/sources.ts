// Generated from charts by wave2c.test.ts --update.
export const sources = {
  activity01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Refresh = Schema.TaggedStruct("Refresh", {})
export const Restart = Schema.TaggedStruct("Restart", {})

export const Render = Activity.make("Render", { success: Schema.Never })
const rules = Rules.of<typeof Invoice>()
export class Invoice extends State.Compound<Invoice>()("Invoice") {
  static states = States.make(() => [Billing])
}
export class Billing extends State.Compound<Billing>()("Billing") {
  static states = States.make(() => [Rendering])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Render),
    on(Render.Defect),
    on(Refresh),
    on(Restart, Rendering).reenter(),
  ])
}

export const InvoiceChart = Statechart.make(Invoice, { accepts: [Refresh, Restart] })
`,
  activity02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Refresh = Schema.TaggedStruct("Refresh", {})
export const Restart = Schema.TaggedStruct("Restart", {})
export const Recalculate = Schema.TaggedStruct("Recalculate", { divisor: Schema.Int })
export const Render = Activity.make("Render", { success: Schema.Never })
const rules = Rules.of<typeof Invoice>()
export class Invoice extends State.Compound<Invoice>()("Invoice") {
  static states = States.make(() => [Billing, Halted])
}
export class Billing extends State.Compound<Billing>()("Billing") {
  static states = States.make(() => [Rendering])
  static rules = rules(this, ({ on }) => [on(Render.Defect, Halted)])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Render),
    on(Recalculate, Halted, ({ event }) => {
      if (!event.divisor) throw new Error("Broken formula")
      return {}
    }),
    on(Refresh),
    on(Restart, Rendering).reenter(),
  ])
}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export const InvoiceChart = Statechart.make(Invoice, { accepts: [Refresh, Restart, Recalculate] })
`,
  causes01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Cause, Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { message: Schema.String })

export const ReviewOrder = Activity.make("ReviewOrder", { success: Schema.Never, error: ReviewUnavailable })
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, NeedsReview])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ error: event.error, cause: event.cause })),
  ])
}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}

export const ReviewChart = Statechart.make(Review)
export function inspect(cause: Cause.Cause<unknown>) {
  return { first: Cause.findErrorOption(cause), fails: Cause.hasFails(cause), dies: Cause.hasDies(cause) }
}
`,
  causes02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Cause, Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { message: Schema.String })
export const Cancel = Schema.TaggedStruct("Cancel", {})
export const ReviewOrder = Activity.make("ReviewOrder", { success: Schema.Never, error: ReviewUnavailable })
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, NeedsReview, Halted, Cancelled])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ error: event.error, cause: event.cause })),
    on(ReviewOrder.Defect, Halted, ({ event }) => ({ incident: event.incident, defect: event.defect })),
    on(Cancel, Cancelled),
  ])
}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}
export class Halted extends State.Atomic<Halted>()("Halted", {
  // A defect is often an Error, which Schema.Unknown cannot save.
  incident: Schema.Struct({
    incidentId: Schema.String,
    origin: Schema.String,
    cause: Schema.Cause(Schema.Defect(), Schema.Defect()),
  }),
  defect: Schema.Defect(),
}) {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}
export const ReviewChart = Statechart.make(Review, { accepts: [Cancel] })
export function inspect(cause: Cause.Cause<unknown>) {
  return { first: Cause.findErrorOption(cause), fails: Cause.hasFails(cause), dies: Cause.hasDies(cause) }
}
`,
  childDefect01: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const RenderEdition = Activity.make("RenderEdition", { success: Schema.Never })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Atomic<RenderJob>()("RenderJob") {
  static rules = render(this, ({ invoke }) => [invoke(RenderEdition)])
}
export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const publish = Rules.of<typeof Publication>()
export class Publication extends State.Atomic<Publication>()("Publication") {
  static rules = publish(this, ({ spawn, on }) => [spawn(Renderer), on(Renderer.Defect)])
}
export const PublicationChart = Statechart.make(Publication)

export default PublicationChart
`,
  childDefect02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const RenderEdition = Activity.make("RenderEdition", { success: Schema.Never })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Atomic<RenderJob>()("RenderJob") {
  static rules = render(this, ({ invoke }) => [invoke(RenderEdition)])
}
export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const publish = Rules.of<typeof Publication>()
export class Publication extends State.Atomic<Publication>()("Publication") {
  static rules = publish(this, ({ spawn }) => [spawn(Renderer)])
}
export const PublicationChart = Statechart.make(Publication)

const Publisher = PublicationChart.as("Publisher")
const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Working, Halted])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Publisher),
    on(Publisher.Defect, Halted, ({ event }) => ({
      incidentId: event.incident.incidentId,
      origin: event.incident.origin,
    })),
  ])
}
export class Halted extends State.Atomic<Halted>()("Halted", {
  incidentId: Schema.String,
  origin: Schema.String,
}) {}
export const WorkspaceChart = Statechart.make(Workspace)

export default WorkspaceChart
`,
  dispositions01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Publish = Activity.make("Publish", { success: Schema.String, error: Schema.String })

const rules = Rules.of<typeof Release>()
export class Release extends State.Compound<Release>()("Release") {
  static states = States.make(() => [Publishing, Live, NeedsChanges, Blocked])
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
  ])
}
export class Live extends State.Atomic<Live>()("Live") {}
export class NeedsChanges extends State.Atomic<NeedsChanges>()("NeedsChanges") {}
export class Blocked extends State.Atomic<Blocked>()("Blocked") {}

export const ReleaseChart = Statechart.make(Release)
`,
  dispositions02: `import { Activity, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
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
`,
  done01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const RenderResult = Schema.Struct({
  artifact: Schema.String,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const RenderEdition = Activity.make("RenderEdition", { success: RenderResult })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = render(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
  ])
}
export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}

export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [spawn(Renderer), on(Renderer.Done)])
}

export const PublicationChart = Statechart.make(Publication)

export default PublicationChart
`,
  done02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const RenderResult = Schema.Struct({
  artifact: Schema.String,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const RenderEdition = Activity.make("RenderEdition", { success: RenderResult })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = render(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
  ])
}
export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}

export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing, Published])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done, Published, ({ event }) => event.value),
  ])
}
export class Published extends State.Atomic<Published>()("Published", RenderResult.fields) {}
export const PublicationChart = Statechart.make(Publication)

export default PublicationChart
`,
  dynamic01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const OpenDocuments = Schema.TaggedStruct("OpenDocuments", { keys: Schema.Array(Schema.String) })
export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.batch("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  desired: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide"]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => new Map(state.desired.map((key) => [key, key + ".md"]))),
    on(OpenDocuments).update(Watching, ({ event }) => ({ desired: event.keys })),
    on(Watchers.Done),
  ])
}
export const WorkspaceChart = Statechart.make(Workspace, { accepts: [OpenDocuments] })
`,
  dynamic02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const OpenDocuments = Schema.TaggedStruct("OpenDocuments", { keys: Schema.Array(Schema.String) })
export const Stop = Schema.TaggedStruct("Stop", {})
export const StartEmpty = Schema.TaggedStruct("StartEmpty", {})
export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching, Paused])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  desired: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide"]))),
  events: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => new Map(state.desired.map((key) => [key, key + ".md"]))),
    on(OpenDocuments).update(Watching, ({ event }) => ({ desired: event.keys })),
    on(Stop, Paused),
    on(Watchers.MemberAdded).update(Watching, ({ state, event }) => ({
      events: [...state.events, "MemberAdded " + event.key],
    })),
    on(Watchers.MemberRemoved).update(Watching, ({ state, event }) => ({
      events: [...state.events, "MemberRemoved " + event.key],
    })),
    on(Watchers.Empty).update(Watching, ({ state }) => ({ events: [...state.events, "Empty"] })),
    on(Watchers.Settled).update(Watching, ({ state }) => ({ events: [...state.events, "Settled"] })),
  ])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(StartEmpty, Watching, () => ({ desired: [] }))])
}
export const WorkspaceChart = Statechart.make(Workspace, { accepts: [OpenDocuments, Stop, StartEmpty] })
`,
  emissions01: `import { StatechartEngine, Rules, State, Statechart } from "@radiantops/motive"
import { Layer, Effect, Schema } from "effect"

export const Render = Schema.TaggedStruct("Render", { documentId: Schema.String, percent: Schema.Int })
export const RenderProgress = Schema.TaggedStruct("RenderProgress", {
  documentId: Schema.String,
  percent: Schema.Int,
})

const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Atomic<RenderJob>()("RenderJob") {
  static rules = render(this, ({ on }) => [
    on(Render).emit(RenderProgress, ({ event }) => ({
      documentId: event.documentId,
      percent: event.percent,
    })),
  ])
}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render] })

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Atomic<ExportJob>()("ExportJob", {
  progress: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ spawn }) => [spawn(Renderer)])
}
export const ExportJobChart = Statechart.make(ExportJob)

export const observeProgress = (report: (percent: number) => void) =>
  RenderJobChart.toLayer({
    emits: { RenderProgress: ({ event }) => Effect.sync(() => report(event.percent)) },
  }).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export default ExportJobChart
`,
  emissions02: `import { StatechartEngine, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Layer, Effect, Schema } from "effect"

export const Render = Schema.TaggedStruct("Render", { documentId: Schema.String, percent: Schema.Int })
export const RenderProgress = Schema.TaggedStruct("RenderProgress", {
  documentId: Schema.String,
  percent: Schema.Int,
})
export const Disconnect = Schema.TaggedStruct("Disconnect", {})
export const Restart = Schema.TaggedStruct("Restart", {})
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Disconnected])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = render(this, ({ on }) => [
    on(Disconnect, Disconnected, () => "offline"),
    on(Render).emit(RenderProgress, ({ event }) => ({
      documentId: event.documentId,
      percent: event.percent,
    })),
  ])
}
export class Disconnected extends State.Error<Disconnected>()("Disconnected", Schema.String) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render, Disconnect] })

const Renderer = RenderJobChart.as("Renderer")
export const RetryRender = Retry.make("RetryRender")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Atomic<ExportJob>()("ExportJob", {
  progress: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer).retry(RetryRender),
    on(Renderer.Error),
    on(Renderer.emits.RenderProgress).update(ExportJob, ({ event }) => ({ progress: event.percent })),
    on(Restart, ExportJob).reenter(),
  ])
}
export const ExportJobChart = Statechart.make(ExportJob, { accepts: [Restart] })

export const retryRender = () => ({ times: 1 })

export const observeProgress = (report: (percent: number) => void) =>
  RenderJobChart.toLayer({
    emits: { RenderProgress: ({ event }) => Effect.sync(() => report(event.percent)) },
  }).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export default ExportJobChart
`,
  epochs01: `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Enqueue = Schema.TaggedStruct("Enqueue", { job: Schema.String })
export const Resize = Schema.TaggedStruct("Resize", { width: Schema.Int.check(Schema.isGreaterThan(0)) })
export const IndexJob = Activity.make("IndexJob", { input: Schema.String, success: Schema.Void })
export const Jobs = IndexJob.batch("Jobs")

const rules = Rules.of<typeof JobQueue>()
export class JobQueue extends State.Compound<JobQueue>()("JobQueue", {
  queue: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["A", "B", "C", "D", "E"])),
  ),
  width: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
}) {
  static states = States.make(() => [Working, Drained])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Jobs,
      Query.gen(function* () {
        const { queue, width } = yield* JobQueue
        return new Map(queue.slice(0, width).map((key) => [key, key]))
      }),
    ),
    on(Enqueue).update(JobQueue, ({ target, event }) => ({ queue: [...target.queue, event.job] })),
    on(Resize).update(JobQueue, ({ event }) => ({ width: event.width })),
    on(Jobs.MemberDone).update(JobQueue, ({ target, event }) => ({
      queue: target.queue.filter((key) => key !== event.key),
    })),
    on(Jobs.Done, Drained),
  ])
}
export class Drained extends State.Atomic<Drained>()("Drained") {}
export const QueueChart = Statechart.make(JobQueue, { accepts: [Enqueue, Resize] })
`,
  epochs02: `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Enqueue = Schema.TaggedStruct("Enqueue", { job: Schema.String })
export const Resize = Schema.TaggedStruct("Resize", { width: Schema.Int.check(Schema.isGreaterThan(0)) })
export const IndexJob = Activity.make("IndexJob", { input: Schema.String, success: Schema.Void })
export const Jobs = IndexJob.batch("Jobs")

const rules = Rules.of<typeof JobQueue>()
export class JobQueue extends State.Compound<JobQueue>()("JobQueue", {
  queue: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["A", "B", "C", "D", "E"])),
  ),
  width: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
}) {
  static states = States.make(() => [Working, Drained])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Jobs,
      Query.gen(function* () {
        const { queue, width } = yield* JobQueue
        return new Map(queue.slice(0, width).map((key) => [key, key]))
      }),
    ),
    on(Enqueue).update(JobQueue, ({ target, event }) => ({ queue: [...target.queue, event.job] })),
    on(Resize).update(JobQueue, ({ event }) => ({ width: event.width })),
    on(Jobs.MemberDone).update(JobQueue, ({ target, event }) => ({
      queue: target.queue.filter((key) => key !== event.key),
    })),
    on(Jobs.Done, Working)
      .reenter()
      .when(
        Query.gen(function* () {
          return (yield* JobQueue).queue.length > 0
        }),
      ),
    on(Jobs.Done, Drained),
  ])
}
export class Drained extends State.Atomic<Drained>()("Drained") {}
export const QueueChart = Statechart.make(JobQueue, { accepts: [Enqueue, Resize] })
`,
  error01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const MissingAsset = Schema.TaggedStruct("MissingAsset", { file: Schema.String })

export const RenderResult = Schema.Struct({
  artifact: Schema.String,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const RenderEdition = Activity.make("RenderEdition", { success: RenderResult, error: MissingAsset })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, RenderFailed])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = render(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),

    on(RenderEdition.Error, RenderFailed, ({ event }) => event.error),
  ])
}
export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}
export class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", MissingAsset) {}
export const RenderJobChart = Statechart.make(RenderJob)

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [spawn(Renderer), on(Renderer.Done), on(Renderer.Error)])
}

export const PublicationChart = Statechart.make(Publication)

export default PublicationChart
`,
  error02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const MissingAsset = Schema.TaggedStruct("MissingAsset", { file: Schema.String })
export const Forward = Schema.TaggedStruct("Forward", {})
export const RenderResult = Schema.Struct({
  artifact: Schema.String,
  pages: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const RenderEdition = Activity.make("RenderEdition", { success: RenderResult, error: MissingAsset })
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, RenderFailed])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering", {
  forward: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = render(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
    on(Forward).update(Rendering, () => ({ forward: true })),
    on(RenderEdition.Error)
      .when(({ state }) => state.forward)
      .escalate(),
    on(RenderEdition.Error, RenderFailed, ({ event }) => event.error),
  ])
}
export class Rendered extends State.Done<Rendered>()("Rendered", RenderResult) {}
export class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", MissingAsset) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Forward] })
export type RenderFailure = Statechart.BoundaryFailure<typeof RenderJob>
const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Preparing, NeedsRevision])
}
export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done),
    on(Renderer.Error, NeedsRevision, ({ event }) => ({ error: event.error, cause: event.cause })),
  ])
}
export class NeedsRevision extends State.Atomic<NeedsRevision>()("NeedsRevision", {
  error: MissingAsset,
  cause: Schema.Cause(MissingAsset, Schema.Defect()),
}) {}
export const PublicationChart = Statechart.make(Publication)

export default PublicationChart
`,
  fixed01: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const DeliverPackage = Activity.make("DeliverPackage", {
  input: Schema.String,
  success: Schema.Void,
})
export const Alpha = DeliverPackage.as("Alpha")
export const Beta = DeliverPackage.as("Beta")
export const Gamma = DeliverPackage.as("Gamma")

const rules = Rules.of<typeof Shipping>()
export class Shipping extends State.Atomic<Shipping>()("Shipping") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Alpha, () => "alpha"),
    invoke(Beta, () => "beta"),
    invoke(Gamma, () => "gamma"),
    on(Alpha.Done),
    on(Beta.Done),
    on(Gamma.Done),
  ])
}
export const ShippingChart = Statechart.make(Shipping)
`,
  fixed02: `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Edit = Schema.TaggedStruct("Edit", { keys: Schema.Array(Schema.String) })
export const Rearm = Schema.TaggedStruct("Rearm", {})
export const DeliverPackage = Activity.make("DeliverPackage", {
  input: Schema.String,
  success: Schema.Void,
})
export const Deliveries = DeliverPackage.batch("Deliveries")

const rules = Rules.of<typeof Shipping>()
export class Shipping extends State.Compound<Shipping>()("Shipping", {
  desired: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["alpha", "beta", "gamma"])),
  ),
}) {
  static states = States.make(() => [Delivering])
  static rules = rules(this, ({ on }) => [
    on(Edit).update(Shipping, ({ event }) => ({ desired: event.keys })),
  ])
}
export class Delivering extends State.Atomic<Delivering>()("Delivering", {
  receipts: Schema.NullOr(Schema.Array(Schema.String)).pipe(
    Schema.withConstructorDefault(Effect.succeed(null)),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Deliveries,
      Query.gen(function* () {
        return (yield* Shipping).desired.map((key) => [key, key] as const)
      }),
    ),
    on(Deliveries.Done).update(Delivering, ({ event }) => ({ receipts: Object.keys(event.value) })),
    on(Rearm, Delivering).reenter(),
  ])
}
export const ShippingChart = Statechart.make(Shipping, { accepts: [Edit, Rearm] })
`,
  identity01: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Watching>()
export class Watching extends State.Atomic<Watching>()("Watching") {
  static rules = rules(this, ({ invoke }) => [invoke(Watchers, () => ({ guide: "guide-v1.md" }))])
}
export const WorkspaceChart = Statechart.make(Watching)
`,
  identity02: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Edit = Schema.TaggedStruct("Edit", { path: Schema.String })
export const Restart = Schema.TaggedStruct("Restart", { key: Schema.String })
export const Cancel = Schema.TaggedStruct("Cancel", { key: Schema.String })

export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Watching>()
export class Watching extends State.Atomic<Watching>()("Watching", {
  path: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("guide-v1.md"))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => ({ guide: state.path })),
    on(Edit).update(Watching, ({ event }) => ({ path: event.path })),
    on(Restart).restart(Watchers, ({ event }) => event.key),
    on(Cancel).cancel(Watchers, ({ event }) => event.key),
  ])
}
export const WorkspaceChart = Statechart.make(Watching, { accepts: [Edit, Restart, Cancel] })
`,
  identity03: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Edit = Schema.TaggedStruct("Edit", { path: Schema.String })
export const Restart = Schema.TaggedStruct("Restart", { key: Schema.String })
export const Cancel = Schema.TaggedStruct("Cancel", { key: Schema.String })
export const SetOpen = Schema.TaggedStruct("SetOpen", { open: Schema.Boolean })

export const WatchDocument = Activity.make("WatchDocument", { input: Schema.String, success: Schema.Void })
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Watching>()
export class Watching extends State.Atomic<Watching>()("Watching", {
  path: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("guide-v1.md"))),
  open: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(true))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }): Record<string, string> => (state.open ? { guide: state.path } : {})),
    on(Edit).update(Watching, ({ event }) => ({ path: event.path })),
    on(Restart).restart(Watchers, ({ event }) => event.key),
    on(Cancel).cancel(Watchers, ({ event }) => event.key),
    on(SetOpen).update(Watching, ({ event }) => ({ open: event.open })),
  ])
}
export const WorkspaceChart = Statechart.make(Watching, { accepts: [Edit, Restart, Cancel, SetOpen] })
`,
  inputs01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginExport = Schema.TaggedStruct("BeginExport", {
  documentId: Schema.NonEmptyString,
  revision: Schema.Int,
})
export const Edit = Schema.TaggedStruct("Edit", { revision: Schema.Int })

export const ExportInput = Schema.Struct({
  documentId: Schema.NonEmptyString,
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const UploadDocument = Activity.make("UploadDocument", {
  input: ExportInput,
  success: Schema.String,
})
const work = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Uploading, Uploaded])
}
export class Uploading extends State.Atomic<Uploading>()("Uploading", ExportInput.fields) {
  static rules = work(this, ({ invoke, on }) => [
    invoke(UploadDocument, ({ state }) => ({ documentId: state.documentId, revision: state.revision })),
    on(UploadDocument.Done, Uploaded, ({ event }) => event.value),
  ])
}
export class Uploaded extends State.Done<Uploaded>()("Uploaded", Schema.String) {}
export const ExportJobChart = Statechart.make(ExportJob, {
  input: ExportInput,
  init: ({ input }) => [new Uploading(input)],
})

const ExportWorker = ExportJobChart.as("ExportWorker")
const rules = Rules.of<typeof Document>()
export class Document extends State.Compound<Document>()("Document") {
  static states = States.make(() => [Draft, Exporting])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(BeginExport, Exporting, ({ event }) => ({ documentId: event.documentId, revision: event.revision })),
  ])
}
export class Exporting extends State.Atomic<Exporting>()("Exporting", {
  documentId: Schema.String,
  revision: Schema.Int,
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(ExportWorker, ({ state }) => ({ documentId: state.documentId, revision: state.revision })),
    on(Edit).update(Exporting, ({ event }) => ({ revision: event.revision })),

    on(ExportWorker.Done, Draft),
  ])
}
export const DocumentChart = Statechart.make(Document, { accepts: [BeginExport, Edit] })

export default DocumentChart
`,
  inputs02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const BeginExport = Schema.TaggedStruct("BeginExport", {
  documentId: Schema.NonEmptyString,
  revision: Schema.Int,
})
export const Edit = Schema.TaggedStruct("Edit", { revision: Schema.Int })
export const CancelExport = Schema.TaggedStruct("CancelExport", {})
export const ExportInput = Schema.Struct({
  documentId: Schema.NonEmptyString,
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const UploadDocument = Activity.make("UploadDocument", {
  input: ExportInput,
  success: Schema.String,
})
const work = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Uploading, Uploaded])
}
export class Uploading extends State.Atomic<Uploading>()("Uploading", ExportInput.fields) {
  static rules = work(this, ({ invoke, on }) => [
    invoke(UploadDocument, ({ state }) => ({ documentId: state.documentId, revision: state.revision })),
    on(UploadDocument.Done, Uploaded, ({ event }) => event.value),
  ])
}
export class Uploaded extends State.Done<Uploaded>()("Uploaded", Schema.String) {}
export const ExportJobChart = Statechart.make(ExportJob, {
  input: ExportInput,
  init: ({ input }) => [new Uploading(input)],
})

const ExportWorker = ExportJobChart.as("ExportWorker")
const rules = Rules.of<typeof Document>()
export class Document extends State.Compound<Document>()("Document") {
  static states = States.make(() => [Draft, Exporting])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(BeginExport, Exporting, ({ event }) => ({ documentId: event.documentId, revision: event.revision })),
  ])
}
export class Exporting extends State.Atomic<Exporting>()("Exporting", {
  documentId: Schema.String,
  revision: Schema.Int,
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(ExportWorker, ({ state }) => ({ documentId: state.documentId, revision: state.revision })),
    on(Edit).update(Exporting, ({ event }) => ({ revision: event.revision })),
    on(CancelExport, Draft),
    on(ExportWorker.Done, Draft),
  ])
}
export const DocumentChart = Statechart.make(Document, { accepts: [BeginExport, Edit, CancelExport] })

export default DocumentChart
`,
  mail01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ExportDocument = Schema.TaggedStruct("ExportDocument", { documentId: Schema.NonEmptyString })
export const Render = Schema.TaggedStruct("Render", { documentId: Schema.NonEmptyString })
export const Finish = Schema.TaggedStruct("Finish", {})

const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Waiting, Rendering, Rendered])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = render(this, ({ on }) => [
    on(Render, Rendering, ({ event }) => ({ documentId: event.documentId })),
  ])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering", { documentId: Schema.String }) {
  static rules = render(this, ({ on }) => [on(Finish, Rendered, ({ state }) => state.documentId)])
}
export class Rendered extends State.Done<Rendered>()("Rendered", Schema.String) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render, Finish] })

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Exporting])
}
export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(ExportDocument),

    on(Renderer.Done),
  ])
}

export const ExportJobChart = Statechart.make(ExportJob, { accepts: [ExportDocument] })

export default ExportJobChart
`,
  mail02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ExportDocument = Schema.TaggedStruct("ExportDocument", { documentId: Schema.NonEmptyString })
export const Render = Schema.TaggedStruct("Render", { documentId: Schema.NonEmptyString })
export const Finish = Schema.TaggedStruct("Finish", {})

const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Waiting, Rendering, Rendered])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = render(this, ({ on }) => [
    on(Render, Rendering, ({ event }) => ({ documentId: event.documentId })),
  ])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering", { documentId: Schema.String }) {
  static rules = render(this, ({ on }) => [on(Finish, Rendered, ({ state }) => state.documentId)])
}
export class Rendered extends State.Done<Rendered>()("Rendered", Schema.String) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render, Finish] })

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Exporting])
}
export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(ExportDocument).send(Renderer.events.Render, ({ event }) => ({ documentId: event.documentId })),

    on(Renderer.Done),
  ])
}

export const ExportJobChart = Statechart.make(ExportJob, { accepts: [ExportDocument] })

export default ExportJobChart
`,
  mail03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ExportDocument = Schema.TaggedStruct("ExportDocument", { documentId: Schema.NonEmptyString })
export const Render = Schema.TaggedStruct("Render", { documentId: Schema.NonEmptyString })
export const Finish = Schema.TaggedStruct("Finish", {})
export const Replace = Schema.TaggedStruct("Replace", {})
const render = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Waiting, Rendering, Rendered])
}
export class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = render(this, ({ on }) => [
    on(Render, Rendering, ({ event }) => ({ documentId: event.documentId })),
  ])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering", { documentId: Schema.String }) {
  static rules = render(this, ({ on }) => [on(Finish, Rendered, ({ state }) => state.documentId)])
}
export class Rendered extends State.Done<Rendered>()("Rendered", Schema.String) {}
export const RenderJobChart = Statechart.make(RenderJob, { accepts: [Render, Finish] })

const Renderer = RenderJobChart.as("Renderer")
const rules = Rules.of<typeof ExportJob>()
export class ExportJob extends State.Compound<ExportJob>()("ExportJob") {
  static states = States.make(() => [Exporting, Ready])
}
export class Exporting extends State.Atomic<Exporting>()("Exporting") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(ExportDocument).send(Renderer.events.Render, ({ event }) => ({ documentId: event.documentId })),
    on(Replace, Exporting).reenter(),
    on(Renderer.Done, Ready),
  ])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}
export const ExportJobChart = Statechart.make(ExportJob, { accepts: [ExportDocument, Replace] })

export default ExportJobChart
`,
  modeled01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { message: Schema.String })

export const ReviewOrder = Activity.make("ReviewOrder", { success: Schema.Never, error: ReviewUnavailable })
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, NeedsReview])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ error: event.error, cause: event.cause })),
  ])
}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}

export const ReviewChart = Statechart.make(Review)
`,
  modeled02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", { message: Schema.String })

export const ReviewOrder = Activity.make("ReviewOrder", { success: Schema.Never, error: ReviewUnavailable })
const rules = Rules.of<typeof Review>()
export class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Checking, NeedsReview, Halted])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ReviewOrder),
    on(ReviewOrder.Error, NeedsReview, ({ event }) => ({ error: event.error, cause: event.cause })),
    on(ReviewOrder.Defect, Halted, ({ event }) => ({ incident: event.incident, defect: event.defect })),
  ])
}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  error: ReviewUnavailable,
  cause: Schema.Cause(ReviewUnavailable, Schema.Defect()),
}) {}
export class Halted extends State.Atomic<Halted>()("Halted", {
  // A defect is often an Error, which Schema.Unknown cannot save.
  incident: Schema.Struct({
    incidentId: Schema.String,
    origin: Schema.String,
    cause: Schema.Cause(Schema.Defect(), Schema.Defect()),
  }),
  defect: Schema.Defect(),
}) {}

export const ReviewChart = Statechart.make(Review)
`,
  named01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const RestartHero = Schema.TaggedStruct("RestartHero", {})

export const RenderAsset = Activity.make("RenderAsset", {
  input: Schema.Struct({ asset: Schema.String }),
  success: Schema.String,
})

const rules = Rules.of<typeof Artwork>()
export class Artwork extends State.Compound<Artwork>()("Artwork") {
  static states = States.make(() => [Hero])
}
export class Hero extends State.Atomic<Hero>()("Hero", {
  file: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(RenderAsset, () => ({ asset: "hero" })),
    on(RenderAsset.Done).update(Hero, ({ event }) => ({ file: event.value })),
    on(RestartHero, Hero).reenter(),
  ])
}

export const ArtworkChart = Statechart.make(Artwork, { accepts: [RestartHero] })
export const bindings = {
  activities: {
    RenderAsset: RenderAsset.of(({ input }) => Effect.succeed(input.asset + ".png")),
  },
}
`,
  named02: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const RestartHero = Schema.TaggedStruct("RestartHero", {})
export const RestartThumbnail = Schema.TaggedStruct("RestartThumbnail", {})

export const RenderAsset = Activity.make("RenderAsset", {
  input: Schema.Struct({ asset: Schema.String }),
  success: Schema.String,
})
export const Thumbnail = RenderAsset.as("Thumbnail")

const rules = Rules.of<typeof Artwork>()
export class Artwork extends State.Parallel<Artwork>()("Artwork") {
  static states = States.make(() => [Cover, Gallery])
}
export class Cover extends State.Compound<Cover>()("Cover") {
  static states = States.make(() => [Hero])
}
export class Hero extends State.Atomic<Hero>()("Hero", {
  file: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(RenderAsset, () => ({ asset: "hero" })),
    on(RenderAsset.Done).update(Hero, ({ event }) => ({ file: event.value })),
    on(RestartHero, Hero).reenter(),
  ])
}
export class Gallery extends State.Compound<Gallery>()("Gallery") {
  static states = States.make(() => [Preview])
}
export class Preview extends State.Atomic<Preview>()("Preview", {
  file: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Thumbnail, () => ({ asset: "thumbnail" })),
    on(Thumbnail.Done).update(Preview, ({ event }) => ({ file: event.value })),
    on(RestartThumbnail, Preview).reenter(),
  ])
}

export const ArtworkChart = Statechart.make(Artwork, { accepts: [RestartHero, RestartThumbnail] })
export const bindings = {
  activities: {
    RenderAsset: RenderAsset.of(({ input }) => Effect.succeed(input.asset + ".png")),
  },
}
`,
  ports01: `import { Port, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Gateway = Port.make("Gateway", {
  authorize: Port.activity({ success: Schema.String }),
  audit: Port.emit({ receipt: Schema.String }),
})

const rules = Rules.of<typeof Order>()
export class Order extends State.Atomic<Order>()("Order") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Gateway.authorize),
    on(Gateway.authorize.Done).emit(Gateway.audit, ({ event }) => ({ receipt: event.value })),
  ])
}
export const OrderChart = Statechart.make(Order)
`,
  ports02: `import { type Activity, Port, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Gateway = Port.make("Gateway", {
  authorize: Port.activity({ success: Schema.String }),
  audit: Port.emit({ receipt: Schema.String }),
})
export const Deposit = Gateway.authorize.as("Deposit")
export const Balance = Gateway.authorize.as("Balance")
const rules = Rules.of<typeof Order>()
export class Order extends State.Atomic<Order>()("Order") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Deposit),
    invoke(Balance),
    on(Deposit.Done).emit(Gateway.audit, ({ event }) => ({ receipt: "accepted " + event.value })),
    on(Balance.Done).emit(Gateway.audit, ({ event }) => ({ receipt: "accepted " + event.value })),
  ])
}
export const OrderChart = Statechart.make(Order)
export function handlers(prefix: string, record: (receipt: string) => void) {
  return Gateway.of({
    authorize: ({ address, emit }: Activity.Arguments<typeof Gateway.authorize.spec>) =>
      Effect.gen(function* () {
        const receipt = prefix + "-" + address.occurrence
        yield* emit(Gateway.audit, { receipt: "issued " + receipt })
        return receipt
      }),
    audit: ({ event }) => Effect.sync(() => record(event.receipt)),
  })
}
`,
  ports03: `import { type StatechartEngine, type Activity, Port, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Gateway = Port.make("Gateway", {
  authorize: Port.activity({ success: Schema.String }),
  audit: Port.emit({ receipt: Schema.String }),
})
export const Deposit = Gateway.authorize.as("Deposit")
export const Balance = Gateway.authorize.as("Balance")
const rules = Rules.of<typeof Order>()
export class Order extends State.Atomic<Order>()("Order") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Deposit),
    invoke(Balance),
    on(Deposit.Done).emit(Gateway.audit, ({ event }) => ({ receipt: "accepted " + event.value })),
    on(Balance.Done).emit(Gateway.audit, ({ event }) => ({ receipt: "accepted " + event.value })),
  ])
}
export const OrderChart = Statechart.make(Order)
export function handlers(prefix: string, record: (receipt: string) => void) {
  return Gateway.of({
    authorize: ({ address, emit }: Activity.Arguments<typeof Gateway.authorize.spec>) =>
      Effect.gen(function* () {
        const receipt = prefix + "-" + address.occurrence
        yield* emit(Gateway.audit, { receipt: "issued " + receipt })
        return receipt
      }),
    audit: ({ event }) => Effect.sync(() => record(event.receipt)),
  })
}
export function fixedGateway(record: (receipt: string) => void) {
  const { authorize, audit } = handlers("demo", record)
  return Gateway.toLayer(Gateway.of({ authorize, audit }))
}
export function perOrderGateway(record: (receipt: string) => void) {
  return Gateway.toLayer(
    Effect.gen(function* () {
      const order = yield* Statechart.CurrentInstance
      return handlers(order.instanceId, record)
    }),
  )
}
export const registerOrder = (
  record: (receipt: string) => void,
): Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine> =>
  OrderChart.register().pipe(Effect.provide(perOrderGateway(record)))
`,
  regions01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const FinishRegion = Schema.TaggedStruct("FinishRegion", { key: Schema.String })

const region = Rules.of<typeof Deployment>()
export class Deployment extends State.Compound<Deployment>()("Deployment") {
  static states = States.make(() => [Deploying, Ready])
}
export class Deploying extends State.Atomic<Deploying>()("Deploying") {
  static rules = region(this, ({ on }) => [on(Finish, Ready, () => "deployed")])
}
export class Ready extends State.Done<Ready>()("Ready", Schema.String) {}
export const RegionChart = Statechart.make(Deployment, { accepts: [Finish] })

const Regions = RegionChart.batch("Regions")
const rules = Rules.of<typeof Rollout>()
export class Rollout extends State.Compound<Rollout>()("Rollout") {
  static states = States.make(() => [RollingOut])
}
export class RollingOut extends State.Atomic<RollingOut>()("RollingOut") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Regions, () => ["us-east", "eu-west", "ap-south"]),
    on(FinishRegion).send(Regions.events.Finish, ({ event, to }) => to(event.key)),
    on(Regions.Done),
  ])
}
export const RolloutChart = Statechart.make(Rollout, { accepts: [FinishRegion] })

export default RolloutChart
`,
  regions02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const FinishRegion = Schema.TaggedStruct("FinishRegion", { key: Schema.String })
export const Reject = Schema.TaggedStruct("Reject", {})
export const RejectRegion = Schema.TaggedStruct("RejectRegion", { key: Schema.String })

const region = Rules.of<typeof Deployment>()
export class Deployment extends State.Compound<Deployment>()("Deployment") {
  static states = States.make(() => [Deploying, Ready, Refused])
}
export class Deploying extends State.Atomic<Deploying>()("Deploying") {
  static rules = region(this, ({ on }) => [
    on(Finish, Ready, () => "deployed"),
    on(Reject, Refused, () => "quota"),
  ])
}
export class Ready extends State.Done<Ready>()("Ready", Schema.String) {}
export class Refused extends State.Error<Refused>()("Refused", Schema.String) {}
export const RegionChart = Statechart.make(Deployment, { accepts: [Finish, Reject] })

const Regions = RegionChart.batch("Regions")
const rules = Rules.of<typeof Rollout>()
export class Rollout extends State.Compound<Rollout>()("Rollout", {
  progress: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [RollingOut])
}
export class RollingOut extends State.Atomic<RollingOut>()("RollingOut") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Regions, () => ["us-east", "eu-west", "ap-south"]),
    on(FinishRegion).send(Regions.events.Finish, ({ event, to }) => to(event.key)),
    on(RejectRegion).send(Regions.events.Reject, ({ event, to }) => to(event.key)),
    on(Regions.MemberDone).update(Rollout, ({ target, event }) => ({
      progress: [...target.progress, event.key + " " + event.value],
    })),
    on(Regions.MemberError).update(Rollout, ({ target, event }) => ({
      progress: [...target.progress, event.key + " " + event.error],
    })),
    on(Regions.MemberDefect).update(Rollout, ({ target, event }) => ({
      progress: [...target.progress, event.key + " defect"],
    })),
    on(Regions.Done),
  ])
}
export const RolloutChart = Statechart.make(Rollout, { accepts: [FinishRegion, RejectRegion] })

export default RolloutChart
`,
  regions03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
export const FinishRegion = Schema.TaggedStruct("FinishRegion", { key: Schema.String })
export const Reject = Schema.TaggedStruct("Reject", {})
export const RejectRegion = Schema.TaggedStruct("RejectRegion", { key: Schema.String })
export const StopOnDefect = Schema.TaggedStruct("StopOnDefect", {})

const region = Rules.of<typeof Deployment>()
export class Deployment extends State.Compound<Deployment>()("Deployment") {
  static states = States.make(() => [Deploying, Ready, Refused])
}
export class Deploying extends State.Atomic<Deploying>()("Deploying") {
  static rules = region(this, ({ on }) => [
    on(Finish, Ready, () => "deployed"),
    on(Reject, Refused, () => "quota"),
  ])
}
export class Ready extends State.Done<Ready>()("Ready", Schema.String) {}
export class Refused extends State.Error<Refused>()("Refused", Schema.String) {}
export const RegionChart = Statechart.make(Deployment, { accepts: [Finish, Reject] })

const Regions = RegionChart.batch("Regions")
const rules = Rules.of<typeof Rollout>()
export class Rollout extends State.Compound<Rollout>()("Rollout", {
  progress: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [RollingOut, Reviewed, Halted])
  static rules = rules(this, ({ on }) => [
    on(Regions.Done, Reviewed, ({ event }) => ({ results: event.value })),
  ])
}
export class RollingOut extends State.Atomic<RollingOut>()("RollingOut", {
  stopOnDefect: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Regions, () => ["us-east", "eu-west", "ap-south"]),
    on(FinishRegion).send(Regions.events.Finish, ({ event, to }) => to(event.key)),
    on(RejectRegion).send(Regions.events.Reject, ({ event, to }) => to(event.key)),
    on(Regions.MemberDone).update(Rollout, ({ target, event }) => ({
      progress: [...target.progress, event.key + " " + event.value],
    })),
    on(Regions.MemberError).update(Rollout, ({ target, event }) => ({
      progress: [...target.progress, event.key + " " + event.error],
    })),
    on(StopOnDefect).update(RollingOut, () => ({ stopOnDefect: true })),
    on(Regions.MemberDefect, ({ match }) =>
      match
        .when(
          ({ state }) => state.stopOnDefect,
          (then) => then(Halted),
        )
        .orElse((then) =>
          then.update(Rollout, ({ target, event }) => ({
            progress: [...target.progress, event.key + " defect"],
          })),
        ),
    ),
  ])
}
export class Reviewed extends State.Atomic<Reviewed>()("Reviewed", {
  results: Schema.Record(Schema.String, Schema.Exit(Schema.String, Schema.String, Schema.Defect())),
}) {}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export const RolloutChart = Statechart.make(Rollout, {
  accepts: [FinishRegion, RejectRegion, StopOnDefect],
})

export default RolloutChart
`,
  retry01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const ChargeCard = Activity.make("ChargeCard", { success: Schema.String, error: Schema.String })

const rules = Rules.of<typeof Payment>()
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid, Declined])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard),
    on(ChargeCard.Done, Paid, ({ event }) => ({ receipt: event.value })),
    on(ChargeCard.Error, Declined, ({ event }) => ({ lastFailure: event.error })),
  ])
}
export class Paid extends State.Atomic<Paid>()("Paid", { receipt: Schema.String }) {}
export class Declined extends State.Atomic<Declined>()("Declined", { lastFailure: Schema.String }) {}

export const PaymentChart = Statechart.make(Payment)
`,
  retry02: `import { Activity, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChargeCard = Activity.make("ChargeCard", { success: Schema.String, error: Schema.String })
export const RetryOnce = Retry.make("RetryOnce")
const rules = Rules.of<typeof Payment>()
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid, Declined])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard).retry(RetryOnce),
    on(ChargeCard.Done, Paid, ({ event }) => ({ receipt: event.value })),
    on(ChargeCard.Error, Declined, ({ event }) => ({ lastFailure: event.error })),
  ])
}
export class Paid extends State.Atomic<Paid>()("Paid", { receipt: Schema.String }) {}
export class Declined extends State.Atomic<Declined>()("Declined", { lastFailure: Schema.String }) {}

export const PaymentChart = Statechart.make(Payment)
export const retryOnce = () => ({ times: 1 })
export const paymentBindings = (record: (attempt: number, key: string) => void) => ({
  activities: {
    ChargeCard: ChargeCard.of(({ idempotencyKey }) =>
      Effect.gen(function* () {
        const attempt = yield* Runtime.CurrentAttempt
        record(attempt, idempotencyKey)
        return attempt === 1 ? yield* Effect.fail("busy") : "receipt-42"
      }),
    ),
  },
  retries: { RetryOnce: retryOnce },
})
`,
  retry03: `import { Activity, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const ChargeCard = Activity.make("ChargeCard", { success: Schema.String, error: Schema.String })
export const RetryOnce = Retry.make("RetryOnce")
const rules = Rules.of<typeof Payment>()
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Charging, Paid, Declined, Halted])
}
export class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ChargeCard).retry(RetryOnce),
    on(ChargeCard.Done, Paid, ({ event }) => ({ receipt: event.value })),
    on(ChargeCard.Error, Declined, ({ event }) => ({ lastFailure: event.error })),
    on(ChargeCard.Defect, Halted),
  ])
}
export class Paid extends State.Atomic<Paid>()("Paid", { receipt: Schema.String }) {}
export class Declined extends State.Atomic<Declined>()("Declined", { lastFailure: Schema.String }) {}
export class Halted extends State.Atomic<Halted>()("Halted") {}
export const PaymentChart = Statechart.make(Payment)
export const retryOnce = () => ({ times: 1 })
export const paymentBindings = (record: (attempt: number, key: string) => void) => ({
  activities: {
    ChargeCard: ChargeCard.of(({ idempotencyKey }) =>
      Effect.gen(function* () {
        const attempt = yield* Runtime.CurrentAttempt
        record(attempt, idempotencyKey)
        return yield* Effect.fail(attempt === 1 ? "busy" : "card declined")
      }),
    ),
  },
  retries: { RetryOnce: retryOnce },
})
`,
  spawn01: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CheckRecord = Activity.make("CheckRecord", { success: Schema.String })
const rules = Rules.of<typeof Onboarding>()
export class Onboarding extends State.Compound<Onboarding>()("Onboarding") {
  static states = States.make(() => [Verifying, Approved])
}
export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = rules(this, ({ invoke, on }) => [invoke(CheckRecord), on(CheckRecord.Done, Approved)])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}
export const OnboardingChart = Statechart.make(Onboarding)
`,
  spawn02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Verify = Schema.TaggedStruct("Verify", { record: Schema.String })
const identityRules = Rules.of<typeof IdentityCheck>()

export class IdentityCheck extends State.Compound<IdentityCheck>()("IdentityCheck") {
  static states = States.make(() => [Checking, Verified])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = identityRules(this, ({ on }) => [on(Verify, Verified, ({ event }) => event.record)])
}
export class Verified extends State.Done<Verified>()("Verified", Schema.String) {}
export const IdentityCheckChart = Statechart.make(IdentityCheck, { accepts: [Verify] })

const Verification = IdentityCheckChart.as("Verification")
const rules = Rules.of<typeof Onboarding>()
export class Onboarding extends State.Compound<Onboarding>()("Onboarding") {
  static states = States.make(() => [Verifying])
}
export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = rules(this, ({ spawn, on }) => [spawn(Verification), on(Verification.Done)])
}

export const OnboardingChart = Statechart.make(Onboarding)

export default OnboardingChart
`,
  spawn03: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Verify = Schema.TaggedStruct("Verify", { record: Schema.String })
const identityRules = Rules.of<typeof IdentityCheck>()

export class IdentityCheck extends State.Compound<IdentityCheck>()("IdentityCheck") {
  static states = States.make(() => [Checking, Verified])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = identityRules(this, ({ on }) => [on(Verify, Verified, ({ event }) => event.record)])
}
export class Verified extends State.Done<Verified>()("Verified", Schema.String) {}
export const IdentityCheckChart = Statechart.make(IdentityCheck, { accepts: [Verify] })

const Verification = IdentityCheckChart.as("Verification")
const rules = Rules.of<typeof Onboarding>()
export class Onboarding extends State.Compound<Onboarding>()("Onboarding") {
  static states = States.make(() => [Verifying, Approved])
}
export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = rules(this, ({ spawn, on }) => [spawn(Verification), on(Verification.Done, Approved)])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}
export const OnboardingChart = Statechart.make(Onboarding)

export default OnboardingChart
`,
  views01: `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SetDocuments = Schema.TaggedStruct("SetDocuments", { keys: Schema.Array(Schema.String) })
export const WatchDocument = Activity.make("WatchDocument", {
  success: Schema.String,
  error: Schema.String,
})
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide", "spec"]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => state.keys),
    on(SetDocuments).update(Watching, ({ event }) => ({ keys: event.keys })),
    on(Watchers.MemberError),
  ])
}
export const WorkspaceChart = Statechart.make(Workspace, { accepts: [SetDocuments] })

export const watcherView = WorkspaceChart.at(Watching).select(
  Query.gen(function* () {
    return yield* Watchers
  }),
)
`,
  views02: `import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SetDocuments = Schema.TaggedStruct("SetDocuments", { keys: Schema.Array(Schema.String) })
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
export const Replace = Schema.TaggedStruct("Replace", { key: Schema.String })
export const WatchDocument = Activity.make("WatchDocument", {
  success: Schema.String,
  error: Schema.String,
})
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Watching, Paused])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  keys: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["guide", "spec"]))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => state.keys),
    on(SetDocuments).update(Watching, ({ event }) => ({ keys: event.keys })),
    on(Watchers.MemberError),
    on(Replace).restart(Watchers, ({ event }) => event.key),
    on(Pause, Paused),
  ])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Watching, () => ({ keys: [] }))])
}
export const WorkspaceChart = Statechart.make(Workspace, {
  accepts: [SetDocuments, Pause, Resume, Replace],
})

export const watcherView = WorkspaceChart.at(Watching).select(
  Query.gen(function* () {
    return yield* Watchers
  }),
)
export const workspaceView = WorkspaceChart.at(Workspace).select(Query.option(Watchers))
export const optionalView = WorkspaceChart.at(Workspace).select(Query.optionEach(Watchers))
`,
}
