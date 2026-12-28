import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import { chart, compare } from "./charts/badge.js"
import { delivery } from "./lab.js"
import { sources } from "./sources.js"

// Keep host-only imports in the copied program. The browser exercises the
// identical Board and projection locally, without opening a socket.
export const hostSource =
  sources.badge.slice(0, sources.badge.indexOf("const live =")) +
  `
import { InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { RpcSerialization, RpcServer } from "effect/rpc"

export function endpoints(
  canRead: () => boolean,
  rpcAccess: ViewRpc.Policy<never>,
  httpAccess: ViewRpc.Policy<never>,
) {
  const surface = policy(canRead)
  const board = ViewRpc.make(surface)
  const http = ViewHttpApi.make(surface)
  const group = board.group
  return {
    rpc: board.toLayer(rpcAccess),
    unary: http.toLayer(httpAccess),
    api: http.api,
    socket: RpcServer.layerHttp({ group, path: "/rpc", protocol: "websocket" })
      .pipe(Layer.provide(RpcSerialization.layerJson)),
    stream: RpcServer.layerHttp({ group, path: "/stream", protocol: "http" })
      .pipe(Layer.provide(RpcSerialization.layerNdjson)),
  }
}

// Use this only for a keyed event, never for Board's unkeyed Publish.
export const assertion = (address: string, key: string) =>
  ViewRpc.deriveEventPrimaryKey(address, key)

export function operations<I, M>(
  inspect: Effect.Effect<InspectRpc.Reader, never, I>,
  mailbox: OpsRpc.Outbox<I, M>["mailbox"],
  allowRead: InspectRpc.Authorize<never>,
  { authorize, authorizeRow }: OpsRpc.Policy<never>,
) {
  return {
    inspection: InspectRpc.toLayer(inspect, allowRead),
    // Use "engine" in place of { inspect, mailbox } to rely on the engine’s row checks alone.
    commands: OpsRpc.toLayer({ authorize, authorizeRow }, { inspect, mailbox }),
  }
}`

const transports = [
  ["socket", "WebSocket", "JSON · multiplexed observations"],
  ["stream", "HTTP stream", "NDJSON · one request per observation"],
  ["unary", "Unary HTTP", "JSON · read and send only"],
] as const
function board(host: boolean) {
  const actions = host
    ? transports.map(([id, label]) => action(id, label, "preset"))
    : [
        action("equal", "Publish Open again"),
        action("change", "Publish Closed"),
        action("revoke", "Revoke and publish Open"),
        action("wrong", "Read another board’s position"),
      ]
  return experiment(
    () => ({
      run: Effect.runSync(Simulator.make(chart, { name: "main" })),
      id: "",
      result: undefined as Effect.Success<ReturnType<typeof compare>> | undefined,
    }),
    ({ run, id, result }) => {
      if (!result) return evidence(run, actions, [readout("Badge", "Open #1")])
      const { before, frame, receipt, observed, stream, read } = result
      const transport = transports.find(([key]) => key === id)
      return delivery(before, frame, "Publish", actions, [
        ...(transport ? [readout("Transport", transport[1]), readout("Protocol", transport[2])] : []),
        readout("Receipt", receipt._tag + " #" + receipt.position.seq),
        readout(
          "Positioned read",
          Result.isFailure(read)
            ? read.failure._tag
            : Option.getOrThrow(read.success.value) + " #" + read.success.position.seq,
        ),
        ...(id === "unary"
          ? []
          : [
              readout("Observed", observed.join(" → ")),
              ...(Result.isFailure(stream) ? [readout("Stream failure", stream.failure._tag)] : []),
            ]),
      ])
    },
    (state, id) => ({
      ...state,
      id,
      result: Effect.runSync(
        compare(host || id === "change" ? "Closed" : "Open", id === "revoke", id === "wrong"),
      ),
    }),
  )
}

