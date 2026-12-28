// Generated from the compiled charts. Refresh with scenarios.test.ts --update.
export const exhibits = {
  ticket: `import {
  HistoryDefault,
  Query,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Assign = Schema.TaggedStruct("Assign", {
  assignee: Schema.NonEmptyString,
})
export const Pause = Schema.TaggedStruct("Pause", {
  reason: Schema.NonEmptyString,
})
export const Resume = Schema.TaggedStruct("Resume", {})
export const Resolve = Schema.TaggedStruct("Resolve", {
  summary: Schema.NonEmptyString,
})

const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()(
  "Ticket",
  { ticketId: Schema.NonEmptyString },
) {
  static states = States.make(() => [
    Working,
    Paused,
    Resolved,
  ])
}
export class Working extends State.Compound<Working>()(
  "Working",
) {
  static states = States.make(() => [
    Unassigned,
    Assigned,
    LastWorking,
  ])
  static rules = rules(this, ({ on }) => [
    on(Pause, Paused, ({ event }) => ({
      reason: event.reason,
    })),
  ])
}
class Unassigned extends State.Atomic<Unassigned>()(
  "Unassigned",
) {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({
      assignee: event.assignee,
    })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()(
  "Assigned",
  { assignee: Schema.NonEmptyString },
) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Assigned, ({ event }) => ({
      assignee: event.assignee,
    })),
    on(Resolve, Resolved, ({ state, event }) => ({
      assignee: state.assignee,
      summary: event.summary,
    })),
  ])
}
export class LastWorking extends State.DeepHistory()(
  "LastWorking",
) {
  static default = HistoryDefault.make(
    this,
    () => Unassigned,
  )
}
export class Paused extends State.Atomic<Paused>()(
  "Paused",
  { reason: Schema.NonEmptyString },
) {
  static rules = rules(this, ({ on }) => [
    on(Resume, LastWorking),
  ])
}
export class Resolved extends State.Done<Resolved>()(
  "Resolved",
  Schema.Struct({
    assignee: Schema.NonEmptyString,
    summary: Schema.NonEmptyString,
  }),
) {}

export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({
    ticketId: Schema.NonEmptyString,
  }),
  accepts: [Assign, Pause, Resume, Resolve],
  init: ({ input }) => [new Ticket(input)],
})

export const banner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return {
      id: (yield* Ticket).ticketId,
      who: (yield* Assigned).assignee,
    }
  }),
)
export const activeWork = TicketChart.at(Working).select(
  Query.substate(Working),
)
export const pausedView = TicketChart.at(Paused).select()
export const resolvedView =
  TicketChart.at(Resolved).select()

export { Unassigned }`,
  send: `import {
  Activity,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { type Brand, PrimaryKey, Schema } from "effect"

export const Edit = Schema.Struct({
  editId: Schema.NonEmptyString,
  submission: Schema.NonEmptyString,
})
const ContentDigest = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{64}$/),
)
export class Submit
  extends Schema.TaggedClass<
    Submit,
    Brand.Brand<"Submit">
  >()("Submit", {
    edit: Edit,
    contentDigest: ContentDigest,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.edit.editId
  }
}
export const RetryNow = Schema.TaggedStruct(
  "RetryNow",
  {},
)
const Unreadable = Schema.TaggedStruct("Unreadable", {
  key: Schema.String,
})
const Conflict = Schema.TaggedStruct("Conflict", {
  at: Schema.Int,
})

export const Submission = Resource.make("Submission", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
  acquisitionError: Unreadable,
}).pipe(
  Resource.eraseOnAcknowledged(
    Schema.Struct({
      editId: Schema.String,
      messageId: Schema.String,
    }),
  ),
)
export const Transcript = Resource.make("Transcript", {
  key: Schema.Int,
  resource: Schema.Struct({
    paragraphs: Schema.Array(Schema.String),
  }),
  material: Schema.Struct({
    append: Schema.String,
    base: Schema.Int,
  }),
  preparationError: Conflict,
})
export const Write = Activity.make("Write", {
  input: Schema.Struct({
    text: Submission.Input,
    base: Schema.Int,
    editId: Schema.String,
  }),
  success: Schema.Struct({ head: Transcript.Output }),
})
export const Deadline = Timer.relative("Deadline", {
  input: Schema.Struct({ milliseconds: Schema.Int }),
})

const rules = Rules.of<typeof Send>()
export class Send extends State.Compound<Send>()("Send", {
  thread: Schema.NonEmptyString,
  head: Schema.Int,
  queue: Schema.Array(Edit),
}) {
  static states = States.make(() => [
    Ready,
    Sending,
    Blocked,
  ])
  static rules = rules(this, ({ provide, on }) => [
    provide(Submission),
    provide(Transcript),
    on(Submit).update(Send, ({ target, event }) => ({
      queue: [...target.queue, event.edit],
    })),
  ])
}
export class Ready extends State.Atomic<Ready>()(
  "Ready",
) {
  static rules = rules(this, ({ always }) => [
    always(
      Sending,
      Query.gen(function* () {
        const [pending] = (yield* Send).queue
        if (!pending)
          throw new Error("Sending needs a queued edit")
        return { pending }
      }),
    ).when(
      Query.gen(function* () {
        return (yield* Send).queue.length > 0
      }),
    ),
  ])
}
export class Sending extends State.Atomic<Sending>()(
  "Sending",
  { pending: Edit },
) {
  static rules = rules(this, ({ invoke, arm, on }) => [
    invoke(
      Write,
      Query.gen(function* () {
        const { editId, submission } = (yield* Sending)
          .pending
        return {
          editId,
          text: Submission.acquire(submission),
          base: (yield* Send).head,
        }
      }),
    ),
    arm(Deadline, () => ({ milliseconds: 30000 })),
    on(Write.Done, Ready)
      .acknowledge(Submission, ({ state, meta }) => ({
        key: state.pending.submission,
        evidence: {
          editId: state.pending.editId,
          messageId: meta.messageId,
        },
      }))
      .update(Send, ({ event, target }) => ({
        head: event.value.head,
        queue: target.queue.slice(1),
      })),
    on(Write.Error, Blocked, ({ state, event }) => ({
      pending: state.pending,
      reason: event.error._tag,
    })),
    on(Deadline.Done, Blocked, ({ state }) => ({
      pending: state.pending,
      reason: "TimedOut",
    })),
  ])
}
export class Blocked extends State.Atomic<Blocked>()(
  "Blocked",
  {
    pending: Edit,
    reason: Schema.NonEmptyString,
  },
) {
  static rules = rules(this, ({ on }) => [
    on(RetryNow, Sending, ({ state }) => ({
      pending: state.pending,
    })),
  ])
}

export const SendChart = Statechart.make(Send, {
  input: Schema.Struct({
    thread: Schema.NonEmptyString,
    head: Schema.Int,
  }),
  accepts: [Submit, RetryNow],
  init: ({ input }) => [
    new Send({ ...input, queue: [] }),
  ],
})

export const threadHead = SendChart.select(
  Query.gen(function* () {
    const { thread, head, queue } = yield* Send
    return { thread, head, queue }
  }),
)
export const sendingView = SendChart.at(Sending).select()
export const blockedView = SendChart.at(Blocked).select()

export function staged(
  edit: typeof Edit.Type,
  text: string,
) {
  return Submit.make({
    edit,
    contentDigest: Identity.digest(text),
  })
}

export function sameEdit(
  draft: Submit,
  submitted: Submit,
) {
  return (
    draft.edit.editId === submitted.edit.editId &&
    draft.edit.submission === submitted.edit.submission &&
    draft.contentDigest === submitted.contentDigest
  )
}`,
  desk: `import {
  Component,
  HistoryDefault,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Pause = Schema.TaggedStruct("Pause", {
  reason: Schema.NonEmptyString,
})
export const Resume = Schema.TaggedStruct("Resume", {})

export const Review = Component.make(({ namespace }) => {
  const e = namespace(
    Schema.Union([
      Schema.TaggedStruct("Approve", {}),
      Schema.TaggedStruct("Recorded", {}),
      Schema.TaggedStruct("Reset", {}),
    ]),
  )
  const review = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()(
    "Review",
  ) {
    static states = States.make(() => [Waiting, Approved])
    static rules = review(this, ({ on }) => [
      on(e.Reset, Waiting),
    ])
  }
  class Waiting extends State.Atomic<Waiting>()(
    "Waiting",
  ) {
    static rules = review(this, ({ on }) => [
      on(e.Approve).raise(e.Recorded, () => ({})),
      on(e.Recorded, Approved),
    ])
  }
  class Approved extends State.Done<Approved>()(
    "Approved",
  ) {}
  return Review
})

const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [
    Reviewing,
    Suspended,
    Published,
  ])
}
class Reviewing extends State.Parallel<Reviewing>()(
  "Reviewing",
) {
  static states = States.make(() => [
    Legal,
    Editorial,
    LastReview,
  ])
  static rules = rules(this, ({ on }) => [
    on(Pause, Suspended, ({ event }) => ({
      reason: event.reason,
    })),
    on(State.done(this), Published),
  ])
}
export class Legal extends Review.as<Legal>()("Legal") {}
export class Editorial extends Review.as<Editorial>()(
  "Editorial",
) {}
export class LastReview extends State.DeepHistory()(
  "LastReview",
) {
  static default = HistoryDefault.make(
    this,
    () => Legal.Waiting,
  )
}
export class Suspended extends State.Atomic<Suspended>()(
  "Suspended",
  { reason: Schema.NonEmptyString },
) {
  static rules = rules(this, ({ on }) => [
    on(Resume, LastReview),
  ])
}
export class Published extends State.Done<Published>()(
  "Published",
) {}

export const DeskChart = Statechart.make(Desk, {
  accepts: [
    Legal.events.Approve,
    Legal.events.Reset,
    Editorial.events.Approve,
    Editorial.events.Reset,
    Pause,
    Resume,
  ],
})

export const legalWaiting = DeskChart.at(
  Legal.Waiting,
).select()
export const editorialWaiting = DeskChart.at(
  Editorial.Waiting,
).select()
export const suspendedView =
  DeskChart.at(Suspended).select()
export const reviewingView =
  DeskChart.at(Reviewing).select()

export { Reviewing }`,
  migration: `import {
  HistoryDefault,
  Migration,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
import {
  Approve,
  Card,
  Decision as OldDecision,
  DecisionV1Chart,
  Defer,
  Deferred as OldDeferred,
  Graph as OldGraph,
  GraphV1Chart,
  Node as OldNode,
  NodeV1Chart,
  Pause,
  Reopen,
  Resume,
  ReviewSla,
} from "./migrationV1.js"

const Verify = Schema.TaggedStruct("Verify", {})
const Confirm = Schema.TaggedStruct("Confirm", {})
const MigrationRejected = Schema.TaggedStruct(
  "MigrationRejected",
  { reason: Schema.String },
)

export const ReviewSlaV2 = Timer.relative("ReviewSla")
const rules = Rules.of<typeof Decision>()

export class Decision extends State.Compound<Decision>()(
  "Decision",
  Card,
) {
  static states = States.make(() => [
    Working,
    Paused,
    Approved,
  ])
}
export class Working extends State.Compound<Working>()(
  "Working",
) {
  static states = States.make(() => [Ready, LastWorking])
  static rules = rules(this, ({ arm, on }) => [
    arm(ReviewSlaV2),
    on(ReviewSlaV2.Done, Paused, () => ({
      reason: "Review overdue",
    })),
    on(Pause, Paused, ({ event }) => ({
      reason: event.reason,
    })),
  ])
}
export class Ready extends State.Parallel<Ready>()(
  "Ready",
) {
  static states = States.make(() => [
    Review,
    FactVerification,
  ])
}
export class Review extends State.Compound<Review>()(
  "Review",
) {
  static states = States.make(() => [InInbox, Deferred])
  static get InInbox(): typeof InInbox {
    return InInbox
  }
}
export class InInbox extends State.Atomic<InInbox>()(
  "InInbox",
) {
  static rules = rules(this, ({ on }) => [
    on(Defer, Deferred),
    on(Approve, Approved),
  ])
}
export class Deferred extends State.Atomic<Deferred>()(
  "Deferred",
) {
  static rules = rules(this, ({ on }) => [
    on(Reopen, InInbox),
  ])
}
// oxfmt-ignore
export class FactVerification extends State.Compound<
  FactVerification
>()("FactVerification") {
  static states = States.make(() => [
    FactIdle,
    Verifying,
    Verified,
  ])
  static get Verified(): typeof Verified {
    return Verified
  }
}
export class FactIdle extends State.Atomic<FactIdle>()(
  "FactIdle",
) {
  static rules = rules(this, ({ on }) => [
    on(Verify, Verifying),
  ])
}
export class Verifying extends State.Atomic<Verifying>()(
  "Verifying",
) {
  static rules = rules(this, ({ on }) => [
    on(Confirm, Verified),
  ])
}
export class Verified extends State.Atomic<Verified>()(
  "Verified",
) {}
export class LastWorking extends State.DeepHistory()(
  "LastWorking",
) {
  static default = HistoryDefault.make(
    this,
    () => InInbox,
  )
}
export class Paused extends State.Atomic<Paused>()(
  "Paused",
  { reason: Schema.NonEmptyString },
) {
  static rules = rules(this, ({ on }) => [
    on(Resume, LastWorking),
  ])
}
export class Approved extends State.Done<Approved>()(
  "Approved",
) {}

export const DecisionV2Chart = Statechart.make(Decision, {
  input: Card,
  accepts: [
    Defer,
    Reopen,
    Approve,
    Pause,
    Resume,
    Verify,
    Confirm,
  ],
  init: ({ input }) => [new Decision(input)],
})

const nodeRules = Rules.of<typeof Node>()
export class Node extends State.Atomic<Node>()(
  "Node",
  Card,
) {
  static rules = nodeRules(this, ({ spawn, on }) => [
    spawn(DecisionV2Chart, ({ state }) => ({
      cardId: state.cardId,
      round: state.round,
    })),
    on(DecisionV2Chart.Done),
  ])
}
export const NodeV2Chart = Statechart.make(Node, {
  input: Card,
  init: ({ input }) => [new Node(input)],
})

const graphRules = Rules.of<typeof Graph>()
export class Graph extends State.Atomic<Graph>()(
  "Graph",
  Card,
) {
  static rules = graphRules(this, ({ spawn }) => [
    spawn(NodeV2Chart, ({ state }) => ({
      cardId: state.cardId,
      round: state.round,
    })),
  ])
}
export const GraphV2Chart = Statechart.make(Graph, {
  input: Card,
  init: ({ input }) => [new Graph(input)],
})

export const DecisionMigration = Migration.make({
  migrationId: "decision-v2-parallel-verification",
  from: DecisionV1Chart,
  to: DecisionV2Chart,
  rejection: MigrationRejected,
  migrate: (source) =>
    Effect.gen(function* () {
      const sla = source.timer(ReviewSla)
      if (Option.isNone(sla)) {
        return yield* Effect.fail(
          MigrationRejected.make({
            reason:
              "A working card needs a review deadline",
          }),
        )
      }
      const slaToken = sla.value
      const { cardId, round } = Option.getOrThrow(
        source.snapshot.at(OldDecision),
      )
      const deferred = Option.isSome(
        source.snapshot.at(OldDeferred),
      )
      return yield* DecisionV2Chart.restore({
        _tag: "Running",
        configuration: [
          new Decision({ cardId, round }),
          new Working(),
          new Ready(),
          new Review(),
          deferred ? new Deferred() : new InInbox(),
          new FactVerification(),
          new FactIdle(),
        ],
        history: Migration.History.clear(source.history),
        dispositions: {
          sla: Migration.retain(slaToken, ReviewSlaV2),
        },
      })
    }),
})

export const NodeMigration = Migration.make({
  migrationId: "node-v2-retain-decision",
  from: NodeV1Chart,
  to: NodeV2Chart,
  rejection: Schema.Never,
  migrate: (source) => {
    const { cardId, round } = Option.getOrThrow(
      source.snapshot.at(OldNode),
    )
    const decision = Option.getOrThrow(
      source.child(DecisionV1Chart),
    )
    return NodeV2Chart.restore({
      _tag: "Running",
      configuration: [new Node({ cardId, round })],
      dispositions: {
        decision: Migration.retain(
          decision,
          DecisionV2Chart,
        ),
      },
    })
  },
})

export const GraphMigration = Migration.make({
  migrationId: "graph-v2-retain-node",
  from: GraphV1Chart,
  to: GraphV2Chart,
  rejection: Schema.Never,
  migrate: (source) => {
    const { cardId, round } = Option.getOrThrow(
      source.snapshot.at(OldGraph),
    )
    const node = Option.getOrThrow(
      source.child(NodeV1Chart),
    )
    return GraphV2Chart.restore({
      _tag: "Running",
      configuration: [new Graph({ cardId, round })],
      dispositions: {
        node: Migration.retain(node, NodeV2Chart),
      },
    })
  },
})

export const reviewView =
  DecisionV2Chart.at(Review).select()
export const verificationView = DecisionV2Chart.at(
  FactVerification,
).select()`,
  migrationV1: `import {
  HistoryDefault,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Schema } from "effect"

export const Card = Schema.Struct({
  cardId: Schema.NonEmptyString,
  round: Schema.Int,
})
export const Defer = Schema.TaggedStruct("Defer", {})
export const Reopen = Schema.TaggedStruct("Reopen", {})
export const Approve = Schema.TaggedStruct("Approve", {})
export const Pause = Schema.TaggedStruct("Pause", {
  reason: Schema.NonEmptyString,
})
export const Resume = Schema.TaggedStruct("Resume", {})

export const ReviewSla = Timer.relative("ReviewSla")
const rules = Rules.of<typeof Decision>()

export class Decision extends State.Compound<Decision>()(
  "Decision",
  Card,
) {
  static states = States.make(() => [
    Working,
    Paused,
    Approved,
  ])
}
export class Working extends State.Compound<Working>()(
  "Working",
) {
  static states = States.make(() => [Ready, LastWorking])
  static rules = rules(this, ({ arm, on }) => [
    arm(ReviewSla),
    on(ReviewSla.Done, Paused, () => ({
      reason: "Review overdue",
    })),
    on(Pause, Paused, ({ event }) => ({
      reason: event.reason,
    })),
  ])
}
export class Ready extends State.Compound<Ready>()(
  "Ready",
) {
  static states = States.make(() => [InInbox, Deferred])
}
export class InInbox extends State.Atomic<InInbox>()(
  "InInbox",
) {
  static rules = rules(this, ({ on }) => [
    on(Defer, Deferred),
    on(Approve, Approved),
  ])
}
export class Deferred extends State.Atomic<Deferred>()(
  "Deferred",
) {
  static rules = rules(this, ({ on }) => [
    on(Reopen, InInbox),
  ])
}
export class LastWorking extends State.DeepHistory()(
  "LastWorking",
) {
  static default = HistoryDefault.make(
    this,
    () => InInbox,
  )
}
export class Paused extends State.Atomic<Paused>()(
  "Paused",
  { reason: Schema.NonEmptyString },
) {
  static rules = rules(this, ({ on }) => [
    on(Resume, LastWorking),
  ])
}
export class Approved extends State.Done<Approved>()(
  "Approved",
) {}

export const DecisionV1Chart = Statechart.make(Decision, {
  input: Card,
  accepts: [Defer, Reopen, Approve, Pause, Resume],
  init: ({ input }) => [new Decision(input)],
})

const nodeRules = Rules.of<typeof Node>()
export class Node extends State.Atomic<Node>()(
  "Node",
  Card,
) {
  static rules = nodeRules(this, ({ spawn, on }) => [
    spawn(DecisionV1Chart, ({ state }) => ({
      cardId: state.cardId,
      round: state.round,
    })),
    on(DecisionV1Chart.Done),
  ])
}
export const NodeV1Chart = Statechart.make(Node, {
  input: Card,
  init: ({ input }) => [new Node(input)],
})

const graphRules = Rules.of<typeof Graph>()
export class Graph extends State.Atomic<Graph>()(
  "Graph",
  Card,
) {
  static rules = graphRules(this, ({ spawn }) => [
    spawn(NodeV1Chart, ({ state }) => ({
      cardId: state.cardId,
      round: state.round,
    })),
  ])
}
export const GraphV1Chart = Statechart.make(Graph, {
  input: Card,
  init: ({ input }) => [new Graph(input)],
})`,
}
