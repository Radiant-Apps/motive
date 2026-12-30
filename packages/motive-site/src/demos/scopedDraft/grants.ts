import { Simulator, type Resource } from "@radiantops/motive"
import { ResourceProtocol } from "@radiantops/motive/driver"
import { Deferred, Effect, Exit, Fiber, Result } from "effect"
import { Cancel, CheckDraft, DraftReviewChart } from "../../lessons/charts/draftReview.js"
import { check, makeDraftProvider } from "../../lessons/charts/draftProvider.js"
import { request } from "../../lessons/wave2d/lab.js"

export class Grants {
  run = Effect.runSync(Simulator.make(DraftReviewChart))
  readonly claim = request(this.run.snapshot)
  readonly files = new Map([["draft-42", "Confidential copy"]])
  readonly provider = makeDraftProvider(this.files)
  readonly trace: string[] = []
  private finish?: (action: string) => void
  private replay?: () => void
  lost = false
  release?: { commit: Resource.Commit; disposition: Resource.Disposition }

  get primaryAction() {
    if (this.release) return this.provider.replays ? "reset" : "replay"
    return this.finish ? "complete" : "acquire"
  }

  get actions() {
    const active = !!this.finish
    const fresh = !active && !this.release
    return [
      ["acquire", "Acquire draft-42", fresh],
      ["complete", "Complete check", active],
      ["cancel", "Cancel mid-check", active],
      ["missing", "Simulate missing draft", fresh],
      ["crash", "Simulate process crash", active],
      ["replay", "Replay releaseGrant", !!this.replay],
    ] as const
  }

  dispatch(id: string) {
    if (!this.actions.some(([key, , enabled]) => key === id && enabled)) return
    if (id === "replay") return this.replay?.()
    if (this.finish) return this.finish(id)
    if (id === "missing") this.files.clear()
    const { hooks, handles, exits } = this.provider
    const resume = Deferred.makeUnsafe<void>()
    const claim = this.claim
    this.trace.push("acquire")
    const fiber = Effect.runFork(
      Effect.acquireUseRelease(
        hooks.acquire({ ...claim }),
        (value) => Effect.andThen(Deferred.await(resume), () => check(value)),
        // A simulated dead process has no provider left to call. Still
        // interrupt the browser fiber so the demonstration itself cannot leak.
        (value, exit) => (this.lost ? Effect.void : hooks.release({ ...claim, value, exit })),
      ),
    )
    this.finish = (action) => {
      delete this.finish
      if (action === "crash") {
        this.lost = true
        handles.clear()
        this.trace.push("crash", "interrupt")
        this.run = Result.getOrThrow(Result.getOrThrow(this.run.crash()).interrupt())
      } else if (action === "cancel") {
        this.run = Result.getOrThrow(this.run.send(Cancel.make({})))
      }
      if (action === "complete") Effect.runSync(Deferred.succeed(resume, undefined))
      else if (action !== "missing") Effect.runSync(Fiber.interrupt(fiber))
      const result = Effect.runSync(Fiber.await(fiber))
      if (exits.length) this.trace.push("release (" + exits[0] + ")")
      if (action === "missing") this.trace.push("DraftUnavailable")
      if (action === "complete" || action === "missing")
        this.run = Result.getOrThrow(
          Exit.isSuccess(result)
            ? this.run.resolve(CheckDraft, result.value)
            : this.run.reject(CheckDraft, result.cause),
        )
      const step = this.run.trace.at(-1)!.step!
      const index = step.plan.findIndex(
        (i) => i._tag === "Release" && i.acquisition.grant.id === claim.grant.id,
      )
      const intent = step.plan[index]
      if (!step.committed || intent?._tag !== "Release") throw new Error("Expected a grant release")
      const commit = ResourceProtocol.commit(step.snapshot, step.snapshot.seq, index)
      const { disposition } = intent
      this.release = { commit, disposition }
      const deliver = () => Effect.runSync(hooks.releaseGrant({ ...claim, disposition, commit }))
      deliver()
      this.trace.push(`releaseGrant (${disposition}, #${commit.seq}.${index})`)
      this.replay = () => {
        deliver()
        if (this.provider.replays === 1) this.trace.push("duplicate ignored")
      }
    }
    if (fiber.pollUnsafe()) this.finish("missing")
  }
  dispose() {
    this.finish?.("cancel")
  }
}
