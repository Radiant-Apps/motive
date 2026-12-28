/** One registration and a separately cancellable reply slot per ELK command. */
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { type ElkCommand, ElkNode, type ElkWorkerPort } from "./elk-types.js"

type Resume = (reply: Effect.Effect<unknown, string>) => void

export interface ElkClient {
  readonly crashed: boolean
  readonly layout: (graph: ElkNode) => Effect.Effect<ElkNode, string>
  readonly terminate: () => void
}

// GWT can nest the useful exception under the Java cause. Keep just readable
// messages, including when a backing object points back to its own exception.
export const failureReason = (error: unknown): string => {
  const messages: Array<string> = []
  const seen = new Set<unknown>()
  let current = error
  while (!seen.has(current)) {
    seen.add(current)
    if (typeof current === "string") messages.push(current)
    else if (Predicate.hasProperty(current, "message") && typeof current.message === "string") {
      messages.push(current.message)
    }
    if (!Predicate.hasProperty(current, "__java$exception")) break
    const exception = current.__java$exception
    if (
      !Predicate.hasProperty(exception, "cause") ||
      !Predicate.hasProperty(exception.cause, "backingJsObject")
    )
      break
    current = exception.cause.backingJsObject
  }
  return messages.join(": ") || "The ELK layout worker failed"
}

const decodeGraph = Schema.decodeUnknownEffect(ElkNode)

export const makeClient = (worker: ElkWorkerPort): ElkClient => {
  try {
    return bindWorker(worker)
  } catch (error) {
    // The scope cannot release a client that failed to initialize.
    worker.terminate()
    throw error
  }
}

const bindWorker = (worker: ElkWorkerPort): ElkClient => {
  const registered = Deferred.makeUnsafe<void, string>()
  const pending = new Map<number, Resume>()
  let nextId = 0
  let failure: string | undefined
  let port: ElkWorkerPort | undefined = worker
  let crashed = false

  const stop = (reason: string) => {
    failure = reason
    for (const resume of pending.values()) resume(Effect.fail(reason))
    pending.clear()
  }

  const close = (reason: string, cause: "crash" | "dispose") => {
    const active = port
    if (!active) return
    port = undefined
    crashed = cause === "crash"
    stop(reason)
    try {
      active.onmessage = null
      active.onerror = null
      active.onmessageerror = null
    } finally {
      active.terminate()
    }
  }

  worker.onerror = (event) => close(event.message || failureReason(event.error), "crash")
  worker.onmessageerror = () => close("Could not deserialize a message from the ELK layout worker", "crash")
  worker.onmessage = ({ data }) => {
    if (
      !Predicate.hasProperty(data, "id") ||
      typeof data.id !== "number" ||
      !Number.isSafeInteger(data.id) ||
      data.id < 0
    ) {
      close("Invalid ELK layout worker reply", "dispose")
      return
    }
    const resume = pending.get(data.id)
    // The caller may have been interrupted or timed out.
    if (resume === undefined) return
    pending.delete(data.id)
    if (Predicate.hasProperty(data, "error") && data.error != null) {
      resume(Effect.fail(failureReason(data.error)))
    } else {
      // The real worker acknowledges register with just { id }.
      resume(Effect.succeed(Predicate.hasProperty(data, "data") ? data.data : undefined))
    }
  }

  const send = (command: ElkCommand, resume: Resume) => {
    if (!port) return resume(Effect.fail(failure ?? "The ELK layout worker has stopped"))
    pending.set(command.id, resume)
    try {
      port.postMessage(command)
    } catch (error) {
      if (pending.delete(command.id)) resume(Effect.fail(failureReason(error)))
    }
  }

  send({ id: nextId++, cmd: "register", algorithms: ["layered"] }, (reply) => {
    Deferred.doneUnsafe(registered, Effect.asVoid(reply))
  })

  return {
    get crashed() {
      return crashed
    },
    layout: (graph) =>
      Deferred.await(registered).pipe(
        Effect.andThen(
          Effect.callback<unknown, string>((resume) => {
            if (failure !== undefined) return resume(Effect.fail(failure))
            const id = nextId++
            send(
              {
                id,
                cmd: "layout",
                graph,
                layoutOptions: {},
                options: { logging: false, measureExecutionTime: false },
              },
              resume,
            )
            return Effect.sync(() => {
              pending.delete(id)
            })
          }),
        ),
        Effect.flatMap((value) => decodeGraph(value).pipe(Effect.mapError(String))),
      ),
    terminate: () => close("The ELK layout provider has been disposed", "dispose"),
  }
}
