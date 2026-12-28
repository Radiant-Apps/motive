import { once } from "node:events"
import { createServer } from "node:net"
import { vi, expect } from "vitest"

export async function availablePort() {
  const listener = createServer().listen(0, "127.0.0.1")
  await once(listener, "listening")
  const address = listener.address()
  listener.close()
  await once(listener, "close")
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener")
  return address.port
}

export async function checkStartup(port: number) {
  const origin = "http://127.0.0.1:" + String(port)
  const status = async (path: string) => {
    const response = await fetch(origin + path, { signal: AbortSignal.timeout(2000) })
    await response.body?.cancel()
    return response.status
  }
  await vi.waitFor(async () => expect(await status("/readyz")).toBe(200), {
    timeout: 45_000,
    interval: 100,
  })
  expect(await status("/healthz")).toBe(200)
  expect(await status("/unconfigured")).toBe(404)
  const socket = new WebSocket("ws://127.0.0.1:" + String(port) + "/desk/rpc")
  try {
    await once(socket, "open", { signal: AbortSignal.timeout(5000) })
  } finally {
    socket.close()
  }
}
