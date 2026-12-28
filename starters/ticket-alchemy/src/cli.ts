import { NodeRuntime } from "@effect/platform-node"
import { watch } from "./client.ts"

const token = process.env.TICKET_TOKEN
if (!token) throw new Error("Set TICKET_TOKEN before connecting.")
NodeRuntime.runMain(
  watch(process.env.TICKET_RPC_URL ?? "ws://127.0.0.1:3000/rpc", token, process.argv[2] ?? "Sam"),
)
