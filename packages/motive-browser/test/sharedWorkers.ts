import { Context, Effect, Exit, Scope } from "effect"
import type {
  LockManagerLike,
  PortLike,
  PortMessageEvent,
  SharedWorkerConnectEvent,
  SharedWorkerHostLike,
  SharedWorkerLike,
} from "../src/index.js"

type Listener = (event: PortMessageEvent) => void

/** Two ports. Closing one tells the other nothing, as in a browser. */
function channel() {
  function side() {
    const listeners = { message: new Set<Listener>(), messageerror: new Set<Listener>() }
    const queue: unknown[] = []
    let started = false
    let closed = false
    let other: { deliver: (data: unknown) => void } | undefined
    const port: PortLike = {
      postMessage(data) {
        const clone: unknown = structuredClone(data)
        if (!closed) queueMicrotask(() => other?.deliver(clone))
      },
      start() {
        started = true
        for (const data of queue.splice(0)) for (const f of listeners.message) f({ data })
      },
      close() {
        closed = true
      },
      addEventListener: (type, f) => {
        listeners[type].add(f)
      },
      removeEventListener: (type, f) => {
        listeners[type].delete(f)
      },
    }
    return {
      port,
      bind: (to: typeof other) => {
        other = to
      },
      deliver(data: unknown) {
        if (closed) return
        if (started) for (const f of listeners.message) f({ data })
        else queue.push(data)
      },
    }
  }
  const a = side()
  const b = side()
  a.bind(b)
  b.bind(a)
  return [a.port, b.port] as const
}

/** Web Locks for several pages and workers. Ending one releases its locks. */
export function makeLocks() {
  interface Entry {
    readonly owner: object
    readonly name: string
    readonly shared: boolean
    readonly grant: () => void
    granted: boolean
  }
  const entries = new Set<Entry>()
  const ended = new Set<object>()
  const kept = new Set<() => void>()
  let asked = 0
  function settle() {
    for (const entry of entries) {
      if (entry.granted) continue
      const ahead = [...entries].filter((e) => e.name === entry.name)
      if (ahead.slice(0, ahead.indexOf(entry)).some((e) => !e.shared || !entry.shared)) continue
      entry.granted = true
      entry.grant()
    }
  }
  return {
    /** How often somebody asked about the locks. */
    get asked() {
      return asked
    },
    /** Run `drop` once somebody asks, as Chromium drops a page that it keeps. */
    keep: (drop: () => void) => {
      kept.add(drop)
    },
    held: (name: string) => [...entries].some((e) => e.granted && e.name.startsWith(name)),
    owner() {
      const owner = {}
      const locks: LockManagerLike = {
        request: (name, options, callback) =>
          new Promise((resolve, reject) => {
            if (ended.has(owner)) return
            const entry: Entry = {
              owner,
              name,
              shared: options.mode === "shared",
              granted: false,
              grant() {
                const done = () => {
                  entries.delete(entry)
                  settle()
                }
                queueMicrotask(() => {
                  if (entries.has(entry)) callback({}).then(resolve, reject).finally(done)
                })
              },
            }
            options.signal?.addEventListener("abort", () => {
              if (entry.granted || !entries.delete(entry)) return
              reject(new Error("Aborted"))
              settle()
            })
            entries.add(entry)
            settle()
          }),
        async query() {
          asked++
          for (const drop of kept) drop()
          kept.clear()
        },
      }
      function end() {
        ended.add(owner)
        for (const entry of entries) if (entry.owner === owner) entries.delete(entry)
        settle()
      }
      return { locks, end }
    },
  }
}

interface Host {
  readonly worker: Required<SharedWorkerHostLike>
  readonly locks: LockManagerLike
}
/** One SharedWorker URL and name. The first connection starts `script`, later
 * ones join it, and the next one after `close` or `kill` starts it again. */
export function makeSharedWorker<E, R>(
  locks: ReturnType<typeof makeLocks>,
  script: (host: Host, start: number) => Effect.Effect<unknown, E, R>,
) {
  return Effect.gen(function* () {
    const context = yield* Effect.context<R | Scope.Scope>()
    const scope = Context.get(context, Scope.Scope)
    let starts = 0
    let live: { connect: (port: PortLike) => void; end: () => void } | undefined
    function launch() {
      const listeners = new Set<(event: SharedWorkerConnectEvent) => void>()
      const ports: PortLike[] = []
      const early: PortLike[] = []
      const { locks: held, end: release } = locks.owner()
      const own = Scope.makeUnsafe()
      const self = {
        connect(port: PortLike) {
          ports.push(port)
          // A browser holds connections until the script listens.
          if (listeners.size) for (const f of listeners) f({ ports: [port] })
          else early.push(port)
        },
        end() {
          if (live === self) live = undefined
          listeners.clear()
          for (const port of ports) port.close()
          release()
          Effect.runForkWith(context)(Scope.close(own, Exit.void))
        },
      }
      live = self
      const worker: Host["worker"] = {
        addEventListener: (_, f) => {
          listeners.add(f)
          if (early.length) f({ ports: early.splice(0) })
        },
        removeEventListener: (_, f) => {
          listeners.delete(f)
        },
        close: () => self.end(),
      }
      Effect.runForkWith(context)(
        Effect.andThen(
          Scope.addFinalizer(scope, Scope.close(own, Exit.void)),
          Effect.forkIn(Effect.exit(script({ worker, locks: held }, ++starts)), own),
        ),
      )
      return self
    }
    return {
      open: (): SharedWorkerLike => {
        const [tab, port] = channel()
        ;(live ?? launch()).connect(port)
        return { port: tab }
      },
      /** End the worker without letting it say anything, as a crash does. */
      kill: () => live?.end(),
      running: () => live !== undefined,
      starts: () => starts,
    }
  })
}
