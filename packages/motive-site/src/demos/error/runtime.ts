import { Simulator, type Snapshot, State, Statechart, States, Violation } from "@radiantops/motive"
import { Cause, Effect, Option, Result, Schema } from "effect"
import * as atomic from "../../lessons/wave2a/charts/jobRetry.js"
import * as terminal from "../../lessons/wave2a/charts/jobEnd.js"
import * as recover from "../../lessons/wave2a/charts/jobRecover.js"
import * as consume from "../../lessons/wave2a/charts/jobConsume.js"
import * as escalate from "../../lessons/wave2a/charts/jobEscalate.js"
import * as verified from "../../lessons/wave2a/charts/jobSupervised.js"
import { sources } from "../../lessons/wave2a/sources.js"

export const disposition = Schema.Literals(["atomic", "root", "recover", "consume", "escalate"])
export type Disposition = typeof disposition.Type
export const variants = {
  atomic: { name: "Atomic Failed", job: atomic, source: sources.jobRetry },
  root: { name: "Root State.Error", job: terminal, source: sources.jobEnd },
  recover: { name: "Nested Attempt: Recover", job: recover, source: sources.jobRecover },
  consume: { name: "Nested Attempt: Consume in place", job: consume, source: sources.jobConsume },
  escalate: { name: "Nested Attempt: Escalate", job: escalate, source: sources.jobEscalate },
}
export const defaultReason = "Health check failed"

function path(snapshot: Snapshot.Frame) {
  return snapshot.active.map((index) => snapshot.program.nodes[index]!.tag).join(" → ")
}

export function compare(id: Disposition, reason: string | undefined, retry: boolean) {
  const { job } = variants[id]
  const initial = Effect.runSync(Simulator.make(job.JobChart))
  if (reason === undefined) return { status: initial.snapshot._tag, path: path(initial.snapshot) }
  const failed = Result.getOrThrow(initial.send(job.FailJob.make({ reason })))
  const next = retry ? Result.getOrThrow(failed.send(job.Retry.make({}))) : undefined
  const snapshot: Snapshot.Frame = (next ?? failed).snapshot
  const payload =
    id === "atomic"
      ? undefined
      : id === "recover"
        ? Option.getOrUndefined(snapshot.at(recover.NeedsAttention))?.reason
        : Option.getOrUndefined(snapshot.at(variants[id].job.Failed))?.error
  return {
    status: snapshot._tag,
    path: path(snapshot),
    payload,
    cause: snapshot.cause,
    followUp: next?.trace.at(-1)?.outcome,
  }
}

export function assemble(handled: boolean) {
  const { Working, Failed, NeedsAttention, Halted, FailJob } = verified
  class Job extends State.Compound<Job>()("Job") {
    static states = States.make(() => [Attempt, NeedsAttention, Halted])
  }
  class Attempt extends State.Compound<Attempt>()("Attempt") {
    static states = States.make(() => [Working, Failed])
  }
  try {
    if (handled) Statechart.make(verified.Job, { accepts: FailJob })
    // @ts-expect-error StateCompletionNeedsHandler is also enforced at assembly.
    else Statechart.make(Job, { accepts: FailJob })
    return undefined
  } catch (error) {
    if (!(error instanceof Violation)) throw error
    return Schema.decodeUnknownSync(
      Schema.Array(
        Schema.TaggedStruct("StateCompletionNeedsHandler", {
          path: Schema.String,
          detail: Schema.String,
        }),
      ),
    )(error.context)[0]
  }
}

export function supervise(defect: boolean) {
  const { JobChart, Verify, FailJob, Failed, Attempt } = verified
  const start = Effect.runSync(Simulator.make(JobChart))
  const run = Result.getOrThrow(
    defect
      ? start.reject(Verify, Cause.die("Verifier crashed"))
      : start.send(FailJob.make({ reason: defaultReason })),
  )
  const { snapshot } = run
  const steps = run.trace.at(-1)!.step!.trace!
  const nodes = snapshot.program.nodes
  return {
    path: path(snapshot),
    entered: steps.some((step) => step.entries.some((index) => nodes[index]!.ref === Failed)),
    handled: steps.some(({ trigger, winners }) =>
      winners.some(({ source }) => nodes[source]!.ref === Attempt && trigger === "s:" + source + ":Error"),
    ),
    entries: steps.flatMap((step) => step.entries.map((index) => nodes[index]!.tag)),
  }
}
