import { Stack, Stage } from "alchemy"
import { Context, Effect, Option, type Redacted } from "effect"
import type { ExternalSecretVault } from "./vault.js"

type Deployment = Pick<Stack["Service"], "name" | "stage" | "resources">
export interface Owner {
  readonly motiveStack: string
  readonly motiveStage: string
  readonly motiveFqn: string
}

export interface Managed extends Owner {
  readonly credentials: Map<string, Redacted.Redacted<string>>
  readonly vault?: ExternalSecretVault
  readonly timeoutSeconds?: number
}

function address(stack: Deployment, type: string, fqn: string) {
  return JSON.stringify([stack.name, stack.stage, type, fqn])
}

// Keep declarations scoped to one compilation, including when a caller shares
// vendor Layers across stages, or reuses a logical name for its own resource.
export class Registrations extends Context.Service<Registrations, WeakMap<object, Map<string, Managed>>>()(
  "@radiantops/motive-alchemy/Registrations",
) {}

export const currentDeployment = Effect.gen(function* () {
  const stack = Option.getOrUndefined(yield* Effect.serviceOption(Stack))
  if (!stack) return undefined
  const stage = Option.getOrUndefined(yield* Effect.serviceOption(Stage)) ?? stack.stage
  return { name: stack.name, stage, resources: stack.resources }
})

export function registration(registry: Registrations["Service"], type: string, fqn: string) {
  return Effect.map(
    currentDeployment,
    (stack) => stack && registry.get(stack.resources)?.get(address(stack, type, fqn)),
  )
}

export function manage(
  resource: { readonly Type: string; readonly FQN: string },
  settings: Pick<Managed, "vault" | "timeoutSeconds"> = {},
) {
  return Effect.gen(function* () {
    const stack = yield* Stack
    const registry = Option.getOrUndefined(yield* Effect.serviceOption(Registrations))
    if (!registry) return yield* Effect.die(new Error("Use Motive.providers for managed resources"))
    const declarations = registry.get(stack.resources) ?? new Map<string, Managed>()
    registry.set(stack.resources, declarations)
    const owner: Managed = {
      motiveStack: stack.name,
      motiveStage: stack.stage,
      motiveFqn: resource.FQN,
      credentials: new Map(),
      ...settings,
    }
    declarations.set(address(stack, resource.Type, resource.FQN), owner)
    return owner
  })
}
