import * as CapabilityGraph from "alchemy/CapabilityGraph"
import type * as Output from "alchemy/Output"
import { type BaseRuntimeContext, OidcTokenError, unpackEnvValue } from "alchemy/RuntimeContext"
import { Context, Effect, Layer, Option } from "effect"

export const appType = "Motive.App"
type Run = typeof import("../node.js").run

/** A recipe is inert until the process entry has built the native platform. */
export class Recipe {
  constructor(readonly run: (run: Run) => Effect.Effect<never>) {}
}

export interface MotiveRuntime extends BaseRuntimeContext {
  readonly Type: typeof appType
  readonly alwaysServe: true
  readonly runMotive: (run: Run) => Effect.Effect<never>
}

export type Captured = ReadonlyMap<string, Output.Output<unknown, never>>
export class Captures extends Context.Service<Captures, () => Captured>()("Motive.Captures") {}

export class WorkloadIdentity extends Context.Service<
  WorkloadIdentity,
  NonNullable<BaseRuntimeContext["oidcToken"]>
>()("Motive.WorkloadIdentity") {}

export class RuntimeHost extends Context.Service<
  RuntimeHost,
  Pick<MotiveRuntime, "id" | "get" | "oidcToken">
>()("Motive.RuntimeHost") {}

export function createRuntimeContext(id: string): MotiveRuntime {
  const captures = new Map<string, Output.Output<unknown, never>>()
  let recipe: Recipe | undefined
  const get = <T>(key: string) =>
    Effect.sync(() => (globalThis.__ALCHEMY_RUNTIME__ ? unpackEnvValue<T>(process.env[key]) : undefined))
  const oidcToken: NonNullable<BaseRuntimeContext["oidcToken"]> = (audience) =>
    Effect.flatMap(
      Effect.serviceOption(WorkloadIdentity),
      Option.match({
        onSome: (issue) => issue(audience),
        onNone: () =>
          Effect.fail(new OidcTokenError({ message: "This Motive host does not issue OIDC tokens" })),
      }),
    )
  return {
    Type: appType,
    id,
    alwaysServe: true,
    // Platform copies env and exports to props, including during a plan.
    env: {},
    get,
    set: (key: string, value: Output.Output<unknown, never>) =>
      Effect.sync(() => {
        if (!globalThis.__ALCHEMY_RUNTIME__) captures.set(key, value)
        return key
      }),
    hostServices: Layer.succeed(RuntimeHost, { id, get, oidcToken }),
    planServices: Layer.succeed(Captures, () => {
      if (!recipe) throw new Error("Motive.App construction did not return its recipe")
      return new Map(captures)
    }),
    oidcToken,
    serve: (_, options) =>
      Effect.sync(() => {
        if (!(options?.shape instanceof Recipe) || recipe) throw new Error("Expected one Motive.App recipe")
        recipe = options.shape
      }),
    runMotive: (run) =>
      Effect.suspend(() => {
        if (!globalThis.__ALCHEMY_RUNTIME__ || !recipe)
          return Effect.die(new Error("Missing Motive.App runtime"))
        return recipe.run(run).pipe(CapabilityGraph.calling(appType, id))
      }),
  }
}
