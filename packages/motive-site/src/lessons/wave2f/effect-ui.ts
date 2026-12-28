import { Simulator } from "@radiantops/motive"
import { Effect, Option } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as ChartAdapter from "@radiantops/motive-ui-effect"
import * as Testing from "@radiantops/motive-ui-effect/testing"
import * as Reactivity from "effect/reactivity"
import { connect } from "./charts/panel.js"
import * as confirmation from "./charts/confirmation.js"
import { delivery } from "./lab.js"
import { sources } from "./sources.js"

export const panel: ReturnType<typeof connect> = connect(ChartAdapter, Reactivity, Testing)
const audit = confirmation.confirm(ChartAdapter)
const states = ["initial", "absent", "present", "failure"] as const
const ownership = experiment(
  () => ({
    run: Effect.runSync(Simulator.make(panel.chart)),
    status: states[0] as (typeof states)[number],
    result: undefined as Effect.Success<typeof panel.unmount> | undefined,
  }),
  ({ run, status, result }) =>
    (result
      ? delivery.bind(undefined, result.initial, result.frame, "Assign")
      : evidence.bind(undefined, run))(
      [
        ...states.map((name) => ({
          ...action(name, name, "preset"),
          active: status === name,
          group: "Read state",
        })),
        { ...action("unmount", "Assign and close both scopes", "send", !result), group: "Chart action" },
      ],
      [
        readout("Render case", status),
        readout("Visible text", panel.render(status)),
        readout("Private after close", result?.stopped[0] ?? "—"),
        readout("Borrowed after close", result ? result.frame._tag + " #" + result.frame.seq : "—"),
        readout("Defer private SSR", result ? String(result.deferred) : "—"),
        readout("Restore borrowed model", result ? String(result.restore) : "—"),
      ],
    ),
  (state, id) => {
    if (id !== "unmount") return { ...state, status: states.find((s) => s === id)! }
    const result = Effect.runSync(panel.unmount)
    return { ...state, result }
  },
)

const confirm = experiment(
  () => ({
    run: Effect.runSync(Simulator.make(confirmation.chart)),
    reply: undefined as Effect.Success<typeof audit> | undefined,
  }),
  ({ run, reply }) =>
    (reply ? delivery.bind(undefined, reply.before, reply.frame, "Audit") : evidence.bind(undefined, run))(
      [action("audit", "Record audit", "send", !reply)],
      [
        readout("Client", reply?.key ?? "—"),
        readout("Receipt", reply ? reply.receipt._tag + " #" + reply.receipt.position.seq : "—"),
        readout(
          "Positioned label",
          reply ? Option.getOrThrow(reply.confirmed.value) + " #" + reply.confirmed.position.seq : "—",
        ),
        readout("dropPrevious", reply ? String(reply.dropPrevious) : "—"),
        readout("restore", reply ? String(reply.restore) : "—"),
      ],
    ),
  (state) => ({ ...state, reply: Effect.runSync(audit) }),
)

