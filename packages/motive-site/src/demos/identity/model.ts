import { Migration } from "@radiantops/motive"
import { compile, ruleDigest } from "@radiantops/motive/driver"
import { assembleDeployment } from "./deployment.js"
import { variant } from "./variants.js"
import { rollout } from "./rollout.js"

export const presets = {
  fresh: "Fresh rebuild",
  counter: "Counter in tag",
  reorder: "Reorder rules",
  release: "Escalated v2",
}
export type Preset = keyof typeof presets

const first = { release: "1", build: "gate-1" }
const next = { release: "2", build: "gate-2", readsMessagesFrom: [first] }
function build(preset: Preset) {
  const machine =
    preset === "counter" || preset === "reorder"
      ? variant(preset)
      : assembleDeployment(preset === "release" ? "escalated" : "standard")
  const program = compile(machine)
  const manifest = Migration.versioned(program.manifest, preset === "release" ? next : first)
  return {
    machine,
    manifest,
    canonical: Migration.canonical(manifest),
    digest: ruleDigest(program),
  }
}

export function compare(preset: Preset) {
  const baseline = build("fresh")
  const candidate = build(preset)
  return {
    baseline,
    candidate,
    sameRoot: baseline.machine.root === candidate.machine.root,
    sameManifest: baseline.canonical === candidate.canonical,
    sameDigest: baseline.digest === candidate.digest,
    forward: Migration.readsMessages(candidate.manifest, baseline.manifest.lineage),
    reverse: Migration.readsMessages(baseline.manifest, candidate.manifest.lineage),
  }
}

export const baselineTree = compile(rollout).manifest
