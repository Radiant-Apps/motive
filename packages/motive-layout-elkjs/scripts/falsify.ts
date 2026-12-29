import { falsify, workspace } from "../../../scripts/falsify.ts"

const cases = {
  "missing-reentry-loop": {
    file: "internal/translate.ts",
    needle: 'addEdge(containers.get(owner)?.parentId, "reentry", first, first.sourcePortId, reentry, true)',
    replacement: "",
    suite: "ElkIntegration",
    test: "routes nested and root reentry through one outside loop and a connected continuation",
    assertion: "route.sections.map((section) => section.terminal)",
    expected: /expected \[ true \] to deeply equal \[ false, true \]/,
  },
  "right-on-tie": {
    file: "internal/selection.ts",
    needle: 'left.result.candidate === "down"',
    replacement: 'left.result.candidate === "right"',
    suite: "Selection",
    test: "direction tournament > favors down on a tie regardless of input order or sub-tolerance fit noise",
    assertion: "chooseCandidate(base, pair).decision",
    expected:
      /direction: 'right', tier: 'downTieBreak'.*deeply equal.*direction: 'down', tier: 'downTieBreak'/,
  },
  "unchecked-request": {
    file: "LayoutElkjs.ts",
    needle: "Schema.decodeUnknownEffect(Layout.LayoutRequest)",
    replacement: "(request: Layout.LayoutRequest) => Effect.succeed(request)",
    suite: "FailureMapping",
    test: "validates class fields recursively and retains the request generation on schema rejection",
    assertion: 'expect(error._tag).toBe("InvalidLayoutInput")',
    expected: /expected 'LayoutFailed' to be 'InvalidLayoutInput'/,
  },
  "admit-after-disposal": {
    file: "LayoutElkjs.ts",
    needle: "disposed = true",
    replacement: "",
    suite: "FailureMapping",
    test: "shares explicit disposal across concurrent callers and refuses later work",
    assertion: 'expect(failure._tag).toBe("LayoutUnavailable")',
    expected: /expected 'LayoutFailed' to be 'LayoutUnavailable'/,
  },
  "admit-escaped-child": {
    file: "internal/selection.ts",
    needle: " || containmentFailures > 0",
    replacement: "",
    suite: "Selection",
    test: "admission boundaries > rejects escaped or missing children and permits contact with the parent boundary",
    assertion: "decision({ nodes: nodes(80, 80)",
    expected: /direction: 'down', tier: 'materialFit'.*deeply equal.*direction: 'right', tier: 'admission'/,
  },
  "admit-colliding-labels": {
    file: "internal/selection.ts",
    needle: " || labelCollisions > 0",
    replacement: "",
    suite: "Selection",
    test: "admission boundaries > counts overlapping labels but allows touching and sub-epsilon overlap",
    assertion: "decision({ labels: labels(10)",
    expected: /direction: 'right', tier: 'materialFit'.*deeply equal.*direction: 'down', tier: 'admission'/,
  },
  "no-worker-deadline": {
    file: "LayoutElkjs.ts",
    needle: /\.pipe\(\s*Effect\.timeoutOrElse\(\{.*?\}\),\s*\)/s,
    replacement: "",
    suite: "FailureMapping",
    test: "times out at exactly 30,000ms by default or at the configured deadline on TestClock",
    assertion: "layout must settle at the deadline",
    expected: /layout must settle at the deadline: expected undefined to be defined/,
  },
}

falsify(workspace("motive-layout-elkjs", { expandAssertions: true }), cases)