export const effectUi = defineLesson({
  id: "effect-ui/overview",
  title: "Effect UI & ChartUI",
  examplePrefix: "effect-ui",
  deck: "Bind Motive charts into Effect UI with ChartUI.mounted (component-owned) or ChartUI.view (shared external client), clearing stale UI on failure.",
  summary:
    "Compare unmount lifetimes for mounted vs. shared clients, test failure redaction in ChartUI.render, and confirm unchanged-label writes with readAfter.",
  keywords: ["Effect UI", "hydration", "SSR", "AtomRegistry", "session"],
  symbols: [
    "ChartUI.mounted",
    "ChartUI.view",
    "ChartUI.render",
    "fromClient",
    "fromView",
    "Query.StreamService",
    "HtmlHydrate.hydrateEffect",
    "readAfter",
    "child.key",
  ],
  diagnostics: ["AccessDenied"],
  beats: [
    {
      title: "Component-owned vs. shared clients and failure rendering",
      body: "Select `present`, then `failure`: `ChartUI.render` clears `Sam` immediately even when a previous success was cached. Click `Assign and close both scopes` to see `ChartUI.mounted` interrupt its private instance while `ChartUI.view` leaves the shared instance `Running #2`.",
      note: "`ChartUI.mounted` owns its component-local instance; `ChartUI.view` subscribes to a shared client owned elsewhere.",
      source: sources.panel,
      ...demonstration(panel.chart, ownership),
      focus: ["ChartUI.mounted", "ChartUI.view", "ChartUI.render"],
    },
    {
      title: "Confirm an unchanged-label write with readAfter",
      body: "Click `Record audit`. The projected badge label stays `Open`, while `readAfter(receipt.position)` confirms `Open #2` directly.",
      source: sources.confirmation,
      ...demonstration(confirmation.chart, confirm),
      focus: ["fromView(surface", "badge.readAfter"],
    },
  ],
  proseSections: [
    {
      id: "lifetime",
      heading: "Choosing between ChartUI.mounted and ChartUI.view",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use `ChartUI.mounted` with `chart.toLayer()` for component-local state machines: each mounted component gets a private memory engine, SSR defers startup until hydration, and unmounting interrupts only instances started by that component.",
        },
        {
          _tag: "Paragraph",
          text: "Use `ChartUI.view` for shared browser-worker or server instances so closing a panel leaves the underlying instance running. Pass `child.key` as the component key for dynamic child families so a replacement incarnation mounts with fresh local UI state.",
        },
        {
          _tag: "Table",
          headers: ["Render case", "UI output"],
          rows: [
            ["`initial`", "Loading state while awaiting the first snapshot."],
            [
              "`failure`",
              "Hides the previous value. When `fromView` notices a lost connection, it starts a 30 second timer and shows this case if no new value arrives. Do not use the timer to revoke access.",
            ],
            ["`absent`", "Fallback UI when the state is inactive. Show the `waiting` flag here too."],
            [
              "`present`",
              "Active value (e.g. current assignee). Its second argument, `waiting`, warns that the value may be out of date.",
            ],
          ],
        },
      ],
    },
    {
      id: "shared-reads",
      heading: "Shared streams, sessions, and SSR hydration",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Provide `AtomRegistry.layer` once. `fromClient` multiplexes one `changes` stream per client (and one separate stream for resource ledgers) and cleans up when the last subscriber unmounts.",
        },
        {
          _tag: "Paragraph",
          text: "`fromView` binds a named projection via `Query.StreamService` (`idleTimeToLive: 0`, `dropPrevious: true`, `restore: false`) and exposes `readAfter(receipt.position)`. Reuse one session per user across reconnects; use a fresh session and renderer for each SSR request.",
        },
        {
          _tag: "Paragraph",
          text: "`HtmlServer.renderToHtml` reads the first frame and closes the stream; `HtmlHydrate.hydrateEffect` resumes from that decoded sequence number while enforcing host authorization on every frame.",
        },
      ],
    },
    {
      id: "testing",
      heading: "Testing Effect UI chart components",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use `scene` and `expectSend` from `@radiantops/motive-ui-effect/testing` for stateless snapshot tests, and `layer` + `play` inside a Scope to exercise live clicks, pending commands, and subscription cleanup.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Select `failure` and click `Assign and close both scopes`.",
      expected:
        "`Visible text` is `Unavailable`, `Private after close` is `Interrupted`, and `Borrowed after close` is `Running #2`.",
      check: (s) =>
        valueOf(s, "Visible text") === "Unavailable" &&
        valueOf(s, "Private after close") === "Interrupted" &&
        valueOf(s, "Borrowed after close") === "Running #2",
    },
    {
      beatId: "beat-2",
      prompt: "Click `Record audit`.",
      expected: "`Positioned label` confirms `Open #2`.",
      check: (s) => valueOf(s, "Positioned label") === "Open #2",
    },
  ],
})
