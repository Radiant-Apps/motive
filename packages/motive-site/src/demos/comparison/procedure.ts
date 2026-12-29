import { Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Deferred, Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { DurableDeferred, WorkflowEngine } from "effect/workflow"
import { Command, Ticket, ticketLoop, waitFor } from "./examples/eventLoop.js"
import { OrderChart, orderLayer, Reserving } from "./examples/fulfill.js"
import { TicketChart, owner } from "./examples/ticket.js"
import { Fulfill, fulfillment, proceed } from "./examples/workflow.js"

// A running fiber has no poll result. After a wake the memory engine installs
// the next fiber before returning; wait for its actual suspension or completion.
function settled<A, E>(poll: Effect.Effect<Option.Option<A>, E, WorkflowEngine.WorkflowEngine>) {
  return poll.pipe(
    Effect.repeat({ while: (value) => Option.isNone(value) }),
    Effect.map((value) => Option.getOrThrow(value)),
  )
}

export type Mode = "Run" | "Fail" | "Replay"

export const runOrder = Effect.fn("runOrder")(function* (mode: Mode) {
  const workflow: string[] = []
  const activities: string[] = []
  const fail = mode === "Fail"
  const replay = mode === "Replay"
  const resume = replay ? yield* Deferred.make<void>() : undefined
  const order = orderLayer(activities, fail, resume).pipe(
    Layer.provideMerge(StatechartEngine.layerMemoryWith({ trace: true })),
  )
  const program = fulfillment(workflow, fail, replay).pipe(Layer.provideMerge(WorkflowEngine.layerMemory))
  return yield* Effect.gen(function* () {
    const client = (yield* OrderChart.client)(Statechart.id("42"))
    yield* client.start()
    const executionId = yield* Fulfill.execute({ orderId: "42" }, { discard: true })
    let result = yield* settled(Fulfill.poll(executionId))
    let resumed
    if (resume) {
      if (result._tag !== "Suspended") return yield* Effect.die("Expected suspension")
      const held = yield* client.awaitPresent(OrderChart.at(Reserving))
      resumed = { seq: held.seq, state: held.configuration.at(-1)! }
      workflow.push(result._tag)
      const token = DurableDeferred.tokenFromExecutionId(proceed, { workflow: Fulfill, executionId })
      yield* DurableDeferred.succeed(proceed, { token, value: undefined })
      yield* Deferred.succeed(resume, undefined)
      result = yield* settled(Fulfill.poll(executionId))
    }
    if (result._tag !== "Complete") return yield* Effect.die("Unexpected suspension")
    const end = yield* client.awaitTerminal
    const diary = (yield* client.timeline()).entries.map(({ seq, trace }) => {
      const state = trace.flatMap((step) => step.entries).at(-1)
      return { seq, state: state === undefined ? end._tag : end.program.nodes[state]!.tag }
    })
    return { workflow, exit: result.exit._tag, diary, resumed, activities }
  }).pipe(Effect.provide(Layer.merge(order, program)), Effect.scoped, Effect.timeout("5 seconds"))
})

const surface = View.make(TicketChart).withView("owner", owner, {
  schema: Schema.String,
  error: Schema.Never,
})

export const openTicket = Effect.gen(function* () {
  const bindings = TicketChart.toLayer({ timers: { SlaReminder: () => 300_000 } }).pipe(
    Layer.provideMerge(StatechartEngine.layerMemoryWith({ trace: true })),
  )
  const services = yield* Layer.build(
    Layer.merge(bindings, ticketLoop.pipe(Layer.provideMerge(WorkflowEngine.layerMemory))),
  )
  const { client, view, executionId } = yield* Effect.gen(function* () {
    const client = (yield* TicketChart.client)(Statechart.id("42"))
    const view = yield* View.client(surface, "42")
    yield* client.start({ ticketId: "42" })
    const executionId = yield* Ticket.execute({ id: "42" }, { discard: true })
    return { client, view, executionId }
  }).pipe(Effect.provide(services))
  let index = 1
  const run = (command?: typeof Command.Type) =>
    Effect.gen(function* () {
      const receipt = command
        ? yield* command._tag === "Assign"
            ? client.send.Assign({ assignee: command.assignee })
            : command._tag === "Pause"
              ? client.send.Pause({ reason: command.reason })
              : command._tag === "Resume"
                ? client.send.Resume()
                : client.send.Resolve({ summary: command.summary })
        : undefined
      if (command) {
        const deferred = waitFor(index++)
        const token = DurableDeferred.tokenFromExecutionId(deferred, { workflow: Ticket, executionId })
        yield* DurableDeferred.succeed(deferred, { token, value: command })
      }
      const status = yield* settled(Ticket.poll(executionId))
      const read = yield* view.read("owner", {
        positioned: true,
        ...(receipt?.outcome === "Handled" && {
          after: { chart: "Ticket" as const, instance: "42" as const, seq: receipt.position.seq },
        }),
      })
      const seq = read.position.seq
      const frame = yield* client.snapshot
      const entries = (yield* client.timeline({ fromSeq: Math.max(1, seq - 9) })).entries
      return {
        status: status._tag,
        ignored: command?._tag === "Resolve" && status._tag === "Suspended",
        token: status._tag === "Suspended" ? waitFor(index).name : undefined,
        command: command?._tag,
        outcome: receipt?.outcome ?? "Started",
        owner: Option.getOrUndefined(read.value),
        seq,
        state: frame.configuration.at(-1)!,
        diary: entries.map(({ seq, trace }) => ({ seq, state: trace[0]!.trigger.replace(/^e:/u, "") })),
      }
    }).pipe(Effect.provide(services), Effect.timeout("5 seconds"))
  const result = yield* run()
  return { run, result }
})

export function procedureBench() {
  type TicketRun = Effect.Success<typeof openTicket>
  let scope = Scope.makeUnsafe()
  let ticket: TicketRun | undefined
  let result: Effect.Success<ReturnType<typeof runOrder>> | undefined
  let mode: Mode | undefined
  let runs = 0
  const dispose = () => Scope.close(scope, Exit.void)
  return {
    dispose,
    read: () => ({ ticket: ticket?.result, result, mode, runs }),
    step: (event: string) =>
      Effect.gen(function* () {
        if (event === "Linear" || event === "Ticket" || event === "Reset") {
          yield* dispose()
          scope = Scope.makeUnsafe()
          ticket =
            event === "Ticket" || (event === "Reset" && ticket)
              ? yield* Scope.provide(openTicket, scope)
              : undefined
          result = undefined
          mode = undefined
          runs = 0
        } else if (event === "Run" || event === "Fail" || event === "Replay") {
          result = yield* runOrder(event)
          mode = event
          runs++
        } else if (ticket) {
          const command =
            event === "Pause"
              ? Command.cases.Pause.make({ reason: "waiting" })
              : event === "Resume"
                ? Command.cases.Resume.make({})
                : event === "Ada" || event === "Ben"
                  ? Command.cases.Assign.make({ assignee: event })
                  : Command.cases.Resolve.make({ summary: "done" })
          ticket.result = yield* ticket.run(command)
        }
      }),
  }
}
