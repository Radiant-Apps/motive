import {
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  View,
} from "@radiantops/motive"
import { Effect, Layer, Option, Result, Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.String })
const Resolve = Schema.TaggedStruct("Resolve", {})
const AssignedNotice = Schema.TaggedStruct("AssignedNotice", { assignee: Schema.String })
const rules = Rules.of<typeof Ticket>()

class Ticket extends State.Compound<Ticket>()("Ticket", { subject: Schema.String }) {
  static states = States.make(() => [Unassigned, Assigned, Resolved])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee, note: Option.none() })).emit(
      AssignedNotice,
      ({ event }) => ({ assignee: event.assignee }),
    ),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  note: Schema.Option(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(AddNote).update(Assigned, ({ event }) => ({ note: Option.some(event.text) })),
    on(Resolve, Resolved, ({ state }) => state.assignee),
  ])
}
class Resolved extends State.Done<Resolved>()("Resolved", Schema.String) {}

const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign, AddNote, Resolve],
  input: Schema.Struct({ subject: Schema.optionalKey(Schema.String) }),
  init: ({ input }) => [new Ticket({ subject: input.subject ?? "Missing receipt" })],
})

const assignment = TicketChart.at(Assigned)
const details = assignment.select()
const owner = assignment.select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
const surface = View.make(TicketChart).withView("owner", owner, {
  schema: Schema.String,
  error: Schema.Never,
})

const live = TicketChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

const event = {
  Assign: Assign.make({ assignee: "Mina" }),
  AddNote: AddNote.make({ text: "Call after lunch" }),
  Resolve: Resolve.make({}),
}

export const lenses = ["run", "recover", "read", "rehearse"] as const
export const Lens = Schema.Literals(lenses)
export const ForkCommand = Schema.Literals(["AddNote", "Resolve", "Assign"])
export const LiveCommand = Schema.Union([Schema.Literal("Start"), ForkCommand])
export const TicketLifecycle = Schema.Struct({
  lens: Lens,
  commands: Schema.Array(LiveCommand),
  forkCommands: Schema.Array(ForkCommand),
})
type Model = typeof TicketLifecycle.Type

export function initialTicketLifecycle(): Model {
  return { lens: "run", commands: ["Start", "Assign"], forkCommands: [] }
}

function send(branch: Simulator.Simulator<typeof TicketChart>, command: typeof ForkCommand.Type) {
  return Result.getOrThrow(branch.send(event[command]))
}

// Keep only input in the UI. A render owns its whole engine lifetime, including on the server.
export function evaluate({ commands, forkCommands }: Model) {
  const program = Effect.gen(function* () {
    const client = (yield* TicketChart.client)(Statechart.id("42"))
    const view = yield* View.client(surface, "42")
    let outcome = "None"
    let after: View.Position<typeof TicketChart, "42"> | undefined
    let companion: Simulator.Simulator<typeof TicketChart> | undefined
    for (const command of commands) {
      if (command === "Start") {
        const ack = yield* client.start()
        outcome = ack.outcome
        companion = yield* Simulator.make(TicketChart, { name: "42", input: {} })
        continue
      }
      const result = yield* Effect.result(
        command === "Assign"
          ? client.send.Assign(event.Assign)
          : command === "AddNote"
            ? client.send.AddNote(event.AddNote)
            : client.send.Resolve(),
      )
      if (Result.isFailure(result)) {
        outcome = result.failure._tag
        continue
      }
      const ack = result.success
      outcome = ack.outcome
      if (ack.outcome === "Handled" && companion) {
        after = { chart: TicketChart.name, instance: view.id, seq: ack.position.seq }
        // Only committed live sends advance the mirror. A refusal has no new plan.
        companion = send(companion, command)
      }
    }
    if (!companion) return { outcome, live: undefined }
    const frame = yield* client.snapshot
    const timeline = yield* client.timeline({ fromSeq: Math.max(1, frame.seq - 19), limit: 20 })
    const trusted = Selection.option(details, frame)
    const publicOwner = yield* view.read("owner", {
      ...(after && { after }),
      positioned: true,
    })
    const branch = yield* Simulator.fromSnapshot(TicketChart, frame)
    const fork = forkCommands.reduce(send, branch)
    const duties =
      companion.trace.at(-1)?.step?.plan.flatMap((item) => {
        if (item._tag !== "Emit" || item.origin.phase === "activity") return []
        const { statePath, microstep } = item.origin
        return [
          {
            _tag: item._tag,
            address: item.address,
            event: Schema.decodeUnknownSync(AssignedNotice)(item.event),
            origin: { statePath, microstep },
          },
        ]
      }) ?? []
    return {
      outcome,
      live: {
        frame,
        timeline,
        trusted,
        publicOwner,
        duties,
        after,
        fork: { snapshot: fork.snapshot, trace: fork.trace },
      },
    }
  })
  return Effect.runSync(Effect.scoped(program.pipe(Effect.provide(live))))
}
