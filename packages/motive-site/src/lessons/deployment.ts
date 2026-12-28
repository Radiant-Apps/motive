import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import type { DocSection } from "../contracts.js"
import { deployTargetIds, deployTargets, serverCode, type DeployTargetId } from "../data/deployTargets.js"
import { DeskChart, Pause, Resume, Reviewing, Suspended } from "../scenarios/charts/deskChart.js"
import { defineLesson } from "./authoring.js"
import { action, evidence, experiment, readout, valueOf } from "./runtime.js"

const vaultModule = `import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import {
  read, write, connect,
} from "./private-adapter.js"

export const vault = Sandbox.externalVault({
  read, write, connect,
})`

interface Desk {
  readonly run: Simulator.Simulator<typeof DeskChart>
  readonly target: DeployTargetId
}

// A deployment plan is a comparison lens. It cannot mutate the simulator,
// create infrastructure or grant extra commands to the public Desk surface.
function desk(target: DeployTargetId, compare = false) {
  const createRuntime = experiment<Desk>(
    () => ({ run: Effect.runSync(Simulator.make(DeskChart, { name: "desk-1" })), target }),
    ({ run, target }) => {
      const { label, guarantees } = deployTargets[target]
      const paused = run.snapshot.at(Suspended)
      return evidence(
        run,
        [
          action("Pause", "Pause desk", "send", Option.isSome(run.snapshot.at(Reviewing))),
          action("Resume", "Resume desk", "send", Option.isSome(paused)),
          ...(compare
            ? deployTargetIds.map((id) => action(id, deployTargets[id].label, "preset", id !== target))
            : []),
        ],
        [
          readout("Plan", label, "active"),
          readout("SqlClient", guarantees.SqlClient),
          readout("snapshot.at(Suspended)", paused._tag),
          readout("Storage", guarantees.Storage),
          readout("Replicas", guarantees.Replicas),
          readout("Wake", guarantees.Wake),
          readout("Transport", guarantees["Transport & Auth"]),
        ],
      )
    },
    (state, id) => {
      const next = deployTargetIds.find((target) => target === id)
      if (next) return { run: state.run, target: next }
      const event = id === "Pause" ? Pause.make({ reason: "Review requested" }) : Resume.make({})
      return { run: Result.getOrThrow(state.run.send(event)), target: state.target }
    },
  )
  return { chart: DeskChart, createRuntime, mode: "host" as const }
}