export const viewsAndRpc = defineLesson({
  id: "views-and-rpc/overview",
  title: "Views & RPC",
  examplePrefix: "views-and-rpc",
  deck: "Project authorized Views over WebSocket, NDJSON HTTP streams, or unary HTTP, and confirm writes with positioned causal reads.",
  summary:
    "Compare deduplicated View observations against positioned reads after a same-value write, then compare RPC and HTTP transports.",
  keywords: ["causal reads", "observation", "streaming", "WebSocket", "NDJSON", "authorization"],
  symbols: [
    "View.make",
    "View.bind",
    "View.client",
    "ViewRpc.make",
    "ViewRpc.deriveEventPrimaryKey",
    "InspectRpc.toLayer",
    "OpsRpc.toLayer",
    "ViewHttpApi.make",
  ],
  diagnostics: ["PositionMismatch", "AccessDenied", "ProviderIdentityHeaderViolation"],
  beats: [
    {
      title: "Confirm a write even when the projected value is unchanged",
      body: "`View.make` pairs a `Selection` with a codec and exposes commands via `withSend`. Click `Publish Open again`: the observer suppresses the duplicate `Open`, while `Positioned read` confirms `#2`. Then test `Revoke and publish Open` (`AccessDenied`) and `Read another board's position` (`PositionMismatch`).",
      note: "Per-frame `authorize` runs before projection even when the encoded value did not change.",
      source: sources.badge,
      chart,
      focus: ["View.make(chart)", "reader.read", "reader.observe"],
      createRuntime: board(false),
    },
    {
      title: "Compare WebSocket, HTTP NDJSON, and Unary HTTP transports",
      body: "Select each transport to see how `Publish` (`Closed`) flows over the wire: WebSocket multiplexes continuous observations, HTTP NDJSON streams one request per observation, and unary HTTP supports request/response `read` and `send` only.",
      note: "This in-process illustration runs locally in your browser. It opens no network connections and measures no network traffic.",
      source: hostSource,
      chart,
      mode: "host",
      filename: "board-rpc.ts",
      focus: ["ViewRpc.make", "ViewHttpApi.make", "OpsRpc.toLayer"],
      createRuntime: board(true),
    },
  ],
  proseSections: [
    {
      id: "receipt-floor",
      heading: "Causal reads with receipt.position",
      blocks: [
        {
          _tag: "Paragraph",
          text: '`View.bind` takes an engine directly, while `View.client` resolves it from Effect services. A handled command returns `{ _tag: "Handled", position }`. Pass that receipt to any reader via `read("badge", { after: receipt.position, positioned: true })` to wait for that commit or later.',
        },
        {
          _tag: "Paragraph",
          text: "`observe` deduplicates equal encoded values when they can be compared, so a same-value write increments the sequence without emitting again. Revoking `authorize` rejects the next delivery with `AccessDenied` before projection; passing a foreign coordinate or a floor past termination fails with `PositionMismatch`.",
        },
      ],
    },
    {
      id: "routes",
      heading: "Transports and route authorization",
      blocks: [
        {
          _tag: "Table",
          headers: ["Adapter", "Transport", "Authorization"],
          rows: [
            [
              "`ViewRpc.make`",
              "WebSocket JSON (multiplexed streams) or HTTP NDJSON (one stream per request).",
              "Authenticate at ingress and check operation + instance in the RPC policy.",
            ],
            [
              "`@radiantops/motive-rpc/http`",
              "`ViewHttpApi.make` serves unary JSON `POST` `read` and `send` (no live streams).",
              "Attach an independent HTTP policy; RPC middleware does not cover HTTP routes.",
            ],
            [
              "`InspectRpc.toLayer`",
              "Read-only access to persisted checkpoints, steps, and duties.",
              "Authorize separately from customer Views; a read-only database role suffices.",
            ],
            [
              "`OpsRpc.toLayer`",
              "Incident listing and operational redrive/interrupt commands.",
              'Authorize the target and each named row. Enable outbox redrive with `"engine"` or add an inspection check with `{ inspect, mailbox }`.',
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Waking an instance's outbox can drain other due work on that target. `authorizeRow` checks each named pending row, and callers lacking wake authority should be rejected in `authorize`.",
        },
        {
          _tag: "Paragraph",
          text: "For keyed commands, derive the gateway assertion with `ViewRpc.deriveEventPrimaryKey(address, key)`. Conflicting assertions or passing a key on unkeyed events produce `ProviderIdentityHeaderViolation`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Publish Open again`.",
      expected: "`Positioned read` confirms `Open #2` while `Observed` stays `Open #1`.",
      check: (s) => valueOf(s, "Positioned read") === "Open #2" && valueOf(s, "Observed") === "Open #1",
    },
    {
      beatId: "beat-1",
      prompt: "Click `Revoke and publish Open`.",
      expected: "Both `Stream failure` and `Positioned read` report `AccessDenied`.",
      check: (s) =>
        valueOf(s, "Stream failure") === "AccessDenied" && valueOf(s, "Positioned read") === "AccessDenied",
    },
    {
      beatId: "beat-2",
      prompt: "Select `WebSocket`.",
      expected: "`Transport` is `WebSocket` and `Observed` streams `Open #1 → Closed #2`.",
      check: (s) =>
        valueOf(s, "Transport") === "WebSocket" && valueOf(s, "Observed") === "Open #1 → Closed #2",
    },
  ],
})
