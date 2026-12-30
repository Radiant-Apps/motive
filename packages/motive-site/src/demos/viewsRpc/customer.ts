import { Selection, StatechartEngine as Engine, type View } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"
import { Context, Effect, Layer, Option, Queue, Result, Schema, Stream } from "effect"
import { RpcTest } from "effect/rpc"
import { assignee, TicketChart, ticketView } from "../../lessons/wave2f/charts/ticketView.js"

const instance: string = "T-42"
function describe({ position, value }: View.Positioned<string, string, string>) {
  return (Option.isSome(value) ? "Some(" + JSON.stringify(value.value) + ")" : "None") + " #" + position.seq
}

export const openCustomer = Effect.gen(function* () {
  const context = yield* Layer.build(Engine.layerMemory)
  const engine = Context.get(context, Engine.StatechartEngine)
  yield* TicketChart.register().pipe(Effect.provideContext(context))
  yield* engine.start(TicketChart.name, instance, Engine.StartInput.make({ input: undefined }))
  const snapshot = engine.snapshot(TicketChart.name, instance)
  const checked = yield* Queue.bounded<number>(1)
  const deliveries = yield* Queue.bounded<string>(1)
  let allowed = true
  let active = true
  let closed = false
  let reading = false
  const surface = ticketView(({ seq }) => {
    if (!reading) Queue.offerUnsafe(checked, seq)
    return active
  })
  const api = ViewRpc.make(surface)
  const rpc = yield* RpcTest.makeClient(api.group).pipe(
    Effect.provide(api.toLayer({ authorize: () => Effect.succeed(allowed) })),
    Effect.provideContext(context),
  )
  const writer = api.client(rpc, instance)
  const reader = api.client(rpc, instance)
  yield* reader.observe("assignee", { positioned: true }).pipe(
    Stream.runForEach((frame) => Queue.offer(deliveries, describe(frame))),
    Effect.catch((failure) => Queue.offer(deliveries, failure._tag)),
    Effect.forkScoped,
  )
  yield* Queue.take(checked)
  const log = [yield* Queue.take(deliveries)]
  let last: { readonly _tag: string } | undefined
  let lastCommand: string | undefined
  let position: View.Position<typeof TicketChart, string> | undefined
  let previous = yield* snapshot
  const project = (frame: typeof previous) => Selection.option(assignee, frame)
  return (action: string) =>
    Effect.gen(function* () {
      if (action === "policy") allowed = !allowed
      if (action === "authorize") active = !active
      const send = writer.send
      const command =
        action === "note"
          ? send.LogNote({ note: "Billing reviewed the credit at #" + (previous.seq + 1) })
          : action === "resolve"
            ? send.Resolve({ summary: "Credit applied" })
            : action === "sam" || action === "lee"
              ? send.Assign({ assignee: action === "sam" ? "Sam" : "Lee" })
              : undefined
      if (command) {
        const result = yield* Effect.result(command)
        lastCommand = action
        last = Result.isSuccess(result)
          ? result.success
          : yield* Schema.encodeEffect(ViewRpc.SendError)(result.failure)
        if (Result.isSuccess(result)) position = result.success.position
      }
      const head = yield* snapshot
      const value = project(head)
      // Wait for the stream's own authorization, even on a suppressed commit.
      // No read is in flight until this barrier has been crossed.
      if (head.seq !== previous.seq && !closed) {
        const seq = yield* Queue.take(checked)
        if (!active) {
          const refusal = yield* Queue.take(deliveries)
          log.push("Stream closed at #" + seq + ": " + refusal + " (wire ViewRefused)")
          closed = true
        } else if (Option.getOrUndefined(value) === Option.getOrUndefined(project(previous))) {
          log.push("seq #" + seq + " suppressed (equal encoded value)")
        } else log.push(yield* Queue.take(deliveries))
        if (log.length > 6) log.shift()
      }
      previous = head
      const running = head._tag === "Running"
      reading = true
      const response = yield* Effect.result(
        reader.read("assignee", { positioned: true, ...(position && { after: position }) }),
      )
      reading = false
      const read = Result.isSuccess(response) ? describe(response.success) : response.failure._tag
      return {
        running,
        allowed,
        active,
        closed,
        last,
        lastCommand,
        read,
        positionedAfter: position !== undefined,
        log: [...log],
        seq: head.seq,
        path: ["Ticket", ...head.configuration.filter(Boolean).map((path) => path.split(".").at(-1))].join(
          " → ",
        ),
        assignee: Option.getOrElse(value, () => "None"),
        note: Option.getOrThrow(Selection.option(TicketChart.select(), head)).state.internalNote,
      }
    })
})
export type Customer = Effect.Success<ReturnType<Effect.Success<typeof openCustomer>>>