export const deploymentSections = [
  {
    id: "standalone-starters",
    heading: "Standalone starters",
    blocks: [
      {
        _tag: "Paragraph",
        text: "Copy either starter outside the workspace. Use Node 24.12 or later, pnpm 12.25.1 and a registry that serves the pinned Motive 0.1.0 packages. Run `pnpm install`, `pnpm run typecheck` and `pnpm run lint` in the copy.",
      },
      {
        _tag: "List",
        ordered: true,
        items: [
          {
            lead: "Start ticket 42",
            detail:
              "In `starters/ticket-alchemy`, supply distinct TICKET_TOKEN and INSPECT_TOKEN values through your secret manager. Generate each independently with `openssl rand -hex 32` for 64 lowercase hexadecimal characters. Run `pnpm start` and wait for `curl --fail http://127.0.0.1:3000/readyz` to succeed.",
          },
          {
            lead: "Observe the assignment",
            detail:
              "Give a second shell only TICKET_TOKEN. Run `pnpm run client Sam`. Leave it open and run `pnpm run client Lee` in another member shell. Both banners should change to Lee. Restart the server and check the assignment in ticket.sqlite.",
          },
          {
            lead: "Choose a target",
            detail:
              "Stop the server before reusing port 3000. Change the default export in alchemy.run.ts. Use `targets.local()` with `pnpm exec alchemy dev`, `targets.docker()` with a stable POSTGRES_PASSWORD, `targets.aws(domain)` with a domain you control or `targets.fly(appName)` with an available name.",
          },
          {
            lead: "Review the plan",
            detail:
              "For Docker, AWS or Fly, review `pnpm run plan` before `pnpm exec alchemy deploy`. Retain the encrypted stack state and its ALCHEMY_STATE_PASSPHRASE for AWS and Fly. A new target leaves existing tickets in the old store.",
          },
        ],
      },
      {
        _tag: "Paragraph",
        text: "In `starters/browser-workbench`, run `pnpm run build` and `pnpm start`. Open the printed URL in two tabs of one browser profile. A SharedWorker holds a Web Lock during recovery and writes to IndexedDB. A separate ELK worker lays out the diagram. Pin step 1 in one tab, choose Fork Here and send another assignment to the fork. The live tab keeps Sam. Closing the last tab can stop deadline processing until recovery. Clearing site storage can erase the ticket.",
      },
    ],
  },
  {
    id: "target-operations-matrix",
    heading: "Deployment targets, sandboxes, and read-only Workbench",
    blocks: [
      {
        _tag: "Paragraph",
        text: "A stored deadline needs a running worker to fire; after an outage, recovery catches up on overdue timers. Multi-runner deployments need shared SQL, matching Cluster prefixes and shard counts, SQL registration, and distinct runner addresses. Keep secrets out of images, logs, plans, and stack outputs.",
      },
      {
        _tag: "Table",
        headers: ["Topology", "Writers & persistence", "Deadline wakes", "Secrets"],
        rows: [
          [
            "Local SQLite",
            "One process. Retain the database file across restarts.",
            "The development process while running.",
            "Read redacted settings on the host.",
          ],
          [
            "Docker SQLite",
            "One writer. A protected volume outlives the container.",
            "The sole Node runner.",
            "Mount owner-only files read-only.",
          ],
          [
            "Docker PostgreSQL 18.4",
            "Multiple runners share a protected volume-backed database at /var/lib/postgresql.",
            "Live runners receive SQL notifications and scan for due work.",
            "Keep the database password stable across volume reuse. Revised files replace containers.",
          ],
          [
            "AWS Fargate + RDS",
            "Multiple tasks share private RDS across task replacement. Use networking in at least two zones.",
            "Live Fargate tasks watch SQL deadlines.",
            "Pin Secrets Manager versions and verify database TLS.",
          ],
          [
            "Fly + Fly Postgres",
            "Multiple Machines can share a separate Postgres app. Retain its database volume.",
            "Keep service Machines running.",
            "Bind Fly secrets to the service.",
          ],
          [
            "Fly + Neon",
            "The plan uses one Machine. The external PostgreSQL branch can serve multiple runners and outlives the Machine.",
            "Use a direct session for LISTEN/NOTIFY.",
            "Supply the direct connection string as a Fly secret.",
          ],
          [
            "E2B / Daytona / Modal",
            "Ephemeral SQLite allows one writer. A sandbox volume cannot make it durable. Use external PostgreSQL or Neon for persistence or multiple runners.",
            "Pause or expiry can leave no owner. Resume or replace the runner to recover retained work.",
            "E2B and Daytona require an external vault. Use provider secrets for Modal.",
          ],
          [
            "Cloudflare Gateway",
            "No edge writer or volume. The fixed HTTPS origin owns storage and replica limits.",
            "Only origin runners process deadlines.",
            "Keep machine credentials at the edge. Verify same-origin browser sessions privately and authorize RPCs again at the origin.",
          ],
        ],
      },
      {
        _tag: "Paragraph",
        text: 'Multi-runner deployments rely on shared SQL runner registration (`runnerStorage: "sql"`). After a runner crashes, another runner takes over its shards once the shard lease expires (35 seconds by default via `shardingConfig.shardLockExpiration`), plus reassignment and recovery. Motive\'s Docker image drops privileges to non-root user 1000 (`node`) after reading secret files; Fly Machines run as root by default unless your own image changes the user.',
      },
      {
        _tag: "Table",
        headers: ["Target", "Subpath", "How 0.1.0 was verified"],
        rows: [
          [
            "Node.js host and browser-safe client",
            "`/node`, `/client`",
            "Executed live with SQLite and PostgreSQL 18.4",
          ],
          [
            "Docker with PostgreSQL 18.4",
            "`/docker`",
            "Executed live with two app containers against PostgreSQL 18.4, plus container replacement in release checks",
          ],
          [
            "Docker with SQLite",
            "`/docker`",
            "Executed live as a single-writer container with a persistent volume, including container replacement",
          ],
          [
            "Local development host",
            "`/local`",
            "Started and exercised the spawned process (without `alchemy dev`)",
          ],
          ["AWS Fargate + RDS", "`/aws`", "Typechecked and planned; not deployed live in 0.1.0"],
          [
            "Fly.io and Neon",
            "`/fly`, `/neon`",
            "Typechecked and planned against simulated providers; not deployed live in 0.1.0",
          ],
          [
            "Cloudflare gateway",
            "`/cloudflare`",
            "Executed in Node.js with simulated sockets; not deployed to Workers in 0.1.0",
          ],
          [
            "E2B, Daytona, and Modal sandboxes",
            "`/sandbox`",
            "Executed against simulated providers; not deployed live in 0.1.0",
          ],
        ],
      },
      {
        _tag: "Paragraph",
        text: "Use `Node.migrateTree` from `@radiantops/motive-alchemy/node` with a migration declaration, root ID and child policy. Keep source decoders available through the rollout. Reserve `Node.purgeTree` for ended trees after retention review. An open migration fence, an unsettled publication or a command without an answer blocks deletion. If `purgedInstances` is positive but `purgedMessages` is missing, no Cluster engine has used this storage yet.",
      },
      {
        _tag: "Paragraph",
        text: "Enable `Motive.workbench` separately and authorize each request. Its read-only GET routes list charts and instances and inspect a checkpoint, recent steps, outstanding outbox rows and the park journal. For an interactive diagram, timeline, inspector and simulation forks, embed `@radiantops/motive-workbench`. Grant live sends and operator commands independently.",
      },
    ],
  },
] as const satisfies readonly DocSection[]

