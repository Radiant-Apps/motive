import { eventName } from "@radiantops/motive/driver"
import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

class GuardFailure extends Error {}
const Submit = Schema.TaggedStruct("Submit", { fail: Schema.Boolean })
const Verified = Schema.TaggedStruct("Verified", { fail: Schema.Boolean })
const rules = Rules.of<typeof Submission>()
class Submission extends State.Compound<Submission>()("Submission") {
  static states = States.make(() => [Draft, Validating, Checking, Queued])
}
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [on(Submit, Validating, ({ event }) => ({ fail: event.fail }))])
}
class Validating extends State.Atomic<Validating>()("Validating", { fail: Schema.Boolean }) {
  static rules = rules(this, ({ entry, always }) => [
    entry().raise(Verified, ({ state }) => ({ fail: state.fail })),
    always(Checking),
  ])
}
class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ on }) => [
    on(Verified, Queued).when(({ event }) => {
      if (event.fail) throw new GuardFailure("Verified guard threw on microstep 3")
      return true
    }),
  ])
}
class Queued extends State.Atomic<Queued>()("Queued") {}
const SubmissionChart = Statechart.make(Submission, { accepts: [Submit] })
export const draft = Effect.runSync(Simulator.make(SubmissionChart))

function describe(run: typeof draft) {
  const nodes = run.snapshot.program.nodes
  const name = (i: number) => nodes[i]!.tag
  const queue: string[] = []
  return run.trace.at(-1)!.step!.trace!.map((row) => {
    // For this chart only entry can raise. Always takes priority over the queue.
    const trigger = row.trigger.replace(/^e:/u, "") || "always"
    if (queue[0] === trigger) queue.shift()
    for (const index of row.entries) {
      for (const action of nodes[index]!.actions.entry)
        if (action.kind === "raise" && action.event) queue.push(eventName(action.event))
    }
    return { trigger, exited: row.exits.map(name), entered: row.entries.map(name), queue: [...queue] }
  })
}

const queued = Result.getOrThrow(draft.send(Submit.make({ fail: false })))
export const initialSubmission = { run: queued, microsteps: describe(queued) }

export function submit(fail: boolean) {
  const result = draft.send(Submit.make({ fail }))
  if (Result.isSuccess(result)) return { run: result.success, microsteps: describe(result.success) }
  const failure = result.failure
  if (!("context" in failure && failure.context instanceof GuardFailure)) throw failure
  // The failed send has no published trace. Only Verified tests the flag, so
  // the two preceding transitions match the successful branch exactly.
  return {
    run: draft,
    error: failure._tag,
    detail: failure.context.message,
    microsteps: [
      ...initialSubmission.microsteps.slice(0, 2),
      { trigger: "Verified", exited: [], entered: [], queue: [] },
    ],
  }
}
