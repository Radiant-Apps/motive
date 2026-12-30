// These ESM programs are compiled by docs-compile.test.ts. Provider
// imports stay inside the examples, outside the site's browser graph.
export const serverCode = `import * as Motive from "@radiantops/motive-alchemy"
import { Statechart } from "@radiantops/motive"
import { Effect } from "effect"
import { DeskChart } from "./deskChart.ts"
import { DeskSurface } from "./desk-surface.ts"
import {
  requireMember, requireOperator,
} from "./policy.ts"

const beforeServe = Effect.gen(function* () {
  const desk = yield* DeskChart.client
  yield* desk(Statechart.id("desk-1")).start()
})

const members = {
  authorize: requireMember,
}
const operators = {
  authorize: requireOperator,
}
export const app = Motive.make({
  name: "desk",
  registrations: DeskChart.toLayer(),
  rpc: [Motive.expose(DeskSurface, members)],
  inspect: Motive.inspect(operators),
  beforeServe,
})`

export const deployTargetIds = ["local", "docker", "aws", "fly", "neon", "sandbox", "cloudflare"] as const

export type DeployTargetId = (typeof deployTargetIds)[number]

interface DeployTarget {
  readonly proofStatus: "verified-live" | "preview-plan-tested"
  readonly subpaths: readonly string[]
  readonly secretBoundary: string
  readonly label: string
  readonly code: string
  readonly resources: ReadonlyArray<
    readonly [kind: string, detail: string, badge?: string | { readonly code: string }]
  >
  readonly guarantees: {
    readonly SqlClient: string
    readonly Storage: string
    readonly Replicas: string
    readonly Fencing: string
    readonly Wake: string
    readonly "Transport & Auth": string
  }
}

function stack(imports: string, host: string, providers: string, effects = "Effect, Layer") {
  return `import * as Alchemy from "alchemy"
import * as Motive from
  "@radiantops/motive-alchemy/platform"
${imports}
import { ${effects} } from "effect"
import { Desk } from "./desk.ts"
import DeskLive from "./desk.live.ts"
import { state } from "./state.ts"

${host}
const live = DeskLive.pipe(Layer.provide(host))

export default Alchemy.Stack("Desk", {
  providers: Motive.providers(${providers}),
  state,
}, Effect.gen(function* () {
  const desk = yield* Desk.resource
  return { url: desk.url }
}).pipe(Effect.provide(live)))`
}

const awsImports = `import * as AWS from "@alchemy.run/aws"
import * as Aws from "@radiantops/motive-alchemy/aws"`
const fargate = `Aws.fargate({
  domain: "desk.example.com", replicas: 2,
}).pipe(Layer.provide(Aws.rds({
  database: "desk", engineVersion: "18.4",
})))`
const flyImports = `import * as FlyApi from "@alchemy.run/fly"
import * as Fly from "@radiantops/motive-alchemy/fly"`
const nodeHost = {
  SqlClient: "One shared pool per runner",
  Fencing: "SQL ownership checks",
  "Transport & Auth": "WebSocket /rpc (deny by default)",
}
const postgres = {
  ...nodeHost,
  Replicas: "2 Node runners",
  Wake: "SQL deadlines while runners are up",
}
const singleWriter = "1 (SQLite single-writer)"
const protect = { code: "RemovalPolicy.protect()" }

