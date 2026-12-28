import { Schema } from "effect"
import { assetFile } from "../client/assetFile.js"
import { dryPress, type PressLink } from "./plant.js"
import { paperOf, pressRuntime, PressResponse, type Journal, type PressRequest } from "./pressWorker.js"

/** A Stamp duty that IndexedDB holds and no live worker owns. */
const Duty = Schema.Struct({
  impression: Schema.Int,
  delivery: Schema.Int,
  seq: Schema.Int,
})
type Duty = typeof Duty.Type
/** The page remembers which database holds its press. Everything else is read back from IndexedDB. */
const Saved = Schema.Struct({
  database: Schema.NonEmptyString,
  instanceId: Schema.NonEmptyString,
  generation: Schema.Int,
  /** What was in flight when the power went, until it comes back. No worker is up to read it. */
  cut: Schema.NullOr(Duty),
})
type Saved = typeof Saved.Type
export const pressKey = "motive-site:press-2"

/** What the press's own database last said, in the words of the readout. */
export interface PressReport {
  readonly seq: number
  readonly state: Journal["state"]
  /** The impression in flight, or the last one finished. */
  readonly impression: number
  readonly delivery: number | null
  readonly effects: number
}
export interface PressSession extends PressLink {
  readonly report: () => PressReport | undefined
  /** Which worker this is, counted from the first over this database. */
  readonly generation: () => number
  readonly status: () => "starting" | "running" | "cut" | "failed"
  /**
   * Terminate the worker for real, over a duty it has committed and not performed. A press caught
   * between two impressions commits the next one first, so there is always one in flight.
   */
  readonly kill: () => void
  /** Boot the next worker over the same database. */
  readonly restore: () => void
  /** Settles once the worker has stopped and an unsaved press has asked for its databases to be deleted. */
  readonly dispose: () => Promise<void>
}
interface Port {
  readonly postMessage: (message: PressRequest) => void
  readonly terminate: () => void | Promise<void>
}
function spawn(receive: (message: unknown) => void): Port {
  if (typeof Worker === "undefined") return pressRuntime(indexedDB, receive)
  const worker = new Worker(assetFile("press-worker.js"), { type: "module", name: "motive-press" })
  worker.onmessage = (event: MessageEvent<unknown>) => receive(event.data)
  worker.onerror = (event) =>
    receive({ _tag: "Failure", message: event.message || "The press worker failed." })
  return worker
}
function load(): Saved | undefined {
  try {
    return Schema.decodeUnknownSync(Schema.fromJsonString(Saved))(localStorage.getItem(pressKey))
  } catch {
    return undefined
  }
}
const isResponse = Schema.is(PressResponse)

/**
 * Take the lock on the saved press, and return what lets it go. A page that reloads waits here for
 * the old one to let go. A slow page can wait long for a free lock, so give up only once somebody
 * else is seen to hold it. The request ends with the page: one still open when a page is put away
 * would be granted to a page that can never release it.
 */
function claim(signal: AbortSignal): Promise<(() => void) | undefined> {
  const request = new AbortController()
  const giveUp = () => request.abort()
  if (signal.aborted) giveUp()
  signal.addEventListener("abort", giveUp)
  return new Promise((resolve) => {
    let waiting = true
    let watch: ReturnType<typeof setInterval> | undefined
    function settle(release?: () => void) {
      waiting = false
      clearInterval(watch)
      signal.removeEventListener("abort", giveUp)
      resolve(release)
    }
    navigator.locks
      .request(pressKey, { signal: request.signal }, () => new Promise<void>((release) => settle(release)))
      .catch(() => settle())
    // Start this last, so that a request that throws leaves nothing running.
    watch = setInterval(() => {
      void navigator.locks.query().then(({ held }) => {
        if (waiting && held?.some(({ name }) => name === pressKey)) giveUp()
      }, giveUp)
    }, 250)
  })
}

