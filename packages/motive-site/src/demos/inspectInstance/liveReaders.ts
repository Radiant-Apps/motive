import { Simulator, StatechartEngine, type View } from "@radiantops/motive"
import { Context, Effect, Exit, Fiber, Layer, Option, Result, Scheduler, Scope, Stream } from "effect"
import { address, closedBy, note, Resolve, TicketChart } from "../../lessons/wave2e/charts/ticket.js"

const live = TicketChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemoryWith({ timelineRetention: 1 })),
)

export function liveReaders() {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(live, scope))
  const { client, view } = Effect.runSync(Effect.provide(address, context))
  const engine = Context.get(context, StatechartEngine.StatechartEngine)
  const changes = (seq: number) => engine.changes("Ticket", "42", { after: { seq } })

  type Owner = View.Positioned<string, "Ticket", "42">
  // The queue and its consumer must drain together in this synchronous panel.
  const scheduler = new Scheduler.MixedScheduler("sync")
  const dispatcher = scheduler.makeDispatcher()
  let observed: Owner | undefined
  function subscribe() {
    const watch = view.observe("owner", { positioned: true }).pipe(
      Stream.runForEach((frame) =>
        Effect.sync(() => {
          observed = frame
        }),
      ),
      Effect.result,
      Effect.provideService(Scheduler.Scheduler, {
        executionMode: "sync",
        shouldYield: (fiber) => scheduler.shouldYield(fiber),
        makeDispatcher: () => dispatcher,
      }),
    )
    return Effect.runSync(Effect.forkIn(watch, scope, { startImmediately: true }))
  }
  // Before birth the stream fails with InstanceNotStarted. Start opens a new one.
  let subscription = subscribe()

  function read() {
    const head = Effect.runSync(Effect.result(client.snapshot))
    const owner: Result.Result<Owner, StatechartEngine.ViewClientError> = Effect.runSync(
      Effect.result(view.read("owner", { positioned: true })),
    )
    const exit = subscription.pollUnsafe()
    if (exit && Exit.isFailure(exit)) throw exit.cause
    const outcome = exit?.value
    return {
      head,
      owner,
      note: Effect.runSync(Effect.result(client.read(note))),
      closedBy: Effect.runSync(Effect.result(client.read(closedBy))),
      timeline: Effect.runSync(client.timeline({ fromSeq: 1, limit: 10 })),
      observed,
      streamError: outcome && Result.isFailure(outcome) ? outcome.failure._tag : undefined,
      closed: outcome !== undefined && Result.isSuccess(outcome),
    }
  }
  function resume() {
    const result = Effect.runSync(Effect.result(Stream.runHead(changes(1))))
    if (Result.isSuccess(result)) return Option.getOrThrow(result.success)
    if (result.failure._tag === "ChangesHistoryGap") return result.failure
    throw result.failure
  }
  function recover() {
    const head = Effect.runSync(engine.snapshot("Ticket", "42"))
    // A subscription at the head waits for a *future* commit. Attach before
    // returning to the controls, and let reset/unmount release a waiting read.
    const next = Effect.runSync(
      Effect.forkIn(Stream.runHead(changes(head.seq)), scope, { startImmediately: true }),
    )
    const immediate = next.pollUnsafe()
    if (immediate && Exit.isFailure(immediate)) throw immediate.cause
    return { head, next }
  }
  function fork() {
    const snapshot = Effect.runSync(client.snapshot)
    const sim = Effect.runSync(Simulator.fromSnapshot(TicketChart, snapshot))
    const branch = Result.getOrThrow(sim.send(Resolve.make({})))
    return { snapshot: branch.snapshot, outcome: branch.trace.at(-1)!.outcome }
  }

  let reads = read()
  let probe: string | undefined
  let replay: ReturnType<typeof resume> | undefined
  let recovery: ReturnType<typeof recover> | undefined
  let branch: ReturnType<typeof fork> | undefined
  function display() {
    const frame = Result.isSuccess(reads.head) ? reads.head.success : undefined
    const seq = frame?.seq ?? 0
    const running = frame?._tag === "Running"
    const enabled: Record<string, boolean> = {
      Start: !seq,
      Assign: seq === 1,
      AddNote: running && seq === 2,
      Resolve: running && seq >= 2,
      Resume: seq >= 2,
      Recover: !!replay && "_tag" in replay && !recovery,
      Fork: running,
    }
    const emitted = reads.observed && reads.observed.position.seq === seq
    return { ...reads, seq, probe, emitted, replay, recovery, branch, enabled }
  }
  function dispatch(command: string) {
    if (!display().enabled[command]) return display()
    probe = command
    switch (command) {
      case "Resume":
        if (recovery) Effect.runSync(Fiber.interrupt(recovery.next))
        replay = resume()
        recovery = undefined
        break
      case "Recover":
        recovery = recover()
        break
      case "Fork":
        branch = fork()
        break
      default: {
        if (command === "Start") {
          Effect.runSync(client.start())
          subscription = subscribe()
        }
        if (command === "Assign") Effect.runSync(client.send.Assign({ assignee: "Mina" }))
        if (command === "AddNote") Effect.runSync(client.send.AddNote({ text: "Call after lunch" }))
        if (command === "Resolve") Effect.runSync(client.send.Resolve())
        // Drain the memory listener's queued deliveries before rendering this commit.
        dispatcher.flush()
        reads = read()
        branch = undefined
        replay = undefined
        recovery = undefined
      }
    }
    return display()
  }
  return { display, dispatch, close: () => Effect.runSync(Scope.close(scope, Exit.void)) }
}
