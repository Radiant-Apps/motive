import { DeploymentPlanExplorer } from "../components/DeployInstrument.js"
import { deployTargetIds, deployTargets, type DeployTargetId } from "../data/deployTargets.js"
import { GatewayBoundaryExplorable } from "../demos/DeploymentExplorables.js"
import { defineLesson } from "./authoring.js"

function topology(label: string, target: DeployTargetId) {
  return label + " `" + deployTargets[target].subpaths.join(" · ") + "`"
}

const vaultModule = `import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import {
  read, write, connect,
} from "./private-adapter.js"

export const vault = Sandbox.externalVault({
  read, write, connect,
})`

export const deployment = defineLesson({
  id: "deployment/overview",
  title: "Infrastructure as Effects",
  pageLayout: "hub",
  examplePrefix: "deployment",
  companionScenario: "desk",
  deck: "Deploy the Desk state machine with `@radiantops/motive-alchemy` and verify readiness before routing traffic.",
  summary:
    "Keep one Desk state machine and swap its Alchemy host and database layers cleanly across local, Docker, AWS, Fly, and Neon.",
  keywords: [
    "Alchemy",
    "deployment",
    "gateway",
    "external vault",
    "secrets",
    "SQLite",
    "PostgreSQL",
    ...deployTargetIds,
  ],
  symbols: [
    "@radiantops/motive-alchemy",
    "SqlClient",
    "Layer.provide",
    "Node.run",
    "Node.serve",
    "Node.serveGateway",
    "Node.migrateTree",
    "Node.purgeTree",
    "Motive.make",
    "Motive.expose",
    "Motive.inspect",
    "Motive.ops",
    "Motive.workbench",
    "Browser.connect",
    "Sandbox.externalVault",
    "Platform.App",
    "Edge.gateway",
    "Neon.postgres",
    "MultiWriterDatabase",
  ],
  diagnostics: [
    "RequestTooLarge",
    "SessionDenied",
    "MissingAuthorizationPolicyError",
    "UnsupportedReplicaTopologyError",
    "PostgresVolumeMountError",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "infrastructure-as-effects",
      heading: "1. Compare deployment targets",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Write your app once as an infrastructure-free descriptor (`Motive.make(...)`), then run it directly on Node (`Node.run`) or provide an Alchemy host Layer (Local, Docker, AWS, Fly, Sandbox, or Cloudflare) with SQLite or PostgreSQL 18.4. Your state machines, handlers, `View` surfaces, and authorization policies stay untouched when you switch hosts.",
        },
        DeploymentPlanExplorer,
        {
          _tag: "Paragraph",
          text: "The highlighted lines in `alchemy.run.ts` supply the host to `DeskLive` and register providers with `Motive.providers`. Read the deployment URL from `yield* Desk.resource`. Switching the database Layer leaves existing state in the previous store.",
        },
        {
          _tag: "Paragraph",
          text: "SQLite supports one writer. TypeScript rejects `Local.host({ replicas: 2 })` at `replicas`. Docker with two replicas requires `MultiWriterDatabase` (`RequiresPostgres`) at `Layer.provide`. Alchemy also checks dynamic configurations when it plans the stack.",
        },
        {
          _tag: "Paragraph",
          text: "For a single writer on Docker, store the SQLite database on a persistent volume.",
        },
        {
          _tag: "Code",
          filename: "docker-sqlite.ts",
          expand: false,
          language: "ts",
          code: `import * as Database from "@radiantops/motive-alchemy/database"
import * as Docker from "@radiantops/motive-alchemy/docker"
import { Layer } from "effect"

export const host = Docker.host({ replicas: 1 }).pipe(
  Layer.provide(Database.sqlite({
    filename: "desk.sqlite",
    volume: "desk-sqlite",
  })),
)`,
        },
      ],
    },
    {
      id: "app-descriptor-and-node-host",
      heading: "2. Configure the app and run it on Node",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In `server.ts`, `Motive.make` combines the Desk registration with its access policies and startup work.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { lead: "`registrations`:", detail: "your `Chart.toLayer(...)` Effect Layer." },
            {
              lead: "`rpc`:",
              detail:
                "explicit `Motive.expose(Surface, { authorize })` entries. Nothing is exposed by default, and every exposed `View` surface requires an explicit `authorize` hook. Check both the caller and `payload.instanceId`, otherwise one valid token opens every instance of that state machine.",
            },
            {
              lead: "`inspect`, `ops`, and `workbench`:",
              detail:
                "all off by default. Turn each one on separately with its own authorization policy (`Motive.inspect`, `Motive.ops` with `authorize`, `authorizeRow`, and `redactIncident`, and `Motive.workbench` for read-only HTTP inspection routes).",
            },
            {
              lead: "`beforeServe`:",
              detail:
                "an Effect that runs after SQL migrations and recovery readiness finish, before `/readyz` flips to 200 (for example, starting a singleton or known root instance).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Save these files alongside [deskChart.ts](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-site/src/scenarios/charts/deskChart.ts) and the [plan's server.ts](/docs/deployment/overview#infrastructure-as-effects). Members can pause and resume Desk. Reviewer approvals stay private.",
        },
        {
          _tag: "Code",
          filename: "desk-surface.ts",
          expand: false,
          language: "ts",
          code: `import { View } from "@radiantops/motive"
import {
  DeskChart, Pause, Resume,
} from "./deskChart.ts"

export const DeskSurface = View.make(DeskChart)
  .withSend([Pause, Resume])`,
        },
        {
          _tag: "Paragraph",
          text: "Generate distinct random tokens for the member and the operator, each with 64 lowercase hexadecimal digits. `policy.ts` compares them in constant time with Node's `timingSafeEqual`.",
        },
        {
          _tag: "Code",
          filename: "policy.ts",
          expand: false,
          language: "ts",
          code: `import { timingSafeEqual } from "crypto"
import {
  AccessDenied, type InspectRpc, type ViewRpc,
} from "@radiantops/motive-rpc"
import { Context, Effect, Redacted } from "effect"

type Secret = Redacted.Redacted<string>
export class Member extends Context.Service<
  Member, Secret
>()("desk/Member") {}
export class Operator extends Context.Service<
  Operator, Secret
>()("desk/Operator") {}

const deny = () => Effect.fail(new AccessDenied())
function check(secret: Secret, header?: string) {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(header ?? "")?.[1]
  const expected = Redacted.value(secret)
  if (!token || !/^[0-9a-f]{64}$/.test(expected)) return deny()
  return timingSafeEqual(Buffer.from(expected), Buffer.from(token))
    ? Effect.void
    : deny()
}

export function memberFor(
  id: string,
): ViewRpc.Policy<Member>["authorize"] {
  return ({ payload }, headers) =>
    payload.instanceId === id
      ? Effect.flatMap(Member, (secret) =>
          check(secret, headers.authorization),
        )
      : deny()
}

export const requireMember = memberFor("desk-1")
export const requireOperator:
  InspectRpc.Authorize<Operator> =
  (_, headers) => Effect.flatMap(Operator, (secret) =>
    check(secret, headers.authorization),
  )`,
        },
        {
          _tag: "Paragraph",
          text: "Importing `server.ts` does not open a socket or touch SQLite. If you do not want Alchemy at all, pass `app` straight into `Node.run` and call `run()` from your entrypoint. That gives you a scoped Node HTTP/WebSocket host with `/healthz`, `/readyz`, `/rpc`, SQLite or PostgreSQL storage, Effect Cluster sharding, and clean `SIGINT`/`SIGTERM` shutdown. Use `Node.serve` if you already own the Effect scope.",
        },
        {
          _tag: "Code",
          filename: "standalone-node.ts",
          expand: true,
          language: "ts",
          code: `import { NodeRuntime } from "@effect/platform-node"
import * as Node from "@radiantops/motive-alchemy/node"
import { Config, Effect, Layer } from "effect"
import { Member, Operator } from "./policy.ts"
import { app } from "./server.ts"

const secrets = Layer.merge(
  Layer.effect(Member, Config.Redacted("DESK_MEMBER_TOKEN")),
  Layer.effect(Operator, Config.Redacted("DESK_OPS_TOKEN")),
)

export const main = Node.run(app, {
  host: "127.0.0.1",
  port: 3000,
  storage: { kind: "sqlite", sqlitePath: "./desk.sqlite" },
}).pipe(Effect.provide(secrets))

export const run = () => NodeRuntime.runMain(main)`,
        },
        {
          _tag: "Paragraph",
          text: "To deploy with Alchemy, you declare a typed `Platform.App` listing your `View` surfaces (`desk.ts`), bind your `Config.Redacted` services and optional cloud capabilities like `AWS.S3.PutObject` in `desk.live.ts`, and pick one host + database Layer in `alchemy.run.ts`.",
        },
        {
          _tag: "Code",
          filename: "desk.ts",
          expand: false,
          language: "ts",
          caption: "A caller imports the declaration. The host supplies its implementation.",
          code: `import * as Platform from "@radiantops/motive-alchemy/platform"
import { DeskSurface } from "./desk-surface.ts"

export class Desk extends Platform.App<Desk>()(
  "Desk", [DeskSurface],
) {}`,
        },
        {
          _tag: "Code",
          filename: "desk.live.ts",
          expand: false,
          language: "ts",
          caption:
            "The build Effect captures configuration. The returned Layer supplies the services required by both policies.",
          code: `import { Config, Effect, Layer } from "effect"
import { Desk } from "./desk.ts"
import { Member, Operator } from "./policy.ts"
import { app } from "./server.ts"

const build = Effect.gen(function* () {
  const member = yield* Config.Redacted(
    "DESK_MEMBER_TOKEN",
  )
  const ops = yield* Config.Redacted("DESK_OPS_TOKEN")
  return Layer.merge(
    Layer.succeed(Member, member),
    Layer.succeed(Operator, ops),
  )
})

export default Desk.make(
  { main: import.meta.url, app }, build,
)`,
        },
        {
          _tag: "Paragraph",
          text: "Keep `ALCHEMY_STATE_PASSPHRASE` stable so Alchemy can decrypt the secrets in your local stack state on the next deploy.",
        },
        {
          _tag: "Code",
          filename: "state.ts",
          expand: false,
          language: "ts",
          caption:
            "Alchemy writes local stack state with encrypted `Redacted` secrets. Ordinary resource metadata stays readable. Store the passphrase in your secret manager.",
          code: `import * as Alchemy from "alchemy"
import {
  passphraseEncryption,
} from "alchemy/State/PassphraseEncryption"
import { Layer } from "effect"

export const state = Alchemy.localState().pipe(
  Layer.provide(passphraseEncryption()),
  Layer.orDie,
)`,
        },
      ],
    },
    {
      id: "single-sqlclient-architecture",
      heading: "3. Share one SqlClient and size multi-runner clusters",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Under the hood, the Node host builds one Effect `SqlClient` per runner and feeds that exact client to both `StatechartStorage` and `ClusterStatechartEngine` (`TimelySqlMessageStorage`).",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Avoid separate connection pools",
          text: "Do not split them across separate pools: sharing one `SqlClient` is what lets checkpoints, step history, outbox rows, and Cluster messages commit in a single database transaction.",
        },
        {
          _tag: "Paragraph",
          text: 'PostgreSQL 18.4 is what you need for multiple runners. Every runner must share the same database, use `runnerStorage: "sql"`, share the same `storagePrefix`, `clusterPrefix`, and shard count, advertise a distinct `MOTIVE_RUNNER_HOST` (or `runnerHost` / `FLY_PRIVATE_IP` / `FLY_MACHINE_ID` / `HOSTNAME`), and have at least three database connections.',
        },
        {
          _tag: "Paragraph",
          text: "On Docker, mount the protected PostgreSQL 18.4 volume at `/var/lib/postgresql` to avoid `PostgresVolumeMountError`.",
        },
        {
          _tag: "Paragraph",
          text: "If a runner crashes in a multi-runner cluster, surviving runners take over its shards after `shardingConfig.shardLockExpiration` expires (35 seconds by default). Stored deadlines always need a live runner to fire. If every runner is down or paused, nothing fires until a runner comes back, at which point recovery catches up on overdue timers.",
        },
      ],
    },
    {
      id: "cloud-bindings-and-browser-sessions",
      heading: "4. Bind cloud capabilities and keep gateway credentials out of browser JS",
      blocks: [
        { _tag: "Subheading", id: "task-role-binding", text: "Bind S3 to an ECS task role" },
        {
          _tag: "Paragraph",
          text: "The Ticket example below archives each assignment in S3. `ticket-surface.ts` declares the `ArchiveAssignment` activity and the public view. `ticket-desk.ts` lists that surface on `TicketDesk`. `ticket-app.ts` registers the handler and starts ticket 42.",
        },
        {
          _tag: "Code",
          filename: "ticket-surface.ts",
          expand: false,
          language: "ts",
          caption:
            "Share just this module with the browser. The Activity declares the work and its failure without importing AWS.",
          code: `import {
  Activity, Query, Rules, State, Statechart,
  States, View,
} from "@radiantops/motive"
import { Schema } from "effect"

const Assign = Schema.TaggedStruct("Assign", {
  assignee: Schema.NonEmptyString,
})
const ArchiveAssignment = Activity.make(
  "ArchiveAssignment",
  {
    input: Schema.String,
    success: Schema.Void,
    error: Schema.Literal("ArchiveUnavailable"),
  },
)

const rules = Rules.of<typeof Ticket>()
class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [
    Unassigned, Assigned, ArchiveFailed,
  ])
}
class Unassigned extends State.Atomic<Unassigned>()(
  "Unassigned",
) {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({
      assignee: event.assignee,
    })),
  ])
}
class Assigned extends State.Atomic<Assigned>()(
  "Assigned", { assignee: Schema.NonEmptyString },
) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ArchiveAssignment, ({ state }) =>
      state.assignee,
    ),
    on(ArchiveAssignment.Done),
    on(ArchiveAssignment.Error, ArchiveFailed),
  ])
}
class ArchiveFailed extends State.Atomic<ArchiveFailed>()(
  "ArchiveFailed",
) {}

export const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign],
})
const assignee = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const TicketSurface = View.make(TicketChart)
  .withView("assignee", assignee, {
    schema: Schema.String, error: Schema.Never,
  })
  .withSend(Assign)`,
        },
        {
          _tag: "Code",
          filename: "ticket-desk.ts",
          expand: false,
          language: "ts",
          caption: "Declare the same surfaces, in the same order, that the application exposes.",
          code: `import * as Platform from "@radiantops/motive-alchemy/platform"
import { TicketSurface } from "./ticket-surface.ts"

export class TicketDesk extends Platform.App<
  TicketDesk
>()("TicketDesk", [TicketSurface]) {}`,
        },
        {
          _tag: "Code",
          filename: "ticket-app.ts",
          expand: false,
          language: "ts",
          caption: "Reuse the same object key across retries and recovery.",
          code: `import * as Motive from "@radiantops/motive-alchemy"
import { Statechart } from "@radiantops/motive"
import { Context, Effect } from "effect"
import { memberFor } from "./policy.ts"
import {
  TicketChart, TicketSurface,
} from "./ticket-surface.ts"

type Write = (key: string, body: string) =>
  Effect.Effect<void, "ArchiveUnavailable">
export class Archive extends Context.Service<Archive, Write>()(
  "ticket/Archive",
) {}

export const app = Motive.make({
  name: "tickets",
  registrations: TicketChart.toLayer({
    activities: {
      ArchiveAssignment: ({ input, idempotencyKey }) =>
        Effect.gen(function* () {
          const archive = yield* Archive
          const key = "tickets/" + idempotencyKey
          yield* archive(key, input)
        }),
    },
  }),
  rpc: [
    Motive.expose(TicketSurface, {
      authorize: memberFor("42"),
    }),
  ],
  beforeServe: Effect.gen(function* () {
    const ticket = yield* TicketChart.client
    yield* ticket(Statechart.id("42")).start()
  }),
})`,
        },
        {
          _tag: "Code",
          filename: "ticket-desk.live.ts",
          expand: true,
          language: "ts",
          caption: "Bind PutObject when building the Layer. The activity writes the object at runtime.",
          code: `import * as AWS from "@alchemy.run/aws"
import { Config, Effect, Layer } from "effect"
import { Member } from "./policy.ts"
import { app, Archive } from "./ticket-app.ts"
import { TicketDesk } from "./ticket-desk.ts"

const build = Effect.gen(function* () {
  const bucket = yield* AWS.S3.Bucket("Archive", {})
  const put = yield* AWS.S3.PutObject(bucket).pipe(
    Effect.provide(AWS.S3.PutObjectHttp),
  )
  const token = yield* Config.Redacted("TICKET_TOKEN")
  return Layer.merge(
    Layer.succeed(Member, token),
    Layer.succeed(Archive, (key, body) =>
      put({ Key: key, Body: body }).pipe(
        Effect.asVoid,
        Effect.mapError(
          (): "ArchiveUnavailable" =>
            "ArchiveUnavailable",
        ),
      ),
    ),
  )
})

export default TicketDesk.make(
  { main: import.meta.url, app }, build,
)`,
        },
        {
          _tag: "Paragraph",
          text: "On Fargate, Alchemy binds `s3:PutObject` for the archive bucket directly to the ECS task role. The application creates no IAM user or access key. A handled `Assign` confirms the state machine commit. If the S3 write fails afterward, the machine enters `ArchiveFailed`.",
        },
        { _tag: "Subheading", id: "worker-caller", text: "Call a Motive app from a Cloudflare Worker" },
        {
          _tag: "Paragraph",
          text: "Here a Cloudflare Worker calls a `TicketDesk` app deployed behind an Alchemy gateway. `yield* TicketDesk` binds the gateway and its Secrets Store credential, `desk.connect()` opens a scoped RPC client per request, and forwarding the caller's `authorization` header lets the origin policy decide who can read.",
        },
        {
          _tag: "Code",
          filename: "api.ts",
          expand: true,
          language: "ts",
          caption:
            "An absent assignee returns null. A denied read returns 403 and a failed connection returns 502.",
          code: `import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect, Option } from "effect"
import {
  HttpServerRequest, HttpServerResponse,
} from "effect/http"
import { RpcClient } from "effect/rpc"
import { TicketDesk } from "./ticket-desk.ts"

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function* () {
    const desk = yield* TicketDesk
    return {
      fetch: Effect.gen(function* () {
        const request =
          yield* HttpServerRequest.HttpServerRequest
        const client = yield* desk.connect()
        const assignee = yield* client.Ticket("42")
          .read("assignee")
          .pipe(RpcClient.withHeaders({
            authorization:
              request.headers.authorization ?? "",
          }))
        return HttpServerResponse.jsonUnsafe({
          assignee: Option.getOrNull(assignee),
        })
      }).pipe(
        Effect.scoped,
        Effect.catchTag("AccessDenied", () =>
          Effect.succeed(
            HttpServerResponse.empty({ status: 403 }),
          ),
        ),
        Effect.orElseSucceed(() =>
          HttpServerResponse.empty({ status: 502 }),
        ),
      ),
    }
  }),
) {}`,
        },
        {
          _tag: "Paragraph",
          text: "In the stack, provide the Fargate origin and Cloudflare gateway before you resolve the Worker.",
        },
        {
          _tag: "Code",
          filename: "ticket-stack.ts",
          expand: false,
          language: "ts",
          caption: "Use this as the ticket app's `alchemy.run.ts`.",
          code: `import * as AWS from "@alchemy.run/aws"
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Aws from "@radiantops/motive-alchemy/aws"
import * as Edge from "@radiantops/motive-alchemy/cloudflare"
import * as Motive from "@radiantops/motive-alchemy/platform"
import * as Alchemy from "alchemy"
import { Config, Effect, Layer } from "effect"
import Api from "./api.ts"
import { state } from "./state.ts"
import { TicketDesk } from "./ticket-desk.ts"
import TicketDeskLive from "./ticket-desk.live.ts"

const origin = Aws.fargate({
  domain: "tickets.example.com", replicas: 2,
}).pipe(Layer.provide(Aws.rds({
  database: "tickets", engineVersion: "18.4",
})))
const host = Edge.gateway({
  credential: Config.Redacted("MOTIVE_GATEWAY_SECRET"),
}).pipe(Layer.provide(origin))
const live = TicketDeskLive.pipe(Layer.provide(host))

export default Alchemy.Stack("Tickets", {
  providers: Motive.providers(Layer.mergeAll(
    AWS.providers(), Cloudflare.providers(),
  )),
  state,
}, Effect.gen(function* () {
  const desk = yield* TicketDesk.resource
  const api = yield* Api
  return { gateway: desk.url, api: api.url }
}).pipe(Effect.provide(live)))`,
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "The gateway authenticates the connection",
          text: "The Worker proxies authenticated WebSocket upgrades to the HTTPS origin. SQL, fencing, recovery, and deadlines stay with the Node runners. The engine never runs on D1 or Durable Objects. A browser session needs its own verifier.",
        },
        {
          _tag: "Subheading",
          id: "browser-sessions",
          text: "Authenticate browser sessions without bearer tokens in JS",
        },
        {
          _tag: "Paragraph",
          text: "Browser code imports only `@radiantops/motive-alchemy/client` and the shared `View` surface. Keep bearer tokens and `MOTIVE_GATEWAY_SECRET` on the server.",
        },
        {
          _tag: "Code",
          filename: "browser-client.ts",
          expand: false,
          language: "ts",
          caption:
            "Import only the browser-safe client and the shared surface. The socket closes when the scope ends.",
          code: `import * as Browser from "@radiantops/motive-alchemy/client"
import { Effect } from "effect"
import { TicketSurface } from "./ticket-surface.ts"

export const readAssignee = Effect.gen(function* () {
  const url = new URL("/rpc", location.origin)
  url.protocol = "wss:"
  const client = yield* Browser.connect(
    [TicketSurface], url,
  )
  return yield* client.Ticket("42").read("assignee")
}).pipe(Effect.scoped)`,
        },
        {
          _tag: "Paragraph",
          text: "The browser sends its session cookie with a same-origin WebSocket upgrade to `/rpc`. The gateway verifies the session and forwards a trusted identity to the Motive origin, where `Motive.expose` authorizes each operation on the requested instance.",
        },
        GatewayBoundaryExplorable,
        {
          _tag: "Paragraph",
          text: "Pass your session verifier to `Node.serveGateway` through the `authenticateSession` hook.",
        },
        {
          _tag: "Code",
          filename: "gateway.ts",
          language: "ts",
          caption:
            "Supply an application verifier that checks the signed session, expiry, and ticket membership. It returns the server-side member token only for an authorized session.",
          code: `import * as Node from "@radiantops/motive-alchemy/node"
import { Config, Effect, Redacted } from "effect"

type Verify = (cookie: string) => Effect.Effect<
  Redacted.Redacted<string>, Node.SessionDenied
>

export const gateway = (verify: Verify) =>
  Effect.gen(function* () {
    const originUrl = yield* Config.String("GATEWAY_URL")
    const publicUrl = "https://app.example.com"
    const gatewayToken = yield* Config.Redacted(
      "MOTIVE_GATEWAY_SECRET",
    )
    const authenticateSession = (
      request: Node.SessionUpgradeRequest,
    ) => Effect.gen(function* () {
      const cookie = request.headers.cookie
      if (!cookie) return yield* new Node.SessionDenied()
      const member = Redacted.value(yield* verify(cookie))
      if (!member) return yield* new Node.SessionDenied()
      return {
        headers: { authorization: "Bearer " + member },
      }
    })

    yield* Node.serveGateway({
      port: 8787,
      originUrl,
      publicUrl,
      authenticateSession,
      gatewayToken,
    })
    return yield* Effect.never
  }).pipe(Effect.scoped)`,
        },
        {
          _tag: "Paragraph",
          text: "Run `gateway(verify)` with your Node runtime. Set `GATEWAY_URL` to the HTTPS gateway output of the ticket stack and `publicUrl` to the exact page origin. Forward `/rpc` upgrades to `127.0.0.1:8787` and preserve the Host and Origin headers.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Local HTTP tests only",
          text: "Use distinct HTTPS URLs for `originUrl` and `publicUrl`. Pass `allowInsecureLoopback: true` only for HTTP tests on `127.0.0.1`, `localhost`, or `[::1]`.",
        },
        { _tag: "Paragraph", text: "Align origin checks and message size limits across hops:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Direct WebSocket `Origin` checks:",
              detail:
                "`Node.run` accepts browser upgrades from `http://<Host>` by default and returns 403 for other origins (non-browser clients without `Origin` still connect). Set `allowedOrigins` or `MOTIVE_ALLOWED_ORIGINS` (exact origins without paths) when browsers connect directly; AWS Fargate and Fly default to their published HTTPS origin.",
            },
            {
              lead: "`maxRequestSize`:",
              detail:
                "defaults to 4 MiB (min 65,536 bytes; max 32 MiB behind Cloudflare Workers, 1 GiB elsewhere). `connect` rejects oversized sends locally with `RequestTooLarge` without dropping open view streams; keep `maxRequestSize` identical across client, gateway, and server (`MOTIVE_MAX_REQUEST_SIZE`).",
            },
            {
              lead: "PostgreSQL `maxMessageSize`:",
              detail:
                "defaults to 16 MiB (`MOTIVE_POSTGRES_MAX_MESSAGE_SIZE`); keep it identical across all runners.",
            },
          ],
        },
      ],
    },
    {
      id: "sandbox-vault",
      heading: "5. Keep sandbox and deployment secrets out of Alchemy state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Never put raw credentials in stack outputs, Docker build args, images, or Alchemy state. Use `Config.Redacted(...)` in `desk.live.ts`. Alchemy seals captured env vars into host-native secret mechanisms: AWS Secrets Manager pinned versions, Fly Secrets, Cloudflare Secrets Store, or read-only owner-scoped files on Docker (`MOTIVE_SECRETS_FILE`, `DATABASE_URL_FILE`; set `MOTIVE_DOCKER_SECRET_ROOT` to a private directory outside your repo if Docker cannot read your home directory).",
        },
        {
          _tag: "Paragraph",
          text: "Motive's Docker image drops privileges to non-root UID 1000 (`node`) via `MOTIVE_RUN_AS` after reading owner-scoped secret files. Keep `POSTGRES_PASSWORD` stable across Docker volume reuse. Replacing secret files recreates app containers but does not alter an initialized Postgres password.",
        },
        {
          _tag: "Paragraph",
          text: "E2B and Daytona share one `Sandbox.externalVault` adapter. Daytona uses only `read` and `write`. It ignores `connect`, which E2B needs to start the runner. Alchemy keeps sandbox keys and tokens in your vault and saves resource metadata in stack state.",
        },
        {
          _tag: "Code",
          filename: "vault.ts",
          expand: true,
          language: "ts",
          caption:
            "Implement `read`, `write`, and `connect` in your own `private-adapter.js` using your vault and the E2B SDK. Fail a missing read instead of minting a replacement key.",
          code: vaultModule,
        },
        {
          _tag: "Paragraph",
          text: "Sandbox constructors take `database` inline and require a bounded `ttl`. E2B pauses at timeout with `autoResume: false`. It reboots on resume (`memory: false`) and keeps its local disk. Restart the Node runner after resume to continue processing deadlines. Daytona and Modal terminate on timeout. Replacing any sandbox discards its ephemeral database.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "A persistent volume cannot host sandbox SQLite",
          text: "TypeScript rejects `persistentVolume` alongside `Sandbox.ephemeralSqlite()` at the volume field. Planning rejects the same combination if it arrives through dynamic configuration. Reserve persistent volumes for auxiliary files and use external PostgreSQL or Neon for durable state.",
        },
        {
          _tag: "Paragraph",
          text: "Use Neon for state on Daytona and an existing PostgreSQL database on Modal. Both examples mount a separate volume for cache files.",
        },
        {
          _tag: "Code",
          filename: "sandbox-daytona.ts",
          expand: false,
          language: "ts",
          caption: "Replace the E2B host and providers with this pair.",
          code: `import * as Daytona from "@alchemy.run/daytona"
import * as NeonApi from "@alchemy.run/neon"
import * as Neon from "@radiantops/motive-alchemy/neon"
import * as Motive from "@radiantops/motive-alchemy/platform"
import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import { Layer } from "effect"
import { vault } from "./vault.ts"

export const providers = Motive.providers(Layer.mergeAll(
  Daytona.providers(), NeonApi.providers(),
))
export const host = Sandbox.daytona({
  ttl: "30 minutes",
  database: Neon.postgres({
    projectName: "desk-prod", pgVersion: 18,
  }),
  persistentVolume: "desk-cache",
  vault,
})`,
        },
        {
          _tag: "Code",
          filename: "modal.ts",
          expand: false,
          language: "ts",
          caption: "Modal can connect to an existing PostgreSQL database with a redacted URL.",
          code: `import * as Modal from "@alchemy.run/modal"
import * as Database from "@radiantops/motive-alchemy/database"
import * as Motive from "@radiantops/motive-alchemy/platform"
import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import { Config } from "effect"

export const providers = Motive.providers(
  Modal.providers(),
)
export const host = Sandbox.modal({
  ttl: "30 minutes",
  database: Database.fromUrl(
    Config.Redacted("DATABASE_URL"),
  ),
  persistentVolume: "desk-cache",
})`,
        },
      ],
    },
    {
      id: "target-operations-matrix",
      heading: "6. Proof matrix and standalone starters",
      blocks: [
        {
          _tag: "Table",
          headers: [
            "Topology & subpath",
            "Proof status",
            "Writers & persistence",
            "Deadline wakes",
            "Secret boundary",
            "Your infra owns",
          ],
          rows: [
            [
              topology("Local SQLite", "local"),
              "Verified live",
              "One process; retain the database file across restarts.",
              "The local development process while running.",
              "Redacted host environment settings.",
              "File retention and local access.",
            ],
            [
              topology("Docker SQLite", "docker"),
              "Verified live",
              "One writer backed by a persistent volume.",
              "The sole Node runner.",
              "Read-only owner-scoped secret files.",
              "TLS and volume backups.",
            ],
            [
              topology("Docker PostgreSQL 18.4", "docker"),
              "Verified live",
              "Multiple runners share a volume-backed database at `/var/lib/postgresql`.",
              "Live runners watch SQL notifications and scan for due work.",
              "Read-only password and URL files.",
              "TLS, backups, and password rotation.",
            ],
            [
              topology("AWS Fargate + RDS", "aws"),
              "Preview",
              "Multiple tasks share private RDS. The default database is single-AZ.",
              "Live Fargate tasks watch SQL deadlines.",
              "Pinned Secrets Manager versions and verified database TLS.",
              "Domain, sizing, and backup policy.",
            ],
            [
              topology("Fly + Fly Postgres", "fly"),
              "Preview",
              "Multiple Machines share a separate Postgres app and volume.",
              "Keep service Machines running.",
              "Bound Fly secrets on the service.",
              "Machine user and backups.",
            ],
            [
              topology("Fly + Neon", "neon"),
              "Preview",
              "External PostgreSQL branch outlives the Machine and serves multiple runners.",
              "Use a direct connection for `LISTEN`/`NOTIFY`.",
              "Direct connection string supplied as a Fly secret.",
              "Direct URL and branch retention.",
            ],
            [
              topology("E2B / Daytona / Modal", "sandbox"),
              "Preview",
              "Ephemeral SQLite allows one writer; use external PostgreSQL or Neon for durability or multiple runners.",
              "E2B pauses (`memory: false`) and keeps disk; restart runner on resume. Daytona and Modal terminate at timeout.",
              "External vault required for E2B and Daytona; provider secrets for Modal.",
              "Vault adapter and TTL.",
            ],
            [
              topology("Cloudflare Gateway", "cloudflare"),
              "Preview",
              "Stateless edge proxy; the HTTPS origin owns storage and replicas.",
              "Origin runners handle all deadlines.",
              "Secrets Store and a private session verifier.",
              "Session policy and origin authorization.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Verified live means tested end to end. Preview means typechecked and planned offline.",
        },
        {
          _tag: "Subheading",
          id: "standalone-starters",
          text: "Standalone starters & readiness verification",
        },
        {
          _tag: "Paragraph",
          text: "To test the whole path locally, copy [starters/ticket-alchemy](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy) outside the workspace, including its `.gitignore`. Use Node 24.12+ and pnpm 12.25.1.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Check the app and all four stacks.",
              detail:
                "Run `pnpm install`, `pnpm run typecheck` (checks both the standalone app with `skipLibCheck: false` and all four Alchemy stacks), and `pnpm run lint`.",
            },
            {
              lead: "Start ticket 42.",
              detail:
                "Generate two distinct 64-hex-character tokens (`openssl rand -hex 32`) for `TICKET_TOKEN` and `INSPECT_TOKEN`, then run `pnpm start`.",
            },
            {
              lead: "Observe the assignment.",
              detail:
                "Confirm `curl --fail http://127.0.0.1:3000/readyz`, then run `pnpm run client Sam` in one shell and `pnpm run client Lee` in another (both with only `TICKET_TOKEN`). Both banners update to Lee, and restarting the server preserves Lee in `ticket.sqlite`.",
            },
            {
              lead: "Choose a target.",
              detail:
                "Stop the local server before reusing port 3000, then switch the default export in `alchemy.run.ts` between `targets.local()` (`pnpm exec alchemy dev`), `targets.docker()` (with a stable `POSTGRES_PASSWORD`), `targets.aws(domain)`, or `targets.fly(appName)`.",
            },
            {
              lead: "Review the plan.",
              detail:
                "For Docker, AWS, or Fly, inspect `pnpm run plan` before running `pnpm exec alchemy deploy`. Point your load balancer readiness check at `/readyz`, never `/healthz`. Retain the local stack state with encrypted `Redacted` secrets and a stable `ALCHEMY_STATE_PASSPHRASE` for cloud targets.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "For the SharedWorker and IndexedDB setup in [starters/browser-workbench](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench), see [Engines](/docs/run-and-observe/engines#worker).",
        },
      ],
    },
    {
      id: "rpc-transport-and-operations",
      heading: "7. Readiness probes, rolling releases, and operations",
      blocks: [
        { _tag: "Subheading", text: "Startup probes" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`GET /healthz`",
              detail: 'returns `200` with `status: "ok"` and the app name as soon as the TCP socket binds.',
            },
            {
              lead: "`GET /readyz`",
              detail:
                'returns `503` with `status: "starting"` until SQL migrations, state machine registration, `RecoveryReadiness.awaitReady`, and `beforeServe` all succeed. It then returns `200` with `status: "ready"`. Both responses include the app name.',
            },
            {
              lead: "`/rpc`",
              detail:
                "and Workbench routes return `503` before readiness. Once ready, a plain HTTP GET to `/rpc` returns `426 WebSocketRequired`.",
            },
          ],
        },
        { _tag: "Subheading", text: "Rolling releases" },
        {
          _tag: "Paragraph",
          text: "When a future release changes persisted state shapes, list the previous release in `migrationSources` on `Motive.make` (the state machine alone if unversioned, or `OldChart.registration` with `lineage` if versioned) so runners can still decode existing checkpoints, then upgrade live trees with `Node.migrateTree`. Listing `migrationSources` never mutates instances on its own. For a changed schema, import the previous definition for the source registration.",
        },
        {
          _tag: "Code",
          filename: "migration-sources.ts",
          language: "ts",
          code: `import * as Motive from "@radiantops/motive-alchemy"
import { DeskChart } from "./deskChart.ts"

const release = (name: string, ...earlier: string[]) => {
  const named = (release: string) => ({ release, build: "desk-" + release })
  return { lineage: { ...named(name), readsMessagesFrom: earlier.map(named) } }
}

// Both release labels use the same chart definition in this example.
export const upgradedApp = Motive.make({
  name: "desk",
  registrations: DeskChart.toLayer(undefined, release("2", "1")),
  migrationSources: [DeskChart.registration(undefined, release("1"))],
  rpc: [],
})`,
        },
        {
          _tag: "Paragraph",
          text: "Reserve `Node.purgeTree` for ended trees after retention review; it refuses deletion if any descendant is still running, parked, has open migration fences, pending outbox duties, or unsettled Resource publications. Commands without an answer also block deletion.",
        },
        { _tag: "Subheading", text: "Operator recovery and read-only Workbench" },
        {
          _tag: "Paragraph",
          text: "Enable `Motive.ops` separately with `authorize`, `authorizeRow`, and `redactIncident`. Inspect a parked root, then send the current `expectedIncidentId` and a stable `requestId` to queue a redrive or interrupt it. Check the disposition of each failed duty and authorize each row for outbox redrive.",
        },
        {
          _tag: "Paragraph",
          text: "Enable `Motive.workbench` separately and authorize each request. Its read-only GET routes are `/workbench`, `/workbench/api/charts`, `/workbench/api/instances`, and `/workbench/api/inspect`. For an interactive diagram, timeline, inspector, and simulation forks, embed `@radiantops/motive-workbench` and grant live sends and operator commands independently.",
        },
        {
          _tag: "Paragraph",
          text: "See [Operations](/docs/operations/overview), [Migrations](/docs/versioning-and-migrations/migrations), [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery), and [Views & RPC](/docs/views-and-rpc/overview).",
        },
      ],
    },
  ],
})
