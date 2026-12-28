import * as AWS from "@alchemy.run/aws"
import type { StackServices } from "alchemy"
import * as Output from "alchemy/Output"
import { Effect, Layer } from "effect"
import * as Binding from "alchemy/Binding"
import { POLICY_KEY } from "alchemy/CapabilityGraph"
import { packEnvValue } from "alchemy/RuntimeContext"
import { Database, type PostgresDatabaseLayer } from "./database.js"
import { postgresLayer, type PostgresHostLayer } from "./internal/database.js"
import { Host, type HostShape } from "./platform.js"
import { buildContext } from "./internal/entryBootstrap.js"
import { provision, pinned, reference, type SecretReference, type Text } from "./internal/awsDatabase.js"
import { awsSecret, protect, databaseValue } from "./internal/secretStore.js"
import { DEFAULT_PORT, type DeploymentCapabilities } from "./contracts.js"
import {
  asConfigError,
  invalid,
  identifier,
  nonEmpty,
  publicOrigin,
  readyCommand,
  runtimeEnv,
  validateAllowedOrigins,
  validateCapture,
} from "./internal/validateTarget.js"

export interface AwsRdsOptions {
  readonly engineVersion?: "18.4"
  readonly database?: string
  readonly instanceClass?: string
  readonly allocatedStorageGb?: number
  readonly protect?: boolean
  readonly dbSubnetGroupName?: string
  readonly vpcSecurityGroupIds?: readonly string[]
}

const rdsId: unique symbol = Symbol.for("@radiantops/motive-alchemy/Rds")
export interface RdsDatabaseLayer extends PostgresDatabaseLayer<never, never> {
  readonly [rdsId]: true
}

export function rds(options: AwsRdsOptions = {}): RdsDatabaseLayer {
  return Object.assign(
    postgresLayer(
      Effect.succeed(
        Database.of({
          ...options,
          _tag: "Rds",
          database: options.database ?? "motive",
          engineVersion: options.engineVersion ?? "18.4",
          instanceClass: options.instanceClass ?? "db.t4g.micro",
          allocatedStorageGb: options.allocatedStorageGb ?? 20,
          protect: options.protect ?? true,
        }),
      ),
    ),
    { [rdsId]: true as const },
  )
}

export interface FargateOptions {
  readonly domain: string | AWS.ECS.ServiceDomainConfig
  readonly replicas?: number
  readonly cpu?: number
  readonly memoryMb?: number
  readonly port?: number
  /** Omit for regional discovery. Explicit zones also support offline plans. */
  readonly availabilityZones?: readonly [string, string, ...string[]]
  readonly allowedOrigins?: readonly string[]
}

function httpsOrigin(value: string | undefined): string {
  const url = value && publicOrigin(value)
  if (!url?.startsWith("https://")) throw new Error("ECS did not publish an HTTPS origin")
  return url
}

type FargateProviders =
  | AWS.Providers
  | AWS.AWSEnvironment
  | Exclude<Effect.Services<ReturnType<typeof AWS.EC2.Network>>, StackServices>

