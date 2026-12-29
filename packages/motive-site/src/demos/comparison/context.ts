import { Selection, type Frame } from "@radiantops/motive"
import { DateTime, Effect, Option, Result } from "effect"
import { createTicket } from "./examples/actor.js"
import { Assign, Pause, Resume, Resolve, owner, pausedOwner } from "./examples/ticket.js"
import { active, reminder, startTicket } from "./growth.js"

function pair() {
  const actors = { flat: createTicket(false), manual: createTicket(true) }
  let run = startTicket()
  function dispatch(action: string) {
    if (action === "Advance") {
      for (const { clock } of Object.values(actors)) clock.increment(300_000)
      run = Result.getOrThrow(run.advance(300_000))
      return
    }
    const command =
      action === "Assign"
        ? Assign.make({ assignee: "Ada" })
        : action === "Pause"
          ? Pause.make({ reason: "waiting on vendor" })
          : action === "Resume"
            ? Resume.make({})
            : action === "Resolve"
              ? Resolve.make({ summary: "fixed" })
              : undefined
    if (!command) return
    for (const { actor } of Object.values(actors))
      actor.send(
        command._tag === "Assign"
          ? { type: command._tag, assignee: command.assignee }
          : command._tag === "Pause"
            ? { type: command._tag, reason: command.reason }
            : command._tag === "Resume"
              ? { type: command._tag }
              : { type: command._tag, summary: command.summary },
      )
    run = Result.getOrThrow(run.send(command))
  }
  return {
    read(style: keyof typeof actors) {
      const { actor, reminder: actorReminder } = actors[style]
      const { context, value, historyValue } = actor.getSnapshot()
      const { snapshot } = run
      const at = active(snapshot).at(-1)
      const query =
        at === "Paused"
          ? Option.map(Option.flatten(Selection.option(pausedOwner, snapshot)), (state) => state.assignee)
          : Selection.option(owner, snapshot)
      return {
        style,
        value,
        context,
        ...actorReminder(),
        reminder: reminder(run),
        history: Object.values(historyValue).flatMap((nodes) => nodes.map((node) => node.path.join("."))),
        now: DateTime.toEpochMillis(run.now),
        frame: snapshot as Frame,
        at,
        who: Option.getOrUndefined(query),
      }
    },
    send(action: string) {
      dispatch(action)
    },
    close() {
      for (const { actor } of Object.values(actors)) actor.stop()
    },
  }
}
export function contextBench() {
  let current = pair()
  let style: "flat" | "manual" = "flat"
  return {
    read: () => current.read(style),
    step(event: string) {
      if (event === "flat" || event === "manual") style = event
      else if (event === "Reset") {
        current.close()
        current = pair()
        style = "flat"
      } else current.send(event)
      return Effect.void
    },
    dispose: () => Effect.sync(() => current.close()),
  }
}
