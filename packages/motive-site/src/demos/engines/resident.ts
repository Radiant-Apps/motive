import { Statechart } from "@radiantops/motive"
import {
  BrowserInspect,
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
  runResident,
  type PortLike,
  type SharedWorkerConnectEvent,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"
import { Context, Data, Deferred, Effect, Exit, Fiber, Layer, Option, Result, Scope } from "effect"
import { DocumentChart } from "../../lessons/wave2e/charts/document.js"

class LabError extends Data.TaggedError("LabError")<{ message: string }> {}

type Tab = "A" | "B"
interface Identity {
  generation: string
  storeId: string
}
export interface Session {
  readonly prior: Identity | undefined
  readonly current: Identity
  readonly frames: readonly string[]
  readonly outcome: string
  readonly facts: readonly [string, string][]
  readonly published: boolean
  readonly uncertain: boolean
  readonly interrupted: boolean
  readonly lost: boolean
}

const target = { chartName: DocumentChart.name, instanceId: "guide" }

// Only the transport runs in-page. Both directions cross a real structured
// clone boundary. Never fabricate a reply or tell the client to retry.
function trace(port: MessagePort, post: (frame: unknown) => boolean): PortLike {
  return {
    start: () => port.start(),
    close: () => port.close(),
    addEventListener: (type, listener) => port.addEventListener(type, listener),
    removeEventListener: (type, listener) => port.removeEventListener(type, listener),
    postMessage(frame) {
      if (post(frame)) port.postMessage(frame)
    },
  }
}

function removeDatabase(database: string) {
  return Effect.tryPromise(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(database)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
        request.onblocked = () =>
          reject(new Error("Close the lab’s database connection before clearing it."))
      }),
  )
}

