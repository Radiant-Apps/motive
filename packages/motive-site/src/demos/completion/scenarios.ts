import { type Frame, Simulator, Statechart, StatechartEngine } from "@radiantops/motive"
import { ActivityHost } from "@radiantops/motive/driver"
import { Cause, Effect, Layer, Option, Result, Stream } from "effect"
import { Runner, VirtualClock } from "../retryPolicies/runner.js"
import { Approve, Reject, Report, ReviewChart } from "./review-join.js"
import { Audit, AuditChart, Checks } from "./audit-batch.js"
import { Jobs, JobsChart, WorkerChart } from "./child-jobs.js"
import { binding } from "./mail-retry.js"

const startAudit = (input: string[]) => Effect.runSync(Simulator.make(AuditChart, { input }))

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
    }
  })
})

const scenarios = ["join", "batch", "retry"] as const
export const openScenarios = Effect.gen(function* () {
  let mode: (typeof scenarios)[number] = "join"
  let review = yield* Simulator.make(ReviewChart)
  let audit = startAudit(["legal", "editorial"])
  let children = false
  const jobs = yield* openChildren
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
  const dispatch = Effect.fnUntraced(function* (action: string) {
    for (const scenario of scenarios) if (action === scenario) mode = scenario
    if (mode === "join") {
      if (action === "approve") review = Result.getOrThrow(review.send(Approve.make({})))
      if (action === "reject") review = Result.getOrThrow(review.send(Reject.make({})))
      const frame: Frame = review.snapshot
      return { mode, frame, results: Option.getOrUndefined(frame.at(Report))?.results } as const
    }
    if (mode === "batch") {
      if (action === "children") children = true
      if (action === "empty" || action === "checks") {
        children = false
        audit = startAudit(action === "empty" ? [] : ["legal", "editorial"])
      }
      if (children) return { mode, jobs: true, ...(yield* jobs(action)) } as const
      if (action === "legal") audit = Result.getOrThrow(audit.resolve(Checks, undefined, { key: "legal" }))
      if (action === "editorial")
        audit = Result.getOrThrow(audit.reject(Checks, Cause.fail("typo"), { key: "editorial" }))
      const frame: Frame = audit.snapshot
      const { keys, report } = Option.getOrThrow(frame.at(Audit))
      return { mode, jobs: false, frame, keys, report } as const
    }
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
    return { mode, frame: runner.frame, attempts: [...attempts], packets: [...packets] } as const
  })
  return (action: string) => dispatch(action).pipe(Effect.timeout("5 seconds"))
})
