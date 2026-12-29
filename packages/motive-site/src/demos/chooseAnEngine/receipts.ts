import { Simulator } from "@radiantops/motive"
import { Identity, ResourceProtocol } from "@radiantops/motive/driver"
import { Effect, PrimaryKey, Result, Schema } from "effect"
import { DocumentChart, Publish, PublishUnkeyed, Revise, startThread } from "./charts.js"
import { Post, PostUnkeyed } from "./thread.js"

// The hosted engines compare a digest of the encoded envelope. Keep the real
// encoding and digest here, with a small, per-instance in-memory receipt table.
type Fingerprint = { address: string; key: string | undefined; digest: string }
export function envelope(
  event: Post | Publish | Revise | typeof PostUnkeyed.Type | typeof PublishUnkeyed.Type,
): Fingerprint {
  const raw =
    event instanceof Post
      ? Schema.encodeSync(Post)(event)
      : event instanceof Publish
        ? Schema.encodeSync(Publish)(event)
        : event instanceof Revise
          ? Schema.encodeSync(Revise)(event)
          : event
  return {
    address: event._tag,
    key: PrimaryKey.isPrimaryKey(event) ? PrimaryKey.value(event) : undefined,
    digest: Identity.digest(ResourceProtocol.canonical(raw)),
  }
}
type Receipt = { address: string; key: string } & (
  | { expired: true }
  | { expired: false; seq: number; digest: string; value: string; expiresAt: number }
)
export type Host = "SQL" | "IndexedDB"
export type Machine = "Document" | "Thread"
type Run =
  | { machine: "Document"; sim: Simulator.Simulator<typeof DocumentChart> }
  | { machine: "Thread"; sim: ReturnType<typeof startThread> }
type Scenario = { host: Host; machine: Machine; keyed: boolean; cut: number }
export type Lab = Scenario & {
  store: string
  run: Run | undefined
  edited: boolean
  now: number
  receipts: readonly Receipt[]
  timeline: readonly number[]
  duties: readonly { address: string; key: string; value: string }[]
  index: readonly string[]
  settled: number
  result: string
  note: string
}

export const ttl = 60_000
export const unknown = "Connection dropped. Outcome unknown."
export const cuts = ["Before commit", "After commit", "After index write"]
export const storeId = "9f3a"
export const newStoreId = "4c1b"
export const disconnected = (original: string, current: string) => original !== current
export const storeLost = "GenerationProtocolFailure · StoreLost"

export const requestKeys = {
  Document: { original: "doc-42-ed-1", edit: "doc-42-ed-2" },
  Thread: { original: "msg-7", edit: "msg-8" },
}

function command(machine: Machine, keyed: boolean, edited: boolean, fresh = false) {
  const request = requestKeys[machine][fresh ? "edit" : "original"]
  if (machine === "Thread") {
    const body = edited ? "Ship v3" : "Ship v2"
    const event = keyed ? new Post({ request, body }) : PostUnkeyed.make({ body })
    return {
      ...envelope(event),
      value: body,
      machine,
      event,
    } as const
  }
  const edition = edited ? 2 : 1
  const event = fresh
    ? new Revise({ request, edition })
    : keyed
      ? new Publish({ request, edition })
      : PublishUnkeyed.make({ edition })
  return {
    ...envelope(event),
    value: "Edition " + edition,
    machine,
    event,
  } as const
}

export function incoming(s: Lab) {
  return s.run && command(s.machine, s.keyed, s.edited)
}

function apply(s: Lab, request: ReturnType<typeof command>): Lab {
  if (!s.run) return s
  const { key, digest, address, value } = request
  const saved = s.receipts.find((row) => row.key === key && row.address === address)
  if (saved) {
    if (saved.expired || s.now >= saved.expiresAt)
      return {
        ...s,
        result: "ReceiptExpired",
        note: "Check the saved state before issuing another key.",
        receipts: s.receipts.map((row) =>
          row === saved ? { address, key: saved.key, expired: true } : row,
        ),
      }
    if (saved.digest !== digest)
      return {
        ...s,
        result: "Conflict",
        note:
          "Key already committed with " +
          saved.value +
          ". Retry the committed payload to recover its receipt, or send a fresh key for a new message.",
      }
    return {
      ...s,
      result: "Handled (#" + saved.seq + ") · replayed receipt",
      note: "The stored digest matches. No new step or outbox entry.",
    }
  }
  let run: Run
  if (s.run.machine === "Thread" && request.machine === "Thread")
    run = { ...s.run, sim: Result.getOrThrow(s.run.sim.send(request.event)) }
  else if (s.run.machine === "Document" && request.machine === "Document")
    run = { ...s.run, sim: Result.getOrThrow(s.run.sim.send(request.event)) }
  else throw new Error("Command belongs to a different machine")
  const step = run.sim.trace.at(-1)!.step!
  if (!step.committed)
    return { ...s, run, result: "Refused", note: "Published has no rule for a second Publish." }
  const seq = run.sim.snapshot.seq
  const duties = step.plan.flatMap((entry, i) =>
    entry._tag === "Emit" ? [{ address: entry.address, key: "out-" + seq + "-" + i, value }] : [],
  )
  return {
    ...s,
    run,
    result: "Handled (#" + seq + ")",
    note: "The machine committed a new step and queued " + duties[0]!.address + ".",
    timeline: [...s.timeline, seq],
    duties: [...s.duties, ...duties],
    receipts:
      key === undefined
        ? s.receipts
        : [
            ...s.receipts,
            {
              address,
              key,
              seq,
              digest,
              value,
              expired: false,
              expiresAt: s.now + ttl,
            },
          ],
  }
}

