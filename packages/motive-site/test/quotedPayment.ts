import { readFileSync } from "node:fs"
import { join } from "node:path"

const chart = readFileSync(
  join(import.meta.dirname, "../src/demos/persistence-and-recovery/payment.ts"),
  "utf8",
)

/** The module that every excerpt on Persistence & Recovery imports: the chart its plate runs, and its handlers. */
export const paymentModule = `import { Effect } from "effect"
${chart}
export const paymentHandlers = {
  activities: { Charge: () => Effect.void },
  timers: { Deadline: () => "10 minutes" as const },
}
`

const hosts: Readonly<Record<string, string>> = {
  "provider-fence.ts": `import { Data } from "effect"
import type { SqlClient } from "effect/sql"
declare const providerSql: SqlClient.SqlClient
class ChargeError extends Data.TaggedError("ChargeError")<{}> {}
`,
  "payment-rpc.ts": `declare const checkSessionStillActive: (position: { readonly seq: number }) => Effect.Effect<void, AccessDenied>
declare const verifyCaller: (request: unknown, headers: Readonly<Record<string, string>>) => Effect.Effect<void, AccessDenied>
`,
  "payment-panel.ts": `import { paymentsRpc } from "./payment-rpc.js"
import { RpcClient } from "effect/rpc"
import { Effect } from "effect"
const connect = Effect.map(RpcClient.make(paymentsRpc.group), (rpc) => paymentsRpc.client(rpc, "pay-42"))
type PaymentViewHandle = Effect.Success<typeof connect>
`,
}

/** The excerpt with the parts of the host program that the page only names. */
export const quotedPayment = (filename: string, code: string) => (hosts[filename] ?? "") + code
