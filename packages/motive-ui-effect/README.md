# @radiantops/motive-ui-effect

A Motive chart owns the data, allowed events, outstanding work and recovery. An Effect UI component renders the current selections and forwards events. It has a null model and disables history restoration. Use ordinary HTML components and kit primitives for transient presentation details.

```sh
pnpm add @radiantops/motive-ui-effect @radiantops/motive effect@4.2.1
```

## Borrow a running chart

Given a Ticket client and the selection `banner` from `TicketChart.at(Assigned)`, the following component needs only an `AtomRegistry` in addition to any event encoder services.

```ts
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"

const ticket = fromClient(client)
const Panel = ChartUI.view({
  name: "Ticket",
  chart: ticket,
  reads: { owner: ticket.observe(banner) },
  view: (h, send) =>
    h.button.on("click", send.Assign({ assignee: "Sam" })).children(
      ChartUI.render(h.reads.owner, {
        initial: () => "Loading",
        failure: () => "Unavailable",
        absent: () => "Assign",
        present: ({ id, who }) => id + " " + who,
      }),
    ),
})
```

Provide `AtomRegistry.layer` from `effect/reactivity` at the application boundary. Each registry shares one chart stream per client, even across separately created sources. Reads such as `ticket.observe(Chart.resource(site).ledger)` share a separate ledger stream because grants can change without a chart step. The last reader releases each stream. Unmounting leaves the borrowed instance running.

- In an Effect, `yield* ticket.send.Assign({ assignee: "Sam" })` returns the original `Handled`, `Refused` or `NotStarted` receipt. In a view the same call on `send` constructs a message. The UI queues delivery per target and executes the chart command with its required services.
- Supply `chart: { review, composer }` for multiple sources. For example, a kit Dialog can use `RequestedClose: () => send.review.Close()` and derive `open` from the review.
- A controlled input can use `h.input.value(state.note).on("input", ({ value }) => send.composer.Edit({ note: value }))`. If a worker round trip can miss the frame when `restoreSoon` restores the controlled value, buffer raw keystrokes in a local HTML component. Keep the submitted edit ID and the eventual outcome in the composer chart.
- Supply `onResult: (exit, message) => ...` to observe every send, including typed failures. By default a refusal or missing birth leaves the component interactive. So does a send that is larger than the client's `maxRequestSize`, which is logged as a warning. Handle its `RequestTooLarge` here to tell the user that the text is too long. Open Views keep their values. Other send failures surface as defects. Let an Activity own retries and lost replies.
- Use `reads: { decision: node.child(DecisionSite), nodes: graph.children(Nodes) }`. The first success carries an Option, the second a read-only map. Pass `child.key` to `Card(h, { props: {}, key: child.key })`. A logical key such as `"N-001"` finds a member. Its incarnation ID determines the component lifetime. Use `{ provider: graph.member(Nodes), select: (_, props) => props.selected }` to follow one key.

## Own a tab-local instance

```ts
const Local = ChartUI.mounted({
  name: "Local",
  chart: TicketChart,
  layer: TicketChart.toLayer(),
  input: { ticketId: "42" },
  reads: { working: TicketChart.at(Working).select() },
  view: (h, send) =>
    ChartUI.render(h.reads.working, {
      initial: () => h.p.children("Loading"),
      failure: () => h.p.children("Unavailable"),
      absent: () => h.button.on("click", send.Resume()).children("Resume"),
      present: ({ substate }) => h.p.children(substate._tag),
    }),
})
```

Each component scope gets a fresh memory engine, registration and private registry in the browser. Pass an open registration layer such as `TicketChart.toLayer()` (still requiring `StatechartEngine`); `ChartUI.mounted` supplies the private engine itself. Server rendering defers the mount. Supply the ordinary outer registry during startup. Closing the scope interrupts only an instance the component started. For a chart whose lifetime crosses mounts, pass a source to `ChartUI.view`.

## Observe a projected View

```ts
import { fromView } from "@radiantops/motive-ui-effect"

const label = fromView(surface, handle, "label", { session })
const Badge = ChartUI.view({
  name: "Label",
  chart: label,
  queries: { label },
  view: (h) =>
    h.p.children(
      ChartUI.render(h.queries.label, {
        initial: () => "Loading",
        failure: () => "Unavailable",
        absent: (waiting) => (waiting ? "Absent (reconnecting)" : "Absent"),
        present: (text, waiting) => (waiting ? text + " (reconnecting)" : text),
      }),
    ),
})
```

Use the handle for the same surface and instance. The selected View needs service-free value and failure codecs for Effect UI serialization. Use `fault` for additional transport failures. The binding supplies a native stream query with `idleTimeToLive: 0`, `dropPrevious: true` and `restore: false`. A failure receives the complete Effect Cause and immediately hides any previous success.

