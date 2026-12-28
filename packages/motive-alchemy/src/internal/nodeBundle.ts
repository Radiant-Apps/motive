import { createRequire } from "node:module"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import * as Bundle from "alchemy/Bundle"
import { Effect } from "effect"

// Use the exact AWS services the installed AWS binding was built against.
// Its own process bootstrap targets Bun. Motive's host runs on Node.
function awsImports() {
  const aws = createRequire(import.meta.resolve("@alchemy.run/aws"))
  const service = (name: string) => JSON.stringify(aws.resolve("@distilled.cloud/aws/" + name))
  return `import * as Credentials from ${service("Credentials")}
import * as Region from ${service("Region")}
import * as Endpoint from ${service("Endpoint")}`
}

export type Identity =
  | { readonly type: "AWS.IAM.Role" }
  | { readonly type: "Fly.OIDC"; readonly id: string }

export function entryBootstrap(entry: string, identity?: Identity) {
  const aws = identity?.type === "AWS.IAM.Role"
  const fly = identity?.type === "Fly.OIDC"
  const imports = aws
    ? awsImports()
    : fly
      ? `
import { createFlyHostRuntimeContext } from "@alchemy.run/fly/hosted"
import { WorkloadIdentity } from ${JSON.stringify(fileURLToPath(new URL("./internal/platformRuntime.js", import.meta.resolve("@radiantops/motive-alchemy/platform"))))}
`
      : ""
  const vendor = aws
    ? `
  Layer.provideMerge(Credentials.fromChain()),
  Layer.provideMerge(Region.fromEnv()),
  Layer.provideMerge(Endpoint.fromEnv()),`
    : fly
      ? `
  Layer.provideMerge(Layer.succeed(WorkloadIdentity, createFlyHostRuntimeContext("Fly.Service")(${JSON.stringify(identity.id)}).oidcToken)),`
      : ""
  return `
import { runMain } from "@effect/platform-node/NodeRuntime"
import * as NodeServices from "@effect/platform-node/NodeServices"
import * as Node from "@radiantops/motive-alchemy/node"
import { Effect, Layer } from "effect"
import * as SecureRandom from "effect/crypto/SecureRandom"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import { RuntimeConfigProviderLive } from "alchemy/Runtime"
import { entrypointLayer, entrypointTag, stackFromEnv } from "alchemy/Runtime/Bootstrap"
${imports}

const storage = await Effect.runPromise(Node.loadSecrets)
${
  aws
    ? `if (process.env.MOTIVE_DATABASE_HOST) {
  const { MOTIVE_DATABASE_HOST: host, MOTIVE_DATABASE_NAME: name, MOTIVE_DATABASE_PASSWORD: password } = process.env
  if (!password || !name) throw new Error("Missing Motive database credentials")
  const url = new URL("postgresql://motive@" + host + ":5432/" + encodeURIComponent(name))
  url.password = password
  url.searchParams.set("sslmode", "verify-full")
  url.searchParams.set("sslrootcert", "/etc/motive-rds.pem")
  process.env.DATABASE_URL = url.href
  delete process.env.MOTIVE_DATABASE_PASSWORD
}`
    : ""
}
const { default: implementation } = await import(${JSON.stringify(entry)})
const services = entrypointLayer(implementation).pipe(
  Layer.provideMerge(stackFromEnv),${vendor}
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(FetchHttpClient.layer),
  Layer.provideMerge(SecureRandom.layerWebCrypto),
  Layer.provideMerge(RuntimeConfigProviderLive),
)
runMain(Effect.flatMap(entrypointTag, self => self.RuntimeContext.runMotive(app => Node.run(app, { storage }))).pipe(
  Effect.provide(services), Effect.scoped,
))
`
}

/** Bundle only the runtime recipe. Never evaluate user code during planning. */
export function nodeBundle(main: string, identity?: Identity) {
  return Effect.gen(function* () {
    const virtualEntry = yield* Bundle.virtualEntryPlugin
    return yield* Bundle.build(
      {
        input: main.startsWith("file:") ? fileURLToPath(main) : resolve(main),
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        platform: "node",
        plugins: [virtualEntry((entry) => entryBootstrap(entry, identity))],
        resolve: { conditionNames: [...Bundle.NODE_CONDITION_NAMES] },
        transform: {
          define: identity ? { "globalThis.__ALCHEMY_HOST_IDENTITY__": JSON.stringify(identity.type) } : {},
        },
      },
      {
        format: "esm",
        codeSplitting: false,
        entryFileNames: "server.mjs",
        sourcemap: false,
        banner:
          'import { createRequire as nodeRequire } from "node:module"; const require = nodeRequire(import.meta.url);',
      },
    )
  })
}
