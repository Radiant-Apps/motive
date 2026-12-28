import { createServer, ServerResponse } from "node:http"
import { Socket as TcpSocket } from "node:net"
import type { Duplex } from "node:stream"
import { NodeHttpServer } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { FetchHttpClient, HttpClient, HttpRouter } from "effect/http"
import { type Rpc, RpcClient, type RpcGroup, RpcSerialization, RpcServer, RpcTest } from "effect/rpc"
import { Socket } from "effect/socket"
import { StatechartEngine } from "@radiantops/motive"
import { StatechartStorage } from "@radiantops/motive-storage"
import { layerSingle } from "@radiantops/motive-cluster"

export const protocols = ["memory", "websocket", "http"] as const
export type Protocol = (typeof protocols)[number]
export function connect<R extends Rpc.Any>(protocol: Protocol, group: RpcGroup.RpcGroup<R>) {
  return Effect.gen(function* () {
    let upgrades = 0
    // A gateway that answers every new request itself, with this status and page.
    let gateway: number | undefined
    let page = ""
    const refuse = (status?: number, body = "Not now\n") => {
      gateway = status
      page = body
    }
    const sockets = new Set<Duplex>()
    // Cut every open connection without a goodbye, as a lost network does.
    const cut = () => {
      for (const socket of sockets) socket.destroy()
      sockets.clear()
    }
    if (protocol === "memory") {
      const rpc = yield* RpcTest.makeClient(group)
      return { rpc, path: "", upgrades: () => upgrades, sockets, cut, refuse }
    }
    const web = createServer()
    web.on("connection", (socket) => {
      sockets.add(socket)
      socket.on("close", () => sockets.delete(socket))
    })
    web.on("upgrade", () => {
      upgrades++
    })
    const emit = web.emit.bind(web)
    Object.assign(web, {
      emit: (event: string, ...args: unknown[]) => {
        const [, reply] = args
        if (gateway === undefined || (event !== "request" && event !== "upgrade"))
          return Reflect.apply(emit, undefined, [event, ...args])
        if (reply instanceof ServerResponse) reply.writeHead(gateway).end(page)
        else if (reply instanceof TcpSocket)
          reply.end(`HTTP/1.1 ${gateway} Refused\r\nconnection: close\r\n\r\n`)
        return true
      },
    })
    const server = NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })
    const codec = protocol === "websocket" ? RpcSerialization.layerJson : RpcSerialization.layerNdjson
    const routes = RpcServer.layerHttp({ group, path: "/rpc", protocol }).pipe(Layer.provide(codec))
    yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(Layer.provide(server)),
    )
    const address = web.address()
    if (!address || typeof address === "string") throw new Error("Missing TCP address")
    const path = "127.0.0.1:" + address.port + "/rpc"
    const transport =
      protocol === "websocket"
        ? RpcClient.layerProtocolSocket().pipe(
            Layer.provide(Socket.layerWebSocket("ws://" + path)),
            Layer.provide(Socket.layerWebSocketConstructorGlobal),
          )
        : RpcClient.layerProtocolHttp({ url: "http://" + path }).pipe(
            Layer.updateService(HttpClient.HttpClient, HttpClient.filterStatusOk),
            Layer.provide(FetchHttpClient.layer),
          )
    const context = yield* Layer.build(transport.pipe(Layer.provide(codec)))
    const rpc = yield* RpcClient.make(group).pipe(Effect.provideContext(context))
    return { rpc, path, upgrades: () => upgrades, sockets, cut, refuse }
  })
}

export const backends = ["memory", "sqlite"] as const
export const sqlite = (expired = false) =>
  layerSingle().pipe(Layer.provideMerge(StatechartStorage.layerMemory(expired ? { receiptTtlMs: 0 } : {})))
export function engine(backend: (typeof backends)[number], expired = false) {
  return backend === "memory"
    ? StatechartEngine.layerMemoryWith(expired ? { receiptLifetimeMillis: 0 } : {})
    : sqlite(expired)
}
