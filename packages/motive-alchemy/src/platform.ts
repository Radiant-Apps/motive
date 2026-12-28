import type { View } from "@radiantops/motive"
import * as CapabilityGraph from "alchemy/CapabilityGraph"
import type { Input } from "alchemy/Input"
import { map as OutputMap, type Output } from "alchemy/Output"
import { Platform, type PlatformServices } from "alchemy/Platform"
import * as Provider from "alchemy/Provider"
import type { Resource, ResourceLike } from "alchemy/Resource"
import { Self } from "alchemy/Self"
import type { StackServices } from "alchemy/Stack"
import { Config, Context, Effect, Effectable, Layer, type Scope } from "effect"
import { invalid, validated } from "./App.js"
import { type Clients, type ConnectOptions, checkSurfaces, connect } from "./client.js"
import {
  type AppDefinition,
  type DeploymentCapabilities,
  type HostServices,
  InvalidDeploymentConfigError,
} from "./contracts.js"
import { acquire, type BindWorker, routes } from "./internal/connect.js"
import {
  appType,
  Captures,
  type Captured,
  createRuntimeContext,
  type MotiveRuntime,
  Recipe,
} from "./internal/platformRuntime.js"
import { protectedProviders } from "./internal/secretStore.js"
import { asConfigError, validId } from "./internal/validateTarget.js"

export type { Clients, ConnectOptions } from "./client.js"
export type { DatabaseLayer } from "./database.js"

export class Providers extends Provider.ProviderCollection<Providers>()("Motive") {}

export interface AppAttributes {
  readonly url: string
  readonly rpcUrl: string
  readonly healthUrl: string
  readonly readyUrl: string
  readonly capabilities: DeploymentCapabilities
}

interface AppProps {
  readonly main: string
  readonly isExternal?: boolean
  readonly env?: Record<string, string>
}

export interface AppResource extends Resource<
  typeof appType,
  AppProps,
  AppAttributes,
  AppAttributes,
  Providers
> {}

const native: Platform<AppResource, Captures, Recipe, MotiveRuntime> = Platform<AppResource>(appType, {
  createRuntimeContext,
})

const motive = Layer.effect(Providers, Provider.collection([native])).pipe(
  Layer.provide(
    Provider.succeed(native, {
      reconcile: ({ bindings }) =>
        Effect.sync(() => {
          const route = bindings[0]
          if (bindings.length !== 1 || route?.sid !== "Motive.Route")
            throw new Error("Expected a single Motive.App route")
          const { url, rpcUrl, healthUrl, readyUrl, capabilities } = route.data
          return { url, rpcUrl, healthUrl, readyUrl, capabilities }
        }),
      delete: () => Effect.void,
    }),
  ),
)

/** Keep the provider registrations available to a destroy that never evaluates the app. */
export function providers<R, Req>(
  vendor: Layer.Layer<R, never, Req>,
): Layer.Layer<R | Providers, never, Req | StackServices> {
  return Layer.merge(motive, protectedProviders).pipe(Layer.provideMerge(vendor))
}

export interface Construction<A> {
  readonly context: Context.Context<A>
  readonly resource: AppResource
  readonly captures: Captured
}

export interface Deployment<A, R> {
  readonly id: string
  readonly main: string
  readonly rpcPath: string
  readonly construct: (host: ResourceLike) => Effect.Effect<Construction<A>, never, R>
}

export interface Hosted<A> extends Construction<A> {
  readonly url: Output<string, never>
  readonly capabilities: DeploymentCapabilities
  readonly bindWorker?: BindWorker
}

export interface HostShape {
  readonly deploy: <A, R>(
    request: Deployment<A, R>,
  ) => Effect.Effect<Hosted<A>, Config.ConfigError, R | StackServices>
}

export class Host extends Context.Service<Host, HostShape>()("Motive.Host") {}
export type HostLayer<R = never, E = Config.ConfigError> = Layer.Layer<Host, E, R>

type Surfaces = readonly View.Descriptor[]
type Definition = AppDefinition<unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown>
type Match<S extends Surfaces, Exposed extends Surfaces> = [S, Exposed] extends [Exposed, S]
  ? unknown
  : { readonly MotiveAppSurfacesMustMatch: { readonly expected: S; readonly received: Exposed } }

export interface Client<S extends Surfaces> {
  readonly connect: (options?: ConnectOptions) => Effect.Effect<Clients<S>, never, Scope.Scope>
}

export interface AppClass<A, Id extends string, S extends Surfaces> extends Effect.Effect<
  Client<S>,
  never,
  Providers
