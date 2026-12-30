import type { sources } from "../src/lessons/wave2c/sources.js"

export const edits = ["Resume", "EditWorkspace", "BeginEditing", "RenameDraft", "EditBody", "WriteBody"]
const resume = [...edits, "Pause", "Resume"]
export const inventory = [
  ["I002", "state-modeling/chart-and-instance", "State Machines & Instances", 0, []],
  ["I003", "state-modeling/atomic-states", "Atomic States", 0, []],
  [
    "I004",
    "state-modeling/compound-states",
    "Compound States",
    3,
    [
      ["Connect", "DropNetwork", "inside"],
      ["Connect", "DropNetwork", "HangUp"],
    ],
  ],
  [
    "I005",
    "state-modeling/parallel-states",
    "Parallel States",
    3,
    [
      ["OpenDoor", "Pay", "Reset"],
      ["Pay", "Reset"],
    ],
  ],
  ["I006", "data-and-queries/data-and-facets", "Data & Facets", 0, []],
  ["I007", "data-and-queries/queries", "Queries", 0, []],
  ["I008", "data-and-queries/query-gen", "Query.gen", 0, []],
  ["I010", "data-and-queries/query-fn", "Query.fn", 0, []],
  ["I011", "data-and-queries/composing-queries", "Composing Queries", 0, []],
  ["I012", "completion-and-history/done", "Done", 3, [["Finish"], ["Finish"], ["Finish", "keep"]]],
  ["I013", "completion-and-history/error", "Error", 3, [["FailJob"], ["FailJob"], ["FailJob", "escalate"]]],
  ["I014", "completion-and-history/shallow-history", "Shallow History", 2, [resume, ["Resume"], resume]],
  ["I015", "completion-and-history/deep-history", "Deep History", 2, [resume, resume, [...resume, "fork"]]],
] as const

export const proofs: Record<string, readonly string[]> = {
  "targetless-on": ["StartStream", "Heartbeat", "Heartbeat"],
  always: ["Begin"],
  reenter: ["SaveDraft", "SelectProfile"],
  raise: ["Submit"],
  "timer-inputs": ["short", "ChangeDelay"],
  "restart-and-cancel": ["BeginWaiting", "CancelDeadline", "1600", "retired", "RestartDeadline"],
}

export const syllabus = [
  ["child-charts/child-inputs-and-lifecycle", "inputs", 2],
  ["child-charts/child-done", "done", 2],
  ["child-charts/child-error", "error", 2],
  ["child-charts/child-mail-and-send", "mail", 0],
  ["child-charts/child-emissions", "emissions", 0],
  ["child-charts/ports", "ports", 0],
  ["supervision/activity-defect", "activity", 2],
  ["supervision/causes-and-defect-channels", "causes", 0],
  ["multiplicity/keys-and-incarnation-identity", "identity", 3],
  ["multiplicity/membership-epochs", "epochs", 2],
  ["multiplicity/member-outcomes-and-aggregate-barriers", "regions", 3],
  ["multiplicity/dynamic-family-views", "views", 2],
] as const
export const standalonePrograms = [
  "causes01",
  "causes02",
  "emissions01",
  "emissions02",
  "mail01",
  "mail02",
  "mail03",
  "ports03",
] as const
type ExerciseKey = Exclude<keyof typeof sources, (typeof standalonePrograms)[number]>
export const paths: Record<ExerciseKey, string> = {
  inputs01: "begin edit",
  inputs02: "begin cancel begin late",
  done01: "render deliver",
  done02: "render deliver",
  error01: "translate deliver",
  error02: "escalate deliver",
  activity01: "die refresh restart",
  activity02: "throw die",
  identity01: "finish",
  identity02: "edit restart cancel",
  identity03: "edit remove add late",
  epochs01: "index index",
  epochs02: "index index index index index",
  regions01: "finish-eu-west",
  regions02: "finish-us-east reject-eu-west",
  regions03: "finish-us-east reject-eu-west die-ap-south",
  views01: "finish-guide",
  views02: "finish-guide replace pause resume",
}

export const resourceSyllabus = [
  ["resource-boundaries/overview", "overview", 0],
  ["resource-boundaries/confidential-and-external-data", "private", 3],
  ["resource-boundaries/durable-keys-and-resource-input", "input", 0],
  ["resource-boundaries/scoped-acquisition-and-release", "draft", 0],
  ["resource-boundaries/durable-publication-with-resource-output", "output", 3],
  ["resource-boundaries/providers-and-requirement-closure", "provider", 0],
  ["resource-boundaries/delegating-resource-authority-with-attenuation", "scope", 0],
  ["capacity-and-settlement/contention-and-weighted-capacity", "capacity", 0],
  ["capacity-and-settlement/resource-settlement-and-retention", "voucher", 0],
  ["capacity-and-settlement/expiration-and-acknowledgement", "expiry", 4],
  ["recursive-systems/statechart-contract", "contract", 0],
  ["recursive-systems/depth-and-recursion-queries", "depth", 0],
  ["recursive-systems/child-lifecycle-and-restart", "restart", 3],
  ["components/component-definitions-and-placements", "playback", 3],
  ["components/repeated-placements-and-occurrence-identity", "indicator", 3],
  ["components/parameterization-safety-and-identity", "identity", 0],
] as const
export const wave2dPaths = {
  private01: "field",
  private02: "mount",
  private03: "count",
  output01: "error confirm0",
  output02: "success commit confirm0",
  output03: "success commit lose confirm0 confirm1",
  expiry01: "publish",
  expiry02: "publish close expire",
  expiry03: "publish ack publish stale",
  expiry04: "publish expire publish deliver",
  restart01: "start",
  restart02: "damage recover",
  restart03: "retry",
  playback01: "toggle",
  playback02: "toggle",
  playback03: "toggle reset",
  indicator01: "ping tick",
  indicator02: "left global",
  indicator03: "fireLeft left old",
} as const

export const wave2ePaths: Readonly<Record<string, readonly string[]>> = {
  "selections-and-perspectives-01": ["Assign"],
  "selections-and-perspectives-02": ["Assign"],
  "selections-and-perspectives-03": ["Resolve", "Wait", "Retry"],
  "virtual-time-01": ["Four", "Fork"],
  "virtual-time-02": ["Four", "Until"],
  "virtual-time-03": ["Restart", "Late", "Fire"],
  "activity-and-child-outcomes-01": ["Inspect"],
  "activity-and-child-outcomes-02": ["Replace", "Late", "Reject"],
  "activity-and-child-outcomes-03": ["Error"],
}

export const wave2fPaths: Record<string, readonly (readonly string[])[]> = {
  "core-concepts": [],
  introduction: [],
  "honest-comparison": [],
  macrostep: [["Drain"], ["Drain"]],
  "macrosteps-and-atomic-publication": [["Rush"], ["ConfirmOrder"]],
  "events-selection-and-refusal": [],
  "state-topology-and-history": [
    ["Edit", "Write", "Pause", "Deep"],
    ["Forward", "Pause", "Shallow"],
  ],
  "completion-and-terminal-lifecycle": [
    ["Reject", "Approve"],
    ["legal", "editorial"],
    ["deliver", "retry", "deliver"],
  ],
  "determinism-canonical-ir-and-identity": [],
  "testing-simulation-and-conformance": [],
  laws: [],
  "scxml-conformance": [],
  recipes: [],
  reference: [],
  "views-and-rpc": [],
  "effect-ui": [],
  lint: [],
  "build-a-machine": [],
  "nested-routing": [],
}
