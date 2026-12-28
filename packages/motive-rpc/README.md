# @radiantops/motive-rpc

Publish a checked Motive View through Effect RPC. The following module exports both the protocol and a client. The host registers the chart and starts the ticket separately.

```sh
pnpm add @radiantops/motive-rpc @radiantops/motive effect@~4.2.1
```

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

The group exposes `Statechart/Ticket/read`, `Statechart/Ticket/observe` and `Statechart/Ticket/send`. The server chooses the checked projector by name. This example grants access to all callers. A host serving private data should authenticate requests with RPC middleware, authorize the operation and instance using `tickets.toLayer({ authorize })`, and put revocable read permission in the View's `authorize` hook. That hook runs before projection even when the encoded value would be unchanged.

Return a definite boolean or use an Effect that succeeds with `void` and fails with `new AccessDenied()`. Only `true` and `undefined` (the result of `Effect.void`) grant access. Write `Effect.map(findUser, (user) => user?.admin === true)` so that a missing user gives `false`. TypeScript rejects an inferred `boolean | undefined`, but an explicit `Effect<void>` annotation can hide the mistake. The same holds for the policies of `InspectRpc`, `OpsRpc` and the JSON API below. In a View's `authorize` hook, fail with the View's own `error`. If the hook answers `false`, the caller gets `InvalidView`, and the server's log says why.

```ts
const ticket = yield * remote
const receipt = yield * ticket.send.Assign({ assignee: "Sam" })
const current = yield * ticket.read("assignee", { after: receipt.position, positioned: true })
```

A successful send returns only `{ _tag: "Handled", position }`. Each handle remembers its greatest acknowledged write. Supply the position explicitly on a different handle for the same instance. A stream can suppress an equal value. Use the positioned read to confirm the write. A request for a position beyond termination fails with `PositionMismatch`.

Mount `tickets.group.merge(desk.group)` with `RpcServer.layerHttp({ group, path: "/rpc", protocol: "websocket" })`, `RpcSerialization.layerJson` and `Layer.merge(tickets.toLayer(ViewRpc.allowAll), desk.toLayer(ViewRpc.allowAll))`. Use the same merged group with one scoped `RpcClient.make(group)` over `RpcClient.layerProtocolSocket()`. Bind both charts to that client. For HTTP RPC use `protocol: "http"`, `RpcSerialization.layerNdjson` and the client below. Each long-lived HTTP observation occupies a request.

Motive does not limit the size of a request here, your HTTP server does. Effect's Node server takes WebSocket messages of up to 100 MiB. To lower that, pass `websocket: { maxPayload }` in bytes to `NodeHttpServer.layer`. A larger message closes the connection with code 1009, and every call on it fails.

```ts
const protocol = RpcClient.layerProtocolHttp({ url }).pipe(
  Layer.updateService(HttpClient.HttpClient, HttpClient.filterStatusOk),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(RpcSerialization.layerNdjson),
)
```

`filterStatusOk` reports an error status as such. Without it the client reads the error page as RPC data, and a View cannot tell a busy server from a broken one.

A keyed event uses its qualified address and the original key for engine replay. If a gateway adds `ViewRpc.EventPrimaryKeyHeader`, compute it with `ViewRpc.deriveEventPrimaryKey("Legal/Approve", key)`. Supplying an inconsistent identity or any key on an unkeyed event fails with `ProviderIdentityHeaderViolation`.

## Unary HTTP

For ordinary JSON POST requests, import `* as ViewHttpApi` from `@radiantops/motive-rpc/http` and call `const http = ViewHttpApi.make(surface)`. Supply `http.toLayer({ authorize })` to `HttpApiBuilder.layer(http.api)`. This adapter has its own request policy. RPC middleware only protects the RPC routes.

The example serves `/statecharts/Ticket/read` and `/statecharts/Ticket/send`. A read-only surface omits the send route. Reads require `{ instanceId, view, after? }` and return `{ position, value }` where an absent value has tag `None`. Sends require `{ instanceId, event }` with the qualified event address as `event._tag`. Use Effect RPC for streams.

Motive's errors are JSON with a `_tag`. A body that is not JSON, or lacks a required field, gets a 400 that can be empty. A wrong content type gets a 415 in plain text.

Unary View and operator routes accept up to 4 MiB per JSON request. Set `maxBodyBytes` in the second argument of `make` or `makeOps`, or the third argument of `layerOpsHttpApi`, to change the limit.

| Status | Meaning                                                                                                                 |
| ------ | ----------------------------------------------------------------------------------------------------------------------- |
| 400    | The event does not match its schema, the surface does not accept it, a key is too long, or its key and headers disagree |
| 403    | The policy or the View denied access                                                                                    |
| 404    | The machine has not started, or there is no such View                                                                   |
| 409    | The machine refused the event or has ended, its key was used for other data, or the `after` of a read does not match    |
| 410    | The receipt for this key has expired                                                                                    |
| 413    | The request body exceeds the configured limit                                                                           |
| 500    | The server failed, or the machine is parked and needs an operator                                                       |

