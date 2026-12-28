import { SecretsStore, Workers, type Providers } from "@alchemy.run/cloudflare"
import * as Output from "alchemy/Output"
import type { ResourceLike } from "alchemy/Resource"
import { workerScript as script } from "./internal/workerGateway.js"
import type { WorkerKeys } from "./internal/connect.js"
import { Config, Effect, Layer, Option, Redacted } from "effect"
import { isSize, workerMax, workerRange } from "./internal/limits.js"
import { edgeSecret, protect } from "./internal/secretStore.js"
import { Host, type HostLayer, type HostShape } from "./platform.js"
import { asConfigError, invalid, nonEmpty, publicOrigin } from "./internal/validateTarget.js"

export { createGatewayHandler, type GatewayHandlerOptions } from "./internal/workerGateway.js"

export interface GatewayOptions {
  readonly credential?: Config.Config<Redacted.Redacted<string>> | Redacted.Redacted<string>
  /** A private Worker that validates Cookie and Origin at GET /session. Return 204
   * with an optional X-Motive-Forward-Authorization to set Authorization at the
   * origin. Every other status denies access. The origin can also be reached
   * without this gateway, so its policy must verify the forwarded credential. */
  readonly sessionAuth?: Workers.Worker
  readonly workerName?: string
}

function https(value: string | undefined): string {
  const url = value && publicOrigin(value)
  if (!url?.startsWith("https://")) throw new Error("Expected a credential-free HTTPS origin")
  return url
}

export function gateway(options: GatewayOptions = {}): HostLayer<Host | Providers> {
  return Layer.effect(
    Host,
    Effect.gen(function* () {
      const origin = yield* Host
      const target = "cloudflare:gateway"
      const credential = options.credential ?? Config.Redacted("MOTIVE_GATEWAY_SECRET")
      const token = Config.isConfig(credential) ? yield* credential : credential
      if (!Redacted.isRedacted(token) || !nonEmpty(Redacted.value(token)))
        return yield* invalid(target, "credential", "Expected a non-empty gateway credential")
      // The servers behind the gateway get the same variable, and check it too.
      const variable = "MOTIVE_MAX_REQUEST_SIZE"
      const maxRequestSize = Option.getOrUndefined(yield* Config.option(Config.Int(variable)))
      if (maxRequestSize !== undefined && !isSize(maxRequestSize, workerMax))
        return yield* invalid(target, variable, workerRange)
      const { workerName, sessionAuth } = options
      if (
        workerName !== undefined &&
        (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(workerName) || workerName.endsWith("-"))
      )
        return yield* invalid(target, "workerName", "Expected a Workers name")
      if (sessionAuth !== undefined && !Workers.isWorker(sessionAuth))
        return yield* invalid(target, "sessionAuth", "Expected a session validation Worker")
      const providers = yield* Effect.context<Providers>()
      const deploy: HostShape["deploy"] = (request) =>
        Effect.gen(function* () {
          const hosted = yield* origin.deploy(request)
          const { id, rpcPath } = request
          const slot = id + "GatewayCredential"
          const value = yield* protect(edgeSecret, slot, Output.literal(token), () => Redacted.value(token))
          const store = yield* SecretsStore.Store(id + "GatewayStore")
          const secret = yield* SecretsStore.Secret(slot, {
            store: { storeId: store.storeId, accountId: store.accountId },
            value,
            scopes: ["workers"],
          })
          const secretBinding = (name: string) => ({
            type: "secrets_store_secret" as const,
            name,
            secretName: secret.secretName,
            storeId: secret.storeId,
          })
          const originUrl = Output.map(hosted.url, https)
          const worker = yield* Workers.Worker(id + "Gateway", {
            ...(workerName === undefined ? {} : { name: workerName }),
            script,
            workersDev: true,
            env: {
              MOTIVE_ORIGIN: originUrl,
              MOTIVE_RPC_PATH: rpcPath,
              ...(maxRequestSize !== undefined && { [variable]: String(maxRequestSize) }),
            },
          })
          yield* worker.bind("Motive.Gateway", {
            bindings: [
              secretBinding("MOTIVE_GATEWAY_SECRET"),
              ...(sessionAuth
                ? [
                    {
                      type: "service" as const,
                      name: "MOTIVE_SESSION_AUTH",
                      service: sessionAuth.workerName,
                    },
                  ]
                : []),
            ],
          })
          return {
            ...hosted,
            url: Output.map(Output.all(worker.url, originUrl), ([url, origin]) => {
              const edge = https(url)
              if (edge === origin) throw new Error("Motive gateway and origin must differ")
              return edge
            }),
            bindWorker: (caller: ResourceLike, keys: WorkerKeys) => {
              if (!Workers.isWorker(caller)) return Effect.die(new Error("Expected a Worker caller"))
              return caller.bind("Motive.Connect(" + id + ")", {
                bindings: [
                  { type: "service", name: keys.service, service: worker.workerName },
                  secretBinding(keys.secret),
                ],
              })
            },
          }
        }).pipe(Effect.provideContext(providers))
      return Host.of({ deploy })
    }).pipe(Effect.mapError(asConfigError)),
  )
}
