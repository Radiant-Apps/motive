# @radiantops/motive-rpc

Serve authorized Motive Views, read-only inspection, and operator commands over Effect RPC (WebSocket or HTTP NDJSON) and unary HTTP JSON endpoints.

```sh
pnpm add @radiantops/motive-rpc @radiantops/motive effect@~4.2.1
```

## Expose a View over Effect RPC

Export the shared surface, RPC group, handlers, and typed client from one module. The host registers the chart and starts instances separately.

```ts
import { Effect, Schema } from "effect"
import { RpcClient } from "effect/rpc"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Audit = Schema.TaggedStruct("Audit", {})
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Atomic<Ticket>()("Ticket", {
  assignee: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Unassigned"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Ticket, ({ event }) => ({ assignee: event.assignee })),
    on(Audit),
  ])
}

export const chart = Statechart.make(Ticket, { accepts: [Assign, Audit] })
const owner = chart.select(
  Query.gen(function* () {
    return (yield* Ticket).assignee
  }),
)
const surface = View.make(chart)
  .withView("assignee", owner, { schema: Schema.String, error: Schema.Never })
  .withSend(Assign)
export const tickets = ViewRpc.make(surface)
export const group = tickets.group
export const handlers = tickets.toLayer(ViewRpc.allowAll)
export const remote = Effect.gen(function* () {
  const rpc = yield* RpcClient.make(group)
  return tickets.client(rpc, "42")
})
```

This exposes `Statechart/Ticket/read`, `Statechart/Ticket/observe`, and `Statechart/Ticket/send`. Replace `ViewRpc.allowAll` with `{ authorize }` for private data, and place per-frame revocable checks in the View's own `authorize` hook.

Authorization policies return an `Effect` succeeding with `true` (e.g. `Effect.succeed(user?.admin === true)`) or `Effect.void` (failing with `new AccessDenied()` or returning `false` to refuse). Returning `undefined` is treated as void, so coerce optional checks explicitly (`=== true`); any other value fails closed with `AccessDenied` on `ViewRpc`, `InspectRpc`, and `OpsRpc` (or `InvalidView` / declared refusal on `View.withView` hooks).

```ts
const ticket = yield * remote
const receipt = yield * ticket.send.Assign({ assignee: "Sam" })
const current = yield * ticket.read("assignee", { after: receipt.position, positioned: true })
```

A handled send returns `{ _tag: "Handled", position }`. Pass `after: receipt.position` on another handle to guarantee causal reads, or `positioned: true` to confirm a write even when a stream suppresses an unchanged value.

## Transports and size limits

