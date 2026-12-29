import { Deferred, Effect, Fiber } from "effect"
import { step } from "./reducer.js"

export function manualClock() {
  const manualTimers = new Map<
    string,
    { deadline: number; wake: Deferred.Deferred<void>; fiber: Fiber.Fiber<void> }
  >()
  let ticket: ReturnType<typeof step> = { _tag: "Unassigned" }
  let now = 0
  let fired = false

  function arm() {
    const wake = Deferred.makeUnsafe<void>()
    const fiber = Effect.runFork(
      Deferred.await(wake).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            fired = true
            manualTimers.delete("SlaReminder")
          }),
        ),
      ),
    )
    fired = false
    manualTimers.set("SlaReminder", { deadline: now + 300_000, wake, fiber })
  }
  function cancel() {
    const timer = manualTimers.get("SlaReminder")
    if (timer) timer.fiber.interruptUnsafe()
    manualTimers.clear()
  }
  return {
    send(command: Parameters<typeof step>[1]) {
      const before = ticket
      ticket = step(ticket, command)
      if (before._tag === "Assigned" && ticket._tag !== "Assigned") cancel()
      if (before._tag !== "Assigned" && ticket._tag === "Assigned") arm()
    },
    advance(ms: number) {
      now += ms
      const timer = manualTimers.get("SlaReminder")
      if (!timer || timer.deadline > now) return Effect.void
      return Deferred.succeed(timer.wake, undefined).pipe(
        Effect.andThen(Fiber.join(timer.fiber)),
      )
    },
    read: () => ({
      ticket,
      deadline: manualTimers.get("SlaReminder")?.deadline,
      fired,
    }),
    cancel,
  }
}
