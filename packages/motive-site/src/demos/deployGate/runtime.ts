import { Statechart, type SendResult, type StartAck } from "@radiantops/motive"
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { DeployGateChart, live } from "../../lessons/wave2f/charts/deployGate.js"

const changes = {
  "billing:canary": { mode: "canary", reason: "10% traffic" },
  "billing:frozen": { mode: "frozen", reason: "Incident #412" },
  "billing:open": { mode: "open", reason: "All clear" },
  "search:canary": { mode: "canary", reason: "25% traffic" },
  "search:open": { mode: "open", reason: "All clear" },
} as const

export const Command = Schema.Literals([
  "billing:start",
  "billing:pin",
  "billing:canary",
  "billing:frozen",
  "billing:open",
  "search:start",
  "search:canary",
  "search:open",
  "reset",
])
export type Command = typeof Command.Type

const start = Effect.gen(function* () {
  const makeGate = yield* DeployGateChart.client
  const billing = makeGate(Statechart.id("billing"))
  const search = makeGate(Statechart.id("search"))
  const billingAck = yield* billing.start()
  const searchAck = yield* search.start()
  const savedBilling = yield* billing.snapshot
  const searchCurrent = yield* search.snapshot
  return { billing, search, billingAck, searchAck, savedBilling, searchCurrent }
})

type Ack = StartAck | SendResult
type Receipt = { readonly call: string; readonly result: Ack }
export interface GateLab extends Omit<Effect.Success<typeof start>, "billingAck" | "searchAck"> {
  readonly scope: Scope.Closeable
  readonly billingCurrent: GateLab["savedBilling"]
  readonly billingAck: Ack
  readonly searchAck: Ack
  readonly log: readonly Receipt[]
}

export function createGateLab(): GateLab {
  const scope = Scope.makeUnsafe()
  try {
    const context = Effect.runSync(Layer.buildWithScope(live, scope))
    const gates = Effect.runSync(Effect.provide(start, context))
    return {
      ...gates,
      scope,
      billingCurrent: gates.savedBilling,
      log: [
        { call: "search.start()", result: gates.searchAck },
        { call: "billing.start()", result: gates.billingAck },
      ],
    }
  } catch (error) {
    Effect.runSync(Scope.close(scope, Exit.void))
    throw error
  }
}

export function disposeGateLab(lab: GateLab) {
  Effect.runSync(Scope.close(lab.scope, Exit.void))
}

export function dispatchGateLab(lab: GateLab, command: Command): GateLab {
  if (command === "reset") {
    disposeGateLab(lab)
    return createGateLab()
  }
  if (command === "billing:pin") return { ...lab, savedBilling: lab.billingCurrent }

  const billing = command.startsWith("billing:")
  const client = billing ? lab.billing : lab.search
  const change = command === "billing:start" || command === "search:start" ? undefined : changes[command]
  const result = change ? Effect.runSync(client.send.SetMode(change)) : Effect.runSync(client.start())
  const call = change
    ? `${client.id}.send.SetMode({ mode: "${change.mode}", reason: "${change.reason}" })`
    : `${client.id}.start()`
  const current = Effect.runSync(client.snapshot)
  const log = [{ call, result }, ...lab.log.slice(0, 4)]
  return billing
    ? { ...lab, billingCurrent: current, billingAck: result, log }
    : { ...lab, searchCurrent: current, searchAck: result, log }
}