When the connection drops after the first frame, the component keeps the last value and reopens the stream. `absent` and `present` receive `waiting: true` until the next frame arrives. Show it in both, as above. Without it a reader cannot tell that the value may be out of date.

When the client notices the drop, it starts a 30 second timer. If no new frame arrives in that time, the `failure` case replaces the value. The stream keeps trying, and the next frame brings the value back. Refreshing the query, for example with `query.invalidate` after a send, keeps the same deadline.

**Do not use this timer to revoke access.** To revoke access at once, fail the View with `AccessDenied` or close the open socket with a code such as 1008 or 3003. Refusing new connections is not enough, because a browser cannot tell that from a server that is down.

A value can stay for longer than 30 seconds in these cases:

- **An HTTP connection goes silent without closing**, as when a laptop changes networks. The client may not notice for a long time, and the value looks current. WebSocket RPC sends regular pings, so it notices within seconds.
- **A request never answers, and no drop was noticed before it.** No timer starts, so the value has no time limit. A value from server HTML looks current. A value whose query was refreshed is marked `waiting`.
- **The old stream is slow to close after a refresh.** The new stream and its timer wait for it. Keep stream finalizers short.
- **The device sleeps.** Time asleep may not count.

The first retry comes after about half a second. The delay grows to about five seconds, and starts over once a connection has lasted ten seconds.

- Only failures that can clear up by themselves reopen the stream: a socket that is lost, an HTTP response that is cut off or that a proxy ends early, HTTP status 408, 429, 502, 503 or 504, a crashed worker, a stopped or overloaded engine, and a lost database connection, deadlock or timeout.
- A socket that the server closes reopens for codes 1001, 1006, 1009, 1012, 1013 and 1014. Every other code hides the value.
- Everything else hides the value at once and is not retried. That includes a refused authorization, a failure from your own handle, data that does not decode and every defect.
- An error that the View declares always hides the value, even one that could also mean a lost connection. Leave engine errors such as `RuntimeStopped` out of a View's own error type if that View should reconnect after them.
- An HTTP status only counts if the client reports it. Set up [HTTP RPC](../motive-rpc/README.md) with `HttpClient.filterStatusOk`. Without it an error page is data that does not decode.
- If the client has not received a frame yet, the first failure is reported and not retried. A value from server HTML does not count as a frame. Mount the component again to retry. A first stream that completes without a frame is a defect in Effect UI and can leave the component blank.
- A stream that the server completes does not reopen. It keeps its last value, with one exception. If the connection had dropped and the reopened stream completes without a frame, nothing has confirmed the value, and the `failure` case replaces it at once.
- A stream from `fromClient` does not reopen by itself. Call `registry.refresh(ticket.observe(banner).atom)` to reopen it.

A send can commit without changing the projected value. Confirm it explicitly inside an Effect.

```ts
const receipt = yield * label.send.Assign({ assignee: "Ada" })
const confirmed = yield * label.readAfter(receipt.position)
```

The binding remembers the greatest confirmed position per chart, instance and View. A reconnect opens at that floor. An open stream tracks its own delivered positions so a receipt cannot hide a changed value still in flight. Pass the same session object when replacing a handle. The handle itself is the default session. Start a fresh session and renderer for each principal or SSR request. Use distinct, non-secret `scope` strings if independent query identities must coexist in one renderer.

`HtmlServer.renderToHtml(Badge, {})` obtains the first frame and releases the stream. Pass its state to `HtmlHydrate.hydrateEffect` with a fresh browser binding and the same chart, instance, View and scope. The decoded position seeds the live subscription. Authorization remains the host's responsibility on every delivery.

## Tests and packaging

Import `scene`, `expectSend`, `layer` and `play` from `@radiantops/motive-ui-effect/testing`. A Scene can project the selections for one Simulator snapshot without running the client.

```ts
const preview = yield * scene(Panel, {}, simulator.snapshot)
expectSend(preview.click("Assign"), { _tag: "Assign", assignee: "Sam" }).expectNone()
```

For live tests build the engine on top of `layer` and use `yield* play(Panel, {})` in a scope. The test registry shares the TestHost scheduler. Dispose the scope to check pending work and release watchers. The testing subpath also exports Effect UI's Story, Scene, Play, Locator and TestHost.

From the workspace root run `pnpm run check`, `pnpm run ui-effect:falsify` and, after building, `pnpm run ui-effect:pack`. The packed proof installs two successive consumers, checks unsuppressed diagnostics and corrected examples, and exercises the public entry points.

With Effect 4.2.1, TypeScript 6.0.3 reports TS2589 in Effect's own `Component.Mountable` declaration, including in a program importing only `effect/ui`. The proof checks each unmodified consumer first. Only when this exact error also reproduces without Motive does it name the recursive element builder in each disposable TypeScript 6 install to isolate the adapter's behavior. Use `--peer-control` to require reproduction. This control leaves the workspace and shipped archives unchanged. Both TypeScript 7 compilers use unmodified Effect.
