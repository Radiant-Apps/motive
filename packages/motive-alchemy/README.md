# @radiantops/motive-alchemy

Serves Motive state machines from a Node.js process and deploys that process with [Alchemy](https://alchemy.run). It adds a typed WebSocket client that also runs in browsers.

The [ticket-alchemy starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy) is a complete application with a server, a client, access rules and four deployment targets.

## Serve an application

```sh
pnpm add @radiantops/motive-alchemy @radiantops/motive @radiantops/motive-rpc \
  effect@4.2.1 @effect/platform-node@4.2.1 @effect/sql-pg@4.2.1 @effect/sql-sqlite-node@4.2.1
```

This server opens one ticket and lets one token read and change it. `ticket.ts` and `policy.ts` come from [the starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy/src).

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

`authorize` accepts a token of 64 lowercase hexadecimal characters. Create one with `export TICKET_TOKEN="$(openssl rand -hex 32)"` and use the same value for the server and the client. This client prints `Working`:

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

Every exposed surface needs an `authorize` function, which runs for each request. If its Effect fails or answers `false`, the request is refused. Inspection, operator commands and the Workbench page are off unless you add them, and each has its own rule. `/healthz` answers while the process starts. `/readyz` succeeds once saved work has been recovered.

## Release a changed chart

A server can open a saved machine only if its chart still reads what the old one saved. After a change that breaks this, keep the old chart in your code, list its release in `migrationSources`, and upgrade each root machine with `migrateTree` from `/node`. Listing a release alone changes no machine.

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

Give `registration` the bindings and the version that the old release was registered with. This chart needs no bindings, so they are `undefined`. The old bindings never run. If the release had no version, list the chart alone: `migrationSources: [OldTicketChart]`. The host reads the list when it starts, before it has a storage or an engine. If a registration fails, the server does not start. [Migrating a live tree](https://github.com/Radiant-Apps/motive/blob/main/ARCHITECTURE.md#migrating-a-live-tree) explains the upgrade itself.

## Browser connections to the Node server

By default, `Node.run` and `Node.serve` accept a browser WebSocket upgrade only when its `Origin` matches `http://` followed by the request's `Host`. If a proxy terminates TLS or a different site serves the page, set `allowedOrigins: ["https://desk.example.com"]` in the server options. List each trusted page origin exactly, including a non-default port and omitting the trailing slash. This list replaces the default. An empty list refuses every request with an `Origin` header.

A disallowed origin gets HTTP 403 before the upgrade. Clients without an `Origin` header can still connect. Keep checking credentials and permissions on each RPC.

## How large a request can be

The default limit is 4 MiB per WebSocket request, including JSON encoding and headers. A larger send fails locally with `RequestTooLarge`. The connection and its open Views stay active.

```ts
client
  .Ticket(ticketId)
  .send.Pause({ reason })
  .pipe(Effect.catchTag("RequestTooLarge", ({ bytes, maxBytes }) => showTooLong(bytes, maxBytes)))
```

Set the same limit in bytes on the client, server and each gateway. The minimum is 65,536 bytes.

| Place                                                | Setting                                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Client                                               | `connect(surfaces, url, { maxRequestSize })`                                        |
| Cloudflare Worker that calls your app                | `connect({ maxRequestSize })` of the app that it is bound to                        |
| Server                                               | `Node.run(app, { maxRequestSize })`, or `MOTIVE_MAX_REQUEST_SIZE`                   |
| Deployed app, with or without the Cloudflare gateway | `MOTIVE_MAX_REQUEST_SIZE` where you deploy from                                     |
| A gateway that you run                               | `Node.serveGateway({ maxRequestSize })`, `createGatewayHandler({ maxRequestSize })` |

**Behind a Cloudflare gateway, also one that you make with `createGatewayHandler`, the most is 32 MiB (33,554,432).** A Worker [receives no larger message](https://developers.cloudflare.com/workers/runtime-apis/websockets/). Elsewhere it is 1 GiB. The deployment stops before it changes anything if the variable is too large, too small or not a whole number.

Nothing compares these settings for you. If they differ, this is what you see:

| Setting                                 | What happens to a request between the two limits                                                                                                                                                                                                                                                                       |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The client allows less than the server  | It fails with `RequestTooLarge`, although the server would take it                                                                                                                                                                                                                                                     |
| The client allows more than the server  | The server closes the connection with code 1009. Every call on it fails with `RpcClientError`, reason `SocketCloseError`, also open Views. The client connects again by itself after about half a second. Until then, new calls fail with the same error. Views in `motive-ui-effect` keep their values and open again |
| The gateway allows less than the server | The same, and the request does not reach the server. The Cloudflare gateway checks browsers only. For a caller that has the gateway credential, only the limit of the server counts                                                                                                                                    |

A Cloudflare Worker with the flag `pedantic_wpt`, which is off by default, may not send code 1009. It closes with 1000 instead, and open Views in `motive-ui-effect` then hide their values until you mount them again.

A client that you build with Effect's own `RpcClient` does not check the size, so it always sees the second case.

PostgreSQL has a separate `storage.maxMessageSize` limit of 16 MiB by default. Encoding an event for storage can increase its size. Allow additional room for the resulting state and the reply.

## Deployment targets

Each target is a separate subpath. Install Alchemy and the provider that the target needs. This release accepts Alchemy 2.0.0-beta.88 only.

| Target                                        | Subpath            | How this release was tested                                                           |
| --------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| Node.js server and client                     | `/node`, `/client` | Run with SQLite and PostgreSQL 18.4                                                   |
| Docker with SQLite or PostgreSQL              | `/docker`          | Two app containers run against a database. The release checks also replace containers |
| Local development                             | `/local`           | The process it starts was run, without the `alchemy dev` command                      |
| AWS Fargate and RDS                           | `/aws`             | Type checked and planned, not deployed                                                |
| Fly and Neon                                  | `/fly`, `/neon`    | Type checked and planned, with simulated providers, not deployed                      |
| Cloudflare gateway in front of another target | `/cloudflare`      | Run in Node.js with simulated sockets, not in Workers                                 |
| E2B, Daytona and Modal sandboxes              | `/sandbox`         | Run against simulated providers, not deployed                                         |

## Before you deploy

- **One saved value can take almost 16 MiB in PostgreSQL.** An event, an input or a result above that is refused with `StorageError`, operation `PostgresMessageExceedsMaxMessageSize`. To raise the limit, set `storage: { kind: "postgres", maxMessageSize }` for `Node.run`, or `MOTIVE_POSTGRES_MAX_MESSAGE_SIZE` where you deploy from. Both are in bytes, from 65,536 to 1,073,741,824. A wrong variable stops the deployment before it changes anything. Then restart every server.
- **SQLite allows one process.** Use PostgreSQL to run more than one.
- **Docker publishes on `127.0.0.1` only.** Put a proxy that terminates TLS in front of it to accept outside traffic. With several replicas, the first uses the port you chose and Docker picks a free one for each of the others.
- **The image that Motive builds for Docker leaves root.** It starts as root to read its secret files, gives the SQLite database and its directory to user 1000, `node`, and goes on as that user. If that fails, the server does not start, and the log says why. For example, a database file can belong to another user. Other files in the volume keep their owner, so give the database a volume of its own, and let no other program write to it while the server starts. Your app can write to `/tmp`, its home directory and the directory of the database. With your own `image` or `dockerfile`, your image chooses the user, who must be able to read the secret files. On Fly, the server runs as root by default.
- **Docker keeps secret files on the machine that deploys.** Set `MOTIVE_DOCKER_SECRET_ROOT` to choose the directory, outside your repository. Destroying the stack leaves the files there, so delete them yourself.
- **The Cloudflare gateway does not hide your server.** Anyone who finds the server's address can call it directly. Verify the `Authorization` header in every `authorize` function, and do not trust other headers.
- **The AWS defaults are small.** `rds` creates a `db.t4g.micro` with 20 GB. Motive sets up no standby in a second zone and does not choose how long AWS keeps backups. Each Fargate task gets 256 CPU units and 512 MB. Change these with `instanceClass`, `allocatedStorageGb`, `cpu` and `memoryMb`, and set the standby and the backups in RDS.
- **Databases are protected by default.** Destroying a stack does not delete them until you turn protection off.