> {
  new (_: never): { readonly LogicalId: Id }
  readonly LogicalId: Id
  readonly surfaces: S
  readonly resource: Effect.Effect<AppResource, never, Providers>
  readonly make: <
    RegE,
    RegR,
    RpcR,
    BeforeE,
    BeforeR,
    InspectR,
    OpsR,
    WbR,
    const Exposed extends Surfaces,
    E,
    R,
  >(
    options: {
      readonly main: string
      readonly app: AppDefinition<RegE, RegR, RpcR, BeforeE, BeforeR, InspectR, OpsR, WbR, Exposed> &
        Match<S, NoInfer<Exposed>>
    },
    build: Effect.Effect<
      Layer.Layer<NoInfer<Exclude<RegR | RpcR | BeforeR | InspectR | OpsR | WbR, HostServices>>, E>,
      Config.ConfigError,
      R
    >,
  ) => Layer.Layer<
    A,
    Config.ConfigError,
    Host | Providers | StackServices | Exclude<R, PlatformServices | AppResource | Captures>
  >
}

function snapshot<S extends Surfaces>(input: S): S
function snapshot(input: Surfaces) {
  return Object.freeze(input.slice())
}

function ensureLayer(value: unknown) {
  if (!Layer.isLayer(value)) invalid("build", "Expected a Motive runtime Layer", appType)
}

function validateSurfaces(surfaces: Surfaces, app: Definition) {
  checkSurfaces(surfaces)
  if (surfaces.length !== app.rpc.length || app.rpc.some(({ surface }, i) => surface !== surfaces[i]))
    invalid("app.rpc", "Expected the exact declared View surfaces in order", appType)
}

function route<A>(hosted: Hosted<A>, path: string): Input<AppAttributes> {
  const { url, capabilities } = hosted
  return {
    url,
    rpcUrl: url.pipe(OutputMap((origin) => origin.replace(/^http/, "ws") + path)),
    healthUrl: url.pipe(OutputMap((origin) => origin + "/healthz")),
    readyUrl: url.pipe(OutputMap((origin) => origin + "/readyz")),
    capabilities,
  }
}

export function App<A>() {
  return <const Id extends string, const S extends Surfaces>(id: Id, surfaces: S): AppClass<A, Id, S> => {
    if (!validId(id)) invalid("id", "Expected a logical identifier", appType)
    checkSurfaces(surfaces)
    const declared = snapshot(surfaces)
    const tag = native<A, Recipe>()(id)

    const make: AppClass<A, Id, S>["make"] = ({ main, app }, build) =>
      Layer.fresh(
        Layer.unwrap(
          Effect.gen(function* () {
            const checked = yield* validated(app).pipe(Effect.mapError(asConfigError))
            yield* Effect.try({
              try: () => {
                validateSurfaces(declared, checked)
                if (typeof main !== "string" || !main.trim())
                  invalid("main", "Expected a module path", appType)
              },
              catch: (error) => {
                if (error instanceof InvalidDeploymentConfigError) return asConfigError(error)
                throw error
              },
            })

            // Allocate a recorder and memo map per deployment. The outer class and
            // its implementation Layer can be reused across many CLI evaluations.
            let finish: (() => Captured) | undefined
            const implementation = (host?: ResourceLike) =>
              tag.make(
                { main },
                Effect.gen(function* () {
                  if (!globalThis.__ALCHEMY_RUNTIME__) finish = yield* Captures
                  const author = host === undefined ? build : build.pipe(Effect.provideService(Self, host))
                  const services = yield* author.pipe(CapabilityGraph.framed(appType, id))
                  ensureLayer(services)
                  return new Recipe((run) => run(checked).pipe(Effect.provide(services), Effect.orDie))
                }),
              )
            if (globalThis.__ALCHEMY_RUNTIME__) return implementation()

            const target = yield* Host
            const hosted = yield* target
              .deploy({
                id,
                main,
                rpcPath: checked.rpcPath,
                construct: (host) =>
                  Effect.gen(function* () {
                    const context = yield* Layer.buildWithMemoMap(
                      implementation(host),
                      Layer.makeMemoMapUnsafe(),
                      yield* Effect.scope,
                    )
                    const resource = yield* tag.pipe(Effect.provideContext(context))
                    if (!finish) return yield* Effect.die(new Error("Missing Motive.App plan context"))
                    // The capability policy is written after serve, before this build returns.
                    return { context, resource, captures: finish() }
                  }),
              })
              .pipe(
                Effect.catchDefect((cause) =>
                  cause instanceof Config.ConfigError ? Effect.fail(cause) : Effect.die(cause),
                ),
              )
            yield* hosted.resource.bind("Motive.Route", route(hosted, checked.rpcPath))
            if (hosted.bindWorker) routes.set(hosted.resource, hosted.bindWorker)
            return Layer.succeedContext(hosted.context)
          }),
        ),
      )

    return Object.assign(
      class {
        readonly LogicalId = id
      },
      { LogicalId: id, surfaces: declared, resource: tag, make },
      Effectable.Prototype<Effect.Effect<Client<S>, never, Providers>>({
        label: appType + "<" + id + ">",
        evaluate: () =>
          Effect.gen(function* () {
            const socket = yield* acquire(yield* tag)
            return {
              connect: (options?: ConnectOptions) =>
                Effect.flatMap(socket(), (transport) => connect(declared, transport, options)),
            }
          }),
      }),
    )
  }
}
