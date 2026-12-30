import { effectUiExplorables } from "../../demos/EffectUiExplorables.js"
import * as snippets from "../../demos/effectUi/snippets.js"
import { defineLesson } from "../authoring.js"

export const effectUi = defineLesson({
  id: "effect-ui/overview",
  title: "Effect UI & ChartUI",
  examplePrefix: "effect-ui",
  pageLayout: "hub",
  deck: "Connect Motive state machines to `effect/ui` without duplicating state: borrow shared clients with `ChartUI.view`, scope private instances with `ChartUI.mounted`, handle disconnects and SSR hydration cleanly with `fromView`, and test both snapshots and live scopes.",
  summary:
    "Connect a ticket to Effect UI, share subscriptions, confirm writes and test what happens on disconnect, hydration and unmount.",
  keywords: [
    "Effect UI",
    "hydration",
    "SSR",
    "AtomRegistry",
    "session",
    "subscription",
    "reconnect",
    "testing",
  ],
  symbols: [
    "ChartUI.mounted",
    "ChartUI.view",
    "ChartUI.render",
    "fromClient",
    "fromView",
    "Query.StreamService",
    "HtmlServer.renderToHtml",
    "HtmlHydrate.hydrateEffect",
    "readAfter",
    "child.key",
    "scene",
    "expectSend",
    "play",
    "TestHost.settle",
  ],
  diagnostics: ["AccessDenied", "PositionMismatch", "MountedLayerMustRequireStatechartEngine"],
  beats: [],
  exercises: [],
  opening: [],
  proseSections: [
    {
      id: "one-owner",
      heading: "One state machine, zero duplicate UI state",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'The short mental model is this: `@radiantops/motive-ui-effect` does not put a second state machine inside your UI component. Both `ChartUI.view` and `ChartUI.mounted` build an `effect/ui` `Html.component` with `model: Schema.Null` and `restore: false`. Your Motive state machine owns the transitions, guards, and validation. Click Assign and the component queues a `Forward` command (`mode: "queue"`, `group: ["target"]`) that runs the client\'s own `send.Assign` Effect. Two clicks to the same target run in order.',
        },
        {
          _tag: "Paragraph",
          text: "You pick a source adapter first. Use `fromClient(client)` for a full in-memory, SharedWorker, or child client, or `fromView` for a named server projection. The `send` tree keeps its constructor defaults and Schema encoder requirements in `R`. Pass `onResult` to see the `Exit` for each click, including a local `Refused` receipt or a projected `EventRefused`. Without it, `EventRefused` and `InstanceNotStarted` are ignored, `RequestTooLarge` logs a warning, and unexpected failures die.",
        },
        {
          _tag: "Code",
          filename: "ticket-view-panel.ts",
          language: "ts",
          expand: true,
          code: snippets.panel,
          caption:
            "Save [the ticket model](https://github.com/Radiant-Apps/motive/blob/main/packages/motive-site/src/demos/effectUi/model.ts) as `triage.ts` alongside these examples.",
        },
        {
          _tag: "Paragraph",
          text: "One honest boundary on controlled text inputs: a worker or network hop on every keystroke can lag fast typing. Buffer raw keystrokes in a small local `Html.component` or tab-local composer state machine. Keep the submitted edit ID, delivery attempt, and confirmation status in the shared state machine.",
        },
        {
          _tag: "Table",
          headers: ["Need", "API", "Subscription & state lifetime", "SSR behavior"],
          rows: [
            [
              "Borrow a local, worker, or child state machine",
              "`fromClient` + `ChartUI.view`",
              "One `changes` stream per client per `AtomRegistry`. Unmount leaves the state machine running.",
              "Renders `initial` unless supplied with server reads.",
            ],
            [
              "Own a private state machine",
              "`ChartUI.mounted` + `chart.toLayer()`",
              "Private `layerMemory` per mount. Unmount interrupts only what this mount started.",
              "Deferred (`server: false`, zero births).",
            ],
            [
              "Show an authorized server View",
              "`fromView` + `ChartUI.view` with `queries`",
              "One stream query per session, chart, ID, name, and scope in a shared query cache. `idleTimeToLive: 0`.",
              "Reads one positioned frame, closes, then resumes from `after.seq`.",
            ],
            [
              "Combine state machines",
              "`ChartUI.view({ chart: { review, composer } })`",
              "`send.review.Close()` and `send.composer.Submit()` queue independently. Combine `reads` and `queries`.",
              "Follows each source's rules.",
            ],
          ],
        },
      ],
    },
    {
      id: "lifetimes-and-sharing",
      heading: "ChartUI.view, ChartUI.mounted, and shared subscriptions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Does this mounted component own the state machine's lifetime, or is it borrowing one that lives outside the component tree? Mount and unmount the two panels borrowing Ticket 42, watch the `changes` stream count, and try the private `ChartUI.mounted` scratchpad alongside them.",
        },
        {
          _tag: "Explorable",
          ...effectUiExplorables.lifetimes,
          outcome:
            "The last borrowed panel closes the shared stream and leaves Ticket 42 running. Unmounting the private scratchpad interrupts it.",
        },
        {
          _tag: "Paragraph",
          text: "Provide `AtomRegistry.layer` once at your app root. Even when the two panels call `fromClient(client)` independently, a `WeakMap` maps that same client object to one `Atom.make(client.changes)` with `Atom.setIdleTTL(0)`. The last subscriber closes the stream. Give Panel B a fresh registry with `Layer.fresh(AtomRegistry.layer)` and it opens its own stream. Resource ledgers use a separate `observeLedger` stream because they can change while `seq` stays flat.",
        },
        {
          _tag: "Paragraph",
          text: 'Each `ChartUI.mounted` gets a fresh private memory engine. `Layer.fresh` and an independent `Layer.makeMemoMap` let you reuse the same registration layer you built outside the component. Pass an open layer like `TriageNoteChart.toLayer()`. Supplying the engine yourself fails the `MountedLayerMustRequireStatechartEngine` check. On unmount the component interrupts the instance only if `birth.outcome === "Started"`.',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Switching tickets.",
              detail:
                "`ChartUI.view` captures its source at definition time. To switch from ticket 42 to ticket 99, bind a source for ticket 99 and key the rendered component by `source.key`. Changing the key alone won't retarget the client.",
            },
            {
              lead: "Replacing a child.",
              detail:
                "`source.children(Nodes)` and `source.member(Nodes)` share a lookup cache. If the parent replaces member `N-001`, its new `child.key` resets the card's local disclosure and focus state. A send to the old client fails with `InstanceEnded`.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "mounted-and-children.ts",
          language: "ts",
          expand: false,
          code: snippets.children,
        },
      ],
    },
    {
      id: "views-disconnect-and-hydration",
      heading: "Projected Views: disconnects, revocation, causal writes, and SSR",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`fromView(surface, handle, name, { session, scope, fault })` gives you a stream query, a wrapped `send` tree, and `readAfter`. Two components under one `Query.layer()` share the query and its highest confirmed position when the session object, chart, ID, name, and scope match. Use the same service-free View, error, and fault codecs for both. Conflicting codecs throw a `TypeError`.",
        },
        {
          _tag: "Paragraph",
          text: "Render `h.reads` and `h.queries` through `ChartUI.render`. The binding sets `dropPrevious: true` and `restore: false` so a new query or browser Back won't restore an old result. `failure` hides even a retained `previousSuccess`. Both `present(value, waiting)` and `absent(waiting)` get the reconnecting flag because “Unassigned” can be stale too.",
        },
        {
          _tag: "Explorable",
          ...effectUiExplorables.viewsAndSsr,
          outcome:
            "A drop holds the last live frame for up to 30 seconds. Revocation and a failed first browser stream hide it immediately.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose the ticket is Working and you send `LogAudit`. The state machine advances, but the badge still says Working, so there's no redundant `observeView` frame. The wrapped send records the `Handled` position. Call `status.readAfter(receipt.position)` to confirm the unchanged badge at or above that floor. A stale reply fails with `PositionMismatch`.",
        },
        {
          _tag: "Table",
          headers: ["Failure kind", "Examples", "UI & retry behavior"],
          rows: [
            [
              "Transient disconnect after a frame",
              "WebSocket 1001, 1006, 1009, 1012, 1013, 1014 or open, read, and write errors. HTTP 408, 429, 502, 503, 504, `TransportError` or a cut 200 body. `WorkerReceiveError`, retryable SQL `StorageError`, `GenerationDisconnected`, `RuntimeStopped`, `RequestRoutingUnavailable`, `RequestCapacityExceeded` or an unfinished proxy response.",
              "Shows the last frame with `waiting: true`. Retry delays grow from 500ms by 1.5× up to 5s with jitter, resetting after 10s healthy. After 30s without a confirming frame, `failure` hides the value while retries continue. Refresh won't extend the timer.",
            ],
            [
              "Access refusal or other terminal failure",
              "`AccessDenied`, any declared View error, HTTP 401, 403, 500, WebSocket 1008, 3003, 4401, 4403, `GenerationProtocolFailure`, corrupt JSON or a defect.",
              "Immediate `failure` with zero retries. A declared View error wins even if its type would normally be retryable.",
            ],
            [
              "First browser stream fails after SSR",
              "Any failure before a live client frame, even `RuntimeStopped`.",
              "Immediate `failure`. The browser hasn't confirmed the value it decoded from the server HTML.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "On the server, `HtmlServer.renderToHtml` takes the first positioned frame and closes the stream. The scratchpad renders `initial`. During hydration, decoding the serialized state captures `position.seq` so the browser can reopen at that position, adopt the same DOM button, and pick up commits that landed while the HTML was in flight. The private scratchpad starts once in the browser.",
        },
        {
          _tag: "Code",
          filename: "projected-view-and-ssr.ts",
          language: "ts",
          expand: true,
          code: snippets.projected,
        },
        {
          _tag: "Paragraph",
          text: "Pair HTTP RPC clients with `HttpClient.filterStatusOk` so non-2xx statuses classify correctly. Use a fresh `session` and renderer for every SSR request. Never rely on the 30-second staleness ceiling for access revocation.",
        },
      ],
    },
    {
      id: "testing-components",
      heading: "Testing UI components with scene and play",
      blocks: [
        {
          _tag: "Paragraph",
          text: "For a quick snapshot test, step a `Simulator` and give `scene` its snapshot. Click Assign and check the exact queued command with `expectSend`. This populates Motive `reads` without building a layer or running `fromView` queries, `onResult` callbacks, or live streams.",
        },
        {
          _tag: "Paragraph",
          text: "For real clicks and receipts, build the engine on top of `layer` from `@radiantops/motive-ui-effect/testing`. Mount with `play` inside `Effect.scoped`. `TestHost.settle` drains external updates and UI renders on the same scheduler. Leave a command, fetch, or load pending and the scope finalizer catches it.",
        },
        {
          _tag: "Explorable",
          ...effectUiExplorables.testing,
          outcome:
            "A wrong payload fails the snapshot assertion. A command blocked in onResult fails the live scope's pending-work check.",
        },
        {
          _tag: "Code",
          filename: "ticket-panel.test.ts",
          language: "ts",
          expand: true,
          code: snippets.testing,
        },
        {
          _tag: "Paragraph",
          text: "See [Views & RPC](/docs/views-and-rpc/overview), [Nested Routing](/docs/recipes/nested-routing), and [Testing, Simulation & Conformance](/docs/understand/testing-simulation-and-conformance).",
        },
      ],
    },
  ],
})
