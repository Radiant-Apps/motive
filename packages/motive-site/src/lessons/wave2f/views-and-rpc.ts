import { OperatorSurfaceGate } from "../../demos/viewsRpc/OperatorBoundaryExplorable.js"
import { CustomerViewBoundary, KeyedSends } from "../../demos/viewsRpc/ViewBoundaryExplorable.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

export const viewsAndRpc = defineLesson({
  id: "views-and-rpc/overview",
  title: "Views & RPC",
  examplePrefix: "views-and-rpc",
  pageLayout: "hub",
  deck: "Serve narrow, server-defined Views over Effect RPC or unary HTTP. Confirm writes with `receipt.position`, enforce two-layer authorization, and keep operator recovery off customer endpoints.",
  summary:
    "Follow a support ticket from a private note to a quiet assignee stream, a positioned read, and a revoked subscription. Compare keyed sends and operator policies on the wire.",
  keywords: [
    "causal reads",
    "observation",
    "streaming",
    "WebSocket",
    "NDJSON",
    "authorization",
    "unary HTTP",
    "revocation",
    "redaction",
    "PrimaryKey",
  ],
  symbols: [
    "View.make",
    "View.bind",
    "View.client",
    "ViewRpc.make",
    "ViewRpc.allowAll",
    "ViewRpc.deriveEventPrimaryKey",
    "ViewRpc.EventPrimaryKeyHeader",
    "ViewHttpApi.make",
    "ViewHttpApi.makeOps",
    "ViewHttpApi.layerOpsHttpApi",
    "InspectRpc.toLayer",
    "OpsRpc.toLayer",
    "OpsRpc.client",
  ],
  diagnostics: [
    "PositionMismatch",
    "AccessDenied",
    "ViewRefused",
    "InvalidView",
    "EventRefused",
    "ProviderIdentityHeaderViolation",
    "Conflict",
    "ReceiptExpired",
    "ViewCodecMustMatchSelection",
    "ViewSendMustBePublic",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "view-surface",
      heading: "Why Views instead of raw snapshots",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A customer needs the `assignee` badge on a support ticket. If you forward `client.snapshot` or `client.changes` to the browser, you also send the team's private notes. Each `LogNote` updates `internalNote` in the full state machine snapshot. The customer's `assignee` View stays the same, so no new View update crosses the wire.",
        },
        {
          _tag: "Paragraph",
          text: 'A handled `client.send` already returns just the outcome and position. To keep private fields on the server when customers read or subscribe, start with `View.make(TicketChart)`. This **View surface** exposes nothing by default. Add projections with `.withView(...)` and public commands with `.withSend(...)`. Clients read a View by name and get `Option<A>`. On this surface, handled writes return `{ _tag: "Handled", position }` and unhandled ones fail with `View.EventRefused`.',
        },
        CustomerViewBoundary,
        {
          _tag: "Code",
          filename: "ticket-view-surface.ts",
          language: "ts",
          expand: false,
          code: sources.ticketView,
        },
      ],
    },
    {
      id: "causal-reads",
      heading: "Deduplicated streams and causal reads with receipt.position",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Now here is the part that usually trips people up at first. `observe` deduplicates consecutive equal encoded values with `Stream.changesWith`. Suppose `Ticket` is at `#2` with assignee `"Sam"`, and an agent sends `LogNote` or reassigns to `"Sam"` again. The state machine commits `#3`. Your open `observe("assignee")` stream stays completely quiet because the encoded value is still `{ _tag: "Some", value: "Sam" }`.',
        },
        {
          _tag: "Paragraph",
          text: "So how do you confirm that `#3` actually committed from a second client or after an SSR handoff? Pass `{ after: receipt.position }` to wait for `seq >= 3` before projecting. Add `positioned: true` to get `{ value, position }` back instead of just `Option<A>`. You do not even have to thread `after` manually on the **same bound handle**. Each handle from `View.bind`, `View.client`, or the group returned by `ViewRpc.make` remembers the highest `position.seq` its sends acknowledged. Replaying an older keyed command never lowers that floor.",
        },
        {
          _tag: "Code",
          filename: "causal-read.ts",
          language: "ts",
          expand: true,
          code: `import { View } from "@radiantops/motive"
import { Effect } from "effect"
import { ticketView } from "./ticket-view-surface.js"

// With T-42 already started on the server:
export const confirm = (canRead: () => boolean) => Effect.gen(function* () {
  const surface = ticketView(canRead)
  const writer = yield* View.client(surface, "T-42")
  const reader = yield* View.client(surface, "T-42")
  const receipt = yield* writer.send.LogNote({ note: "Credit approved" })
  return yield* reader.read("assignee", {
    after: receipt.position,
    positioned: true,
  })
})`,
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Wrong position.",
              detail:
                "You get `PositionMismatch` if `after` names a different state machine or instance, or `seq` is not a positive safe integer.",
            },
            {
              lead: "Unreachable position.",
              detail:
                "The state machine reached a terminal state before hitting `after.seq`, so even an open `observe` fails with `PositionMismatch`.",
            },
            {
              lead: "Timed out.",
              detail:
                "A unary `read` gives you `PositionMismatch` after waiting 30 seconds by default (`readAfterTimeoutMillis`). The deadline covers waiting for the position. `observe` has no deadline.",
            },
          ],
        },
      ],
    },
    {
      id: "authorization",
      heading: "Two-layer authorization, revocation, and error withholding",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Authorization has two layers, and they protect different things. Can this caller open a stream for this ticket? Can they still see the next frame five minutes later?",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Request policy.",
              detail:
                "`ViewRpc.Policy` runs at ingress before touching the engine on `read`, `observe`, and `send`. Check `operation`, `chartName`, `payload`, and the headers, or verify a bearer token in Effect `RpcMiddleware`. With `group.middleware(Authenticate)`, you can supply a `Principal` in context for the life of the call and stream. Failing with `AccessDenied`, returning `false` inside the Effect, or throwing all collapse to `AccessDenied`. The exception goes only to the server log. Use `ViewRpc.allowAll` for explicitly open access.",
            },
            {
              lead: "Per-frame authorization.",
              detail:
                '`.withView`\'s `authorize({ id, position })` callback runs inside `View.deliver` on every eligible commit **before projection and before equal-value deduplication**. Revoke access and then let `LogNote` commit `#3`. Even though `"assignee"` never changed, the check runs at `#3` and closes the stream with `AccessRevoked`. The wire carries `ViewRefused` and the client decodes your typed error.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Errors stay scoped to the target, too. If a customer `send` hits a `ChildArmingDefect`, a `ResourceProviderUnavailable`, or a foreign `StorageError`, the server logs the details and returns a target-scoped `StorageError` (`RelatedMachineUnavailable`). A parked ancestor becomes a target-scoped `InstanceParked`, and uncaught handler defects turn into `StorageError` instead of shipping stack traces or tearing down sibling streams on a shared WebSocket.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Fail with your View error inside `.withView`'s `authorize`; do not return `false`",
          text: "Inside `ViewRpc.Policy`, `InspectRpc.Authorize`, and `OpsRpc.Policy`, `Effect.succeed(false)` produces `AccessDenied`. Inside a View's per-frame `authorize`, it produces `InvalidView` because only your code can construct a value of the View's declared `error` schema.",
        },
      ],
    },
    {
      id: "transports-and-keys",
      heading: "Transports, unary HTTP, and keyed command assertions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`ViewRpc.make(surface)` gives you an ordinary Effect `RpcGroup` on `.group`. The RPC tag (`Statechart/Ticket/read`, `observe`, or `send`) picks the state machine. You can merge groups with `ticketRpc.group.merge(deskRpc.group)` and serve them together.",
        },
        {
          _tag: "Table",
          headers: ["Adapter & import", "Wire protocol", "Streaming", "Request limits & auth notes"],
          rows: [
            [
              "`ViewRpc.make(surface)` over WebSocket",
              '`RpcServer.layerHttp({ group, path: "/rpc", protocol: "websocket" })` with `RpcSerialization.layerJson`',
              "Multiplex reads, sends, and any number of observations on one socket.",
              "Use `ViewRpc.Policy` and optional `RpcMiddleware`. One socket avoids browser HTTP/1.1 connection limits.",
            ],
            [
              "`ViewRpc.make(surface)` over HTTP",
              '`protocol: "http"` with `RpcSerialization.layerNdjson`',
              "One open HTTP request per active `observe` stream.",
              "Same policy and middleware. Handy behind proxies that block WebSockets.",
            ],
            [
              "`ViewHttpApi.make(surface)` from `@radiantops/motive-rpc/http`",
              "Unary JSON `POST` under `/statecharts/<name>`. An empty surface throws `EmptyHttpApi`.",
              "Only `/read` and `/send`. The subpath keeps `HttpApi` out of RPC-only builds.",
              "The body limit defaults to 4 MiB. Override it with `{ maxBodyBytes }`. The check runs before authorization even without `Content-Length`. Pass an independent policy to `http.toLayer(policy)`. RPC middleware does not cover these routes.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If your command implements Effect `PrimaryKey`, the bound RPC client sends `messageId` automatically. Here `ApproveCredit` uses `creditId`: replaying the same command returns the original `Handled` position, changing the amount under that key returns `Conflict`, and retrying past the retention window returns `ReceiptExpired`.",
        },
        {
          _tag: "Paragraph",
          text: "A gateway can assert the same key in `ViewRpc.EventPrimaryKeyHeader` (`x-motive-event-primary-key`) using `ViewRpc.deriveEventPrimaryKey(address, key)`. Because the SHA-256 digest includes the full qualified event address, `Legal/Approve` and `Editorial/Approve` with the same ID never alias. A mismatched header, or a key header on an unkeyed event, fails with `ProviderIdentityHeaderViolation`.",
        },
        KeyedSends,
        {
          _tag: "Table",
          headers: ["HTTP", "What happened on the unary route"],
          rows: [
            ["`400`", "Malformed event, unknown event address, oversized key, or invalid key assertion."],
            ["`403`", "`AccessDenied` or `ViewRefused`."],
            ["`404`", "Unknown View or instance that has not started."],
            ["`409`", "`EventRefused`, `Conflict`, `InstanceEnded`, or `PositionMismatch` on `/read`."],
            ["`410`", "`ReceiptExpired`. The replay window has closed."],
            ["`413`", "Request larger than `maxBodyBytes`, including chunked bodies."],
            [
              "`500`",
              "Server failure, including `PositionMismatch` on `/send`. The command may already have committed.",
            ],
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "ticket-endpoints.ts",
          expand: false,
          code: `import { ViewRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { Layer } from "effect"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { ticketView } from "./ticket-view-surface.js"

export function endpoints(
  canRead: () => boolean,
  rpcAccess: ViewRpc.Policy<never>,
  httpAccess: ViewRpc.Policy<never>,
) {
  const surface = ticketView(canRead)
  const rpc = ViewRpc.make(surface)
  const { group } = rpc
  const http = ViewHttpApi.make(surface, { maxBodyBytes: 4 * 1024 * 1024 })
  const handlers = rpc.toLayer(rpcAccess)
  return {
    socket: RpcServer.layerHttp({ group, path: "/rpc", protocol: "websocket" })
      .pipe(Layer.provide(RpcSerialization.layerJson), Layer.provide(handlers)),
    stream: RpcServer.layerHttp({ group, path: "/stream", protocol: "http" })
      .pipe(Layer.provide(RpcSerialization.layerNdjson), Layer.provide(handlers)),
    api: http.api,
    unary: http.toLayer(httpAccess),
  }
}

export const creditHeaders = (creditId: string) => ({
  [ViewRpc.EventPrimaryKeyHeader]: ViewRpc.deriveEventPrimaryKey("ApproveCredit", creditId),
})`,
        },
      ],
    },
    {
      id: "operator-surfaces",
      heading: "Keeping inspection and operator recovery off customer surfaces",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Finally, keep operator endpoints completely separate from customer Views. Give the customer app, the cold inspection tool, and the recovery console separate credentials. Even a read-only connection can return stored records you would never put in a browser payload.",
        },
        {
          _tag: "Table",
          headers: ["Surface", "What it serves", "What to check"],
          rows: [
            [
              "Customer `ViewRpc` or `ViewHttpApi`",
              "Your declared Views and public commands.",
              "Request policy and per-frame authorization. Add a server-side View if a component needs a new field.",
            ],
            [
              "Cold `InspectRpc.toLayer(StatechartInspect, authorize)`",
              "`headCheckpoint`, `members`, `steps`, `outboxPending`, `instancesByStatus`, and `parkJournal`.",
              "Use a read-only SQL connection. No state machine registrations or entity wakes. Restrict access to unredacted stored rows.",
            ],
            [
              "Privileged `OpsRpc.toLayer(policy, delivery?)`",
              "`listParked`, `disposition`, `incident`, `redriveParked`, `interruptParked`, and opt-in `redriveOutbox`.",
              "Check target and row authority independently, wire `redactIncident` before exposing incidents, and keep operator credentials off customer surfaces.",
            ],
          ],
        },
        OperatorSurfaceGate,
        {
          _tag: "List",
          items: [
            {
              lead: "Target and row gating.",
              detail:
                "`authorize` checks the target, and runs again before disclosing a redrive or interrupt error that names another instance. `authorizeRow` checks each explicit `dutyId` on `redriveParked` and each `rowId` on `redriveOutbox`. An unqualified wake skips `authorizeRow`, so gate wake authority in `authorize`.",
            },
            {
              lead: "Outbox redrive opt-in.",
              detail:
                'Pass `"engine"` to enable outbox redrive over RPC, or `{ inspect, mailbox }` for an extra pending-row check.',
            },
            {
              lead: "Incident redaction.",
              detail:
                "Omit `redactIncident` and every `incident` lookup fails with `AccessDenied` before touching the engine. Supply it and it also runs on every `listParked` row. Motive validates the result against `Engine.Incident`, strips undeclared fields, and rejects a changed `target` or `incidentId`. Redaction only narrows operator replies; it does not scrub storage, `InspectRpc`, or logs. See [Operations](/docs/operations/overview) for the recovery runbooks.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "operator-surfaces.ts",
          expand: false,
          code: `import { InspectRpc, OpsRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect } from "effect"
import { TicketChart } from "./ticket-view-surface.js"

// Supply independent credential checks for inspection, targets, and rows.
export function operations(
  inspect: InspectRpc.Authorize<never>,
  target: OpsRpc.Policy<never>["authorize"],
  row: OpsRpc.Policy<never>["authorizeRow"],
) {
  const policy: OpsRpc.Policy<never> = {
    authorize: (request, headers) => target(request, headers),
    authorizeRow: (request, headers) => row(request, headers),
    redactIncident: (record) => Effect.succeed({
      ...record,
      cause: record.cause.map(({ kind, index }) => ({ kind, index })),
      duties: record.duties.map((duty) => ({
        ...duty,
        destination: "[redacted]",
      })),
    }),
  }
  const http = ViewHttpApi.makeOps(TicketChart)
  return {
    inspection: InspectRpc.toLayer(StatechartInspect, inspect),
    commands: OpsRpc.toLayer(policy, "engine"),
    api: http.api,
    unary: http.toLayer(policy),
  }
}`,
        },
      ],
    },
  ],
})
