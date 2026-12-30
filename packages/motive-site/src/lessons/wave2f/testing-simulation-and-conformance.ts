import { forkVsCrashLab, timeoutRaceLab } from "../../demos/TestingExplorables.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

export const testing = defineLesson({
  id: "understand/testing-simulation-and-conformance",
  title: "Testing, Simulation, and Conformance",
  pageLayout: "reference",
  examplePrefix: "testing-simulation-and-conformance",
  deck: "Test both sides of a timeout race from one snapshot, tell Simulator.fromSnapshot apart from sim.crash(), and match each test layer to what it actually proves.",
  summary:
    "Run both outcomes and negative controls of a lookup timeout race side by side on SearchChart, compare Simulator.fromSnapshot against sim.crash() on a live deadline, and review the exact proof boundaries across Simulator, ModelCheck, EngineContract, SemanticComparison, seeded DST, and UI test scenes.",
  keywords: [
    "virtual time",
    "fromSnapshot",
    "crash",
    "negative control",
    "Stale",
    "ModelCheck",
    "EngineContract",
    "SemanticComparison",
    "DST",
    "scene",
    "play",
  ],
  symbols: [
    "Simulator.make",
    "Simulator.fromSnapshot",
    "sim.crash",
    "sim.advance",
    "sim.resolve",
    "sim.reject",
    "ModelCheck.explore",
    "ModelCheck.replay",
    "SemanticComparison.observe",
    "scene",
    "expectSend",
    "play",
  ],
  diagnostics: ["Stale", "Noop", "Unhandled", "AlreadyTerminal", "CascadeLimitExceeded"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "timeout-race",
      heading: "Test both sides of a timeout race from one snapshot",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When you want to test a Motive state machine, you do not start by wiring a database, fake `setTimeout` timers, or stub HTTP handlers. You run the state machine directly in `Simulator`, which executes the same synchronous kernel as the live engines with a virtual clock and no I/O. Every step returns a fresh `Result<Simulator, ...>` and leaves the previous simulator untouched.",
        },
        {
          _tag: "Paragraph",
          text: "Take `SearchChart` below. Entering `Waiting` invokes a `Lookup` activity and arms a 1,000 ms relative `Deadline` timer. Whichever finishes first wins: `Lookup.Done` moves to `Found`, and `Deadline.Done` moves to `Expired`.",
        },
        { _tag: "Code", filename: "deadline.ts", language: "ts", expand: false, code: sources.deadline },
        {
          _tag: "Paragraph",
          text: "Because the simulator is immutable, one saved `#1` snapshot (`Waiting`, clock at `0 ms`, `Deadline` armed for `1000 ms`) lets you test both winners side by side without resetting or re-running setup. Do not stop at checking the winner, though. Always assert the negative control on each side too:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Lookup wins, then the clock crosses the old deadline:",
              detail:
                'calling `resolve(Lookup, "Ada")` commits `#2` in `Found` and cancels `Deadline`. Advancing the clock by `1000 ms` afterward must keep `Found` active at `#2` and record `{ op: "advance", outcome: "Noop" }`.',
            },
            {
              lead: "Deadline wins, then the lookup replies late:",
              detail:
                'calling `advance(1000)` commits `#2` in `Expired` and cancels `Lookup`. Calling `resolve(Lookup, "Ada")` afterward must leave `Expired` active at `#2` and record `{ op: "resolve", outcome: "Stale", reason: "NotArmed" }`.',
            },
          ],
        },
        timeoutRaceLab,
        {
          _tag: "Paragraph",
          text: "Both branches start from the same `#1` `Waiting` snapshot and leave the saved baseline untouched, proving both the winning transition and the negative control side by side. See [Simulation & Trace](/docs/run-and-observe/simulation-and-trace) for branching helpers and reading `Simulator.TraceEntry`.",
        },
      ],
    },
    {
      id: "fork-vs-crash",
      heading: "Simulator.fromSnapshot is a what-if fork, not a crash restart",
      blocks: [
        {
          _tag: "Paragraph",
          text: "There is one trap people hit early when writing simulator tests for timers: using `Simulator.fromSnapshot` to simulate a server restart. They look similar because both start from an existing `Snapshot.Frame`, so it helps to compare what they actually do when a 1,000 ms timer is already 600 ms in.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`sim.crash()` simulates losing the owner and recovering at the same commit.",
              detail:
                'It keeps the exact `snapshot`, keeps `now` and `trace` (appending `{ op: "crash", outcome: "Noop" }`), preserves every committed deadline (`1000 ms`, so `400 ms` remain), and bumps the internal `ownerEpoch`. If an already-running activity resolves after `crash()`, the simulator commits a synthetic `Begin` delivery step under the new epoch before delivering the activity outcome.',
            },
            {
              lead: "`Simulator.fromSnapshot(chart, snapshot, { timers, startAt })` forks a fresh exploratory run from a saved snapshot.",
              detail:
                "It validates the frame against the compiled state machine, clears `trace` to `[]`, and re-resolves running timers from `startAt`: relative timers restart from their full duration, while absolute timers resolve to the UTC instant returned by their binding. Passing `startAt: mid.now` at `600 ms` pushes a 1,000 ms relative `Deadline` out to `1600 ms` (`1000 ms` remaining), not `1000 ms`.",
            },
          ],
        },
        forkVsCrashLab,
        {
          _tag: "Paragraph",
          text: "Try clicking `Advance both +400 ms`, then `Resolve Lookup on both`. On the `sim.crash()` side, the preserved `1000 ms` deadline fires on time and the lookup at `1000 ms` is rejected as `Stale` (`NotArmed`). On the `Simulator.fromSnapshot` side, the restarted timer has `600 ms` left, so the exact same lookup at `1000 ms` succeeds and enters `Found`. That is why `fromSnapshot` is for branching a saved checkpoint or bug report into a clean what-if run, while `sim.crash()` is for checking deadline survival and post-restart activity delivery.",
        },
        {
          _tag: "Paragraph",
          text: "If you instead click `Reset to 600 ms` and then `Resolve Lookup on both` right at `600 ms` (before either deadline fires), notice the sequence numbers too: `sim.crash()` advances through `Begin` (`#2`) and then `resolve` (`#3`) because the recovered owner starts a new delivery epoch, while `Simulator.fromSnapshot` resolves straight to `#2`.",
        },
      ],
    },
    {
      id: "test-layers",
      heading: "What each test layer proves, and what it leaves uncovered",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive splits verification across six layers so unit tests stay fast without pretending a virtual-time test proved durable storage or browser tab handoff. Start in `Simulator`, add [Model Checking](/docs/run-and-observe/model-checking) when interleavings get tricky, and move down the table only for the guarantees that layer actually exercises.",
        },
        {
          _tag: "Table",
          headers: ["Layer", "What it proves", "What it does not prove"],
          rows: [
            [
              "`Simulator` (`@radiantops/motive`)",
              "Pure kernel rules, guards, typestate reads, virtual timers, manual `Resource` publication (`confirmPublication`), `sim.crash()` deadline preservation, and `Stale` / `Noop` / `Unhandled` negative controls.",
              "Real Activity or emit handlers, live `Retry` schedules (`sim.reject` injects the final `Cause` directly and skips retry backoff), async codecs, durable storage, or transport framing.",
            ],
            [
              "`ModelCheck` (`@radiantops/motive`)",
              "Bounded state-space search (`explore`, `verify`) for deadlocks, state invariants, transition invariants, liveness loops (`eventually`), and unreachable states, with exact `ModelCheck.replay` regression traces.",
              'Paths beyond `maxStates` (default 10,000) or `maxDepth` (default 64), which report `status: "Partial"` when no violation is found (`"Violated"` takes precedence if a counterexample is hit; `report.untried` events from running work also keep a violation-free search `"Partial"`), and any accepted commands or outcomes you did not supply (omitted inputs can still report `"Passed"`). It also does not run live handlers or child state machine internals and recursive depth limits (`ModelCheck` injects the `children` `Exit` values you supply instead of running spawned children).',
            ],
            [
              "`EngineContract` (`packages/motive/test/EngineContract.ts`)",
              "Motive's 41-case engine conformance suite (26 common, 6 timer-control, 9 child) plus match-branch trace and `View` suites, run against fresh Memory, Cluster (SQLite and PostgreSQL 18), and Browser resident runtime (test store or `fake-indexeddb`) Layers with `TestClock`.",
              "Process crashes mid-commit, multi-runner Cluster shard failover, storage corruption or browser eviction, or `SharedWorker` transport and tab takeover (the browser conformance suite constructs the resident runtime directly). Those require dedicated crash, handoff, and browser integration suites.",
            ],
            [
              "`SemanticComparison` (`@radiantops/motive/driver`)",
              "`SemanticComparison.observe(snapshot, selected, disposition)` builds a frozen observation of lifecycle status, sequence number, active configuration, selected query value, and `Started` / `Handled` / `Refused` disposition so contract tests can compare `Simulator`, raw `StatechartEngine`, and `StatechartClient` directly.",
              "Outbox delivery retries, emit fan-out timing, wire codec round-trips, internal microstep traces, or post-crash recovery.",
            ],
            [
              "Seeded DST (`pnpm run dst`)",
              "Fuzzes randomized command sequences (`MOTIVE_SEED`, `MOTIVE_SEEDS`, `MOTIVE_STEPS`) against an independent reference model covering parallel regions, periodic timers, `.batch` and `.each` families, and FIFO capacity-bounded `Resource` ledgers, shrinking failures with `ddmin`.",
              "Anything outside the virtual kernel and reference model: no real SQL transactions, no Cluster message delivery, no RPC or browser workers.",
            ],
            [
              "`@radiantops/motive-ui-effect/testing`",
              "`scene` renders a component from a fixed `Snapshot.Frame` with `expectSend` checking outbound commands without running handlers; `play` (with `layer` supplying the test host and registry) drives interactive component tests against whatever backend client you provide (in-memory, WebSocket RPC, or Cluster) and fails if UI commands or loads remain pending on teardown.",
              "Real browser DOM layout, SharedWorker generation loss, WebSocket or HTTP RPC auth and latency, or server-side persistence.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Two practical rules of thumb tie those layers together. First, keep your `Simulator` and [Model Checking](/docs/run-and-observe/model-checking) tests focused on state-machine logic and invariants; do not try to fake `Retry` schedules inside `Simulator` when `sim.reject` bypasses them by design, and do not rely on `ModelCheck` to test recursive child descent when it only injects child `Exit` values. Second, whenever a guarantee crosses a process, storage, or browser boundary (live `Retry` timers, child-tree recursion, crash recovery, outbox redelivery, RPC codecs, or SharedWorker failover), verify it on a real engine Layer with `TestClock` or an integration test.",
        },
        {
          _tag: "Paragraph",
          text: "Next steps: read [Simulation & Trace](/docs/run-and-observe/simulation-and-trace) for branching and reading `Simulator.TraceEntry`, or [Model Checking](/docs/run-and-observe/model-checking) to turn an exhaustive counterexample into a `ModelCheck.replay` regression test.",
        },
      ],
    },
  ],
})
