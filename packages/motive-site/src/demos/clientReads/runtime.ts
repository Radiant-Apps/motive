import { Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Context, Effect, Exit, Fiber, Layer, Option, Result, Scheduler, Stream, type Scope } from "effect"
import { AddNote, live, note, owner, surface, TicketChart } from "../../lessons/wave2e/charts/ticket.js"

// Drain the memory engine's listeners together before painting a commit. In
// particular, silence comes from the open View stream, never a timer or a
// second implementation of its equality check.
function watch<A, E>(scope: Scope.Scope, stream: Stream.Stream<A, E>, record: (value: A) => void) {
  const scheduler = new Scheduler.MixedScheduler("sync")
  const dispatcher = scheduler.makeDispatcher()
  const run = stream.pipe(
    Stream.runForEach((value) => Effect.sync(() => record(value))),
    Effect.result,
    Effect.provideService(Scheduler.Scheduler, {
      executionMode: "sync",
      shouldYield: (fiber) => scheduler.shouldYield(fiber),
      makeDispatcher: () => dispatcher,
    }),
  )
  return Effect.map(Effect.forkIn(run, scope, { startImmediately: true }), (fiber) => ({
    stop: Fiber.interrupt(fiber),
    drain() {
      dispatcher.flush()
      const exit = fiber.pollUnsafe()
      if (exit && Exit.isFailure(exit)) throw exit.cause
      return exit?.value
    },
  }))
}

// Retain one extra entry so the panel can indicate when older rows have scrolled off.
export const visibleRows = 6
function append<A>(log: A[], value: A) {
  log.push(value)
  if (log.length > visibleRows + 1) log.shift()
}

function describe(value: Option.Option<string>) {
  return Option.isSome(value) ? "Some(" + JSON.stringify(value.value) + ")" : "None"
}

export const openReaders = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const context = yield* Layer.build(live)
  const client = (yield* Effect.provideContext(TicketChart.client, context))(Statechart.id("42"))
  // Widen the instance ID so the wrong-ticket probe can pass an external position.
  const id: string = client.id
  const reader = yield* Effect.provideContext(View.client(surface, id), context)
  const writer = yield* Effect.provideContext(View.client(surface.withSend(AddNote), id), context)
  const sequences: number[] = []
  const trusted: string[] = []
  const delivered = new Map<number, string>()
  const subscribe = Effect.gen(function* () {
    const changes = yield* watch(scope, client.changes, (frame) => append(sequences, frame.seq))
    const values = yield* watch(scope, client.observe(owner), (value) => append(trusted, describe(value)))
    const views = yield* watch(
      scope,
      reader.observe("owner", { positioned: true }),
      ({ position, value }) => delivered.set(position.seq, describe(value)),
    )
    return () => {
      const ends = [changes.drain(), values.drain(), views.drain()]
      for (const end of ends) if (end?._tag === "Failure") throw end.failure
      return ends.every(Boolean)
    }
  })
  let drain: (() => boolean) | undefined
  let receipt: Engine.Position | undefined
  let confirmation: string | undefined
  let outcome = "Handles bound"
  const assign = { assignee: "Mina" }

  return Effect.fnUntraced(function* (action: string) {
    if (action === "start") {
      const start = yield* client.start()
      outcome = start.outcome + " #" + start.position.seq
      drain ??= yield* subscribe
    } else if (action === "discard") {
      const result = yield* Effect.result(client.send.Assign(assign, { discard: true }))
      outcome = Result.isFailure(result) ? result.failure._tag : "Admitted"
    } else if (action === "assign" || action === "resolve" || action === "note") {
      const result =
        action === "note"
          ? yield* Effect.result(writer.send.AddNote({ text: "Call after lunch" }))
          : yield* Effect.result(action === "assign" ? client.send.Assign(assign) : client.send.Resolve())
      if (result._tag === "Failure") outcome = result.failure._tag
      else {
        const ack = result.success
        outcome = ack._tag
        if (ack._tag === "Handled") {
          receipt = ack.position
          outcome += " #" + receipt.seq
          confirmation = undefined
        }
      }
    }
    const snapshot = yield* Effect.result(client.snapshot)
    const head = Result.isSuccess(snapshot) ? snapshot.success : undefined
    const closed = drain?.() ?? false
    const before = !head
      ? {
          trusted: (yield* Effect.flip(Stream.runHead(client.observe(owner))))._tag,
          view: (yield* Effect.flip(Stream.runHead(reader.observe("owner"))))._tag,
        }
      : undefined
    const timeline = yield* client.timeline()
    if (action === "read")
      outcome = Result.isFailure(snapshot) ? snapshot.failure._tag : "Snapshot #" + snapshot.success.seq
    if (action === "confirm" || action === "mismatch") {
      const after =
        action === "confirm"
          ? receipt
          : {
              chart: TicketChart.name,
              instance: closed ? id : "43",
              seq: closed ? (head?.seq ?? 0) + 1 : 1,
            }
      if (after && after.chart === TicketChart.name) {
        const result = yield* Effect.result(
          reader.read("owner", {
            after: { ...after, chart: after.chart },
            positioned: true,
          }),
        )
        confirmation =
          after.chart +
          "/" +
          after.instance +
          " #" +
          after.seq +
          " → " +
          (Result.isFailure(result)
            ? result.failure._tag
            : "#" + result.success.position.seq + " · " + describe(result.success.value))
      }
    }
    return {
      status: head?._tag ?? "Unborn",
      seq: head?.seq,
      state: head?.configuration.at(-1),
      note: head && Option.getOrUndefined(Option.flatten(yield* client.read(note))),
      snapshot: Result.isFailure(snapshot) ? snapshot.failure._tag : "#" + snapshot.success.seq,
      timeline: timeline.entries.map((row) => row.seq),
      wire: head ? JSON.stringify(yield* surface.project("owner", head)) : undefined,
      before,
      rows: sequences.map((seq, i) => ({ seq, client: trusted[i], view: delivered.get(seq) })),
      closed,
      outcome,
      confirmation,
      receipt,
    }
  })
})

