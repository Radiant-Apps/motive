import { Effect, Exit, Queue, Schedule, Scope } from "effect"
import { budget, invoice } from "./invoice-render.js"
import type { Fault, Supervision } from "./render-faults.js"

function start(parent: Scope.Scope, supervision: Supervision) {
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(parent)
    const faults = yield* Queue.bounded<Fault>(1)
    const client = yield* invoice(supervision, faults, scope)
    let head = yield* client.snapshot
    const read = client.snapshot.pipe(Effect.catchTag("InstanceParked", (error) => Effect.succeed(error)))
    const dispatch = Effect.fnUntraced(function* (action: string) {
      const before = head
      let reply: string | undefined
      if (action === "die" || action === "mixed" || action === "interrupt") {
        yield* Queue.offer(faults, action)
        // A parked root publishes no change. Wait for either a commit or a fenced read.
        yield* read.pipe(
          Effect.repeat({
            until: (s) => s._tag === "InstanceParked" || s.seq !== before.seq,
            schedule: Schedule.spaced("1 millis"),
          }),
        )
      } else {
        const send = client.send
        const command =
          action === "input"
            ? send.Rebill({ divisor: 0 })
            : action === "transition"
              ? send.Recalculate({ divisor: 0 })
              : action === "refresh"
                ? send.Refresh()
                : action === "restart"
                  ? send.Restart()
                  : action === "cancel"
                    ? send.Cancel()
                    : undefined
        if (command) {
          const response = yield* command.pipe(
            Effect.catchTag(["StepDefect", "InstanceParked"], (error) => Effect.succeed(error)),
          )
          reply = response._tag
        }
      }
      const snapshot = yield* read
      const parked = yield* client.parked
      if (snapshot._tag === "InstanceParked") {
        const last = (yield* client.timeline(before.seq)).entries.at(-1)
        if (last?.seq !== before.seq || parked[0]?.incidentId !== snapshot.incidentId)
          return yield* Effect.die(new Error("Parked incident and timeline disagree"))
      } else head = snapshot
      return {
        supervision,
        action,
        reply,
        priorRef: before.ref,
        evaluations: client.evaluations(),
        budget,
        prior: before.seq,
        seq: head.seq,
        status: head._tag,
        path: head.path,
        current: parked.length ? undefined : head.ref,
        active: head.active && !parked.length,
        parked,
        caught: head.caught,
        listener: head.listener,
      }
    })
    return { scope, supervision, dispatch }
  })
}

export const openInvoice = Effect.gen(function* () {
  const parent = yield* Effect.scope
  let session = yield* start(parent, "local")
  const dispatch = Effect.fnUntraced(function* (action: string) {
    if (action === "local" || action === "ancestor" || action === "unhandled" || action === "new") {
      yield* Scope.close(session.scope, Exit.void)
      session = yield* start(parent, action === "new" ? session.supervision : action)
    }
    return yield* session.dispatch(action)
  })
  return (action: string) => dispatch(action).pipe(Effect.timeout("5 seconds"))
})
export type Reading = Effect.Success<ReturnType<Effect.Success<typeof openInvoice>>>
