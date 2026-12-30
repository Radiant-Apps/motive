import { activation, ActivityHost, Publication, type Decision } from "@radiantops/motive/driver"
import { Cause, Deferred, Effect, Exit, Fiber, Option, Predicate, Scheduler, Scope } from "effect"
import { operation, Run } from "../../lessons/wave2d/lab.js"
import { serialize } from "../../lessons/wave2d/serialize.js"
import { chart, IssueToken, Issuing, Leave, TokenEvidence } from "./token.js"
import { makeStore } from "./store.js"

export const scenarios = {
  success: "Happy path",
  failure: "Before commit",
  error: "Error or defect",
  lost: "Lost reply",
  leave: "Owner exit",
}
export type Scenario = keyof typeof scenarios
type Duty = {
  op: ReturnType<typeof operation>
  row: Publication.Entry
  status: "Pending" | "Reply lost" | "Confirmed" | "Stale"
}

export class Bench {
  readonly run = new Run(chart)
  readonly attempt = this.run.member
  readonly store: ReturnType<typeof makeStore>
  readonly duties: Duty[] = []
  readonly gate = Deferred.makeUnsafe<void>()
  distinct = false
  private resume?: (cancel: boolean) => void
  private duplicate = false

  constructor(readonly scenario: Scenario = "success") {
    this.store = makeStore(scenario === "failure")
  }

  get issuing() {
    return Option.getOrUndefined(this.run.snapshot.at(Issuing))
  }
  get open() {
    return Object.values(this.run.snapshot.facets.providers)[0]!.open
  }
  get status() {
    return this.run.member?.status ?? (this.issuing ? "Delivered" : "Retired")
  }
  get leaks() {
    return serialize(this.run.snapshot).match(/rawToken|signed-payload|signed-audit/gu)?.length ?? 0
  }
  get actions(): [string, string][] {
    const next = this.duties.find((d) => d.status === "Pending" || d.status === "Reply lost")
    if (next) {
      const first = this.duties[0]!
      if (next.status === "Reply lost") return [["replay", "Replay settle(evidence)"]]
      if (this.scenario === "lost" && first === next) return [["drop", "Settle evidence, drop reply"]]
      if (this.scenario === "leave" && first !== next)
        return this.issuing ? [["exit", "Send Leave"]] : [["settle", "Finish owed settle(audit)"]]
      const actions: [string, string][] = [["settle", "Settle & confirm " + next.row.path.join(".")]]
      if (this.scenario === "success" && first !== next && !this.duplicate)
        actions.push(["duplicate", "Repeat first confirmation"])
      return actions
    }
    if (!this.run.member) return []
    if (this.resume)
      return this.scenario === "failure"
        ? [
            ["fail", "Fail prepare(evidence)"],
            ["crash", "Crash, recover & leave"],
          ]
        : [["commit", "Commit manifest"]]
    switch (this.scenario) {
      case "failure":
        return [["prepare", "Prepare audit"]]
      case "error":
        return [
          ["prepare", "Prepare rejection & audit"],
          ["die", "Throw defect"],
        ]
      case "leave":
        return [["prepare", "Prepare & commit"]]
      default:
        return [["prepare", "Prepare both outputs"]]
    }
  }

