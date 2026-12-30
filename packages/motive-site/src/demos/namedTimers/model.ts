import { Rules, Simulator, State, Statechart, States, Violation } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import {
  BeginWaiting,
  Deadline,
  Expiration,
  Reminder,
} from "../../lessons/wave2b/charts/namedTimerOccurrences02.js"

// The published Playground accepts only BeginWaiting. Give this Session a
// second command so a reader can replace a live ref without reentering Waiting.
const RestartReminder = Schema.TaggedStruct("RestartReminder", {})
const rules = Rules.of<typeof Session>()
class Session extends State.Compound<Session>()("Session") {
  static states = States.make(() => [Idle, Waiting, Expired])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(BeginWaiting, Waiting, ({ event }) => ({
      reminderMs: event.reminderMs,
      expirationMs: event.expirationMs,
      reminded: false,
    })),
  ])
}
class Waiting extends State.Atomic<Waiting>()("Waiting", {
  reminderMs: BeginWaiting.fields.reminderMs,
  expirationMs: BeginWaiting.fields.expirationMs,
  reminded: Schema.Boolean,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder, ({ state }) => ({ milliseconds: state.reminderMs })),
    arm(Expiration, ({ state }) => ({ milliseconds: state.expirationMs })),
    on(Reminder.Done).update(Waiting, () => ({ reminded: true })),
    on(Expiration.Done, Expired),
    on(RestartReminder).restart(Reminder),
  ])
}
class Expired extends State.Atomic<Expired>()("Expired") {}

const SessionChart = Statechart.make(Session, { accepts: [BeginWaiting, RestartReminder] })

export const presets = [
  { id: "normal", label: "Default 800 / 1,900 ms", reminderMs: "800", expirationMs: "1900" },
  { id: "swap", label: "Swap 1,900 / 800 ms", reminderMs: "1900", expirationMs: "800" },
  { id: "tie", label: "Tie 800 / 800 ms", reminderMs: "800", expirationMs: "800" },
] as const

export function valid(text: string) {
  return /^\d+$/u.test(text) && Number(text) > 0 && Number(text) <= 99999
}

export function race(reminderMs = "800", expirationMs = "1900") {
  const calls: string[] = []
  let run = Effect.runSync(
    Simulator.make(SessionChart, {
      timers: {
        Deadline: ({ address, input }) => {
          calls.push(address.occurrence)
          return input.milliseconds
        },
      },
    }),
  )
  if (valid(reminderMs) && valid(expirationMs)) {
    run = Result.getOrThrow(
      run.send(
        BeginWaiting.make({
          reminderMs: Number(reminderMs),
          expirationMs: Number(expirationMs),
        }),
      ),
    )
  }
  function read() {
    // A tie commits two steps in a single advance. Keep the last Waiting
    // snapshot even after Expiration has removed that state's data.
    const last = run.trace.findLast((row) => row.step?.snapshot.configuration.includes("Waiting"))
    const waiting = last?.step && Option.getOrUndefined(last.step.snapshot.at(Waiting))
    const session = run.snapshot.configuration.at(-1)!
    const now = DateTime.toEpochMillis(run.now)
    function clock(name: "Reminder" | "Expiration") {
      for (let i = run.trace.length - 1; i >= 0; i--) {
        const snapshot = run.trace[i]!.step?.snapshot
        const member = snapshot?.timers.find((t) => snapshot.program.mounts[t.mount]!.name === name)
        if (!member) continue
        const live = run.snapshot.timers.some((t) => t.ref === member.ref)
        const fired = name === "Reminder" ? waiting?.reminded : session === "Expired"
        return {
          name,
          status: live ? "Armed" : fired ? "Fired" : "Canceled",
          ref: member.ref,
          revision: member.revision,
          deadline: member.deadline!,
          start: member.deadline! - Number(name === "Reminder" ? reminderMs : expirationMs),
        }
      }
      return { name, status: "Idle", ref: undefined, revision: undefined, deadline: undefined, start: 0 }
    }
    const reminder = clock("Reminder")
    const expiration = clock("Expiration")
    const next = Math.min(...run.snapshot.timers.map((t) => t.deadline!))
    const firings = run.trace.flatMap((row) =>
      row.op === "advance" && row.step
        ? [
            {
              at: row.to,
              event: row.step.snapshot.configuration.includes("Waiting")
                ? "Reminder.Done"
                : "Expiration.Done",
            },
          ]
        : [],
    )
    return {
      session,
      now,
      reminded: waiting?.reminded,
      reminder,
      expiration,
      calls: [...calls],
      firings,
      next: Number.isFinite(next) ? next : undefined,
    }
  }
  return {
    reminderMs,
    expirationMs,
    read,
    send(command: string) {
      const { now, next, reminder } = read()
      if (next === undefined) return
      if (command === "next") run = Result.getOrThrow(run.advance(next - now))
      if (command === "step") run = Result.getOrThrow(run.advance(400))
      if (command === "restart" && reminder.status === "Armed")
        run = Result.getOrThrow(run.send(RestartReminder.make({})))
    },
  }
}
export type Race = ReturnType<typeof race>
export type Reading = ReturnType<Race["read"]>

export const aliases = [
  { id: "valid", name: "Reminder" },
  { id: "empty", name: "" },
  { id: "dotted", name: "billing.retry" },
  { id: "reserved", name: "Deadline" },
] as const

function diagnostic(error: Violation) {
  switch (error._tag) {
    case "InvalidOccurrenceName":
      return error._tag + (error.detail ? " · Remove the dot from the name." : " · Enter a name.")
    case "OccurrenceNameReserved":
      return error._tag + " · Deadline already names the default occurrence."
    case "DuplicateOccurrence":
      return error._tag + " · Waiting already mounts this timer."
    default:
      return error.message
  }
}

export function checkAlias(name: string, twice: boolean) {
  let stage: "Declaration" | "Assembly" = "Declaration"
  try {
    const timer = Deadline.as(name)
    stage = "Assembly"
    const rules = Rules.of<typeof Waiting>()
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = rules(this, ({ arm, on }) => [
        arm(timer, () => ({ milliseconds: 800 })),
        ...(twice ? [arm(timer, () => ({ milliseconds: 1900 }))] : []),
        on(timer.Done),
      ])
    }
    Statechart.make(Waiting)
    return { stage, accepted: true, detail: "Mounted once on Waiting." }
  } catch (error) {
    if (!(error instanceof Violation)) throw error
    return { stage, accepted: false, detail: diagnostic(error) }
  }
}