function deliver(s: Lab, acknowledge: boolean): Lab {
  const job = s.duties[s.settled]
  if (!job) return s
  const seen = s.index.includes(job.key)
  return {
    ...s,
    settled: s.settled + Number(acknowledge),
    index: seen ? s.index : [...s.index, job.key],
    note: seen
      ? "The index recognized " + job.key + ". One write, two deliveries."
      : "The index saved " + job.value + " with " + job.key + ".",
  }
}

export function flight({
  machine = "Document",
  host = "SQL",
  keyed = true,
  cut = 2,
}: Partial<Scenario> = {}): Lab {
  const initial: Lab = {
    machine,
    host,
    keyed,
    cut,
    store: storeId,
    now: 0,
    edited: false,
    result: unknown,
    note: "",
    receipts: [],
    timeline: [1],
    duties: [],
    index: [],
    settled: 0,
    run:
      machine === "Document"
        ? { machine, sim: Effect.runSync(Simulator.make(DocumentChart)) }
        : { machine, sim: startThread() },
  }
  // Capture the command once, before either generation can handle it.
  const original = command(machine, keyed, false)
  const saved = cut === 1 ? initial : apply(initial, original)
  const interrupted = cut === 3 ? deliver(saved, false) : saved
  const run = interrupted.run
  if (host === "SQL" || !run)
    return {
      ...interrupted,
      result: unknown,
      note:
        cut === 3
          ? "The index wrote the row, then the runner crashed before recording the ack or replying."
          : "The first two cuts look identical to the caller.",
    }

  const successor: Lab = {
    ...interrupted,
    run:
      run.machine === "Document"
        ? { ...run, sim: Result.getOrThrow(run.sim.crash()) }
        : { ...run, sim: Result.getOrThrow(run.sim.crash()) },
  }
  if (!keyed)
    return {
      ...successor,
      result: "GenerationOutcomeUnknown",
      note:
        "The worker disconnected after the tab posted the command. " +
        (machine === "Thread"
          ? "Sending again can post the same message twice."
          : "Sending again is a new request. Published refuses a second Publish."),
    }
  const recovered = apply(successor, original)
  return {
    ...recovered,
    note:
      "The tab automatically retried the original bytes when the next worker opened the same store. " +
      recovered.note,
  }
}

export function operate(s: Lab, action: string): Lab {
  if (!s.run) return s
  switch (action) {
    case "1":
    case "2":
    case "3":
      return flight({ ...s, cut: Number(action) })
    case "SQL":
    case "IndexedDB":
      return s.host === action ? s : flight({ ...s, host: action })
    case "Document":
    case "Thread":
      return s.machine === action ? s : flight({ ...s, machine: action })
    case "keyed":
    case "unkeyed":
      return s.keyed === (action === "keyed") ? s : flight({ ...s, keyed: action === "keyed" })
    case "original":
    case "edited":
      if (!s.keyed || s.host !== "SQL" || s.edited === (action === "edited")) return s
      return {
        ...s,
        edited: action === "edited",
        result: unknown,
        note: "Retry the selected payload to check the receipt.",
      }
    case "clear":
      if (s.host !== "IndexedDB" || !disconnected(s.store, newStoreId)) return s
      return {
        ...s,
        store: newStoreId,
        run: undefined,
        timeline: [],
        duties: [],
        receipts: [],
        settled: 0,
        result: storeLost,
        note:
          "This tab remembers " +
          s.store +
          ". The new store is " +
          newStoreId +
          ". Reconcile before reconnecting.",
      }
    case "prune":
      return {
        ...s,
        timeline: [],
        note:
          s.host === "SQL"
            ? "With stepRetention and redeliveryWindowMs both zero, these steps can be pruned. Receipts stay."
            : "With retention set to zero, the worker keeps receipts separately from the timeline.",
      }
    case "expire":
      return s.receipts.some((r) => !r.expired && s.now < r.expiresAt) ? { ...s, now: s.now + ttl + 1 } : s
    case "deliver":
      return deliver(s, true)
    case "retry":
      return apply(s, command(s.machine, s.keyed, s.edited))
    case "queue": {
      if (!s.keyed || !s.edited || s.result !== "Conflict" || s.receipts.length > 1) return s
      const original = apply(s, command(s.machine, true, false))
      if (original.result === "ReceiptExpired") return original
      const next = apply(original, command(s.machine, true, true, true))
      return {
        ...next,
        edited: false,
        note: "Recovered #2, then sent the edit under " + requestKeys[s.machine].edit + ".",
      }
    }
    default:
      return s
  }
}