  // Pause the real host either between prepare calls or at submission of
  // Publish. No intermediate frame is committed just to animate the lesson.
  private start(defect: boolean) {
    const { run, attempt, scenario, store, gate } = this
    const { chartName, instanceId, program } = run.snapshot
    const owner = { chartName, instanceId }
    const birth = run.trace[0]!.step!
    const material = { rawToken: "signed-payload" }
    const audit = this.distinct ? { rawToken: "signed-audit" } : material
    const registration = chart.registration({
      activities: {
        IssueToken: IssueToken.of(() =>
          defect
            ? Effect.die(material)
            : scenario === "error"
              ? Effect.fail({ rejection: material, audit })
              : Effect.succeed({ evidence: material, audit }),
        ),
      },
    })
    const provider = TokenEvidence.toLayer({
      ...store.hooks,
      prepare: (args) =>
        scenario === "failure" && args.path[0] === "evidence"
          ? Effect.andThen(Deferred.await(gate), () => store.hooks.prepare(args))
          : store.hooks.prepare(args),
    })
    const work = Effect.gen(function* () {
      const scope = yield* Scope.fork(yield* Effect.scope, "sequential")
      const act = yield* activation(yield* registration, owner, scope)
      yield* ActivityHost.run({
        act,
        scope,
        member: attempt,
        mount: program.mounts[attempt.mount]!,
        meta: birth.meta,
        provenance: {
          _tag: "CommittedIntent",
          owner,
          seq: birth.meta.seq,
          actionIndex: birth.plan.findIndex((i) => i._tag === "Start"),
        },
        providers: () => run.snapshot.facets.providers,
        bindings: () => act,
        current: () => run.member?.ref === attempt.ref,
        submit: (packet) =>
          Effect.gen(function* () {
            if (packet._tag === "Publish" && scenario !== "leave")
              yield* Effect.interruptible(Deferred.await(gate))
            if (packet._tag === "Outcome" && Exit.isFailure(packet.exit)) {
              for (const reason of packet.exit.cause.reasons)
                if (Cause.isDieReason(reason) && Predicate.isTagged(reason.defect, "ActivityHandlerDefect"))
                  store.log.push("Effect.die → " + reason.defect._tag)
            }
            return run.step(packet)
          }),
      })
    })
    const scheduler = new Scheduler.MixedScheduler("sync")
    const dispatcher = scheduler.makeDispatcher()
    const fiber = Effect.runFork(
      work.pipe(
        Effect.provide(provider),
        Effect.scoped,
        Effect.provideService(Scheduler.Scheduler, {
          executionMode: "sync",
          shouldYield: (f) => scheduler.shouldYield(f),
          makeDispatcher: () => dispatcher,
        }),
      ),
    )
    dispatcher.flush()
    const finish = () => {
      dispatcher.flush()
      Effect.runSync(Fiber.join(fiber))
      this.record(run.trace.at(-1)!.step!)
    }
    if (fiber.pollUnsafe()) finish()
    else
      this.resume = (cancel) => {
        delete this.resume
        if (cancel) fiber.interruptUnsafe()
        else Effect.runSync(Deferred.succeed(gate, undefined))
        dispatcher.flush()
        if (cancel) Effect.runSync(Fiber.await(fiber))
        else finish()
      }
  }

  private record(step: Decision) {
    const { run, store } = this
    if (this.issuing?.result) store.log.push("IssueToken." + this.issuing.result)
    const rows = run.member?.publications
    if (!rows) return
    // Deliver evidence (or rejection) first, independently of the host’s sorted preparation order.
    for (const row of rows.toSorted(
      (a, b) => Number(a.path.at(-1) === "audit") - Number(b.path.at(-1) === "audit"),
    )) {
      const index = step.plan.findIndex(
        (i) => i._tag === "Settle" && Publication.address(i.operation) === Publication.address(row),
      )
      this.duties.push({
        row: { ...row, keyId: row.keyId! },
        op: operation(step, index),
        status: "Pending",
      })
    }
    store.log.push("Publish #" + step.snapshot.seq + " → " + this.status)
  }

  dispatch(id: string) {
    if (id === "keys" && this.scenario === "success" && this.actions[0]?.[0] === "prepare") {
      this.distinct = !this.distinct
      return
    }
    if (!this.actions.some(([name]) => name === id)) return
    const { run, store, attempt } = this
    if (id === "prepare" || id === "die") return this.start(id === "die")
    if (id === "commit" || id === "fail") return this.resume!(false)
    if (id === "crash" || id === "exit") {
      if (id === "crash") {
        run.restore()
        store.log.push("Recovered before commit")
      }
      run.step({ _tag: "Event", event: Leave.make({}) })
      store.log.push("Leave → Closed")
      this.dispose()
      return
    }
    if (id === "duplicate") {
      this.duplicate = true
      store.log.push("Published(evidence) → " + run.confirm(this.duties[0]!.row, attempt).outcome)
      return
    }
    const duty = this.duties.find((d) => d.status === "Pending" || d.status === "Reply lost")!
    Effect.runSync(store.hooks.settle({ ...duty.op }))
    if (id === "drop") {
      duty.status = "Reply lost"
      run.restore()
      store.log.push("Reply lost → restored " + this.status)
      return
    }
    const reply = run.confirm(duty.row, attempt)
    duty.status = reply.committed ? "Confirmed" : "Stale"
    store.log.push("Published(" + duty.row.path.join(".") + ") → " + reply.outcome)
    if (this.issuing?.result) store.log.push("IssueToken." + this.issuing.result)
  }

  dispose() {
    this.resume?.(true)
  }
}
