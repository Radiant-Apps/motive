import { Rules, Simulator, State, Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import { Kernel, type Decision } from "@radiantops/motive/driver"
import { Effect, Layer, Result } from "effect"
import { Crash, Fail, Finish, PublishJobChart, Revision, Write } from "./publish-job.js"

const rules = Rules.of<typeof Publisher>()
class Publisher extends State.Atomic<Publisher>()("Publisher") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(PublishJobChart),
    on(PublishJobChart.Done),
    on(PublishJobChart.Error),
  ])
}
const PublisherChart = Statechart.make(Publisher)

const live = Layer.mergeAll(
  PublisherChart.toLayer(),
  PublishJobChart.toLayer({ activities: { Watch: () => Effect.never, Write: () => Effect.never } }).pipe(
    Layer.provide(
      Revision.toLayer(
        Revision.of({
          acquire: ({ key }) => Effect.succeed(key),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
          prepare: ({ material }) => Effect.succeed(material),
          abandon: () => Effect.void,
          settle: () => Effect.void,
        }),
      ),
    ),
  ),
).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

interface Probe {
  readonly decision: Decision
  readonly before: number
  readonly after: number
  readonly reply: string
}

export const openTerminal = Effect.gen(function* () {
  const context = yield* Layer.build(live)
  const client = yield* PublishJobChart.client.pipe(Effect.provideContext(context))
  let root = client(Statechart.id("running"))
  let send = root.send.Finish
  let snapshot = root.snapshot
  let sim = yield* Simulator.make(PublishJobChart)
  let plan: Decision["plan"] = sim.trace.at(-1)!.step!.plan
  let ended: Frame | undefined
  let probe: Probe | undefined

  const dispatch = Effect.fnUntraced(function* (action: string) {
    if (!ended && action === "unborn") {
      root = client(Statechart.id("unborn"))
      send = root.send.Finish
      snapshot = root.snapshot
      ended = yield* root.interrupt
      sim = yield* Simulator.fromSnapshot(PublishJobChart, ended)
      plan = []
    } else if (!ended && action === "Cancel") {
      const owner = (yield* PublisherChart.client.pipe(Effect.provideContext(context)))(
        Statechart.id("publisher"),
      )
      yield* owner.start()
      const child = yield* owner.child(PublishJobChart)
      yield* owner.interrupt
      ended = yield* child.awaitTerminal
      send = child.send.Finish
      snapshot = child.snapshot
      const cancel = Kernel.step(sim.snapshot.program, sim.snapshot, { _tag: "Cancel" })
      sim = yield* Simulator.fromSnapshot(PublishJobChart, cancel.snapshot)
      plan = cancel.plan
    } else if (
      !ended &&
      (action === "Finish" || action === "Fail" || action === "Crash" || action === "Interrupt")
    ) {
      // Compare independent endings on the memory instance and the simulator.
      yield* root.start()
      if (action === "Interrupt") {
        sim = Result.getOrThrow(sim.interrupt())
        yield* root.interrupt
      } else {
        const event = { Finish, Fail, Crash }[action]
        sim = Result.getOrThrow(sim.send(event.make({})))
        yield* root.send[action]()
      }
      plan = sim.trace.at(-1)!.step!.plan
      ended = yield* root.awaitTerminal
    } else if (ended && (action === "send" || (action === "repeat" && ended._tag !== "Cancelled"))) {
      const branch = Result.getOrThrow(action === "send" ? sim.send(Finish.make({})) : sim.interrupt())
      const decision = branch.trace.at(-1)!.step!
      const before = ended.seq
      if (action === "send") {
        const failure = yield* Effect.flip(send())
        if (failure._tag !== "InstanceEnded") return yield* failure
        probe = {
          decision,
          before,
          after: (yield* snapshot).seq,
          reply: failure._tag + ' { status: "' + failure.status + '" }',
        }
      } else {
        const repeated = yield* root.interrupt
        probe = { decision, before, after: repeated.seq, reply: repeated._tag }
      }
    }
    if (ended && sim.snapshot._tag !== ended._tag) throw new Error("The engines disagree about the ending")
    return {
      frame: sim.snapshot,
      plan,
      ended,
      probe,
      trigger: action,
    }
  })
  return (action: string) => dispatch(action).pipe(Effect.timeout("5 seconds"))
})

export const openPublication = Effect.gen(function* () {
  let sim = yield* Simulator.make(PublishJobChart, { publication: "manual" })
  return (action: string) =>
    Effect.sync(() => {
      const pending = sim.pendingPublications[0]
      const running = sim.snapshot._tag === "Running"
      if (action === "stage" && running && !pending)
        sim = Result.getOrThrow(sim.resolve(Write, { revision: "revision-1" }))
      if (action === "Interrupt" && running && pending) sim = Result.getOrThrow(sim.interrupt())
      if (action === "confirm" && !running && pending)
        sim = Result.getOrThrow(sim.confirmPublication(pending))
      return {
        frame: sim.snapshot,
        pending: sim.pendingPublications,
        confirmation: !running && !sim.pendingPublications.length ? sim.trace.at(-1) : undefined,
      }
    })
})
