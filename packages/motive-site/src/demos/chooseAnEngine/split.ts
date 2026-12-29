import { Simulator } from "@radiantops/motive"
import { DateTime, Effect, Option, Result } from "effect"
import {
  Confirm,
  Confirmed,
  DraftQueue,
  DraftQueueChart,
  Fail,
  Failed,
  Open,
  startAt,
  Send,
  Sending,
  startThread,
  ToolbarChart,
  Toggle,
} from "./charts.js"
import { disconnected, envelope, newStoreId, requestKeys, storeId, storeLost } from "./receipts.js"
import { Post } from "./thread.js"

export const engines = ["Memory", "Browser", "Cluster"] as const
export const machines = ["Menu", "Draft", "Thread"] as const
type Engine = (typeof engines)[number]
type Placement = Record<(typeof machines)[number], Engine>
const home: Placement = { Menu: "Memory", Draft: "Browser", Thread: "Cluster" }
type Database = "SQLite" | "Postgres"
const menu = (): Simulator.Simulator<typeof ToolbarChart> => Effect.runSync(Simulator.make(ToolbarChart))
const draft = (): Simulator.Simulator<typeof DraftQueueChart> =>
  Effect.runSync(Simulator.make(DraftQueueChart, { input: { body: "Ship v2" } }))
interface Grant {
  epoch: number
  startId: string
}
export interface Bench {
  placement: Placement
  misplace: boolean
  db: Database
  tab: boolean
  device: boolean
  generation: number
  store: string
  menu: ReturnType<typeof menu> | undefined
  draft: ReturnType<typeof draft> | undefined
  thread: ReturnType<typeof startThread> | undefined
  receipt: { key: string; seq: number; digest: string } | undefined
  job: { key: string; name: string; body: string; delivered: boolean } | undefined
  offline: boolean
  owner: Grant
  delayed: Grant | undefined
  fence: boolean
  late: "blocked" | "overwritten" | undefined
  index: string | undefined
  elapsed: number
  message: string
}

export function start(placement = home, db: Database = "SQLite"): Bench {
  return {
    placement,
    db,
    misplace: false,
    tab: true,
    device: false,
    menu: menu(),
    draft: draft(),
    thread: startThread(),
    store: storeId,
    generation: 1,
    receipt: undefined,
    job: undefined,
    index: undefined,
    late: undefined,
    offline: false,
    owner: { epoch: 1, startId: "thread-1" },
    delayed: undefined,
    fence: true,
    elapsed: 0,
    message: "Send the draft, then crash the runner before it updates the index.",
  }
}
export function facts(s: Bench) {
  const saved = s.draft?.snapshot
  const phase = saved?.configuration.at(-1)
  const open = s.menu && Option.isSome(s.menu.snapshot.at(Open))
  const confirmed = saved && Option.getOrUndefined(saved.at(Confirmed))
  const pending =
    saved && (Option.getOrUndefined(saved.at(Sending)) ?? Option.getOrUndefined(saved.at(Failed)))
  const body = saved && Option.getOrThrow(saved.at(DraftQueue)).body
  const lost = disconnected(storeId, s.store)
  const active = (engine: Engine) =>
    engine === "Memory" ? s.tab : engine === "Cluster" ? !s.offline : !lost
  const worker = !lost && machines.some((name) => s.placement[name] === "Browser")
  const sql = s.placement.Thread === "Cluster"
  const deadline = s.thread?.snapshot.timers[0]?.deadline
  const remaining =
    deadline === undefined
      ? undefined
      : Math.max(0, (deadline - DateTime.toEpochMillis(startAt)) / 1000 - s.elapsed)
  return { phase, open, confirmed, pending, body, lost, deadline, remaining, active, worker, sql }
}

function deliver(s: Bench): Bench {
  if (!s.job || s.job.delivered || !facts(s).active(s.placement.Thread)) return s
  return {
    ...s,
    index: s.job.body,
    job: { ...s.job, delivered: true },
    message: "The index saved “" + s.job.body + "” with " + s.job.key + ". The outbox can retire the duty.",
  }
}