/** Drive one press worker, and the next one after it dies. `changed` runs after every message. */
export async function openPress(changed: () => void, signal: AbortSignal): Promise<PressSession> {
  // One tab owns the saved press. Another tab gets a press of its own, which it does not save,
  // and so does every tab of a browser that cannot say which of them is the first.
  const release = "locks" in navigator ? await claim(signal) : undefined
  const owner = release !== undefined
  let saved: Saved = (owner && load()) || {
    database: "motive-press-" + crypto.randomUUID(),
    instanceId: crypto.randomUUID(),
    generation: 0,
    cut: null,
  }
  let port: Port | undefined
  let latest: Journal | undefined
  /** The duty the last cut left behind. It stands in for a journal until the next worker reads one. */
  let left = saved.cut
  // A tab that closed in the dark comes back to the dark.
  let power = left === null
  let cutting = false
  /** The last impression this worker was asked for, and the last its head has struck. */
  let asked = 0
  let landed = 0
  /** A worker that cannot run leaves the machine turning, with nothing recorded. */
  let dry: PressLink | undefined

  function save(next: Partial<Saved>) {
    saved = { ...saved, ...next }
    if (!owner) return
    try {
      localStorage.setItem(pressKey, JSON.stringify(saved))
    } catch {
      // The press still runs. It only forgets which database was its own.
    }
  }
  function boot() {
    save({ generation: saved.generation + 1, cut: null })
    const { database, generation, instanceId } = saved
    asked = landed = 0
    port = spawn((message) => {
      if (generation !== saved.generation || !port) return
      const reply = isResponse(message)
        ? message
        : ({ _tag: "Failure", message: "Invalid press response." } as const)
      if (reply._tag === "Failure") {
        console.error(reply.message)
        dry = dryPress(frame(), Math.max(landed, stamped()))
        cutting = false
      } else {
        latest = reply.journal
        left = null
        finishCut()
      }
      changed()
    })
    port.postMessage({ _tag: "Boot", database, generation, instanceId })
  }
  function stop() {
    const old = port
    port = undefined
    return old?.terminate()
  }
  /** The committed Stamp whose activity a worker has begun, if there is one. */
  function duty(): Duty | null {
    if (!latest) return left
    const { delivery, impression, seq } = latest
    return impression === null || delivery === null ? null : { impression, delivery, seq }
  }
  const stamped = () => latest?.stamped ?? (left ? left.impression - 1 : 0)
  const frame = () => latest?.impression ?? left?.impression ?? stamped()
  const ready = () =>
    latest?.state === "Ready" && latest.generation === saved.generation && asked <= stamped()
  function ask() {
    asked = stamped() + 1
    port?.postMessage({ _tag: "Impress", impression: asked })
  }
  /** Wait out a head that has already landed, then stop the worker over the duty that follows it. */
  function finishCut() {
    if (!cutting) return
    const held = duty()
    if (held && landed < held.impression) {
      cutting = false
      power = false
      void stop()
      save({ cut: held })
    } else if (ready()) ask()
  }
  if (power && !signal.aborted)
    try {
      boot()
    } catch (error) {
      // The caller gets no session, so nobody else can let go of the lock.
      try {
        await stop()
      } finally {
        release?.()
      }
      throw error
    }

  return {
    generation: () => saved.generation,
    status: () => (dry ? "failed" : !power ? "cut" : latest ? "running" : "starting"),
    report() {
      if (dry) return undefined
      if (!latest) return left ? { ...left, state: "Stamping", effects: 0 } : undefined
      const impression = latest.impression ?? latest.stamped
      const strikes = latest.strikes.filter((strike) => strike.impression === impression)
      return {
        seq: latest.seq,
        state: latest.state,
        impression,
        delivery: latest.delivery ?? strikes.at(-1)?.delivery ?? null,
        effects: strikes.length,
      }
    },
    view() {
      if (dry) return dry.view()
      const live = power && !cutting && latest?.generation === saved.generation
      return {
        closed: power && !cutting,
        power,
        phase: live && duty() ? "strike" : live && ready() ? "ready" : "wait",
        frame: frame(),
        stamped: stamped(),
      }
    },
    trip() {
      if (dry) dry.trip()
      else if (power && !cutting && ready()) ask()
    },
    contact() {
      if (dry) return dry.contact()
      const held = duty()
      if (!held || !port) return
      landed = held.impression
      port.postMessage({ _tag: "Contact", impression: landed })
    },
    kill() {
      if (!power || cutting || dry) return
      cutting = true
      finishCut()
      changed()
    },
    restore() {
      if (power) return
      power = true
      boot()
      changed()
    },
    dispose() {
      const stopped = Promise.resolve(stop()).then(() => {
        if (owner) return
        // A press no visit can come back to leaves nothing behind.
        try {
          for (const name of [saved.database, paperOf(saved.database)]) indexedDB.deleteDatabase(name)
        } catch {
          // A browser that refuses IndexedDB has saved nothing either.
        }
      })
      release?.()
      return stopped
    },
  }
}