- **WebSocket RPC (recommended for live UIs):** Merge groups with `tickets.group.merge(desk.group)` and serve via `RpcServer.layerHttp({ group, path: "/rpc", protocol: "websocket" })` + `RpcSerialization.layerJson`. On the client, share one scoped `RpcClient.make(group)` over `RpcClient.layerProtocolSocket()`. Set `websocket: { maxPayload }` on `NodeHttpServer.layer` to cap incoming frames (Effect's Node server defaults to 100 MiB).
- **HTTP NDJSON RPC:** Use `protocol: "http"` with `RpcSerialization.layerNdjson` and wrap the client with `HttpClient.filterStatusOk` so HTTP error responses are reported cleanly instead of failing JSON decode:

```ts
const protocol = RpcClient.layerProtocolHttp({ url }).pipe(
  Layer.updateService(HttpClient.HttpClient, HttpClient.filterStatusOk),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(RpcSerialization.layerNdjson),
)
```

- **Keyed event headers:** If an intermediary sets `ViewRpc.EventPrimaryKeyHeader`, compute it with `ViewRpc.deriveEventPrimaryKey("Legal/Approve", key)`. Mismatched headers or headers on unkeyed events fail with `ProviderIdentityHeaderViolation`.

## Unary HTTP (`/http`)

Import `* as ViewHttpApi from "@radiantops/motive-rpc/http"` and call `ViewHttpApi.make(surface)` to serve JSON POST endpoints (`/statecharts/<Chart>/read` and `/statecharts/<Chart>/send`) with an independent `authorize` policy and a default **4 MiB** body cap (`maxBodyBytes`).

| Status | Meaning                                                                                                                                  |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | Malformed JSON, schema mismatch (`MalformedEvent`), unaccepted event, key over 1,100 UTF-8 bytes after JSON encoding, or header conflict |
| `403`  | Request or View policy denied access                                                                                                     |
| `404`  | Machine not started or unknown View                                                                                                      |
| `409`  | `EventRefused`, `InstanceEnded`, key `Conflict`, or `PositionMismatch` on a read                                                         |
| `410`  | `ReceiptExpired` (reconcile against current state before issuing a new key)                                                              |
| `413`  | Body exceeds `maxBodyBytes`                                                                                                              |
| `500`  | Server failure, parked machine awaiting operator intervention, or `PositionMismatch` on a send that may already have committed           |

Only handled keyed sends store receipts. After a lost reply or a 500, retry a keyed send with the original payload, event address, and key. Check the current state before repeating an unkeyed send. `MalformedEvent` reports the failing field path while omitting rejected values.

## Operations and inspection

Mount `OpsRpc` and `InspectRpc` separately behind operator authorization:

- **Error privacy on public sends:** Unexpected engine/storage exceptions return redacted `StorageError` (preserving `phase` so callers know whether commit may have occurred). Cross-machine errors never leak private parent/child IDs to public callers (`InstanceParked` reports the called machine with the parked root's `incidentId`; other cross-machine faults collapse to `RelatedMachineUnavailable` while logging details server-side).
- **Operator access (`OpsRpc`)** uses `OpsRpc.toLayer({ authorize, authorizeRow, redactIncident }, "engine")`. Authorize each operation and target independently. A selected duty or named outbox row also requires `authorizeRow`. For RPC outbox delivery, pass `"engine"` or supply `{ inspect, mailbox }` for a preliminary row check. Omitting the second argument disables outbox redrive.
- **Read-only inspection (`InspectRpc`):** `InspectRpc.toLayer(StatechartInspect, authorize)` exposes the six storage reads over a read-only database connection without registering or waking charts.

### Look up an incident or a recovery request

`listParked` returns the current incidents for a chart. Use `OpsRpc.client(rpc).incident(target, incidentId)` to read a retained incident even after resolution. Use `disposition(target, requestId)` on the same client to check a redrive or interrupt. A `Queued` redrive can later become `ReplayCommitted`, `StillParked` or `Superseded`. Keep the same request ID when retrying the same action after a lost reply.

RPC methods use the prefix `StatechartOps/`. Send `{ chartName }` to `listParked`. All other RPC methods take `target: { chartName, instanceId }`, with the operation's remaining fields alongside `target`.

`incident` requires `redactIncident(record, headers)` even for a lookup that would find nothing. Without the hook the request fails with `AccessDenied`. Return an Effect that preserves the target and incident ID, removes any evidence the caller may not see, or denies access. When supplied, the hook also applies to each `listParked` result. It does not filter dispositions.

**Sanitize tool and Activity failures before throwing or calling `Effect.die`.** Cluster transport messages can persist raw defects, and the incident journal stores failure evidence. Protect those stores and logs separately. `redactIncident` only filters operator responses over RPC and HTTP.

### Unary HTTP operator requests

Use `makeOps(chart)` or `layerOpsHttpApi` from `@radiantops/motive-rpc/http`. POST to `/statecharts/<Chart>/ops/<operation>`. The route supplies the chart name. Replace the sample IDs with values from the incident or recovery request.

| Operation         | JSON request body                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `listParked`      | No body                                                                                                    |
| `incident`        | `{"instanceId":"42","incidentId":"incident-7"}`                                                            |
| `disposition`     | `{"instanceId":"42","requestId":"retry-7"}`                                                                |
| `redriveParked`   | `{"target":{"instanceId":"42"},"expectedIncidentId":"incident-7","requestId":"retry-7","dutyId":"duty-1"}` |
| `interruptParked` | `{"target":{"instanceId":"42"},"expectedIncidentId":"incident-7","requestId":"stop-7"}`                    |
| `redriveOutbox`   | `{"instanceId":"42","rowIds":["row-1"]}`                                                                   |

Both parked commands require `expectedIncidentId` and accept an optional `requestId`. Omit `dutyId` to redrive all failed duties. Interrupt always applies to the whole instance. For outbox redrive, omit `rowIds` to wake pending deliveries or supply a nonempty list of distinct row IDs.

An authorized `incident` or `disposition` lookup with no matching record returns HTTP `200` with JSON `null`. Effect RPC and the typed HTTP client return `undefined`.

## Complete unary HTTP server example

Install `@effect/platform-node@4.2.1` and append this to the first TypeScript block, in the same module as `chart` and `surface`. Start ticket 42 before listening. Both routes share its in-memory engine. This local demo allows every request. Supply your own `authorize` policy before exposing it to other callers.

```ts
import { createServer } from "node:http"
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { StatechartEngine } from "@radiantops/motive"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { Layer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

const http = ViewHttpApi.make(surface)
const routes = HttpApiBuilder.layer(http.api).pipe(Layer.provide(http.toLayer(ViewRpc.allowAll)))
const server = HttpRouter.serve(routes).pipe(
  Layer.provide(NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 3000 })),
)
const main = Effect.gen(function* () {
  yield* chart.register()
  const ticket = (yield* chart.client)(Statechart.id("42"))
  yield* ticket.start()
  return yield* Layer.launch(server)
})

NodeRuntime.runMain(main.pipe(Effect.provide(StatechartEngine.layerMemory)))
```

Send these requests in order. On a fresh server, the assignment commits at sequence 2. For later writes, copy the `position` from the send response into `after` on the read.

```sh
curl --json '{"instanceId":"42","event":{"_tag":"Assign","assignee":"Sam"}}' \
  http://127.0.0.1:3000/statecharts/Ticket/send

curl --json '{"instanceId":"42","view":"assignee","after":{"chart":"Ticket","instance":"42","seq":2}}' \
  http://127.0.0.1:3000/statecharts/Ticket/read
```

The read returns `{"_tag":"Some","value":"Sam"}` in the frame’s `value` field.