export function fargate(options: FargateOptions): PostgresHostLayer<FargateProviders> {
  return Layer.effect(
    Host,
    Effect.gen(function* () {
      const database = yield* Database
      if (database._tag !== "Rds" && (database._tag !== "Postgres" || database.source === "fly"))
        return yield* invalid("aws", "storage", "Fargate requires durable PostgreSQL")
      const {
        domain,
        replicas = 1,
        port = DEFAULT_PORT,
        cpu = 256,
        memoryMb = 512,
        availabilityZones,
      } = options
      const name = typeof domain === "string" ? domain : domain?.name
      if (typeof name !== "string" || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]+$/i.test(name))
        return yield* invalid("aws", "domain", "Expected a public domain for the HTTPS listener")
      const allowedOrigins =
        options.allowedOrigins !== undefined
          ? yield* validateAllowedOrigins("aws", options.allowedOrigins)
          : undefined
      for (const [key, value] of Object.entries({ replicas, port, cpu, memoryMb })) {
        if (!Number.isSafeInteger(value) || value < 1)
          return yield* invalid("aws", key, "Expected a positive integer")
      }
      if (port < 1024 || port > 65535)
        return yield* invalid("aws", "port", "Expected an unprivileged TCP port")
      if (
        availabilityZones &&
        (availabilityZones.length < 2 || new Set(availabilityZones).size !== availabilityZones.length)
      )
        return yield* invalid("aws", "availabilityZones", "Expected at least two distinct zones")
      if (database._tag === "Rds") {
        if (
          database.engineVersion !== "18.4" ||
          !identifier(database.database) ||
          database.database.length > 63 ||
          !nonEmpty(database.instanceClass) ||
          !Number.isSafeInteger(database.allocatedStorageGb) ||
          database.allocatedStorageGb < 20 ||
          database.vpcSecurityGroupIds !== undefined
        )
          return yield* invalid(
            "aws",
            "storage",
            "Expected PostgreSQL 18.4 with managed networking and at least 20 GiB",
          )
      }

      const providers = yield* Effect.context<FargateProviders>()
      const deploy: HostShape["deploy"] = (request) =>
        Effect.gen(function* () {
          const { id, main } = request
          const env: Record<string, string | Text> = yield* runtimeEnv(
            port,
            request.rpcPath,
            undefined,
            allowedOrigins,
            "https://" + name.toLowerCase(),
          )
          const context = yield* buildContext(main).pipe(Effect.orDie)
          const cluster = yield* AWS.ECS.Cluster(id + "Cluster", {})
          const network = yield* AWS.EC2.Network(id + "Network", {
            cidrBlock: "10.42.0.0/16",
            availabilityZones: availabilityZones ? [...availabilityZones] : 2,
            nat: "none",
          }).pipe(Effect.orDie)
          const runner = yield* AWS.EC2.SecurityGroup(id + "Runners", {
            vpcId: network.vpcId,
            ingress: [{ ipProtocol: "tcp", fromPort: 443, toPort: 443, cidrIpv4: "0.0.0.0/0" }],
          })
          // ECS attaches this group to the ALB and tasks. Only the ALB listener
          // should be reachable from outside the group, never the Node HTTP port.
          yield* AWS.EC2.SecurityGroupRule(id + "RunnerIngress", {
            group: runner,
            type: "ingress",
            ipProtocol: "tcp",
            fromPort: port,
            toPort: port,
            referencedGroupId: runner.groupId,
          })
          const secrets = new Map<string, SecretReference>()
          let protectedResources: readonly string[] = []
          if (database._tag === "Rds") {
            const db = yield* provision(id, database, cluster, network, runner)
            Object.assign(env, db.env)
            secrets.set("MOTIVE_DATABASE_PASSWORD", db.password)
            if (database.protect) protectedResources = [id + "Database", id + "DatabaseLogin"]
          } else {
            const slot = id + "DatabaseUrl"
            const binding = yield* database.connect(id)
            protectedResources = binding.protectedResources
            const secretString = yield* protect(awsSecret, slot, binding.url, databaseValue)
            const secret = yield* AWS.SecretsManager.Secret(slot, { secretString })
            secrets.set("DATABASE_URL", reference(secret))
          }

          // The external ECS platform evaluates effectful props in the real Self
          // and can ask for them again in onCreate. Cache only within this deploy.
          const construct = yield* Effect.cached(
            Effect.gen(function* () {
              const host = yield* Binding.Host
              if (host?.Type !== "AWS.ECS.Service")
                return yield* Effect.die(new Error("Motive requires the image-owning ECS Service"))
              const built = yield* request.construct(host)
              for (const [key, value] of built.captures) {
                if (
                  key === POLICY_KEY &&
                  Output.isLiteralExpr<unknown>(value) &&
                  typeof value.value === "string"
                ) {
                  env[key] = packEnvValue(value.value)
                  continue
                }
                yield* validateCapture("aws", key)
                const slot = id + "Secret_" + key
                const secretString = yield* protect(awsSecret, slot, value, packEnvValue)
                const secret = yield* AWS.SecretsManager.Secret(slot, { secretString })
                secrets.set(key, reference(secret))
              }
              const ordered = [...secrets].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              env.MOTIVE_SECRETS_VERSION = Output.map(
                Output.all(
                  ...ordered.map(([key, secret]) =>
                    Output.map(secret.version, (version) => key + "=" + version),
                  ),
                ),
                (versions) => versions.join(","),
              )
              const props = {
                context,
                cluster: cluster.clusterArn,
                cpu,
                memory: memoryMb,
                port,
                desiredCount: replicas,
                launchType: "FARGATE" as const,
                env,
                secrets: Object.fromEntries(ordered.map(([key, value]) => [key, pinned(value)])),
                healthCheck: {
                  command: readyCommand,
                  interval: "10 seconds",
                  timeout: "3 seconds",
                  retries: 5,
                  startPeriod: "30 seconds",
                } as const,
                loadBalancer: { domain },
                healthCheckPath: "/readyz",
                assignPublicIp: true,
                vpcId: network.vpcId,
                subnets: network.publicSubnetIds,
                securityGroups: [runner.groupId],
              }
              return { built, props }
            }),
          )
          const service = yield* AWS.ECS.Service(
            id + "Service",
            Effect.map(construct, ({ props }) => props),
          )
          const { built } = yield* construct
          return {
            ...built,
            url: Output.map(service.url, httpsOrigin),
            capabilities: {
              target: "aws",
              storage: database._tag === "Postgres" && database.source === "neon" ? "neon" : "postgres",
              persistence: "managed-postgres",
              wake: "always-running",
              sharedSqlClient: true,
              websockets: true,
              maxReplicas: "unbounded",
              protectedResources,
            } satisfies DeploymentCapabilities,
          }
        }).pipe(Effect.provideContext(providers))
      return Host.of({ deploy })
    }).pipe(Effect.mapError(asConfigError)),
  )
}
