import { Identity, ResourceProtocol } from "@radiantops/motive/driver"
import { Effect, PrimaryKey, Schema } from "effect"
import { Approve, command, recoverApproval } from "../../lessons/charts/approval.js"

const digest = (event: Approve) =>
  Identity.digest(ResourceProtocol.canonical(Schema.encodeSync(Approve)(event)))
const edited = new Approve({ approvalId: command.approvalId, approver: "Sam Patel" })

// Only the checkpoint and emit plan come from Motive. One address, one key and
// one listening handler suffice to model the rows for this two-step example.
type Receipt = { key: string; digest: string | null; seq: number | null }
function checkpoint(committed: boolean, event = command) {
  const result = Effect.runSync(recoverApproval(committed, event))
  const receipt: Receipt | undefined = committed
    ? { key: PrimaryKey.value(event), digest: digest(event), seq: result.recoveredSeq }
    : undefined
  return {
    ...result,
    receipt,
    duty: result.plannedOutbox[0],
  }
}
// Each preset models a separate run. Birth precedes approval by 11 minutes.
// No Activity pins history, so Recent's ten-minute window keeps only the last step.
export const policies = ["All", "Recent", "None"] as const
type Policy = (typeof policies)[number]
export function retainedSteps({ policy, recoveredSeq }: Boundary) {
  if (policy === "None") return []
  if (policy === "Recent" || recoveredSeq === 1) return [recoveredSeq]
  return [1, 2]
}

export const initial = () => ({
  ...checkpoint(false),
  cut: "initial",
  policy: policies[0] as Policy,
  epoch: 1,
  ready: false,
  delivered: false,
  outcome: "Pending (#1)",
  note: "Choose where the runner dies. Each crash starts with the same order.",
})
export type Boundary = ReturnType<typeof initial>
export function operate(s: Boundary, action: string): Boundary {
  const policy = policies.find((p) => p === action)
  if (policy) return { ...s, policy }
  switch (action) {
    case "before":
    case "after": {
      const after = action === "after"
      return {
        ...initial(),
        ...checkpoint(after),
        cut: action,
        policy: s.policy,
        outcome: after ? "Committed · reply lost" : "Rolled back",
        note: after
          ? "Ada’s approval and the emit survived. The caller never got the reply."
          : "Pending survived. Retry first, or boot the successor to replay Ada’s request.",
      }
    }
    case "exact":
    case "edited":
    case "expire": {
      if (s.cut === "initial") return s
      if (action === "expire" && !s.receipt) return s
      // An awaited Apply activates the successor even on a receipt hit.
      // The readiness scan can finish later under that same reservation.
      const active = { ...s, epoch: 2 }
      const event = action === "edited" ? edited : command
      if (!s.receipt) {
        return {
          ...active,
          ...checkpoint(true, event),
          outcome: "Handled (#2)",
          note: event.approver + " approved the order. The retry won at epoch 2.",
        }
      }
      if (action === "expire" || !s.receipt.digest)
        return {
          ...active,
          receipt: { ...s.receipt, digest: null, seq: null },
          outcome: "ReceiptExpired",
          note: "Only the key survives. Inspect the head before trying a new command.",
        }
      if (digest(event) !== s.receipt.digest)
        return {
          ...active,
          outcome: "Conflict",
          note: event.approver + " used the same key with different bytes. The approval stands.",
        }
      return {
        ...active,
        outcome: "Receipt replayed",
        note: "The receipt points to #2. No new step or duty.",
      }
    }
    case "boot":
      if (s.cut === "initial" || s.ready) return s
      return {
        ...s,
        ...(!s.receipt && checkpoint(true)),
        epoch: 2,
        ready: true,
        outcome: "Successor ready",
        note: s.receipt
          ? "The scan scheduled delivery under epoch 2."
          : "Ada’s saved Apply ran first. Her approval committed at #2.",
      }
    case "deliver":
      return s.ready && s.duty
        ? {
            ...s,
            duty: undefined,
            delivered: true,
            outcome: "Duty settled",
            note: "The receiver saved one row. The worker acknowledged the duty.",
          }
        : s
    default:
      return s
  }
}

export const startRace = () => ({ phase: 0, fenced: true, lost: false })
export type Race = ReturnType<typeof startRace>
export function advance(s: Race, action: string): Race {
  if (action === "fence") return { ...s, fenced: !s.fenced }
  if (action === "lose" && s.phase < 2) return { ...s, lost: !s.lost }
  if (action === "claim" && s.phase === 0) return { ...s, phase: 1 }
  if (action === "takeover" && s.phase === 1) return { ...s, phase: s.lost ? 2 : 3 }
  if (action === "repeat" && s.phase === 2) return { ...s, phase: 3 }
  if (action === "resume" && s.phase === 3) return { ...s, phase: 4 }
  return s
}

// Replay the same schedule when toggling the fence. The receiver has its
// own transaction and primary key, independent of the chart's claim.
type Grant = { epoch: number; startId: string }
export const matches = (installed: Grant | undefined, grant: Grant) =>
  installed?.epoch === grant.epoch && installed.startId === grant.startId

export function replay({ phase, fenced, lost }: Race) {
  const a = { epoch: 1, startId: "s-01" }
  const b = { ...a, epoch: 2 }
  const key = "8f3c…a71e"
  const rows = new Map<string, string>()
  let installed: Grant | undefined
  let attempts = 0
  let writes = 0
  let verdict = "No write"
  const insert = (grant: Grant, runner: string) => {
    if (fenced && !matches(installed, grant)) {
      verdict = "StaleProviderEpoch"
      return
    }
    writes++
    verdict = fenced ? "Match" : "Unchecked"
    if (!rows.has(key)) rows.set(key, runner)
  }
  if (phase >= 1) {
    if (fenced) installed = a
    attempts++
  }
  if (phase >= 2) {
    if (fenced) installed = b
    attempts++
    insert(b, "Runner B")
  }
  if (phase >= 3 && lost) insert(b, "Runner B")
  if (phase === 4) insert(a, "Runner A")
  return { key, installed, attempts, writes, verdict, writer: rows.get(key), count: rows.size }
}