function send(s: Bench): Bench {
  const { active, body, confirmed } = facts(s)
  if (!s.draft || !body || s.receipt || confirmed || !active(s.placement.Draft)) return s
  const sending = Result.getOrThrow(s.draft.send(Send.make({ request: requestKeys.Thread.original })))
  const request = Option.getOrThrow(sending.snapshot.at(Sending)).request
  if (!s.thread || !active(s.placement.Thread))
    return {
      ...s,
      draft: Result.getOrThrow(sending.send(Fail.make({}))),
      message: "Delivery failed. The draft still holds the original submission for retry.",
    }
  const event = new Post({ request, body })
  const sent = envelope(event)
  const thread = Result.getOrThrow(s.thread.send(event))
  const step = thread.trace.at(-1)!.step!
  const seq = thread.snapshot.seq
  const emit = step.plan.find((item) => item._tag === "Emit")!
  return {
    ...s,
    thread,
    draft: sending,
    receipt: { key: request, seq, digest: sent.digest },
    job: { key: "out-" + seq + "-" + step.plan.indexOf(emit), name: emit.address, body, delivered: false },
    message: "The post committed. Its reply is in flight and the search index still owes a write.",
  }
}

function recover(s: Bench): Bench {
  const next = { ...s, offline: false, owner: { ...s.owner, epoch: s.owner.epoch + 1 } }
  if (s.placement.Menu === "Cluster" && s.menu) next.menu = Result.getOrThrow(s.menu.crash())
  if (s.placement.Draft === "Cluster" && s.draft) next.draft = Result.getOrThrow(s.draft.crash())
  if (s.placement.Thread === "Cluster" && s.thread) {
    const resumed = Result.getOrThrow(s.thread.crash())
    next.thread = Result.getOrThrow(resumed.advanceTo(DateTime.add(startAt, { seconds: s.elapsed })))
  }
  return next
}

function afterClockChange(s: Bench, next: Bench): Bench {
  if (s.thread?.snapshot.timers.length && next.thread?.snapshot.configuration.includes("Escalated"))
    return {
      ...next,
      message:
        "Escalate fired: Thread moved to Escalated at #" +
        next.thread.snapshot.seq +
        ". Downtime counted toward the original deadline.",
    }
  return next
}

function advance(s: Bench): Bench {
  const { remaining } = facts(s)
  if (!remaining || !s.thread) return s
  const delta = Math.min(remaining, 10)
  const elapsed = s.elapsed + delta
  if (s.offline && s.placement.Thread === "Cluster")
    return {
      ...s,
      elapsed,
      message:
        delta === remaining
          ? "The original deadline passed while Runner 1 was down. Restart Runner 1 to see Escalate fire."
          : s.message,
    }
  return afterClockChange(s, { ...s, elapsed, thread: Result.getOrThrow(s.thread.advance(delta * 1000)) })
}