const retained = TicketChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemoryWith({ timelineRetention: 2 })),
)
export const openHistory = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const context = yield* Layer.build(retained)
  const driver = Context.get(context, Engine.StatechartEngine)
  const client = (yield* Effect.provideContext(TicketChart.client, context))(Statechart.id("42"))
  const chart = TicketChart.name
  const id = client.id
  let saved = (yield* client.start()).position.seq
  yield* client.send.Assign({ assignee: "Mina" })
  let page: { fromSeq: number; result: Engine.Timeline } | undefined
  const resume = Effect.fnUntraced(function* (seq: number, recovered: boolean) {
    const received: number[] = []
    const stream = driver.changes(chart, id, { after: { seq } })
    const subscription = yield* watch(scope, stream, ({ cursor }) => append(received, cursor.seq))
    return { seq, recovered, received, subscription }
  })
  let active: Effect.Success<ReturnType<typeof resume>> | undefined
  return Effect.fnUntraced(function* (action: string) {
    if (action === "note") yield* client.send.AddNote({ text: "Call after lunch" })
    if (action === "resolve") yield* client.send.Resolve()
    const head = yield* client.snapshot
    if (action === "resume" || action === "future" || action === "recover") {
      if (active) yield* active.subscription.stop
      if (action === "recover") saved = (yield* driver.snapshot(chart, id)).seq
      active = yield* resume(action === "future" ? head.seq + 2 : saved, action === "recover")
    }
    if (action === "page") {
      const fromSeq = page?.result.next ?? 1
      page = { fromSeq, result: yield* client.timeline({ fromSeq, limit: 1 }) }
    }
    const end = active?.subscription.drain()
    const error = end && Result.isFailure(end) ? end.failure : undefined
    if (error && error._tag !== "ChangesHistoryGap") return yield* error
    return {
      head: head.seq,
      done: head._tag === "Done",
      saved,
      retained: (yield* client.timeline()).entries.map((entry) => entry.seq),
      after: active?.seq,
      recovered: active?.recovered,
      received: active?.received.slice() ?? [],
      closed: !!end && Result.isSuccess(end),
      gap: error && { expected: error.expected, observed: error.observed },
      page,
    }
  })
})
