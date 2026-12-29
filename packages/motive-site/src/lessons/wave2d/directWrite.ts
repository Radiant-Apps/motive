import { Activity, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Exit, Option, Result, Schema, Scope } from "effect"
import { Submit } from "./charts/overview01.js"
import { type Call, revision, submission, submissions } from "./crashSeam.js"
import { serialize } from "./serialize.js"

const Write = Activity.make("Write", { input: Schema.String, success: Schema.String })
const rules = Rules.of<typeof DirectThread>()
class DirectThread extends State.Compound<DirectThread>()("DirectThread", {
  head: Schema.optionalKey(Schema.String),
}) {
  static states = States.make(() => [Idle, Appending])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Submit, Appending, ({ event }) => ({ key: event.key }))])
}
class Appending extends State.Atomic<Appending>()("Appending", { key: Schema.String }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Write, ({ state }) => state.key),
    on(Write.Done, Idle).update(DirectThread, ({ event }) => ({ head: event.value })),
  ])
}
const chart = Statechart.make(DirectThread, { accepts: [Submit] })

// An intentionally simple service. The external lock has no expiry, the
// write is immediately visible and the finalizer deletes the original.
export class DirectRun {
  readonly mode = "Service"
  run = Result.getOrThrow(Effect.runSync(Simulator.make(chart)).send(Submit.make({ key: submission })))
  phase = 1
  process = 1
  killed = false
  cancelled = false
  notice = ""
  held = false
  readonly submissions = submissions()
  visible = false
  local?: { readonly text: string } | undefined
  private scope?: Scope.Closeable | undefined
  readonly trace: Call[] = []
  get exists() {
    return this.submissions.has(submission)
  }
  get finished() {
    return this.cancelled || !!this.head
  }
  private record(name: string, detail: string) {
    this.trace.push({ process: this.process, name, detail })
  }
  get head() {
    return Option.getOrThrow(this.run.snapshot.at(DirectThread)).head
  }
  get checkpoint() {
    return serialize(this.run.snapshot)
  }
  get state() {
    return this.run.snapshot.configuration.at(-1)!
  }

  next() {
    if (this.killed || this.cancelled || this.phase === 6) return
    this.notice = ""
    switch (this.phase) {
      case 1:
        this.scope = Scope.makeUnsafe()
        this.local = Effect.runSync(
          Effect.acquireRelease(
            Effect.sync(() => {
              this.held = true
              this.record("lock", submission)
              return { text: this.submissions.get(submission)! }
            }),
            () =>
              Effect.sync(() => {
                this.held = false
                this.submissions.delete(submission)
                this.record("finalizer", "unlock and erase")
              }),
          ).pipe(Effect.provideService(Scope.Scope, this.scope)),
        )
        break
      case 2:
        this.visible = true
        this.record("write", revision + " visible")
        break
      case 3:
        Effect.runSync(Scope.close(this.scope!, Exit.succeed(revision)))
        this.local = this.scope = undefined
        break
      case 4:
        this.run = Result.getOrThrow(this.run.resolve(Write, revision))
        this.record("Done", "head saved")
        break
    }
    this.phase++
  }
  power() {
    if (this.finished) return
    if (!this.killed) {
      this.run = Result.getOrThrow(this.run.crash())
      this.local = this.scope = undefined
      this.killed = true
      this.notice = this.held
        ? "SIGKILL skipped the finalizer. The external lock is still held."
        : "SIGKILL cleared the worker’s memory. Its writes survived."
      return
    }
    this.process++
    this.killed = false
    if (this.phase === 1) {
      this.next()
      this.notice = "The replacement opened sub-a. The first process had not taken the lock yet."
    } else {
      this.cancelled = true
      this.notice = !this.exists
        ? "The finalizer erased sub-a before the head committed. The replacement has no input to retry."
        : this.visible
          ? "rev-42 is visible without a committed head. The stale lock blocks retry. Repeating the write risks a duplicate."
          : "The lock outlived the worker. The replacement cannot open sub-a until someone clears it."
    }
  }
}