export function act(s: Bench, action: string): Bench {
  const { placement, job, receipt } = s
  const { confirmed, active, worker, sql } = facts(s)
  for (const name of machines) {
    for (const engine of engines) {
      if (action === name + engine)
        return placement[name] === engine
          ? s
          : {
              ...start({ ...placement, [name]: engine }, s.db),
              misplace: true,
              message: name + " now runs on " + engine + ". Try the same failure again.",
            }
    }
  }
  switch (action) {
    case "misplace":
      return { ...s, misplace: !s.misplace }
    case "SQLite":
    case "Postgres":
      if (!sql || action === s.db) return s
      return s.offline || s.owner.epoch > 1
        ? { ...start(placement, action), misplace: s.misplace }
        : { ...s, db: action }
    case "device":
      return { ...s, device: !s.device }
    case "menu": {
      if (!s.menu || !s.tab || !active(placement.Menu)) return s
      const next = Result.getOrThrow(s.menu.send(Toggle.make({})))
      return {
        ...s,
        menu: next,
        message:
          placement.Menu === "Memory"
            ? "Only Tab A changed."
            : placement.Menu === "Browser"
              ? "Both tabs share the same format menu."
              : "A network round trip and SQL commit #" + next.snapshot.seq + " just to toggle the menu.",
      }
    }
    case "send":
      return send(s)
    case "reply": {
      if (!receipt || !s.draft || confirmed || !active(placement.Draft)) return s
      return {
        ...s,
        draft: Result.getOrThrow(s.draft.send(Confirm.make({ seq: receipt.seq }))),
        message: "The queue received #" + receipt.seq + ". Indexing is a separate delivery.",
      }
    }
    case "deliver":
      return deliver(s)
    case "close":
    case "reload": {
      const tab = action === "reload"
      return {
        ...s,
        tab,
        menu: placement.Menu === "Memory" ? (tab ? menu() : undefined) : s.menu,
        draft: placement.Draft === "Memory" ? undefined : s.draft,
        ...(placement.Thread === "Memory" && {
          thread: undefined,
          receipt: undefined,
          job: undefined,
        }),
        message: tab
          ? "Tab A has a fresh scope. Its old in-memory state is gone."
          : worker
            ? "Tab A closed its scope. Tab B stays connected to the worker."
            : "Tab A closed its scope.",
      }
    }
    case "worker":
      if (!worker) return s
      return {
        ...s,
        generation: s.generation + 1,
        menu: placement.Menu === "Browser" && s.menu ? Result.getOrThrow(s.menu.crash()) : s.menu,
        draft: placement.Draft === "Browser" && s.draft ? Result.getOrThrow(s.draft.crash()) : s.draft,
        thread: placement.Thread === "Browser" && s.thread ? Result.getOrThrow(s.thread.crash()) : s.thread,
        message: "The next worker took the Web Lock and recovered from the same IndexedDB store.",
      }
    case "wipe":
      if (!worker) return s
      return {
        ...s,
        store: newStoreId,
        generation: s.generation + 1,
        menu: placement.Menu === "Browser" ? undefined : s.menu,
        draft: placement.Draft === "Browser" ? undefined : s.draft,
        ...(placement.Thread === "Browser" && {
          thread: undefined,
          receipt: undefined,
          job: undefined,
        }),
        message:
          placement.Thread === "Browser"
            ? "StoreLost: wiping site data erased the Thread itself. Device 2 now sees Thread: Empty" +
              (receipt ? " (unlike Cluster storage, where Device 2 still sees Ship v2)." : ".")
            : storeLost +
              ". The tabs saw a different storeId on reconnect. Their resident clients stopped.",
      }
    case "crash": {
      if (!sql || s.offline || (s.db === "Postgres" && s.owner.epoch > 1)) return s
      if (s.db === "SQLite")
        return {
          ...s,
          offline: true,
          message: "The runner is down. Advance time and restart it to check the original deadline.",
        }
      const next = recover(s)
      if (!s.job)
        return { ...next, message: "Runner 2 took the shard. There’s no SQL index write to recover." }
      return {
        ...deliver(next),
        delayed: s.owner,
        message: "Runner 2 took the shard. Runner 1 still has an older write for “Ship v1” in flight.",
      }
    }
    case "restart":
      if (!s.offline) return s
      return afterClockChange(s, {
        ...recover(s),
        message: "The runner read the SQL checkpoint. Downtime counted toward the original deadline.",
      })
    case "fenced":
    case "unfenced":
      if (!sql || s.db !== "Postgres" || s.fence === (action === "fenced")) return s
      return {
        ...s,
        fence: action === "fenced",
        late: undefined,
        index: job?.delivered ? job.body : s.index,
        message: "Try the delayed write again with this gate setting.",
      }
    case "wake":
      if (!job?.delivered || !s.delayed) return s
      if (s.fence && (s.delayed.epoch !== s.owner.epoch || s.delayed.startId !== s.owner.startId))
        return {
          ...s,
          late: "blocked",
          message: "StorageError · StaleProviderEpoch. The old grant (1) cannot write under epoch 2.",
        }
      return {
        ...s,
        late: "overwritten",
        index: "Ship v1",
        message: "The old write replaced “Ship v2”. These are two distinct writes, so their keys differ.",
      }
    case "advance":
      return advance(s)
    default:
      return s
  }
}
