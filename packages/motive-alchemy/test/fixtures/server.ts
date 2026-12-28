import { existsSync, writeFileSync } from "node:fs"
import * as App from "@radiantops/motive-alchemy"
import * as Motive from "@radiantops/motive-alchemy/platform"
import { State, Statechart } from "@radiantops/motive"
import { Config, Effect, Layer, Redacted } from "effect"

// Reading at module evaluation proves loadSecrets ran before the user import.
if (globalThis.__ALCHEMY_RUNTIME__ && !process.env.API_TOKEN?.includes("motive-token-"))
  throw new Error("Missing application token")

class Live extends State.Atomic<Live>()("Live") {}
const chart = Statechart.make(Live)
export class Desk extends Motive.App<Desk>()("Desk", []) {}
export const app = App.make({
  name: "startup",
  storagePrefix: "desk_store",
  clusterPrefix: "desk_bus",
  rpcPath: "/desk/rpc",
  registrations: chart.toLayer(),
  rpc: [],
  beforeServe: Effect.gen(function* () {
    if (!process.env.MOTIVE_RUNNER_HOST) return
    // Reaching this barrier also means the recovery pass finished.
    writeFileSync("/tmp/motive-recovered", "DATABASE_URL " + (process.env.DATABASE_URL ? "set" : "unset"))
    while (!existsSync("/tmp/motive-serve")) yield* Effect.sleep("25 millis")
  }),
})

export const build = Effect.gen(function* () {
  const token = yield* Config.Redacted("API_TOKEN")
  if (globalThis.__ALCHEMY_RUNTIME__ && !Redacted.value(token).startsWith("motive-token-"))
    return yield* Effect.die(new Error("Expected the original application token"))
  return Layer.empty
})

export default Desk.make({ main: import.meta.url, app }, build)
