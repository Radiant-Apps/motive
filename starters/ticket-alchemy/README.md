# Assign a ticket over WebSocket

Ticket 42 starts unassigned. Assign it to Sam and read the banner at the position the server just acknowledged. Leave the connection open and reassign the ticket from another client. Both clients see the change.

This starter uses Motive 0.1.0, Effect 4.2.1 and Alchemy 2.0.0-beta.88. Copy this directory, including its `.gitignore`, outside the workspace and use Node 24.12 or later, pnpm 12.25.1 and a registry with the pinned packages.

## Start the standalone server

```sh
pnpm install
pnpm run typecheck
pnpm run lint
export TICKET_TOKEN="$(openssl rand -hex 32)"
export INSPECT_TOKEN="$(openssl rand -hex 32)"
pnpm start
```

Keep the two tokens distinct. Each is 32 random bytes written as 64 lowercase hexadecimal characters. Pass the same `TICKET_TOKEN` to a second shell through your secret manager. A member client needs only this token.

```sh
curl --fail http://127.0.0.1:3000/readyz
pnpm run client Sam
```

Run `pnpm run client Lee` in another shell with the same member token. Look for `Live` and Lee on both terminals. Ctrl+C closes each client or server. The server reopens `ticket.sqlite` on restart. For a remote deployment set `TICKET_RPC_URL` to its `wss://` RPC endpoint.

## Follow one assignment

1. [The chart](src/ticket.ts) accepts Assign, Pause, Resume and Resolve. Only Assigned has an assignee. Pause hides the banner. Resume restores the name from LastWorking. Resolve commits the assignee and summary as the result.
2. [The server](src/server.ts) exports an inert `MotiveAlchemy.make` descriptor. Its `beforeServe` starts ticket 42. The member policy grants four commands and the `status` and `banner` views on that instance. `InspectRpc` grants a separate inspector access to storage records. [The policy](src/policy.ts) rejects malformed bearer credentials and compares fixed-length tokens in constant time. It denies inspection if the secrets coincide.
3. [The client](src/client.ts) calls `yield* connect([TicketSurface], url)` inside an Effect scope. `client.Ticket(ticketId)` exposes the surface's typed methods. `send.Assign({ assignee })` returns a position. `read("banner", { after: receipt.position })` gives that commit or a newer one. `observe("banner")` starts with the current value and suppresses repeats. `inspectHead(url, inspectorToken)` uses a separate RPC group. [The CLI](src/cli.ts) supplies the Node runtime and member credential.

Use `RpcClient.withHeaders` to supply the bearer header on RPC requests. The sample checks access when each request opens. Add an authorization hook to each View if access can change during a live observation. Keep operator tokens out of member applications.

## Use the same application in Alchemy

`app` requires `MemberToken` and `InspectToken` as Effect services. The standalone `run()` provides both from `Config.Redacted`. In Alchemy the wiring lives in three files.

- [desk.ts](src/desk.ts) declares `Desk` with `Platform.App` and the public surface. A Cloudflare Worker behind a configured Motive gateway can import this declaration, `yield* Desk` to bind the service, then `yield* desk.connect()` in a request scope. The four targets here expose a direct socket for the `/client` API.
- [desk.live.ts](src/desk.live.ts) calls `Desk.make({ main: import.meta.url, app }, build)`. The build Effect reads both redacted settings and returns their runtime Layer. Alchemy captures the credentials during construction and seals them for the host. The application never writes a secret into a stack output.
- [alchemy.run.ts](alchemy.run.ts) registers the vendor with `Motive.providers`, supplies a Database to a Host, and provides that Host to `DeskLive`. Inside the stack, `yield* Desk.resource` provides the public HTTP, WebSocket and readiness URLs.

Choose one default export at the bottom of the stack file. Keep the two tokens available to Alchemy. Stop the standalone server before using port 3000 again.

| Default export                    | Host and storage                         | Preparation                                                                                |
| --------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| `targets.docker()`                | Generated Node image and PostgreSQL 18.4 | Start Docker and supply a stable `POSTGRES_PASSWORD`.                                      |
| `targets.local()`                 | Development process and SQLite           | Run `pnpm exec alchemy dev` from the starter directory.                                    |
| `targets.aws("desk.example.org")` | Fargate and RDS                          | Supply credentials and region for your AWS account and use a domain you control for HTTPS. |
| `targets.fly("unique-app-name")`  | Fly service and Fly Postgres             | Supply Fly credentials and choose an available application name.                           |

For Docker, AWS or Fly, review `pnpm run plan` before `pnpm exec alchemy deploy`. AWS and Fly additionally need a stable `ALCHEMY_STATE_PASSPHRASE` for the encrypted secrets in local stack state. Retain the state and passphrase across deployments. Changing the target leaves the original store in place.

The Docker target builds the app automatically. PostgreSQL uses the protected `ticket-pg18` volume at `/var/lib/postgresql`. If the Docker daemon cannot read your home directory, set `MOTIVE_DOCKER_SECRET_ROOT` to a private directory that it can read, outside the repository. Keep the owner-only files while containers mount them read-only. New secret file versions trigger container replacement. Changing a file alone cannot rotate the database password on an initialized volume.

## What the typecheck covers

TypeScript 7.0.2 checks every application and deployment source with strict optional properties and indexed access. [The AWS shim](alchemy-beta.d.ts) redirects two leaked build paths to their published Distilled types. The provider graph still imports optional database and React declarations, and Distilled's `UnknownGraphQLError.code` includes `undefined` where `GraphQLIssue` requires a string when present. The stack check skips library declarations. [The standalone check](tsconfig.app.json) also checks every declaration reachable from the server and CLI with `skipLibCheck: false`.

Keep the Modal and Motive UI development dependencies available to the deployment bundler. It follows optional provider and Workbench imports even though this application enables neither feature.

The Distilled release used by these providers declares an Effect `~4.1.7` peer. pnpm can warn about that range. Keep Effect at 4.2.1 to match Motive and Alchemy. Each vendor Layer is checked against the services its configured Host requires.
