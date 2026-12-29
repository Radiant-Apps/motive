import { falsify, workspace } from "../../../scripts/falsify.ts"

const cases = {
  "public-events": {
    file: "ReadModel.ts",
    suite: "ReadModel",
    needle: " || !exposed.has(tag)",
    replacement: "",
    test: "Historical joins > lists only public event selectors without private, defect or member channels",
    expected: "AssertionError: event selectors exposed a private channel",
  },
  "missing-winner": {
    file: "ReadModel.ts",
    suite: "ReadModel",
    needle: "if (!edge || !outcome || contradictsTag(edge, branch, step.event)) return false",
    replacement: "if (!outcome) continue",
    test: "Historical joins > names no transition for a missing winner wherever a step is joined",
    expected: "AssertionError: missing winner matched the chart",
  },
  "diagram-identity": {
    file: "DiagramModel.ts",
    suite: "DiagramModel",
    needle: "selected.identity.chartName !== index.chartName",
    replacement: "!selected.identity.chartName || !index.chartName",
    test: "DiagramModel > fails on duplicate authority and a selected step for another chart",
    expected: "AssertionError: selected step crossed chart identities",
  },
  "empty-membership": {
    file: "ReadModel.ts",
    suite: "ReadModel",
    needle: "  return families\n",
    replacement: "  return families.filter(({ keys }) => keys.length > 0)\n",
    test: "Witness diary > shows the original command, action phases, data changes and mounted empty family",
    expected: "AssertionError: empty timer family disappeared",
  },
  "pending-cursor": {
    file: "WorkbenchChart.ts",
    suite: "WorkbenchChart",
    needle: "request(target.pendingSeq - 1)",
    replacement: "request(target.selectedSeq - 1)",
    test: "counts a second Previous from the pending row and interrupts the first reader",
    expected: "AssertionError: second Previous ignored the pending row",
  },
  "empty-position": {
    file: "ReadModel.ts",
    suite: "ReadModel",
    needle: "position &&\n    /^(0|[1-9][0-9]*)$/.test(position) &&",
    replacement: "position !== undefined &&",
    test: "Activation and head coherence > accepts zero as a real position but never coerces a missing or non-integer position",
    expected: "AssertionError: invalid timer key resolved",
  },
  "deposed-reconnect": {
    file: "WorkbenchChart.ts",
    suite: "WorkbenchChart",
    needle: 'class OwnerDeposed extends State.Atomic<OwnerDeposed>()("OwnerDeposed") {}',
    replacement:
      'class OwnerDeposed extends State.Atomic<OwnerDeposed>()("OwnerDeposed") { static rules = rules(this, ({ on }) => [on(Fact.ReconnectCompleted, CatchingUp)]) }',
    test: "deposition cancels outstanding work and refuses every navigation command for good",
    expected: "AssertionError: deposed owner accepted navigation",
  },
  "spent-cadence": {
    file: "WorkbenchChart.ts",
    suite: "WorkbenchChart",
    needle: "on(CatchUp.Done, PlaybackWaiting).reenter()",
    replacement: "on(CatchUp.Done)",
    test: "rearms a spent offline cadence but never restarts playback paused during disconnect",
    expected: "AssertionError: spent offline cadence did not rearm",
  },
}

falsify(workspace("motive-ui"), cases)
