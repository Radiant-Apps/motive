import * as AWS from "@alchemy.run/aws"
import * as Alchemy from "alchemy"
import { provideFreshArtifactStore } from "alchemy/Artifacts"
import { CredentialsStoreLive } from "alchemy/Auth/Credentials"
import { ProfileStoreLive } from "alchemy/Auth/Profile"
import { PlatformServices } from "alchemy/Util/PlatformServices"
import * as HttpClient from "effect/http/HttpClient"
import { layerNonInteractive } from "alchemy/Interaction"
import * as Provider from "alchemy/Provider"
import { Console, Effect, Layer, Logger } from "effect"
import { join } from "node:path"
import { domain, readRelease, region, type Release } from "./release.ts"
import { deploymentOptions, site, stackName, type Target } from "./site.ts"

// A cold plan has no persisted rows. Suppress the provider reads Alchemy
// normally uses to discover adoptable infrastructure, retaining its real
// dependency, binding, and diff machinery. Any attempt to resolve AWS fails.
export function offlinePlan(release: Release, target: Target) {
  const providers = AWS.providers().pipe(
    Layer.provide(Layer.succeed(AWS.AWSEnvironment, Effect.die("Unexpected AWS access in offline plan"))),
  )
  const stack = Alchemy.Stack(
    stackName,
    { providers, state: Alchemy.inMemoryState() },
    site(release, target),
  )
  const system = Layer.mergeAll(
    layerNonInteractive(),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("Network disabled for offline plan")),
    ),
    ProfileStoreLive,
    CredentialsStoreLive,
    Layer.succeed(Alchemy.Stage, "prod"),
    Layer.succeed(Alchemy.AlchemyContext, { dev: false, adopt: false, dotAlchemy: ".alchemy" }),
  ).pipe(Layer.provideMerge(PlatformServices))
  return stack.pipe(
    Effect.flatMap((compiled) =>
      Effect.gen(function* () {
        const layers = yield* Effect.forEach(
          new Set(Object.values(compiled.resources).map((resource) => resource.Type)),
          Effect.fnUntraced(function* (type) {
            const provider = yield* Provider.findProviderByType(type)
            return Provider.succeed(Alchemy.Resource<Alchemy.ResourceLike>(type), {
              ...provider,
              read: () => Effect.undefined,
            })
          }),
        )
        const plan = yield* Alchemy.Plan.make(compiled).pipe(
          Effect.provide(Layer.mergeAll(Layer.empty, ...layers)),
        )
        return { plan, compiled }
      }).pipe(Effect.provideContext(compiled.services)),
    ),
    provideFreshArtifactStore,
    Effect.provide(system),
    Effect.provideService(Logger.CurrentLoggers, new Set()),
    Effect.scoped,
  )
}

if (import.meta.main) {
  const release = readRelease(join(import.meta.dirname, "../dist-site"))
  const dryRun = Effect.gen(function* () {
    const options = yield* deploymentOptions
    const { plan } = yield* offlinePlan(release, { certificateArn: "offline", ...options })
    yield* Console.log("Offline create plan for", domain, region, options.prepare ? "(without alias)" : "")
    const { resources, actions } = Alchemy.Plan.describePlan(plan)
    for (const row of resources) {
      yield* Console.log(row.action, row.resourceType, row.logicalId, ...row.bindings.map(({ sid }) => sid))
    }
    for (const row of actions) yield* Console.log(row.action, row.logicalId)
    for (const [batch, files] of Object.entries(release.batches)) {
      yield* Console.log(batch, files.length, files[0]?.CacheControl)
    }
    yield* Console.log(
      "Invalidate",
      plan.resources.Invalidate?.resource.Props.paths,
      "and wait for completion",
    )
  })
  await Effect.runPromise(dryRun)
}
