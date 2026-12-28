import * as Provider from "alchemy/Provider"
import { Resource, type ResourceLike } from "alchemy/Resource"
import * as Alchemy from "alchemy"
import type { State } from "alchemy/State"
import { ArtifactStore, createArtifactStore } from "alchemy/Artifacts"
import { CredentialsStoreLive } from "alchemy/Auth/Credentials"
import { ProfileStoreLive } from "alchemy/Auth/Profile"
import { layerNonInteractive } from "alchemy/Interaction"
import * as Stack from "alchemy/Stack"
import { PlatformServices } from "alchemy/Util/PlatformServices"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import { type Config, ConfigProvider, Effect, Layer, Logger, References } from "effect"

export type Providers<R> = Layer.Layer<R, never, Alchemy.StackServices>
export type Program<A, R, E = Config.ConfigError> = Effect.Effect<A, E, Alchemy.StackServices | NoInfer<R>>

export function stackFixture(
  directory: string,
  messages: unknown[],
  values: Record<string, string>,
  name = "Motive",
) {
  const config = ConfigProvider.fromUnknown(values)
  const loggers = new Set([Logger.make(({ message }) => messages.push(message))])
  const system = Layer.mergeAll(
    layerNonInteractive(),
    FetchHttpClient.layer,
    ProfileStoreLive,
    CredentialsStoreLive,
    Layer.succeed(Alchemy.Stage, "test"),
    Layer.succeed(Alchemy.AlchemyContext, { dev: false, adopt: false, dotAlchemy: directory }),
  ).pipe(Layer.provideMerge(PlatformServices))
  return function withStack<A, R, E, B, F>(
    providers: Providers<R>,
    program: Program<A, R, E>,
    run: (stack: Stack.StackSpec<A>) => Effect.Effect<B, F, State | Alchemy.Stack | Alchemy.Stage>,
    state: Layer.Layer<State, never, Alchemy.StackServices> = Alchemy.inMemoryState(),
  ) {
    return Stack.make({ name, providers: Layer.merge(providers, state), state })(program).pipe(
      Effect.flatMap((stack) =>
        run(stack).pipe(Effect.provideService(Alchemy.Stack, stack), Effect.provideContext(stack.services)),
      ),
      Effect.provideService(ArtifactStore, createArtifactStore()),
      Effect.provide(system),
      Effect.provideService(ConfigProvider.ConfigProvider, config),
      Effect.provideService(Logger.CurrentLoggers, loggers),
      Effect.provideService(References.MinimumLogLevel, "Debug"),
      Effect.scoped,
      Effect.runPromise,
    )
  }
}

export function coldPlan<A>(compiled: Alchemy.StackSpec<A>) {
  return Effect.gen(function* () {
    // Shadow only cloud reads. The real plan consumes the vendor's provider
    // for the active mode, including its diff, stables and replacement rules.
    const layers = yield* Effect.forEach(
      new Set(Object.values(compiled.resources).map((res) => res.Type)),
      (type) =>
        Effect.gen(function* () {
          const provider = yield* Provider.findProviderByType(type)
          return Provider.effect(
            Resource<ResourceLike>(type),
            Effect.succeed({
              ...provider,
              ...(provider.read && { read: () => Effect.undefined }),
            }),
          )
        }),
    )
    return yield* Alchemy.Plan.make(compiled).pipe(Effect.provide(Layer.mergeAll(Layer.empty, ...layers)))
  })
}