The server may have saved a command even if it answers 500 or the reply is lost. Retry only a keyed event that you still want the machine to handle. Send the original payload to the same machine with the same qualified event address and key. If you include `messageId`, it must equal that key. It cannot make an unkeyed event safe to retry.

Only a handled command gets a receipt. While the server retains it, a matching retry returns the original position, even if the machine has since ended. A refused command has no receipt. If its reply was lost, the retry can run after the machine changes state. On 410, check the outcome before acting again. Removing the receipt and its tombstone or purging the machine ends this protection.

On a 400 with `MalformedEvent`, `address` names the event if known. The optional `field` gives the part of the first failing path that the schema identifies, such as `lines.0.quantity`. The path omits refused values and dynamic record keys. Treat declared field names as public, including literal keys such as `home` in a record keyed by `Schema.Literals(["home", "work"])`.

A 409 with `EventRefused` means that no rule handled the event. The send may still have started the machine, if it needs no input.

## Operations and inspection

Mount these groups separately and require a host policy. Their results contain operational data that may be sensitive.

A policy that throws or returns no Effect denies access, here and in `tickets.toLayer({ authorize })`. Clients get `AccessDenied` and nothing about the exception. If the engine, an inspection reader, `StatechartOps` or the mailbox throws, the client gets `StorageError` and nothing about the exception. A typed failure or an interruption that comes with the exception takes precedence. The unary HTTP API uses the same View handlers. The phase is `Read` for a View read, an observation, an inspection or a listing. It is `Unknown` for a send or an operator command, because the change may have been saved.

Two things are up to you. Return plain data from an engine or a service that you write, because a client in the same process gets the object itself. A property that throws would then throw in that client. Handle errors in your own RPC middleware, because a client can see an exception from it.

An error can be about a machine other than the one that was called, for example its parked parent. The ID of that machine can be private, for example an account number. So it does not reach every caller.

**A `send`, over RPC or unary HTTP,** does not name another machine in its error:

- If a machine above is parked, the caller gets `InstanceParked` with the machine that was called and the `incidentId` of the parked one. Users can give that ID to your support, but it does not redrive the machine they called.
- Any other error about another machine or its chart becomes a `StorageError` for the machine that was called, with the operation `RelatedMachineUnavailable`. So do `ResourceProviderUnavailable`, `ChildArmingDefect` and `ResourceRequirementsNotClosed`. The ID of a provider contains the chart name and instance ID of its owner. The site of a child, which the other two can contain, is the name of its chart or its alias.
- If the key of a family is too long, `KeyTooLong` arrives without its `site`. A family of children has the name of their chart or its alias. The server's log names the family.
- The `phase` of that `StorageError` still says whether the event may have been saved. If it is `AfterCommit` or `Unknown`, look at the machine before you repeat an event that has no key.

**Operators get more.** Give these permissions only to people who may see it:

- **`redriveParked` and `interruptParked`** ask `authorize` again only when the error names a different instance. This checks permission to disclose the error. No second operation runs. The check uses the same operation and headers, omits `requestId` and `dutyId`, and uses the incident from `InstanceParked` or the original request's incident otherwise. A counter or audit log in the policy can record two checks. If the policy grants access, the operator gets the original error and can resolve that machine first. Denial or a thrown exception returns `AccessDenied`, as does an error naming a different chart without an instance ID.
- **Their errors about the machine itself** arrive unchanged. `ResourceProviderUnavailable` then names the owner of the provider, and `ChildArmingDefect` the site and key of the child.
- **The results of `listParked` and `redriveParked`** can contain the IDs of unfinished work. With the memory engine, so can the result of `interruptParked`. The ID of a message contains the chart name, instance ID and position of its sender, which can be the parent or a child. `listParked` and the IDs of the memory engine also name the child or provider that the work is for. `authorize` is not asked about any of these machines.

The server logs the exceptions that no client gets, on a best-effort basis. It also logs an RPC request with an invalid payload or invalid headers, and that client only gets a fixed message. It logs the original error of a `send` that answers `RelatedMachineUnavailable` as well, which can contain private IDs, so protect the log. A View's `authorize` hook that answers `false` adds an entry for each refusal. All of these can fill it, so limit the rate of your clients. An event that fails validation and a `send` that answers `InstanceParked` are not logged.

A client's log has what its own codecs, constructor defaults and event keys throw. A command or a View that a client's schema merely refuses is not logged. The text of an exception can hold private data.

- `OpsRpc.toLayer({ authorize, authorizeRow }, "engine")` enables operator outbox access through `StatechartOps`. The existing `{ inspect, mailbox }` option also preflights named rows against inspection. Omitting the second argument disables outbox redrive. Grant chart listing, targets and each requested row separately. Only unclaimed pending or exhausted outbound rows owned by the exact target can be requeued. Omitting row IDs expedites pending outbound work and leaves exhausted rows alone.
- For unary HTTP use `makeOps(chart)` and its `toLayer(policy)`, or `layerOpsHttpApi(chart, policy)`, from the `/http` subpath. The route fixes the chart. Both transports use the same target and row checks.
- `InspectRpc.toLayer(StatechartInspect, authorize)` needs only a read service. Its six reads return the storage records, including their encoded fields. A host can use a read-only database connection without installing or waking charts.
