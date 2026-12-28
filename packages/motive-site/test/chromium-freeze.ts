import { execFile } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { availableParallelism, loadavg } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { promisify } from "node:util"

import type { Protocol } from "devtools-protocol"
import type { Send } from "../../../scripts/chromium.ts"
type ProcessInfo = Protocol.SystemInfo.ProcessInfo
type Failure = { unanswered: string }
const run = promisify(execFile)
/** A page that answers nothing for this long is frozen. */
const patience = 5000

/** Give up on a question a frozen browser may never answer, and say so instead of failing. */
async function ask<T>(operation: () => Promise<T>, ms = 3000) {
  try {
    return await Promise.race([
      operation(),
      delay(ms, undefined, { ref: false }).then(() => {
        throw new Error("No answer within " + ms + " ms")
      }),
    ])
  } catch (error) {
    return { unanswered: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Watch a page while a command waits for it. When the page stops answering, record why: its call
 * stack, what its main thread did, the site's locks, and how much processor time each process got.
 */
export function freezeRecorder({
  send,
  call,
  paused,
  url,
  directory,
}: {
  send: Send
  call: Send
  paused: () => Promise<Protocol.Debugger.PausedEvent>
  url: string
  directory: string
}) {
  const freezes: unknown[] = []
  let recording: Promise<void> | undefined

  const metrics = async () => {
    const answer = await ask(() => send("Performance.getMetrics"))
    return "metrics" in answer
      ? Object.fromEntries(
          answer.metrics
            .filter(({ name }) =>
              ["ThreadTime", "ProcessTime", "TaskDuration", "ScriptDuration"].includes(name),
            )
            .map(({ name, value }) => [name, value]),
        )
      : answer
  }
  const processes = async () => {
    const answer = await ask(() => call("SystemInfo.getProcessInfo"))
    return "processInfo" in answer ? answer.processInfo : answer
  }

  async function stack() {
    const stopped = paused()
    const asked = await ask(() => send("Debugger.pause"))
    if (asked && "unanswered" in asked) return asked
    const event = await ask(() => stopped)
    if ("unanswered" in event) return { unanswered: "The page runs no script. " + event.unanswered }
    await ask(() => send("Debugger.resume"))
    return event.callFrames.map(({ functionName, url, location }) =>
      [functionName || "(anonymous)", url, location.lineNumber + 1, (location.columnNumber ?? 0) + 1].join(
        ":",
      ),
    )
  }

  /** Ask another page of the same site. It has a main thread of its own. */
  async function neighbour() {
    const target = await ask(() =>
      call("Target.createTarget", { url: url + "/manifest.json", background: true }),
    )
    if ("unanswered" in target) return target
    const { targetId } = target
    try {
      return await ask(async () => {
        const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true })
        const { result } = await call(
          "Runtime.evaluate",
          {
            expression: `Promise.all([navigator.locks.query(), indexedDB.databases()]).then(([locks, databases]) => ({ ...locks, databases }))`,
            awaitPromise: true,
            returnByValue: true,
          },
          sessionId,
        )
        return result.value
      }, 5000)
    } finally {
      await ask(() => call("Target.closeTarget", { targetId }))
    }
  }

  /** The native stack of each renderer, for a page that waits outside its scripts. */
  async function native(list: ProcessInfo[] | Failure) {
    if (process.platform !== "darwin" || !Array.isArray(list)) return undefined
    const renderers = list.filter(({ type }) => type === "renderer")
    return Promise.all(
      renderers.map(async ({ id }) => {
        const answer = await ask(
          () => run("/usr/bin/sample", [String(id), "1"], { maxBuffer: 1 << 26 }),
          15_000,
        )
        const text = "stdout" in answer ? answer.stdout : answer.unanswered
        const main = text.indexOf("CrRendererMain")
        return { id, sample: text.slice(Math.max(0, main - 80), main + 6000) }
      }),
    )
  }

  async function record(waiting: string, since: number) {
    const own = performance.now()
    await delay(100)
    const nodeLateMs = Math.round(performance.now() - own - 100)
    const [before, page] = await Promise.all([processes(), metrics()])
    const started = performance.now()
    const browser = await ask(() => call("Browser.getVersion"))
    const answerMs = Math.round(performance.now() - started)
    const script = await stack()
    const [locks, targets] = await Promise.all([neighbour(), ask(() => call("Target.getTargets"))])
    const [after, later] = await Promise.all([processes(), metrics()])
    const seconds = (performance.now() - started) / 1000
    const used = (list: ProcessInfo[], id: number) => list.find((item) => item.id === id)?.cpuTime
    const freeze = {
      at: new Date().toISOString(),
      waiting,
      silentMs: Math.round(performance.now() - since),
      script,
      /** Seconds. A main thread that computes adds to ThreadTime. One that waits, or never gets a turn, does not. */
      page: { before: page, after: later, seconds },
      browser: "unanswered" in browser ? browser : { answerMs },
      processes: Array.isArray(after)
        ? after.map(({ id, type, cpuTime }) => ({
            id,
            type,
            share: Array.isArray(before) ? (cpuTime - (used(before, id) ?? 0)) / seconds : undefined,
          }))
        : after,
      machine: { load: loadavg(), cores: availableParallelism(), nodeLateMs },
      locks,
      targets:
        "targetInfos" in targets ? targets.targetInfos.map(({ type, url }) => type + " " + url) : targets,
      native: Array.isArray(script) ? undefined : await native(after),
    }
    freezes.push(freeze)
    const file = join(directory, `freeze-${process.pid}-${freezes.length}.json`)
    await writeFile(file, JSON.stringify(freeze, null, 2) + "\n")
    console.error("The page stopped answering. Recorded in " + file)
    console.error(JSON.stringify({ ...freeze, native: undefined }, null, 2))
  }

  /** Run an operation that needs the page. A page that is only slow to finish still answers a ping. */
  async function watch<T>(waiting: string, operation: Promise<T>) {
    let asked: number | undefined
    const timer = setInterval(() => {
      if (recording) return
      if (asked === undefined) {
        const since = (asked = performance.now())
        send("Runtime.evaluate", { expression: "1" }).then(
          () => asked === since && (asked = undefined),
          () => asked === since && (asked = undefined),
        )
      } else if (performance.now() - asked >= patience) {
        recording = record(waiting, asked).finally(() => {
          recording = asked = undefined
        })
      }
    }, 1000)
    try {
      return await operation
    } finally {
      clearInterval(timer)
      await recording
    }
  }
  return { watch, freezes }
}
