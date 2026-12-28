# @radiantops/motive-alchemy

Serves Motive state machines from a Node.js host and deploys them with [Alchemy](https://alchemy.run), alongside a browser-safe typed WebSocket client (`/client`).

Start from the complete [ticket-alchemy starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy) for a working server, client, auth policy, and four deployment targets.

## Serve an application

```sh
pnpm add @radiantops/motive-alchemy @radiantops/motive @radiantops/motive-rpc \
  effect@4.2.1 @effect/platform-node@4.2.1 @effect/sql-pg@4.2.1 @effect/sql-sqlite-node@4.2.1
```

This server starts ticket `42` and authorizes access with a single bearer token (`ticket.ts` and `policy.ts` come from [the starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy/src)):

```ts
import { NodeRuntime } from "@effect/platform-node"
import { Statechart } from "@radiantops/motive"
import * as MotiveAlchemy from "@radiantops/motive-alchemy"
import * as Node from "@radiantops/motive-alchemy/node"
import { AccessDenied } from "@radiantops/motive-rpc"
import { Config, Effect } from "effect"
import { authorize } from "./policy.ts"
import { TicketChart, TicketSurface, ticketId } from "./ticket.ts"

const app = MotiveAlchemy.make({
  name: "ticket",
  registrations: TicketChart.toLayer(),
  rpc: [
    MotiveAlchemy.expose(TicketSurface, {
      // Without the instance check, the token would open every ticket.
      authorize: ({ payload }, headers) =>
        payload.instanceId === ticketId
          ? Config.Redacted("TICKET_TOKEN").pipe(
              Effect.orDie,
              Effect.flatMap((token) => authorize(headers, token)),
            )
          : Effect.fail(new AccessDenied()),
    }),
  ],
  beforeServe: Effect.gen(function* () {
    const ticket = (yield* TicketChart.client)(Statechart.id(ticketId))
    yield* ticket.start({ ticketId })
  }),
})

NodeRuntime.runMain(
  Node.run(app, {
    host: "127.0.0.1",
    port: 3000,
    storage: { kind: "sqlite", sqlitePath: "./ticket.sqlite" },
  }),
)
```

Create a 64-hex-character token (`export TICKET_TOKEN="$(openssl rand -hex 32)"`) and connect with the typed client (prints `Working`):

```ts
import { connect } from "@radiantops/motive-alchemy/client"
import { Config, Effect, Option, Redacted } from "effect"
import { RpcClient } from "effect/rpc"
import { TicketSurface, ticketId } from "./ticket.ts"

const readStatus = Effect.gen(function* () {
  const token = yield* Config.Redacted("TICKET_TOKEN")
  const client = yield* connect([TicketSurface], "ws://127.0.0.1:3000/rpc")
  return yield* client
    .Ticket(ticketId)
    .read("status")
    .pipe(RpcClient.withHeaders({ authorization: "Bearer " + Redacted.value(token) }))
}).pipe(Effect.scoped)

console.log(Option.getOrThrow(await Effect.runPromise(readStatus)))
```

Every exposed surface requires an `authorize` policy (failing or returning `false` denies access). Inspection, operator routes, and Workbench routes stay off until explicitly enabled with their own policies. `/healthz` responds during startup; `/readyz` succeeds once recovery completes.

## Release a changed chart

When a persisted schema changes, keep the previous chart in `migrationSources` and upgrade live roots with `Node.migrateTree` (listing `migrationSources` alone never mutates instances):

```ts
import * as MotiveAlchemy from "@radiantops/motive-alchemy"
import { OldTicketChart } from "./old-ticket.ts"
import { TicketChart } from "./ticket.ts"

const release = (name: string, ...earlier: string[]) => {
  const named = (release: string) => ({ release, build: "ticket-" + release })
  return { lineage: { ...named(name), readsMessagesFrom: earlier.map(named) } }
}

export const app = MotiveAlchemy.make({
  name: "ticket",
  registrations: TicketChart.toLayer(undefined, release("2", "1")),
  migrationSources: [OldTicketChart.registration(undefined, release("1"))],
  rpc: [],
})
```

Pass `OldTicketChart` directly when the prior release had no lineage version. See [Migrating a live tree](https://github.com/Radiant-Apps/motive/blob/main/ARCHITECTURE.md#migrating-a-live-tree) for the upgrade protocol.

## Browser origins and request limits

- **WebSocket `Origin` checks.** By default, `Node.run` and `Node.serve` accept browser upgrades from `http://<Host>` and return HTTP 403 for other origins. Clients without an `Origin` header can still connect. Set `allowedOrigins: ["https://desk.example.com"]` on the server or host target to override the comma-separated `MOTIVE_ALLOWED_ORIGINS` setting. Use exact HTTP or HTTPS origins without paths. AWS Fargate and Fly use their published HTTPS origin when neither setting is present.
- **Request size (`maxRequestSize`):** Defaults to **4 MiB** (min 65,536 bytes; max 32 MiB behind Cloudflare Workers, 1 GiB elsewhere). Oversized sends fail locally with `RequestTooLarge` without dropping open Views; set the same byte limit across client (`connect`), server (`Node.run` / `MOTIVE_MAX_REQUEST_SIZE`), and gateway (`Node.serveGateway` / `createGatewayHandler`).
- **PostgreSQL `maxMessageSize`:** Defaults to **16 MiB** per stored value (`storage.maxMessageSize` or `MOTIVE_POSTGRES_MAX_MESSAGE_SIZE`, 65,536 bytes to 1 GiB). Oversized values fail with `PostgresMessageExceedsMaxMessageSize`; keep the same limit across all runners.

## Deployment targets

Each target lives on its own subpath and pins Alchemy `2.0.0-beta.88`:

| Target                                 | Subpath            | Status                |
| -------------------------------------- | ------------------ | --------------------- |
| Node.js server and browser-safe client | `/node`, `/client` | Verified live         |
| Docker with SQLite or PostgreSQL 18.4  | `/docker`          | Verified live         |
| Local development host                 | `/local`           | Verified live         |
| AWS Fargate and RDS                    | `/aws`             | Preview (plan-tested) |
| Fly.io and Neon                        | `/fly`, `/neon`    | Preview (plan-tested) |
| Cloudflare gateway                     | `/cloudflare`      | Preview (plan-tested) |
| E2B, Daytona, and Modal sandboxes      | `/sandbox`         | Preview (plan-tested) |

## Production checklist

- **SQLite vs. PostgreSQL:** Use SQLite for single-process hosts and PostgreSQL 18.4 for multi-runner clusters.
- **Docker networking & permissions:** Docker binds `127.0.0.1` by default (terminate TLS in front). Motive's Docker image drops to non-root `node` (UID 1000) after reading secret files; keep secret files outside your repo via `MOTIVE_DOCKER_SECRET_ROOT`. Fly Machines run as root unless your custom image changes the user.
- **Origin authorization:** A Cloudflare gateway does not replace origin auth; always verify credentials inside every `authorize` hook.
- **Sizing & backups:** AWS defaults are minimal (`db.t4g.micro`, 256 CPU / 512 MB Fargate, single-AZ); size RDS and Fargate for production. Databases keep deletion protection enabled by default.