export const openResident = Effect.gen(function* () {
  if (
    !globalThis.isSecureContext ||
    !globalThis.indexedDB ||
    !globalThis.navigator?.locks ||
    !globalThis.MessageChannel ||
    !globalThis.crypto?.randomUUID
  )
    return yield* new LabError({
      message: "This lab needs a secure context, IndexedDB, Web Locks, Web Crypto and MessageChannel.",
    })
  const parent = yield* Effect.scope
  // A reset, second docs window, or storage-loss exercise must never wipe
  // another reader's store. Register cleanup before starting any generation.
  const database = "motive-docs-engines-" + crypto.randomUUID()
  yield* Effect.addFinalizer(() => Effect.ignore(removeDatabase(database)))
  const frames: string[] = []
  let current: Identity | undefined
  let prior: Identity | undefined
  let drop: "Send" | "Interrupt" | undefined
  let connect: ((event: SharedWorkerConnectEvent) => void) | undefined
  const host: SharedWorkerHostLike = {
    addEventListener: (_, listener) => {
      connect = listener
    },
    removeEventListener: () => {
      connect = undefined
    },
  }
  const launch = Effect.gen(function* () {
    const retire = yield* Deferred.make<void>()
    const registration = DocumentChart.toLayer({ emits: { IndexRequested: () => Effect.never } })
    const generation = BrowserStatechartEngine.layer(registration, { beforeReady: Effect.void }).pipe(
      Layer.provideMerge(IndexedDbStorage.layer({ database, namespace: "lab", durability: "strict" })),
      Layer.fresh,
    )
    const worker = yield* Effect.forkIn(
      runResident(generation, { worker: host, locks: navigator.locks, onRetire: Deferred.await(retire) }),
      parent,
      { startImmediately: true },
    )
    return { worker, retire }
  })
  let active = yield* launch
  function dial(tab: Tab) {
    if (!connect) throw new LabError({ message: "No resident generation" })
    const { port1, port2 } = new MessageChannel()
    const pending = new Map<string, string>()
    const record = (direction: string, detail: string) => {
      frames.push(tab + " " + direction + " " + detail)
      if (frames.length > 96) frames.shift()
    }
    const client = trace(port1, (raw) => {
      const m = raw as { kind: string; requestId: string; op?: { op: string } }
      if (m.op) pending.set(m.requestId, m.op.op)
      record("→", m.kind + (m.op ? " · " + m.op.op : ""))
      return true
    })
    const server = trace(port2, (raw) => {
      const m = raw as Identity & {
        kind: string
        status?: string
        requestId: string
        ok: boolean
        value?: { kind?: string }
      }
      if (m.kind === "Welcome") {
        if (current && current.generation !== m.generation) prior = current
        current = { generation: m.generation, storeId: m.storeId }
      }
      const op = pending.get(m.requestId)
      if (m.kind === "Response") pending.delete(m.requestId)
      const discard = tab === "A" && m.kind === "Response" && m.ok && drop !== undefined && op === drop
      const detail =
        m.kind === "Welcome"
          ? m.generation.slice(0, 8) + " / " + m.storeId.slice(0, 8)
          : (m.status ?? m.value?.kind ?? op)
      record("←", m.kind + (detail ? " · " + detail : "") + (discard ? " · dropped" : ""))
      // The committed response is the barrier. Retire through runResident so
      // both clients observe the lock release and the genuine Retiring frames.
      if (discard) {
        drop = undefined
        Deferred.doneUnsafe(active.retire, Effect.void)
      }
      return !discard
    })
    connect({ ports: [server] })
    return { port: client }
  }
  function mount(tab: Tab) {
    return Effect.gen(function* () {
      const scope = yield* Scope.fork(parent)
      const context = yield* Layer.buildWithScope(
        BrowserStatechartClient.layerResident({
          workerUrl: "/documents.worker.js",
          workerName: database,
          workerFactory: () => dial(tab),
        }),
        scope,
      )
      const bind = yield* Effect.provideContext(DocumentChart.client, context)
      return {
        client: bind(Statechart.id(target.instanceId)),
        inspect: Context.get(context, BrowserInspect),
        scope,
      }
    })
  }
  let a = yield* mount("A")
  const b = yield* mount("B")
  let published = false
  let interrupted = false
  let uncertain = false
  let lost = false
  const replace = Effect.fnUntraced(function* (clear: boolean) {
    if (clear) yield* Deferred.succeed(active.retire, undefined)
    yield* Fiber.join(active.worker)
    if (clear) yield* removeDatabase(database)
    active = yield* launch
  })
  // A posted unkeyed operation can fail before the worker finishes retiring.
  // Join the retirement independently of the tab's reply in both cases.
  function cut<A, E>(op: "Send" | "Interrupt", request: Effect.Effect<A, E>) {
    return Effect.gen(function* () {
      drop = op
      const inFlight = yield* Effect.forkChild(request)
      yield* Effect.raceFirst(
        Deferred.await(active.retire),
        Fiber.join(inFlight).pipe(Effect.andThen(Effect.die("Expected a dropped response"))),
      )
      yield* replace(false)
      return yield* Fiber.join(inFlight)
    })
  }
  return Effect.fnUntraced(function* (action: string) {
    let outcome: string
    switch (action) {
      case "connect": {
        const ack = yield* a.client.start()
        outcome = ack.outcome + " #" + ack.position.seq
        break
      }
      case "reload": {
        yield* Scope.close(a.scope, Exit.void)
        a = yield* mount("A")
        outcome = "Tab A reloaded · Tab B stayed connected"
        break
      }
      case "keyed": {
        const ack = yield* cut("Send", a.client.send.Publish({ request: "guide-1", edition: 1 }))
        if (ack.outcome !== "Handled") return yield* Effect.die(ack.outcome)
        published = true
        outcome = ack.outcome + " #" + ack.position.seq + " · CommandReceipt"
        break
      }
      case "interrupt": {
        const reply = yield* Effect.result(cut("Interrupt", a.client.interrupt))
        if (Result.isSuccess(reply)) return yield* Effect.die("Expected a lost interrupt reply")
        if (reply.failure._tag !== "GenerationOutcomeUnknown") return yield* reply.failure
        outcome =
          reply.failure._tag +
          " · " +
          reply.failure.operation +
          " · " +
          reply.failure.generation.slice(0, 8)
        uncertain = true
        interrupted = true
        break
      }
      case "clear": {
        yield* replace(true)
        const read = yield* Effect.result(a.client.snapshot)
        if (Result.isSuccess(read)) return yield* Effect.die("Expected the replacement store to be refused")
        if (read.failure._tag !== "GenerationProtocolFailure" || read.failure.reason !== "StoreLost")
          return yield* read.failure
        lost = true
        outcome = read.failure._tag + " · " + read.failure.reason
        break
      }
      default:
        outcome = "BrowserInspect · " + target.chartName + "/" + target.instanceId
        uncertain = false
    }
    const facts: Array<[string, string]> = []
    if (!uncertain && !lost) {
      for (const [name, tab] of [
        ["Tab A", a],
        ["Tab B", b],
      ] as const) {
        const snapshot = yield* tab.client.snapshot
        facts.push([
          name,
          (snapshot._tag === "Running" ? snapshot.configuration.at(-1) : snapshot._tag) +
            " #" +
            snapshot.seq,
        ])
      }
      const head = Option.getOrThrow(yield* b.inspect.headCheckpoint(target))
      const duties = yield* b.inspect.outboxPending(target)
      facts.push(
        ["headCheckpoint", head.status + " #" + head.seq],
        [
          "outboxPending",
          duties.map((d) => d.destination + " · " + d.status + " #" + d.seq).join(", ") || "Empty",
        ],
      )
    }
    if (!current) return yield* Effect.die("Missing Welcome")
    return {
      current,
      prior,
      outcome,
      facts,
      frames: frames.slice(),
      published,
      uncertain,
      interrupted,
      lost,
    }
  })
})
