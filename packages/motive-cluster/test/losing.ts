import { connect, createServer, type AddressInfo, type Socket } from "node:net"
import { Effect } from "effect"
import { pgConfig } from "../../motive-storage/test/backend.js"

/** Sit between a runner and PostgreSQL. Wait for a transaction with this text,
 * and drop the connection when it commits. Or wait for a statement that commits
 * by itself and answers with this text. */
export const losing = Effect.acquireRelease(
  Effect.promise(async () => {
    const wire = {
      port: 0,
      text: undefined as string | undefined,
      answer: undefined as string | undefined,
      /** "after": the server has committed and its answer is lost.
       * "during": the server hears of the COMMIT only after the connection is gone.
       * "before": the server never hears of it. */
      when: "after" as "after" | "during" | "before",
      /** How long nobody can connect afterwards. */
      outage: 0,
      /** Called when an answer is lost. The runner hears of it when this drops the connection. */
      lose: (drop: () => void) => drop(),
      cuts: 0,
      close: () => {},
    }
    const open = new Set<Socket>()
    const clients = new Set<Socket>()
    let away = false
    const server = createServer((client) => {
      if (away) return void client.destroy()
      const upstream = connect(pgConfig().port, pgConfig().host)
      let inside = false
      let found = false
      let lost = false
      let told = false
      const drop = () => {
        wire.cuts++
        wire.text = wire.answer = undefined
        client.resetAndDestroy()
        if (!wire.outage) return
        away = true
        clients.forEach((other) => other.destroy())
        setTimeout(() => (away = false), wire.outage)
      }
      client.on("data", (data) => {
        if (data.includes("BEGIN")) [inside, found] = [true, false]
        if (inside && wire.text !== undefined && data.includes(wire.text)) found = true
        if (data.includes("COMMIT")) {
          inside = false
          if (found && wire.text !== undefined) {
            lost = true
            if (wire.when === "after") return void upstream.write(data)
            drop()
            if (wire.when === "before") return void upstream.resetAndDestroy()
            return void setTimeout(() => upstream.end(data), 700)
          }
        }
        upstream.write(data)
      })
      upstream.on("data", (data) => {
        lost ||= !inside && wire.answer !== undefined && data.includes(wire.answer)
        if (!lost) client.write(data)
        else if (!client.destroyed && !told) {
          told = true
          wire.lose(drop)
        }
      })
      client
        .on("error", () => {})
        .on("close", () => {
          if (!lost) upstream.destroy()
        })
      upstream.on("error", () => client.destroy()).on("close", () => client.destroy())
      clients.add(client)
      open.add(client).add(upstream)
    })
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    wire.port = (server.address() as AddressInfo).port
    wire.close = () => {
      server.close()
      open.forEach((socket) => socket.destroy())
    }
    return wire
  }),
  (wire) => Effect.sync(wire.close),
)
