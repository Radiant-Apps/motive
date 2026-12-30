import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Context, Deferred, Effect, Exit, Layer, Result, Scope } from "effect"
import { DocumentChart } from "../../lessons/wave2e/charts/document.js"

const publish = { request: "guide-1", edition: 1 }

function memory(parent: Scope.Scope) {
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(parent)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const finished = yield* Deferred.make<void>()
    let interrupted = false
    const deliveries: Array<{
      idempotencyKey: string
      stamp: { seq: number; actionIndex: number }
      redelivery: string
      provenance: StatechartEngine.Provenance
      event: { edition: number }
    }> = []
    const registration = DocumentChart.toLayer({
      emits: {
        IndexRequested: (delivery) =>
          Effect.gen(function* () {
            deliveries.push(delivery)
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
            yield* Deferred.succeed(finished, undefined)
          }).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                interrupted = true
              }),
            ),
          ),
      },
    })
    const live = registration.pipe(
      Layer.provideMerge(StatechartEngine.layerMemoryWith({ timelineRetention: 100 })),
    )
    const context = yield* Layer.buildWithScope(live, scope)
    const engine = Context.get(context, StatechartEngine.StatechartEngine)
    // The typed client exposes only the outcome and position. Tap the same
    // send before that projection to distinguish a decision from a receipt.
    let reply: StatechartEngine.SendAck | undefined
    function send(
      name: string,
      id: string,
      event: unknown,
      options: StatechartEngine.DiscardSendOptions,
    ): Effect.Effect<void, StatechartEngine.SendError>
    function send(
      name: string,
      id: string,
      event: unknown,
      options?: StatechartEngine.SendOptions,
    ): Effect.Effect<StatechartEngine.SendAck, StatechartEngine.SendError>
    function send(
      name: string,
      id: string,
      event: unknown,
      options?: StatechartEngine.SendOptions | StatechartEngine.DiscardSendOptions,
    ) {
      if (options?.discard) return engine.send(name, id, event, options)
      return Effect.tap(engine.send(name, id, event, options), (ack) =>
        Effect.sync(() => {
          reply = ack
        }),
      )
    }
    const bind = yield* DocumentChart.client.pipe(
      Effect.provideService(StatechartEngine.StatechartEngine, { ...engine, send }),
    )
    return {
      scope,
      client: bind(Statechart.id("guide")),
      deliveries,
      interrupted: () => interrupted,
      reply: () => reply,
      entered: Deferred.await(entered),
      release: Deferred.succeed(release, undefined),
      finished: Deferred.await(finished),
    }
  })
}

export interface Commit {
  readonly previous: string
  readonly head: string
  readonly address: string
  readonly key: string
  readonly messageId: string
  readonly delivery: Effect.Success<ReturnType<typeof memory>>["deliveries"][number]
}
export interface Bench {
  readonly head: string
  readonly timeline: readonly number[]
  readonly hold: boolean
  readonly outcome: string
  readonly commit?: Commit
  readonly count: number
  readonly interrupted: boolean
  readonly closed: boolean
  readonly cut: "before" | "after" | "handoff"
}
export const initial: Bench = {
  head: "Not started",
  timeline: [],
  hold: true,
  outcome: "Start Document/guide to open its timeline.",
  count: 0,
  closed: false,
  interrupted: false,
  cut: "after",
}

export function benchActions(s: Bench) {
  const started = s.timeline.length > 0
  const published = !!s.commit && !s.closed
  return {
    birth: !started,
    publish: started && !published,
    replay: published,
    conflict: published,
    close: started,
    hold: !s.closed && (!published || s.hold),
    before: !!s.commit,
    after: !!s.commit,
    handoff: !!s.commit,
  }
}

export const openBench = Effect.gen(function* () {
  const parent = yield* Effect.scope
  let live = yield* memory(parent)
  let state = initial
  return Effect.fnUntraced(function* (action: string) {
    const enabled: Record<string, boolean> = benchActions(state)
    if (!enabled[action]) return state
    if (action === "before" || action === "after" || action === "handoff") {
      return (state = { ...state, cut: action })
    }
    if (action === "hold") {
      if (state.commit && state.hold) {
        yield* live.release
        yield* live.finished
      }
      return (state = { ...state, hold: !state.hold })
    }
    if (action === "close") {
      yield* Scope.close(live.scope, Exit.void)
      const interrupted = live.interrupted()
      live = yield* memory(parent)
      const head = yield* Effect.result(live.client.snapshot)
      if (Result.isSuccess(head)) return yield* Effect.die("A fresh scope retained a head")
      if (head.failure._tag !== "InstanceNotStarted") return yield* head.failure
      return (state = {
        ...state,
        closed: true,
        cut: "after",
        interrupted,
        head: head.failure._tag,
        timeline: [],
        count: 0,
        outcome: head.failure._tag + " · Fresh Memory scope",
      })
    }
    let outcome: string
    if (action === "birth") {
      const ack = yield* live.client.start()
      outcome = ack.outcome + " #" + ack.position.seq
      state = { ...initial, hold: state.hold }
    } else if (action === "publish" || action === "replay" || action === "conflict") {
      const result = yield* Effect.result(
        live.client.send.Publish(action === "conflict" ? { ...publish, edition: 2 } : publish),
      )
      if (Result.isFailure(result)) {
        if (result.failure._tag !== "Conflict") return yield* result.failure
        outcome = result.failure._tag + " · " + result.failure.key + " (edition 2)"
      } else {
        const ack = live.reply()
        if (!ack || ack.outcome !== "Handled") return yield* Effect.die("Expected a handled Publish")
        outcome = result.success.outcome + " #" + ack.position.seq
        if ("result" in ack) {
          if (!state.hold) yield* live.release
          yield* live.entered
          if (!state.hold) yield* live.finished
          const emit = ack.result.plan.find((intent) => intent._tag === "Emit")
          if (!emit) return yield* Effect.die("Missing emit in the committed plan")
          const frame = ack.result.snapshot
          state = {
            ...state,
            commit: {
              previous: state.head,
              head: frame.configuration.at(-1) + " #" + frame.seq,
              address: emit.address,
              key: publish.request,
              messageId: ack.meta.messageId,
              delivery: live.deliveries[0]!,
            },
          }
        } else outcome += " · CommandReceipt · " + ack.key
      }
    } else return state
    const frame = yield* live.client.snapshot
    const timeline = yield* live.client.timeline({ fromSeq: 1, limit: 10 })
    return (state = {
      ...state,
      outcome,
      head: frame.configuration.at(-1) + " #" + frame.seq,
      timeline: timeline.entries.map((row) => row.seq),
      count: live.deliveries.length,
    })
  })
})
