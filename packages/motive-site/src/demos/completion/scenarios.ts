import { type Frame, Simulator, Statechart, StatechartEngine } from "@radiantops/motive"
import { ActivityHost } from "@radiantops/motive/driver"
import { Cause, Effect, Layer, Option, Result, ScopedRef, Stream } from "effect"
import { Runner, VirtualClock } from "../retryPolicies/runner.js"
import { Approve, Reject, Report, ReviewChart } from "./review-join.js"
import { Audit, AuditChart, Checks } from "./audit-batch.js"
import { Jobs, JobsChart, Queue, SendAgain, WorkerChart } from "./child-jobs.js"
import { binding } from "./mail-retry.js"

export const openJoin = Effect.gen(function* () {
  let review = yield* Simulator.make(ReviewChart)
  return (action: string) =>
    Effect.sync(() => {
      if (action === "approve") review = Result.getOrThrow(review.send(Approve.make({})))
      if (action === "reject") review = Result.getOrThrow(review.send(Reject.make({})))
      const frame: Frame = review.snapshot
      return { frame, results: Option.getOrUndefined(frame.at(Report))?.results }
    })
})

const openAudit = (input: string[]) =>
  Effect.gen(function* () {
    let audit = yield* Simulator.make(AuditChart, { input })
    return (action: string) =>
      Effect.sync(() => {
        if (action === "legal")
          audit = Result.getOrThrow(audit.resolve(Checks, undefined, { key: "legal" }))
        if (action === "editorial")
          audit = Result.getOrThrow(audit.reject(Checks, Cause.fail("typo"), { key: "editorial" }))
        const frame: Frame = audit.snapshot
        const { keys, report } = Option.getOrThrow(frame.at(Audit))
        return { jobs: false, frame, keys, report } as const
      })
  })

const openChildren = Effect.gen(function* () {
  const context = yield* Layer.build(
    Layer.mergeAll(JobsChart.toLayer(), WorkerChart.toLayer()).pipe(
      Layer.provideMerge(StatechartEngine.layerMemory),
    ),
  )
  const owner = (yield* JobsChart.client.pipe(Effect.provideContext(context)))(Statechart.id("queue"))
  yield* owner.start()
  const legal = yield* owner.child(Jobs, "legal")
  const editorial = yield* owner.child(Jobs, "editorial")
  let rejected: string | undefined
  return Effect.fnUntraced(function* (action: string) {
    const before = yield* owner.snapshot
    if (
      action === "complete" &&
      before.children.length &&
      before.children.every((m) => m.status === "Running")
    ) {
      yield* legal.send.Finish()
      yield* owner.changes.pipe(
        Stream.filter((s) => s.seq > before.seq),
        Stream.runHead,
      )
    }
    // Fork the actual committed Queue so a failed send cannot affect the live children.
    let parent
    if (action === "parent") {
      const settled = yield* Simulator.fromSnapshot(JobsChart, before)
      const attempt = settled.send(SendAgain.make({}))
      if (
        Result.isSuccess(attempt) ||
        !("_tag" in attempt.failure) ||
        attempt.failure._tag !== "SendTargetMustBeRunning"
      )
        throw new Error("Expected a step violation for the settled job")
      parent = {
        violation: attempt.failure._tag,
        seq: settled.snapshot.seq,
        sends: Option.getOrThrow(settled.snapshot.at(Queue)).sends,
        slot: settled.snapshot.children.find((m) => m.key === "legal")!.status,
      }
    }
    if (action === "cancel" && before.children.length) {
      yield* owner.send.CancelAll()
      yield* legal.awaitTerminal
      yield* editorial.awaitTerminal
      const error = yield* Effect.flip(editorial.send.Finish())
      if (error._tag !== "InstanceEnded") return yield* error
      rejected = error._tag + ' { status: "' + error.status + '" }'
    }
    const frame: Frame = yield* owner.snapshot
    return {
      frame,
      legal: (yield* legal.snapshot)._tag,
      editorial: (yield* editorial.snapshot)._tag,
      rejected,
      parent,
      jobs: true,
    } as const
  })
})

type BatchView = "checks" | "empty" | "children"

function openView(view: BatchView) {
  return Effect.gen(function* () {
    if (view === "children") return yield* openChildren
    return yield* openAudit(view === "empty" ? [] : ["legal", "editorial"])
  })
}

export const openBatch = Effect.gen(function* () {
  let view: BatchView = "checks"
  const session = yield* ScopedRef.fromAcquire(openView(view))
  const dispatch = Effect.fnUntraced(function* (action: string) {
    const next = action === "checks" || action === "empty" || action === "children" ? action : view
    if (next !== view || action === "restart") {
      yield* ScopedRef.set(session, openView(next))
      view = next
    }
    const run = yield* ScopedRef.get(session)
    return yield* run(action)
  })
  return (action: string) => dispatch(action).pipe(Effect.timeout("5 seconds"))
})

export const openRetry = Effect.gen(function* () {
  const clock = new VirtualClock()
  const attempts: number[] = []
  let defect = false
  const runner = new Runner(
    clock,
    binding(
      (n) => attempts.push(n),
      () => defect,
    ),
    "mail",
    undefined,
  )
  yield* Effect.addFinalizer(() => Effect.sync(() => runner.dispose()))
  const packets: string[] = []
  return (action: string) =>
    Effect.sync(() => {
      const member = runner.frame.activities[0]
      if (action === "wake" && member?.status === "Retrying") {
        clock.now = member.deadline!
        runner.step({ ...member, _tag: "Retry" })
        packets.push("Retry")
      } else if ((action === "try" || action === "die") && member?.status === "Running") {
        defect = action === "die"
        const host = runner.host(member)
        clock.run(
          ActivityHost.run({
            ...host,
            submit(packet) {
              packets.push(packet._tag)
              return host.submit(packet)
            },
          }),
        )
      }
      return { frame: runner.frame, attempts: [...attempts], packets: [...packets] }
    })
})
