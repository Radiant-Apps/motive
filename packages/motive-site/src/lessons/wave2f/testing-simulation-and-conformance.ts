import { Effect, Result } from "effect"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import { Lookup, SearchChart, fork, start } from "./charts/deadline.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

const createRuntime = experiment(
  () => {
    const original = Effect.runSync(start)
    const branch = Effect.runSync(fork(original))
    return { original, branch, run: original, branched: false }
  },
  ({ original, run, branched }) =>
    evidence(
      branched ? { snapshot: run.snapshot, trace: [...original.trace, ...run.trace] } : run,
      [
        action("resolve", "Resolve lookup", "resolve"),
        action("expire", "Advance 1 second", "advance"),
        action("fork", "Fork original at #1", "preset"),
      ],
      [
        readout("Original", original.snapshot.configuration.at(-1) + " #" + original.snapshot.seq),
        readout("Branch", branched ? "fromSnapshot" : "initial run"),
        readout("Last result", run.trace.at(-1)?.outcome ?? "fresh"),
      ],
    ),
  (state, id) =>
    id === "fork"
      ? { ...state, run: state.branch, branched: true }
      : {
          ...state,
          run: Result.getOrThrow(
            id === "expire" ? state.run.advance(1000) : state.run.resolve(Lookup, "Ada"),
          ),
        },
)

export const testing = defineLesson({
  id: "understand/testing-simulation-and-conformance",
  title: "Testing, Simulation, and Conformance",
  examplePrefix: "testing-simulation-and-conformance",
  deck: "Test timeout races deterministically with Simulator forks, then scale up to engine contract tests, seeded DST, and UI test scenes.",
  summary:
    "Race Lookup against its 1-second deadline on two branches of SearchChart and match each test layer to what it verifies.",
  keywords: ["virtual time", "fork", "seed", "DST"],
  symbols: ["Simulator.fromSnapshot", "SemanticComparison.observe", "scene", "play"],
  diagnostics: ["Stale"],
  applicationsHeading: "Learn each layer",
  applications: [
    {
      eyebrow: "One path",
      title: "Simulation & Trace",
      body: "Send events by hand, branch from any saved state, and read the trace.",
      href: "/docs/run-and-observe/simulation-and-trace",
    },
    {
      eyebrow: "Every path",
      title: "Model Checking",
      body: "Explore bounded interleavings of your inputs, and replay any counterexample as a regression test.",
      href: "/docs/run-and-observe/model-checking",
    },
  ],
  beats: [
    {
      source: sources.deadline,
      focus: ["Simulator.fromSnapshot"],
      title: "Test both sides of a timeout race from #1",
      body: "Click `Advance 1 second`, then `Resolve lookup` to see the late result rejected as `Stale`. Then click `Fork original at #1` and `Resolve lookup` first so `Found` wins and cancels the timer.",
      chart: SearchChart,
      createRuntime,
    },
  ],
  proseSections: [
    {
      id: "controls",
      heading: "Asserting both the winner and the negative control",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Test both outcomes. After expiry, a late resolution returns `Stale` without leaving `Expired`. After resolution, advancing the clock leaves the canceled timer silent. `Simulator.fromSnapshot` validates the frame, clears the trace, and starts relative timers at their full durations. Calling `sim.crash()` on the running simulator preserves outstanding deadlines.",
        },
      ],
    },
    {
      id: "scope",
      heading: "What each Motive test layer verifies",
      blocks: [
        {
          _tag: "Table",
          headers: ["Layer", "What it tests"],
          rows: [
            [
              "`Simulator`",
              "Branch a run and advance virtual time. A call to `sim.reject` supplies the final outcome directly, skipping the live `Retry` schedule.",
            ],
            [
              "`ModelCheck`",
              "Check bounded paths for dead ends, broken invariants, and loops. `ModelCheck` injects the child outcomes you list. Run the tree on an engine to test recursive descent and depth limits.",
            ],
            [
              "`EngineContract`",
              "41 contract cases (26 common, 6 timer-control, 9 child) executed against fresh Memory, Cluster, and Browser Layers.",
            ],
            [
              "`SemanticComparison`",
              "Checks that simulator, driver, and client observe identical dispositions, selections, and snapshots.",
            ],
            [
              "Seeded DST",
              "`pnpm run dst` fuzzes random command sequences against a reference model and shrinks failures (`MOTIVE_SEED`, `MOTIVE_SEEDS`, `MOTIVE_STEPS`).",
            ],
            [
              "`@radiantops/motive-ui-effect/testing`",
              "`scene` renders a fixed snapshot; `play` drives interactive component tests.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Simulator tests verify kernel rules under virtual time; test crash recovery, RPC transports, and browser SharedWorker ownership with engine integration suites.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Advance 1 second`, then `Resolve lookup`.",
      expected: "`Expired` stays active at `#2` and `Last result` is `Stale`.",
      check: (s) =>
        s.seq === 2 && s.activePaths.includes("Expired") && valueOf(s, "Last result") === "Stale",
    },
    {
      beatId: "beat-1",
      prompt: "Click `Fork original at #1`, then `Resolve lookup`.",
      expected: "`Found` is active on the `fromSnapshot` branch while `Original` stays `Waiting #1`.",
      check: (s) =>
        s.activePaths.includes("Found") &&
        valueOf(s, "Branch") === "fromSnapshot" &&
        valueOf(s, "Original") === "Waiting #1",
    },
  ],
})
