import { Query, Selection, Violation, type OccurrenceMember } from "@radiantops/motive"
import { ActivityHost, Delivery, Identity } from "@radiantops/motive/driver"
import { Cause, Effect, Exit, Option, Schedule } from "effect"
import {
  Cancel,
  Edit,
  Restart,
  SetOpen,
  WatchError,
  Watchers,
  Watching,
  WorkspaceChart,
} from "../../lessons/wave2c/charts/incarnation.js"
import { Runner, VirtualClock } from "../retryPolicies/runner.js"

const members = WorkspaceChart.at(Watching).select(Query.each(Watchers))

export function exitName(exit: Exit.Exit<unknown, unknown>) {
  return Exit.isSuccess(exit) ? "Success" : Cause.hasInterrupts(exit.cause) ? "Interrupted" : "Failure"
}

// Project both ActivityHost binding choices over the same immutable frames.
export function handlerKey(member: OccurrenceMember, includeAttempt: boolean) {
  return Identity.digest(includeAttempt ? JSON.stringify([member.ref, member.attempt]) : member.ref)
}

interface Entry {
  readonly seq: number
  readonly action: string
  readonly committed: boolean
  readonly verdict: string
  readonly delta: string
}

export class WatchRun {
  private fail = false
  readonly runner = new Runner(
    new VirtualClock(),
    WorkspaceChart.registration({
      activities: { WatchDocument: () => (this.fail ? Effect.fail(WatchError.make({})) : Effect.void) },
      retries: { RetryWatch: () => ({ times: 1, schedule: Schedule.spaced("1 second") }) },
    }),
    "desk",
    undefined,
  )
  before = this.member!
  includeAttempt = false
  history: Entry[] = [this.record("Start", "First capture")]

  get member() {
    return this.runner.frame.activities[0]
  }
  get state() {
    return Option.getOrThrow(this.runner.frame.at(Watching))
  }
  get query() {
    return Option.getOrThrow(Selection.option(members, this.runner.frame))
  }
  get drift() {
    return !!this.member && this.member.input !== this.state.path
  }
  get retired() {
    return this.before.ref !== this.member?.ref
  }
  get canDeliver() {
    return (
      this.retired ||
      this.before.attempt !== this.member?.attempt ||
      (this.before.status === "Running" && this.member?.status !== "Running")
    )
  }

  private record(action: string, delta: string, refusal?: string): Entry {
    const { frame, lastDecision } = this.runner
    const verdict = refusal
      ? refusal + " · rolled back"
      : lastDecision.outcome + (lastDecision.committed ? " · seq " + frame.seq : " · seq unchanged")
    return { action, seq: frame.seq, committed: !refusal && lastDecision.committed, verdict, delta }
  }

  private difference(before: OccurrenceMember) {
    const { member } = this
    if (!member) return "Slot absent"
    if (before.ref !== member.ref)
      return before.input !== member.input
        ? "Fresh ref · new input captured"
        : before.key === member.key &&
            this.runner.lastDecision.family.some((change) => change._tag === "Restarted")
          ? "Fresh ref · captured input reused"
          : "Fresh ref · same input recaptured"
    if (before.attempt !== member.attempt)
      return "Same ref · attempt " + before.attempt + " → " + member.attempt
    if (member.exit && !before.exit) return "Same ref · settled · " + exitName(member.exit)
    if (member.status !== before.status) return "Same ref · " + member.status
    return this.drift ? "Same ref · input drifted" : "Same ref · input matches"
  }

  dispatch(command: string) {
    const { runner, member, state, before } = this
    if (command === "includeAttempt") {
      this.includeAttempt = !this.includeAttempt
      return
    }
    const send = (event: unknown) => runner.step({ _tag: "Event", event })
    let action = command
    let refusal: string | undefined
    try {
      if (command === "Edit") {
        const path = state.path === "guide-v1.md" ? "guide-v2.md" : "guide-v1.md"
        send(Edit.make({ path }))
      } else if (command === "SetOpen") {
        action = state.open ? "Remove" : "Reopen"
        send(SetOpen.make({ open: !state.open }))
      } else if (command === "Late" && this.canDeliver) {
        action = "Late result"
        runner.step({
          ...before,
          _tag: "Outcome",
          finish: Delivery.finish(before.delivery!),
          exit: Exit.void,
        })
      } else if (command === "CancelOld" && this.retired) {
        action = "Cancel by ref"
        send(Cancel.make({ target: { ref: before.ref } }))
      } else if (member && command === "Restart") {
        send(Restart.make({ target: member.key! }))
      } else if (member && command === "Cancel") {
        send(Cancel.make({ target: member.key! }))
      } else if (member?.status === "Running" && (command === "Finish" || command === "Fail")) {
        this.fail = command === "Fail"
        runner.clock.run(ActivityHost.run(runner.host(member)))
      } else if (member?.status === "Retrying" && command === "Retry") {
        runner.clock.now = member.deadline!
        runner.step({ ...member, _tag: "Retry" })
      } else return
    } catch (error) {
      if (
        !(error instanceof Violation) ||
        (error._tag !== "MemberAlreadySettled" && error._tag !== "StaleMember")
      )
        throw error
      refusal = error._tag
    }
    // Edits change the desired path only. Keep the previous watcher available for late deliveries.
    const committed = !refusal && runner.lastDecision.committed
    if (committed && member && command !== "Edit") {
      this.before = member
      if (this.retired || this.member?.exit) runner.act.retries.delete(member.ref)
    }
    const delta = committed ? this.difference(member ?? before) : (refusal ?? runner.lastDecision.outcome)
    this.history = [this.record(action, delta, refusal), ...this.history.slice(0, 3)]
  }
}
