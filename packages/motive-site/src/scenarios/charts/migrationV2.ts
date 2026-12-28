import {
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
).select()
