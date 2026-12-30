import { Guard, Selection, StatechartEngine, Violation, type Frame } from "@radiantops/motive"
import { ChartUI } from "@radiantops/motive-ui-effect"
import { Cause, Effect, Fiber, Layer, Option, Result } from "effect"
import { AsyncResult } from "effect/reactivity"
import { noteCases } from "../../lessons/wave2e/charts/renderNote.js"
import * as T from "../../lessons/wave2e/charts/ticket.js"

export const lenses = {
  assigned: "at(Assigned)",
  root: "at(Ticket)",
  guarded: "when(guard)",
  closed: "at(Resolved)",
  sibling: "Read a sibling",
  impossible: "Require both",
}
export const deliveries = {
  initial: "Initial",
  live: "Live",
  retry: "Reconnecting (12s)",
  lost: "Lost (>30s)",
  refused: "ViewRefused",
}
type Lens = keyof typeof lenses
type Delivery = keyof typeof deliveries
type Note = Option.Option<Option.Option<string>>

const duty = T.TicketChart.when(Guard.and(Guard.active(T.Assigned), Guard.inactive(T.Resolved)))
const both = Guard.and(Guard.active(T.Assigned), Guard.active(T.Resolved))

function contradiction() {
  try {
    T.TicketChart.when(both)
  } catch (error) {
    if (error instanceof Violation && error._tag === "ImpossiblePerspective") return error._tag
    throw error
  }
  throw new Error("The two exclusive children were accepted together")
}

export function inspect(frame: Frame, lens: Lens) {
  const direct = T.assignment.isPresent(frame) ? T.owner(frame) : undefined
  const note = Selection.option(T.note, frame)
  const structure = Option.getOrThrow(Selection.option(T.structure, frame))
  const optional = Selection.option(T.optionalAssignment, frame)
  const closed = Selection.option(T.closedBy, frame)
  const onDuty = Selection.option(T.onDuty, frame)
  const source =
    lens === "root" ? T.structure.source : lens === "closed" ? T.closedBy.source : T.assignment.source
  const nodes = Array.from(T.TicketChart.paths, ([state, path]) => {
    // This tree has one compound root and three exclusive leaves.
    const proof =
      lens === "impossible"
        ? both.items.some((item) => item.state === state)
          ? "conflict"
          : "no match"
        : lens === "sibling" && state === T.Resolved
          ? "rejected"
          : lens === "guarded" &&
              duty.condition.items.some((item) => !item.expected && item.state === state)
            ? "excluded"
            : state === T.TicketChart.root || state === source
              ? "strict"
              : "optional"
    return { name: path || frame.chartName, active: frame.configuration.includes(path), proof }
  })
  return {
    frame,
    lens,
    nodes,
    direct,
    structure,
    optional,
    note,
    closed,
    onDuty,
    failure: lens === "impossible" ? contradiction() : undefined,
  }
}

type Outage = StatechartEngine.GenerationDisconnected | StatechartEngine.ViewRefused
function delivery(
  mode: Delivery,
  value: Note,
  frame: Frame,
): AsyncResult.AsyncResult<Note | ChartUI.Lost<Outage>, Outage> {
  switch (mode) {
    case "initial":
      return AsyncResult.initial()
    case "live":
      return AsyncResult.success(value)
    case "retry":
      return AsyncResult.success(value, { waiting: true })
    case "lost":
      return AsyncResult.success({
        lost: new StatechartEngine.GenerationDisconnected({ generation: "example" }),
      })
    case "refused":
      return AsyncResult.failure(
        Cause.fail(
          new StatechartEngine.ViewRefused({
            chartName: frame.chartName,
            instanceId: frame.instanceId,
            view: "note",
            reason: "Permission revoked",
          }),
        ),
        { previousSuccess: Option.some(AsyncResult.success(value)) },
      )
  }
}

export function renderNote(mode: Delivery, value: Note, frame: Frame) {
  const result = delivery(mode, value, frame)
  return {
    ...ChartUI.render(result, noteCases),
    mode,
    waiting: result.waiting,
    // Lost replaces the last success. A refusal can still carry it on the failure.
    hidden: mode === "lost" || (result._tag === "Failure" && Option.isSome(result.previousSuccess)),
  }
}

export const openTicket = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const context = yield* Layer.buildWithScope(Layer.fresh(T.live), scope)
  const { client } = yield* Effect.provide(T.address, context)
  yield* client.start()
  let lens: Lens = "assigned"
  let mode: Delivery = "live"
  let last = yield* client.read(T.note)
  let sent = ""
  let waited = ""
  const awaitOwner = Effect.gen(function* () {
    const proof = yield* Effect.result(client.awaitPresent(T.assignment))
    if (Result.isSuccess(proof))
      return `SnapshotAt<typeof assignment> · owner(proof) = "${T.owner(proof.success)}"`
    const error = proof.failure
    if (error._tag !== "EndedBeforePresence") return yield* error
    return `${error._tag} { chartName: "${error.chartName}", instanceId: "${error.instanceId}" }`
  })
  let pending: Fiber.Fiber<string, Effect.Error<typeof awaitOwner>> | undefined
  return (action: string) =>
    Effect.gen(function* () {
      if (Object.hasOwn(lenses, action)) lens = action as Lens
      if (Object.hasOwn(deliveries, action)) mode = action as Delivery
      if (action === "assign") yield* client.send.Assign({ assignee: "Mina" })
      if (action === "note") yield* client.send.AddNote({ text: "Call after lunch" })
      if (action === "resolve") {
        const reply = yield* Effect.result(client.send.Resolve())
        if (Result.isSuccess(reply)) sent = reply.success.outcome
        else if (reply.failure._tag === "InstanceEnded")
          sent = `${reply.failure._tag} { status: "${reply.failure.status}" }`
        else return yield* reply.failure
      }
      const frame = yield* client.snapshot
      if (action === "await" && !pending)
        pending = yield* Effect.forkIn(awaitOwner, scope, { startImmediately: true })
      // Only this command loop writes to the instance. Leave it free to assign
      // the ticket while a reader is waiting on the initial, unassigned frame.
      if (pending && (T.assignment.isPresent(frame) || frame._tag !== "Running")) {
        waited = yield* Fiber.join(pending)
        pending = undefined
      }
      if (mode === "live") last = yield* client.read(T.note)
      return {
        ...inspect(frame, lens),
        sent,
        waited,
        pending: !!pending,
        closing: Option.map(yield* client.read(T.closedBy), (state) => state.value),
        rendered: renderNote(mode, last, frame),
      }
    })
})
export type Reading = Effect.Success<ReturnType<Effect.Success<typeof openTicket>>>
