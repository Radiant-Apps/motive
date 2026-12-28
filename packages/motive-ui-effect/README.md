# @radiantops/motive-ui-effect

Bind Motive state machines and projected Views directly to `effect/ui` components with shared subscriptions, causal reads, SSR hydration, and deterministic testing.

```sh
pnpm add @radiantops/motive-ui-effect @radiantops/motive effect@4.2.1
```

This package depends on experimental `effect/ui` and pins `effect@4.2.1`.

## Borrow a running chart

Given a Ticket client and the selection `banner` from `TicketChart.at(Assigned)`, the component below needs only `AtomRegistry.layer` (plus any event encoder services):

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

Provide `AtomRegistry.layer` from `effect/reactivity` once at the application root. Each registry shares one `changes` stream per client (and one separate stream for Resource ledgers) and closes it when the last subscriber unmounts, leaving the borrowed machine running.

- **Sending commands:** Inside views, `send.Assign(...)` queues delivery per target. Supply `onResult: (exit, message) => ...` to observe typed refusals or `RequestTooLarge` without unmounting open Views.
- **Multiple sources & children:** Pass `chart: { review, composer }` to combine machines, and read child handles with `node.child(DecisionSite)` or `graph.children(Nodes)` (key rendered child cards by `child.key`).
- **Controlled inputs:** If worker latency can lag fast typing, buffer raw keystrokes in a local HTML component and keep the submitted edit ID and outcome in the machine.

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

`ChartUI.mounted` creates a private in-memory engine per mounted browser scope and interrupts only the instance it started on unmount. Pass an open registration layer (`TicketChart.toLayer()`); SSR defers mounting until hydration.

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

`fromView` uses `idleTimeToLive: 0`, `dropPrevious: true`, and `restore: false` so browser Back never restores stale snapshots and failures hide previous values immediately.

- **Reconnect & staleness:** After a transient disconnect (socket close codes `1001`, `1006`, `1009`, `1012`, `1013`, `1014`, HTTP `408`/`429`/`502`/`503`/`504`, worker restart, or transient DB error), `fromView` keeps the last frame with `waiting: true` and retries with backoff (0.5 s to 5 s). If no frame arrives within **30 seconds**, `ChartUI.render` switches to `failure` while continuing to reconnect. Configure [HTTP RPC](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-rpc/README.md) with `HttpClient.filterStatusOk` so HTTP errors are classified properly.
- **Access revocation:** Do not rely on the 30-second staleness timer to revoke access. Fail the View with `AccessDenied` (or close the socket with a non-retryable code like `1008`/`3003`); authorization refusals, declared View errors, decode failures, and defects hide the value immediately without retrying.
- **Causal reads & SSR hydration:** Confirm unchanged writes with `label.readAfter(receipt.position)`; the session tracks the highest confirmed position across reconnects. Use one fresh `session` and renderer per SSR request (`HtmlServer.renderToHtml` -> `HtmlHydrate.hydrateEffect`).

```ts
const receipt = yield * label.send.Assign({ assignee: "Ada" })
const confirmed = yield * label.readAfter(receipt.position)
```

## Testing

Import `scene`, `expectSend`, `layer`, and `play` from `@radiantops/motive-ui-effect/testing` to test components against a pure `Simulator` snapshot or a scoped live engine:

```ts
const preview = yield * scene(Panel, {}, simulator.snapshot)
expectSend(preview.click("Assign"), { _tag: "Assign", assignee: "Sam" }).expectNone()
```
