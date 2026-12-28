// Inject the result of an asynchronous failed fold directly at the memory
// recovery boundary. This lets race tests hold the instance's mailbox while
// failure, replay and cleanup run. All work and scheduling remain real.
import { Effect } from "effect"
import { vi } from "vitest"
import * as Recovery from "../src/Recovery.js"

const make = Recovery.make
let fail: (name: string, id: string, run: Effect.Effect<void>) => Effect.Effect<void>
vi.spyOn(Recovery, "make").mockImplementation((scope, get, interrupt, restart) => {
  const recovery = make(scope, get, interrupt, restart)
  fail = (name, id, run) =>
    Effect.catchCause(run, (cause) => {
      const cell = get(name, id)
      if (!cell) return Effect.die("Missing machine for fault injection")
      return recovery.failed(cell, "Event", cause, () => run, {})
    })
  return recovery
})

export const decision = (name: string, run: () => Effect.Effect<void>, id = "one") =>
  Effect.suspend(() => fail(name, id, Effect.suspend(run)))
