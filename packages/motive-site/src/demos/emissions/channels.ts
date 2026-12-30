import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Queue, Scope, Stream } from "effect"
import { Renderer, RenderJobChart, type RenderProgress, type RenderHeartbeat } from "./render-emissions.js"
import { ExportJob, ExportJobChart } from "./separate-channels.js"

interface Receipt {
  readonly event: typeof RenderProgress.Type | typeof RenderHeartbeat.Type
  readonly idempotencyKey: string
}

function start(parent: Scope.Scope, bound: boolean) {
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(parent)
    const inbox = yield* Queue.bounded<Receipt>(1)
    const record = ({ event, idempotencyKey }: Receipt) =>
      Effect.asVoid(Queue.offer(inbox, { event, idempotencyKey }))
    const renderer = bound
      ? RenderJobChart.toLayer({ emits: { RenderProgress: record, RenderHeartbeat: record } })
      : RenderJobChart.toLayer()
    const live = Layer.mergeAll(renderer, ExportJobChart.toLayer()).pipe(
      Layer.provideMerge(StatechartEngine.layerMemory),
    )
    const context = yield* Layer.buildWithScope(live, scope)
    const job = (yield* ExportJobChart.client.pipe(Effect.provideContext(context)))(Statechart.id("guide"))
    yield* job.start()
    const child = yield* job.child(Renderer)
    const documentId = "guide"
    const send = Effect.fnUntraced(function* (action: string) {
      if (action === "external") {
        yield* job.send.RenderProgress({ documentId, percent: 50 })
        return
      }
      if (action === "heartbeat") yield* child.send.Heartbeat({ documentId })
      else {
        const before = yield* job.snapshot
        yield* child.send.Render({ documentId, percent: action === "40" ? 40 : 80 })
        // The child acknowledgement doesn't wait for either delivery.
        yield* job.changes.pipe(
          Stream.filter((s) => s.seq > before.seq),
          Stream.runHead,
        )
      }
      if (bound) return yield* Queue.take(inbox)
    })
    return { bound, scope, job, child, send }
  })
}

export const openChannels = Effect.gen(function* () {
  const parent = yield* Effect.scope
  let session = yield* start(parent, true)
  const inputs: string[] = []
  const receipts: Receipt[] = []
  const dispatch = Effect.fnUntraced(function* (action: string) {
    if (action === "toggle") {
      // A binding belongs to an activation. Replay the same inputs under the
      // other Layer, consuming replay receipts without adding them to the log.
      yield* Scope.close(session.scope, Exit.void)
      session = yield* start(parent, !session.bound)
      for (const previous of inputs) yield* session.send(previous)
    } else if (["40", "80", "heartbeat", "external"].includes(action)) {
      const receipt = yield* session.send(action)
      inputs.push(action)
      if (receipt) receipts.push(receipt)
    }
    const snapshot = yield* session.job.snapshot
    const { fromChild, fromExternal } = Option.getOrThrow(snapshot.at(ExportJob))
    return {
      bound: session.bound,
      receipts: [...receipts],
      seq: snapshot.seq,
      fromChild,
      fromExternal,
      childThrough: snapshot.children[0]!.childThrough!,
      childSeq: (yield* session.child.snapshot).seq,
    }
  })
  return (action: string) => dispatch(action).pipe(Effect.timeout("5 seconds"))
})