export const deployment = defineLesson({
  id: "deployment/overview",
  title: "Infrastructure as Effects",
  examplePrefix: "deployment",
  companionScenario: "desk",
  deck: "Run the same review desk on a laptop, a container host or a cloud service. Keep its public API small and give each host the storage it needs.",
  summary:
    "Keep one Desk state machine and swap its Alchemy host and database layers cleanly across local, Docker, AWS, Fly, and Neon.",
  keywords: ["Alchemy", "deployment", "gateway", "external vault", "secrets", ...deployTargetIds],
  symbols: [
    "@radiantops/motive-alchemy",
    "Motive.make",
    "Motive.expose",
    "Motive.inspect",
    "Sandbox.externalVault",
    "SqlClient",
    "Layer.provide",
  ],
  diagnostics: [],
  beats: [
    {
      ...desk("local"),
      source: serverCode,
      filename: "server.ts",
      focus: ["Motive.make", "Motive.expose", "Motive.inspect"],
      title: "Expose a narrow public API",
      body: "Register `DeskChart` once with `Motive.make`. Members can pause and resume through `Motive.expose`, while `Motive.inspect` uses a separate operator policy. Reviewer approval commands stay private.",
      note: "Pause both regions, then resume. Public commands pass through `Motive.expose`, while authorization runs on the host.",
    },
    {
      ...desk("docker", true),
      source: deployTargets.docker.code,
      filename: "alchemy.run.ts",
      focus: ["Docker.host", "Docker.postgres", "Motive.providers"],
      title: "Swap deployment targets around the same server",
      body: "Compare deployment targets around the same server: the host and database layers swap out cleanly while the state machine stays identical. Open Source for the Docker stack, or compare all seven targets below.",
      note: "Cluster and Motive storage share one `SqlClient` per runner so state changes and outbox messages commit together. A gateway forwards RPC calls to the origin.",
    },
    {
      ...desk("sandbox"),
      source: vaultModule,
      filename: "vault.ts",
      focus: ["Sandbox.externalVault", "read, write, connect,"],
      title: "Keep credentials out of deployment state",
      body: "Bind `Sandbox.externalVault` to a private adapter so Alchemy state stores only references and real secrets are resolved on the trusted host.",
      note: "Keep gateway credentials out of browser JavaScript. Client code uses the browser-safe `@radiantops/motive-alchemy/client` entry point.",
    },
  ],
  proseSections: [
    deploymentSections[0],
    {
      id: "infrastructure-as-effects",
      heading: "Compare deployment targets",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Choose a target and follow the highlighted lines in `alchemy.run.ts`. Each plan changes the host and database around the same `server.ts`. Members can pause and resume one desk. Operators can inspect it.",
        },
        {
          _tag: "Code",
          filename: "server.ts",
          language: "ts",
          code: serverCode,
        },
        {
          _tag: "Paragraph",
          text: "Save these files alongside `deskChart.ts` (included in Playground's companion files). Use `@radiantops/motive-alchemy@0.1.0`, Effect 4.2.1, and matching Alchemy v2 packages at `2.0.0-beta.88`. Importing `server.ts` constructs a description. The Node host opens SQL, registers the chart, and waits for recovery before running `beforeServe`. Starting the same desk again preserves its reviews.",
        },
        {
          _tag: "Code",
          filename: "desk-surface.ts",
          language: "ts",
          caption: "The public surface exposes only Pause and Resume; reviewer approvals stay private.",
          code: `import { View } from "@radiantops/motive"
import {
  DeskChart, Pause, Resume,
} from "./deskChart.ts"

export const DeskSurface = View.make(DeskChart)
  .withSend([Pause, Resume])`,
        },
        {
          _tag: "Code",
          filename: "desk.ts",
          language: "ts",
          caption: "A caller imports the declaration. The host supplies its implementation.",
          code: `import * as Platform from "@radiantops/motive-alchemy/platform"
import { DeskSurface } from "./desk-surface.ts"

export class Desk extends Platform.App<Desk>()(
  "Desk", [DeskSurface],
) {}`,
        },
        {
          _tag: "Paragraph",
          text: "`Motive.expose` requires an explicit `authorize` policy. Check the instance as well as the caller. Missing or empty credentials fail closed. `Motive.inspect` grants no right to redrive a parked desk. Operations and Workbench access stay disabled.",
        },
        {
          _tag: "Code",
          filename: "policy.ts",
          language: "ts",
          caption:
            "Use distinct, random 64-character lowercase hexadecimal tokens for the member and the operator, and compare them in constant time with Node's crypto `timingSafeEqual` (as in `starters/ticket-alchemy/src/policy.ts`) or replace the check with your identity service.",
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
          _tag: "Code",
          filename: "desk.live.ts",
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
          _tag: "Code",
          filename: "state.ts",
          language: "ts",
          caption:
            "The stack tracks infrastructure in encrypted local state. Keep a stable ALCHEMY_STATE_PASSPHRASE in your secret manager.",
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
        {
          _tag: "Callout",
          tone: "warning",
          title: "Keep credentials on the host",
          text: "Supply the two tokens in the deployment environment. Keep secrets and database URLs `Redacted` and out of stack outputs, build arguments, logs and browser bundles. Use TLS for traffic outside the local development host.",
        },
      ],
    },
    {
      id: "interchangeable-targets",
      heading: "Choose a host and database",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each stack provides a host to `DeskLive` and registers its vendors with `Motive.providers`. Reading `yield* Desk.resource` gives the deployment URL. The database holds the reviews. Changing the database Layer alone leaves existing reviews in the previous store.",
        },
        {
          _tag: "Table",
          headers: ["Target", "State survives in", "Who handles deadlines"],
          rows: [
            ["Local SQLite", "Local database file", "Development process"],
            ["Docker · PG 18.4", "Protected volume", "Two Node containers"],
            ["AWS ECS + RDS", "Managed PostgreSQL", "Two Fargate tasks"],
            ["Fly.io", "Fly Postgres volume", "Two Fly machines"],
            ["Fly + Neon", "Neon branch", "One Fly machine"],
            ["E2B", "Disk retained on pause", "Sandbox while running"],
            ["Daytona, Modal", "External PostgreSQL or Neon", "Sandbox until termination"],
            ["Cloudflare Gateway", "RDS at the origin", "Fargate tasks at the origin"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "SQLite admits a single writer. `Local.host` rejects a second replica at `replicas`. A two-runner Docker host requires `MultiWriterDatabase`. Providing SQLite fails at `Layer.provide` with `RequiresPostgres`. The planner also checks the topology before provisioning.",
        },
        {
          _tag: "Code",
          filename: "docker-sqlite.ts",
          language: "ts",
          caption:
            "Substitute this host in the Docker stack to keep a single writer and a persistent volume.",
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
        {
          _tag: "Paragraph",
          text: "For Docker with PostgreSQL 18.4, supply a stable `POSTGRES_PASSWORD`. The adapter builds the app image and mounts `desk-pg18` at `/var/lib/postgresql`. The volume defaults to `RemovalPolicy.protect()`. On AWS, use a domain you control for the HTTPS load balancer.",
        },
        {
          _tag: "Paragraph",
          text: "The Fly + Neon stack connects to the protected production branch through `directConnectionString`. This bypasses transaction pooling so `TimelySqlMessageStorage` can keep a PostgreSQL session open for `LISTEN/NOTIFY` deadline wakes.",
        },
      ],
    },
    {
      id: "task-role-binding",
      heading: "Bind S3 to the ECS task role",
      blocks: [
        {
          _tag: "Paragraph",
          text: "For a second application, give Ticket 42 an assignment Activity. Entering Assigned records the name and starts the archive write. A failed write moves the ticket to ArchiveFailed. Clients can assign the ticket and read the current assignee.",
        },
        {
          _tag: "Code",
          filename: "ticket-surface.ts",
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
          filename: "ticket-desk.live.ts",
          language: "ts",
          caption:
            "Acquire PutObject during construction. The handler writes at runtime and reuses its object key across retries and recovery.",
          code: `import * as AWS from "@alchemy.run/aws"
import * as Motive from "@radiantops/motive-alchemy"
import { Statechart } from "@radiantops/motive"
import { Config, Context, Effect, Layer } from "effect"
import { Member, memberFor } from "./policy.ts"
import { TicketDesk as Desk } from "./ticket-desk.ts"
import {
  TicketChart, TicketSurface,
} from "./ticket-surface.ts"

type Write = (key: string, body: string) =>
  Effect.Effect<void, "ArchiveUnavailable">
class Archive extends Context.Service<Archive, Write>()(
  "ticket/Archive",
) {}

const app = Motive.make({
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
})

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

export default Desk.make(
  { main: import.meta.url, app }, build,
)`,
        },
        {
          _tag: "Paragraph",
          text: "On Fargate, Alchemy binds `s3:PutObject` for the archive bucket directly to the ECS task role. The application creates no IAM user or access key. A handled Assign confirms the chart commit. The S3 write can still fail afterward.",
        },
      ],
    },
    {
      id: "worker-caller",
      heading: "Call a Motive app from a Cloudflare Worker",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Here a Cloudflare Worker calls a `TicketDesk` app deployed behind an Alchemy gateway. `yield* Desk` binds the gateway and its Secrets Store credential, `desk.connect()` opens a scoped RPC client per request, and forwarding the caller’s `authorization` header lets the origin policy decide who can read.",
        },
        {
          _tag: "Code",
          filename: "api.ts",
          language: "ts",
          caption:
            "An absent assignee returns null. A denied read returns 403 and a failed connection returns 502.",
          code: `import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect, Option } from "effect"
import {
  HttpServerRequest, HttpServerResponse,
} from "effect/http"
import { RpcClient } from "effect/rpc"
import { TicketDesk as Desk } from "./ticket-desk.ts"

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function* () {
    const desk = yield* Desk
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
          _tag: "Code",
          filename: "ticket-stack.ts",
          language: "ts",
          caption:
            "Use this as the ticket app’s alchemy.run.ts. Provide the hosted desk before resolving the dependent Worker.",
          code: `import * as AWS from "@alchemy.run/aws"
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Aws from "@radiantops/motive-alchemy/aws"
import * as Edge from "@radiantops/motive-alchemy/cloudflare"
import * as Motive from "@radiantops/motive-alchemy/platform"
import * as Alchemy from "alchemy"
import { Config, Effect, Layer } from "effect"
import Api from "./api.ts"
import { state } from "./state.ts"
import { TicketDesk as Desk } from "./ticket-desk.ts"
import DeskLive from "./ticket-desk.live.ts"

const origin = Aws.fargate({
  domain: "tickets.example.com", replicas: 2,
}).pipe(Layer.provide(Aws.rds({
  database: "tickets", engineVersion: "18.4",
})))
const host = Edge.gateway({
  credential: Config.Redacted("MOTIVE_GATEWAY_SECRET"),
}).pipe(Layer.provide(origin))
const live = DeskLive.pipe(Layer.provide(host))

export default Alchemy.Stack("Tickets", {
  providers: Motive.providers(Layer.mergeAll(
    AWS.providers(), Cloudflare.providers(),
  )),
  state,
}, Effect.gen(function* () {
  const desk = yield* Desk.resource
  const api = yield* Api
  return { gateway: desk.url, api: api.url }
}).pipe(Effect.provide(live)))`,
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "The gateway authenticates the connection",
          text: "The Worker proxies authenticated WebSocket upgrades to the HTTPS origin. SQL, fencing, recovery and deadlines stay with the Node runners. The engine never runs on D1 or Durable Objects. A browser session needs its own verifier.",
        },
      ],
    },
    {
      id: "browser-sessions",
      heading: "Authenticate browser sessions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Serve the page over HTTPS. Route its same-origin `/rpc` upgrades to a Node gateway behind your TLS terminator. The browser sends its session cookie and Origin automatically. The gateway validates the session and opens a separate authenticated connection to the Cloudflare gateway.",
        },
        {
          _tag: "Code",
          filename: "browser-client.ts",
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
          _tag: "Code",
          filename: "gateway.ts",
          language: "ts",
          caption:
            "Supply an application verifier that checks the signed session, expiry and ticket membership. It returns the server-side member token only for an authorized session.",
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
          text: "Run `gateway(verify)` with your Node runtime. Set `GATEWAY_URL` to the HTTPS gateway output of the ticket stack and `publicUrl` to the exact page origin. Forward `/rpc` upgrades to `127.0.0.1:8787` and preserve the Host and Origin headers. The Node gateway checks the origin, strips untrusted RPC headers and fails closed on `SessionDenied`. Keep the member token, the gateway credential and the verifier on the server.",
        },
      ],
    },
    {
      id: "sandbox-vault",
      heading: "Store sandbox keys in a vault",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Sandbox constructors take `database` inline rather than via `Layer.provide` so TypeScript can reject `persistentVolume` or multi-replica configurations paired with `Sandbox.ephemeralSqlite()` at the call site. With a 30-minute TTL and `autoResume: false`, the E2B plan pauses the sandbox and retains SQLite on disk. The output URL is local to the sandbox. Resume it to process deadlines. Daytona and Modal terminate at timeout. Replacing a sandbox on any provider loses its ephemeral database.",
        },
        {
          _tag: "Paragraph",
          text: "E2B and Daytona can issue credentials you cannot retrieve a second time. Supply a private adapter that writes them to an external vault and reads them by the full sandbox address. E2B also needs a scoped connection built with the supplied credentials. Keep those values out of Alchemy state.",
        },
        {
          _tag: "Code",
          filename: "private-adapter.d.ts",
          language: "ts",
          caption:
            "Implement this interface in your own private-adapter.js using your vault and the E2B SDK. Fail a missing read instead of minting a replacement key.",
          code: `import type {
  ConnectSandbox, VaultAdapter,
} from "@radiantops/motive-alchemy/sandbox"

export declare const read: VaultAdapter["read"]
export declare const write: VaultAdapter["write"]
export declare const connect: ConnectSandbox`,
        },
        {
          _tag: "Code",
          filename: "vault.ts",
          language: "ts",
          caption: "The E2B plan and the Daytona host below both import this vault.",
          code: vaultModule,
        },
        {
          _tag: "Code",
          filename: "sandbox-daytona.ts",
          language: "ts",
          caption:
            "Replace the E2B host and providers with this pair. The cache lives on the volume and the reviews live in Neon.",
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
        {
          _tag: "Callout",
          tone: "warning",
          title: "A persistent volume cannot host sandbox SQLite",
          text: "TypeScript rejects `persistentVolume` alongside `Sandbox.ephemeralSqlite()` at the volume field. Planning rejects the same combination if it arrives through dynamic configuration. Reserve persistent volumes for auxiliary files and use external PostgreSQL or Neon for durable reviews.",
        },
      ],
    },
    {
      id: "single-sqlclient-architecture",
      heading: "Share one SqlClient",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When Legal approves a review, the chart may also need to enqueue work. Give `StatechartStorage` and `TimelySqlMessageStorage` the same Effect `SqlClient` so the checkpoint, step, outbox, and Cluster messages can commit in one database transaction.",
        },
        {
          _tag: "Paragraph",
          text: "`TimelySqlMessageStorage` tracks the next deadline. PostgreSQL notifications wake other runners when an earlier timer or retry arrives. The example starts one runner.",
        },
        {
          _tag: "Paragraph",
          text: 'For automatic takeover, run several hosts against the same PostgreSQL database with `runnerStorage: "sql"`. Give each runner its own `shardingConfig.runnerAddress` and at least three database connections. Use the same table prefixes and shard count on every host. When a runner crashes, another can take over after the shard lease expires. The default `runnerStorage: "memory"` is for one runner.',
        },
        {
          _tag: "Code",
          filename: "cluster-server.ts",
          language: "ts",
          caption:
            "Pair this host with `DeskChart` (`deskChart.ts`). This boot check waits for recovery; a running service keeps the same layer open for its lifetime.",
          code: `import { PgClient } from "@effect/sql-pg"
import {
  ClusterStatechartEngine,
  RecoveryReadiness,
} from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"
import { Config, Effect, Layer } from "effect"
import { DeskChart } from "./deskChart.js"

const SqlLive = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL"),
})

const StorageLive = StatechartStorage.layerWith({
  prefix: "statechart",
}).pipe(Layer.provideMerge(SqlLive))

const ClusterLive = ClusterStatechartEngine.layerSingle({
  runnerStorage: "sql",
}).pipe(Layer.provideMerge(StorageLive))

export const AppLive = DeskChart.toLayer().pipe(
  Layer.provideMerge(ClusterLive),
)

export const boot = Effect.gen(function* () {
  const readiness = yield* RecoveryReadiness
  yield* readiness.awaitReady
}).pipe(Effect.provide(AppLive))`,
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Avoid separate connection pools",
          text: "Opening separate pools for `StatechartStorage` and `MessageStorage` breaks transaction sharing. Provide both with the same `SqlClient` layer.",
        },
      ],
    },
    deploymentSections[1],
    {
      id: "rpc-transport-and-operations",
      heading: "RPC and recovery",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Watching a parent and several child charts over separate HTTP/1.1 streams can exhaust an origin’s connection limit. The Node host multiplexes authorized RPC groups over `/rpc`. When wiring your own server, merge `ViewRpc`, `OpsRpc` and `InspectRpc` with `RpcServer.layerHttp` and `protocol: "websocket"`. Keep raw Cluster entity endpoints private.',
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Startup readiness",
              detail:
                "Check process liveness at `/healthz`. Route traffic only when `/readyz` reports success after `readiness.awaitReady` and `beforeServe`.",
            },
            {
              lead: "Parked incident recovery",
              detail:
                "Inspect a parked root with `StatechartInspect`. Send the current `expectedIncidentId` and a stable `requestId` to `StatechartOps.redriveParked` or `interruptParked` so an old decision cannot resolve a newer incident. A redrive queues work. Check the disposition of each failed duty.",
            },
            {
              lead: "Rolling releases",
              detail:
                "Pass the registrations of old releases as `migrationSources`, so that a runner can read their checkpoints during `StatechartMigration.migrateTree`. For an old release without a version, `MotiveAlchemy.make` also takes the chart alone.",
            },
            {
              lead: "Safe tree purge",
              detail:
                "Use `Purge` from `@radiantops/motive-storage`. Open migration fences, unsettled publication obligations and commands without an answer prevent deletion.",
            },
          ],
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Pause the local simulation and compare a gateway plan.",
      expected: "The Cloudflare plan is selected while `Suspended` remains present.",
      check: (s) =>
        valueOf(s, "Plan") === deployTargets.cloudflare.label &&
        valueOf(s, "snapshot.at(Suspended)") === "Some",
    },
  ],
})
