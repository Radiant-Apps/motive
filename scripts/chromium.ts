import { access, constants, readdir, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping.js"

async function executable(file: string) {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

export async function findChrome() {
  const override = process.env.MOTIVE_CHROME_BIN
  if (override) {
    if (await executable(override)) return override
    throw new Error(
      "Set MOTIVE_CHROME_BIN to an executable Chrome or Chromium file. Cannot run " + override,
    )
  }
  const mac = process.platform === "darwin"
  const cache = join(
    mac ? join(homedir(), "Library", "Caches") : process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "ms-playwright",
  )
  const paths = mac
    ? [
        `chrome-mac-${process.arch}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
      ]
    : ["chrome-linux64/chrome", "chrome-linux/chrome"]
  const builds = await readdir(cache).catch((error) => {
    if (error.code === "ENOENT") return []
    throw error
  })
  for (const build of builds
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))) {
    for (const path of paths) {
      const file = join(cache, build, path)
      if (await executable(file)) return file
    }
  }
  throw new Error(
    `No executable Chromium in ${cache}. Install Playwright Chromium or set MOTIVE_CHROME_BIN to a Chrome executable.`,
  )
}

type Commands = ProtocolMapping.Commands
type Events = ProtocolMapping.Events
export type Send = <M extends keyof Commands>(
  method: M,
  params?: Commands[M]["paramsType"][0],
  sessionId?: string,
) => Promise<Commands[M]["returnType"]>
export type Event = {
  [M in keyof Events]: { method: M; params: Events[M][0]; sessionId: string }
}[keyof Events]
interface Reply {
  id: number
  error?: { message: string }
  result: unknown
}

/** Match replies to the method that issued them. Notifications have no request id. */
export function channel(
  ws: WebSocket,
  bounded: <T>(name: string, operation: Promise<T>) => Promise<T>,
  stderr: () => string,
  notify: (event: Event) => void,
) {
  const pending = new Map<number, PromiseWithResolvers<unknown>>()
  let serial = 0
  ws.addEventListener("message", ({ data }) => {
    const message: Reply | Event = JSON.parse(data)
    if (!("id" in message)) return notify(message)
    const request = pending.get(message.id)
    if (message.error) request?.reject(new Error(message.error.message))
    else request?.resolve(message.result)
  })
  ws.addEventListener("close", () => {
    for (const request of pending.values()) request.reject(new Error("Chromium disconnected: " + stderr()))
  })
  async function call<M extends keyof Commands>(
    method: M,
    params?: Commands[M]["paramsType"][0],
    sessionId?: string,
  ) {
    const id = ++serial
    const request = Promise.withResolvers<unknown>()
    pending.set(id, request)
    try {
      ws.send(JSON.stringify({ id, method, params: params ?? {}, sessionId }))
      const expression = params && "expression" in params ? params.expression : ""
      return (await bounded(method + " " + expression, request.promise)) as Commands[M]["returnType"]
    } finally {
      pending.delete(id)
    }
  }
  return { call, close: () => ws.send(JSON.stringify({ id: ++serial, method: "Browser.close" })) }
}
