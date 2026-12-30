import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import {
  AuditSession,
  CheckLock,
  CheckShift,
  DoorAccessChart,
  EnterPin,
  Locked,
  Lock,
  ResetLockout,
  Unlocked,
} from "../../lessons/charts/doorAccess.js"

export const policy = {
  doorId: "Lab-1",
  expectedPin: "4821",
  overridePin: "9911",
  minClearance: 2,
  maxAttempts: 3,
}
export const defaults = { pin: policy.expectedPin, clearance: policy.minClearance, badgeId: "ENG-42" }
export const start = () => Effect.runSync(Simulator.make(DoorAccessChart, { input: policy }))
type Run = ReturnType<typeof start>
type Event = Parameters<Run["send"]>[0]

export function send(run: Run, event: Event) {
  return Result.getOrThrow(run.send(event))
}

export function enter(run: Run, fields = defaults) {
  return send(run, EnterPin.make(fields))
}

export function configure(state: string) {
  let run = start()
  if (state === "Unlocked") return enter(run)
  if (state === "Lockout") {
    for (let i = 0; i < policy.maxAttempts; i++) run = enter(run, { ...defaults, pin: "0000" })
  }
  return run
}

export function command(run: Run, name: string, badgeId: string) {
  switch (name) {
    case "Lock":
      return send(run, Lock.make({}))
    case "ResetLockout":
      return send(run, ResetLockout.make({}))
    case "CheckShift":
      return send(run, CheckShift.make({}))
    case "CheckLock":
      return send(run, CheckLock.make({}))
    case "AuditSession":
      return send(run, AuditSession.make({ badgeId }))
    default:
      throw new Error("Unknown door command " + name)
  }
}

type Step = NonNullable<Simulator.TraceEntry["step"]>
function path(snapshot: Step["snapshot"]) {
  return snapshot.active.map((i) => snapshot.program.nodes[i]!.tag)
}

const guards = ["matchesStandardAccess", "tripsLockout", "recordsFailedAttempt"]

function ruleName(snapshot: Step["snapshot"], source: number, position: number, pin: boolean) {
  const node = snapshot.program.nodes[source]!
  if (!pin) return node.tag + "#" + position
  return node.ref === Locked ? guards[position]! : "supervisorOverride"
}

export function inspect(run: Run) {
  const { snapshot, trace } = run
  const active = path(snapshot)
  const locked = Option.getOrUndefined(snapshot.at(Locked))
  const session = Option.getOrUndefined(snapshot.at(Unlocked))
  const history = trace.slice(-6).flatMap(({ op, event, step }) => {
    if (op !== "send" || !step || !event || typeof event !== "object" || !("_tag" in event)) return []
    const winner = step.trace?.[0]?.winners[0]
    const pin = event._tag === "EnterPin"
    return [
      {
        seq: step.snapshot.seq,
        event: String(event._tag),
        outcome: step.outcome,
        input:
          pin && "pin" in event && "clearance" in event
            ? String(event.pin) + " (c" + String(event.clearance) + ")"
            : String(event._tag),
        matched: winner ? ruleName(step.snapshot, winner.source, winner.position, pin) : "No match",
      },
    ]
  })
  return { active, leaf: active.at(-1), locked, session, seq: snapshot.seq, history, last: history.at(-1) }
}

// The simulator records the winner, not a callback per decline. On this single
// leaf path every earlier EnterPin listener was tried, every later one skipped.
export function cascade(run: Run) {
  const index = run.trace.findLastIndex(
    ({ event }) => event && typeof event === "object" && "_tag" in event && event._tag === "EnterPin",
  )
  const step = run.trace[index]?.step
  const before = run.trace[index - 1]?.step?.snapshot ?? run.snapshot
  const winner = step?.trace?.[0]?.winners[0]
  const listeners = before.active.toReversed().flatMap((i) => {
    const node = before.program.nodes[i]!
    return (node.dispatch["e:EnterPin"] ?? []).map(({ position }) => ({
      source: i,
      position,
      id: node.tag + "#" + position,
      name: ruleName(before, i, position, true),
    }))
  })
  const match = listeners.findIndex(
    ({ source, position }) => source === winner?.source && position === winner.position,
  )
  return {
    outcome: step?.outcome,
    path: path(before).reverse(),
    rows: listeners.map(({ id, name }, i) => ({
      id,
      name,
      result: !step
        ? "ready"
        : i === match
          ? "pass"
          : match < 0 || i < match
            ? "false (declined)"
            : "skipped",
    })),
  }
}

// The proof scenarios are targetless. The first presence check is observable
// on the pre-step snapshot and the last evaluated clause decides the outcome.
export function clauses(run: Run) {
  const { last } = inspect(run)
  const before = run.trace.at(-2)?.step?.snapshot
  const step = run.trace.at(-1)?.step
  if (!last || !step || !before) return
  const enabled = last.outcome === "Handled"
  const unlocked = Option.isSome(before.at(Unlocked))
  const skipped = "not evaluated (short-circuited)"
  const rows: [string, string][] = []
  if (last.event === "AuditSession" && path(before).includes("Operational")) {
    rows.push(
      ["Guard.active(Unlocked)", String(unlocked)],
      ["matchesActiveBadge", unlocked ? String(enabled) : skipped],
    )
  } else if (last.event === "CheckShift") {
    rows.push(
      ["Guard.active(Unlocked)", String(unlocked)],
      ["Guard.active(Locked)", unlocked ? skipped : String(enabled)],
    )
  } else if (last.event === "CheckLock" && Option.isSome(before.at(Locked))) {
    rows.push(["Guard.inactive(Lockout)", String(enabled)])
  }
  return { rows, emission: step.plan.find((intent) => intent._tag === "Emit")?.event }
}
