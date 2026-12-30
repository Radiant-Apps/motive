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
    "Connect a ticket to Effect UI, share subscriptions, confirm writes, and test what happens on disconnect, hydration, and unmount.",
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
      heading: "Connect a ticket to Effect UI",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`@radiantops/motive-ui-effect` never puts a second state machine inside your UI component. Your Motive state machine owns transitions, guards, and validation. `ChartUI.view` and `ChartUI.mounted` just subscribe to reads or projected Views and forward DOM clicks into your client's `send` tree.",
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
          text: "Concurrent clicks on the same target queue in order, preserving constructor defaults and Schema encoder services. Pass `onResult` to inspect each `Exit` (including `Refused` or `EventRefused`). Without it, `EventRefused` and `InstanceNotStarted` are ignored, `RequestTooLarge` logs a warning, and unexpected failures die.",
        },
        {
          _tag: "Paragraph",
          text: "For controlled text inputs, a worker or network hop on every keystroke can lag fast typing. Buffer raw keystrokes in a small local `Html.component` or tab-local composer state machine. Keep the submitted edit ID, delivery attempt, and confirmation status in the shared state machine.",
        },
        {
          _tag: "Table",
          headers: ["Need", "API", "Subscription & state lifetime", "SSR behavior"],
          rows: [
            [
              "Borrow a local, worker, or child state machine",
              "`fromClient` + `ChartUI.view`",
              "One `changes` stream per client per `AtomRegistry`. Unmount leaves the state machine running.",
              "Renders immediately when the client already has a frame. Otherwise it renders `initial`.",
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
              "One stream query per session, state machine, ID, name, and scope in a shared query cache. `idleTimeToLive: 0`.",
              "Reads one positioned frame, closes, then resumes from `after.seq`.",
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
          text: "Provide `AtomRegistry.layer` once at your app root. Multiple `fromClient(client)` panels pointing at the same client share one `changes` stream until the last subscriber unmounts. Give a subtree `Layer.fresh(AtomRegistry.layer)` when you want an isolated stream. Resource ledgers use a separate `observeLedger` stream because they can change while `seq` stays flat.",
        },
        {
          _tag: "Paragraph",
          text: "Each `ChartUI.mounted` gets a fresh private memory engine. `Layer.fresh` and an independent `Layer.makeMemoMap` let you reuse the same registration layer you built outside the component. Pass a layer like `TriageNoteChart.toLayer()` that still requires `StatechartEngine`. Supplying the engine yourself fails the `MountedLayerMustRequireStatechartEngine` check. On unmount the component interrupts the instance only if this mount started it.",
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
                "When a parent spawns a keyed child family (see `mounted-and-children.ts` below), `source.children(Nodes)` and `source.member(Nodes)` share a lookup cache. Cache each card definition by child source. When the parent replaces member `N-001`, its new `child.key` gives the replacement a fresh component. A send to the old client fails with `InstanceEnded`.",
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
          text: "`fromView(surface, handle, name, { session, scope, fault })` gives you a stream query, a wrapped `send` tree, and `readAfter`. Two components under one `Query.layer()` share the query and its highest confirmed position when the session object, state machine, ID, name, and scope match. Use the same service-free View, error, and fault codecs for both. Conflicting codecs throw a `TypeError`.",
        },
        {
          _tag: "Paragraph",
          text: 'Inside your `view(h, send)` callback, render reads and projected queries through `ChartUI.render`. It drops stale results across query changes and browser navigation, and `failure` hides any retained value. On projected View queries (`h.queries`), `present(value, waiting)` and `absent(waiting)` receive `waiting: true` while reconnecting because an "Unassigned" screen can be stale too.',
        },
        {
          _tag: "Paragraph",
          text: "Try both tabs below to trace disconnects and `readAfter` confirmation, then step through SSR hydration handoff and failure.",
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
              "WebSocket drops, HTTP 408/429/502–504, `GenerationDisconnected`, `RuntimeStopped`, or retryable SQL/RPC transport faults.",
              "Shows the last frame with `waiting: true`. Retry delays grow from 500ms by 1.5× up to 5s with jitter, resetting after 10s healthy. After 30s without a confirming frame, `failure` hides the value while retries continue. Refresh won't extend the timer.",
            ],
            [
              "Access refusal or other terminal failure",
              "`AccessDenied`, any declared View error, HTTP 401/403/500, terminal WebSocket auth closes, `GenerationProtocolFailure`, or corrupt JSON.",
              "Immediate `failure` with zero retries. A declared View error wins even if its type would normally be retryable.",
            ],
            [
              "First browser stream fails after SSR",
              "Any failure before a live client frame, even `RuntimeStopped`.",
              "Immediate `failure`. The browser hasn't confirmed the value it decoded from the server HTML.",
            ],
            [
              "Effect defect (`Stream.die`)",
              "An uncaught defect inside the View stream rather than a typed failure.",
              "Fails the watching component without invoking the `failure` branch. A root component failure surfaces as `RootCrashed` in tests.",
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
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "HTTP status classification.",
              detail:
                "Pair HTTP RPC clients with `HttpClient.filterStatusOk` so non-2xx statuses classify as retryable or terminal properly.",
            },
            {
              lead: "Per-request SSR isolation.",
              detail:
                "Use a fresh `session` and renderer for every SSR request so subscribers and caches never bleed across requests.",
            },
          ],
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
            "A wrong payload fails the snapshot assertion. A command blocked in `onResult` fails the live scope's pending-work check.",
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