export const deployTargets: Readonly<Record<DeployTargetId, DeployTarget>> = {
  local: {
    proofStatus: "verified-live",
    subpaths: ["/local", "/database"],
    secretBoundary: "Redacted host environment",
    label: "Local SQLite",
    code: stack(
      `import * as Command from "alchemy/Command"
import * as Local from
  "@radiantops/motive-alchemy/local"
import * as Database from
  "@radiantops/motive-alchemy/database"`,
      `const host = Local.host().pipe(
  Layer.provide(Database.sqlite({
    filename: ".motive/desk.sqlite",
  })),
)`,
      "Command.providers()",
    ),
    resources: [
      ["Command.Dev", "DeskApp", "Development only"],
      ["SQLite file", ".motive/desk.sqlite", "Single writer"],
    ],
    guarantees: {
      ...nodeHost,
      SqlClient: "Shared SQLite connection",
      Storage: "SQLite · .motive/desk.sqlite",
      Replicas: singleWriter,
      Wake: "While the dev process runs",
    },
  },
  docker: {
    proofStatus: "verified-live",
    subpaths: ["/docker"],
    secretBoundary: "Read-only, owner-scoped files",
    label: "Docker · PG 18.4",
    code: stack(
      `import * as DockerApi from "@alchemy.run/docker"
import * as Docker from
  "@radiantops/motive-alchemy/docker"`,
      `const host = Docker.host({ replicas: 2 }).pipe(
  Layer.provide(Docker.postgres({
    volume: "desk-pg18",
    image: "postgres:18.4",
  })),
)`,
      "DockerApi.providers()",
    ),
    resources: [
      ["Docker.Network", "DeskNetwork"],
      ["Docker.Volume", "desk-pg18", protect],
      ["Docker.Container", "postgres:18.4"],
      ["Docker.Image", "DeskImage"],
      ["Docker.Container", "desk-app-1 · desk-app-2", "Redacted secrets"],
    ],
    guarantees: { ...postgres, Storage: "PG 18.4 · /var/lib/postgresql" },
  },
  aws: {
    proofStatus: "preview-plan-tested",
    subpaths: ["/aws"],
    secretBoundary: "Pinned Secrets Manager versions",
    label: "AWS ECS + RDS",
    code: stack(awsImports, `const host = ${fargate}`, "AWS.providers()"),
    resources: [
      ["AWS.EC2.Network", "Two availability zones"],
      ["AWS.RDS.DBInstance", "desk · PG 18.4", protect],
      ["AWS.SecretsManager.Secret", "Database login", "Redacted"],
      ["AWS.ECS.Cluster", "DeskCluster"],
      ["AWS.ECS.Service", "2 Fargate tasks"],
      ["Load balancer", "desk.example.com", "HTTPS"],
    ],
    guarantees: { ...postgres, Storage: "RDS · PostgreSQL 18.4" },
  },
  fly: {
    proofStatus: "preview-plan-tested",
    subpaths: ["/fly"],
    secretBoundary: "Fly.Secret bindings",
    label: "Fly.io",
    code: stack(
      flyImports,
      `const host = Fly.service({
  region: "iad", replicas: 2,
}).pipe(Layer.provide(Fly.postgres({
  appName: "desk-db", pgMajorVersion: 18,
})))`,
      "FlyApi.providers()",
    ),
    resources: [
      ["Fly.Postgres", "desk-db · PG 18", protect],
      ["Fly.App", "desk · iad"],
      ["Fly.IpAssignment", "Shared IPv4"],
      ["Fly.Secret", "Database URL", "Redacted"],
      ["Fly.Service", "2 machines"],
    ],
    guarantees: { ...postgres, Storage: "Fly Postgres · 10 GB" },
  },
  neon: {
    proofStatus: "preview-plan-tested",
    subpaths: ["/fly", "/neon"],
    secretBoundary: "Direct URL in Fly.Secret",
    label: "Fly + Neon",
    code: stack(
      `${flyImports}
import * as NeonApi from "@alchemy.run/neon"
import * as Neon from
  "@radiantops/motive-alchemy/neon"`,
      `const host = Fly.service({ region: "iad" }).pipe(
  Layer.provide(Neon.postgres({
    projectName: "desk-prod",
    branchName: "production",
    pgVersion: 18,
  })),
)`,
      `Layer.mergeAll(
    FlyApi.providers(), NeonApi.providers(),
  )`,
    ),
    resources: [
      ["Neon.Project", "desk-prod · PG 18", protect],
      ["Neon.Branch", "production", protect],
      ["Fly.App", "desk · iad"],
      ["Fly.IpAssignment", "Shared IPv4"],
      ["Fly.Secret", "Direct URL", "Redacted"],
      ["Fly.Service", "1 machine"],
    ],
    guarantees: { ...postgres, Storage: "Neon directConnectionString", Replicas: "1 Fly runner" },
  },
  sandbox: {
    proofStatus: "preview-plan-tested",
    subpaths: ["/sandbox"],
    secretBoundary: "External E2B vault",
    label: "Sandbox (E2B)",
    code: stack(
      `import * as E2b from "@alchemy.run/e2b"
import * as Sandbox from
  "@radiantops/motive-alchemy/sandbox"
import { vault } from "./vault.ts"`,
      `const host = Sandbox.e2b({
  ttl: "30 minutes",
  database: Sandbox.ephemeralSqlite(),
  vault,
})`,
      "E2b.providers()",
    ),
    resources: [
      ["E2B.Template", "Node.js 26"],
      ["E2B.Sandbox", "DeskSandbox", "Pauses after 30 min"],
      ["SQLite file", "Sandbox disk", "Retained on pause"],
    ],
    guarantees: {
      ...nodeHost,
      SqlClient: "Shared SQLite connection",
      Storage: "Ephemeral SQLite",
      Replicas: singleWriter,
      Wake: "Restart Node after resume",
      "Transport & Auth": "Private WS /rpc · Policy required",
    },
  },
  cloudflare: {
    proofStatus: "preview-plan-tested",
    subpaths: ["/cloudflare", "/aws"],
    secretBoundary: "Cloudflare Secrets Store",
    label: "Cloudflare Gateway",
    code: stack(
      `${awsImports}
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Edge from
  "@radiantops/motive-alchemy/cloudflare"`,
      `const origin = ${fargate}
const host = Edge.gateway({
  credential: Config.Redacted("MOTIVE_GATEWAY_SECRET")
}).pipe(Layer.provide(origin))`,
      `Layer.mergeAll(
    AWS.providers(), Cloudflare.providers(),
  )`,
      "Config, Effect, Layer",
    ),
    resources: [
      ["AWS.RDS.DBInstance", "desk · PG 18.4", protect],
      ["AWS.ECS.Service", "2 Fargate tasks"],
      ["Load balancer", "desk.example.com", "HTTPS"],
      ["SecretsStore.Store", "DeskGatewayStore"],
      ["SecretsStore.Secret", "Gateway credential", "Redacted"],
      ["Cloudflare.Worker", "DeskGateway", "No D1/DO"],
    ],
    guarantees: {
      ...postgres,
      Storage: "RDS · PostgreSQL 18.4",
      SqlClient: "One pool per origin runner",
      Replicas: "2 origin tasks · stateless edge",
      Fencing: "SQL checks at the origin",
      Wake: "Origin runners only",
      "Transport & Auth": "Authenticated WS /rpc proxy",
    },
  },
}
