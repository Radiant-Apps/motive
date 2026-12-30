import { Migration, Violation } from "@radiantops/motive"
import { compile, ruleDigest } from "@radiantops/motive/driver"
import { Schema } from "effect"
import { assembleDeployment } from "./deployment.js"
import { buildRollout } from "./rollout.js"
import { bareAddress, branches, siblings } from "./collisions.js"

export const presets = {
  fresh: "Fresh rebuild",
  counter: "Counter in tag",
  reorder: "Reorder rules",
  release: "Escalated v2",
  urgent: "Mode “urgent”",
  self: "List own release",
  provider: "Unknown provider",
}
export type Preset = keyof typeof presets

const first = { release: "1", build: "gate-1" }
const next = { release: "2", build: "gate-2", readsMessagesFrom: [first] }
function build(preset: Preset) {
  const mode = preset === "release" ? "escalated" : preset === "urgent" ? "urgent" : "standard"
  const machine = assembleDeployment(
    mode,
    preset === "counter" || preset === "reorder" ? preset : undefined,
  )
  const program = compile(machine)
  const stamp =
    preset === "release"
      ? next
      : preset === "self"
        ? { ...first, readsMessagesFrom: [first] }
        : preset === "provider"
          ? { ...first, providers: { missing: "1" } }
          : first
  const manifest = Migration.versioned(program.manifest, stamp)
  return {
    machine,
    manifest,
    canonical: Migration.canonical(manifest),
    digest: ruleDigest(program),
  }
}

export function compare(preset: Preset) {
  const baseline = build("fresh")
  try {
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
  } catch (error) {
    if (Schema.isSchemaError(error) || error instanceof Violation)
      return { baseline, issue: String(error._tag), detail: error.message }
    throw error
  }
}

export const cases = {
  reuse: "Reuse one gate",
  fresh: "Call factory twice",
  sibling: "Duplicate sibling tag",
  mount: "Reuse placed class",
  event: "Split Approve schema",
  activity: "Split RecordSignoff",
  shadow: "Shadow Approve",
}
export type Case = keyof typeof cases
export const edits = {
  sibling: ['Gate.as<Second>()("Security")', 'Gate.as<Platform>()("Platform")'],
  mount: ["States.make(() => [Security])", "States.make(() => [Platform])"],
  event: ['gate(Schema.TaggedStruct("Approve", {}))', "gate(Approve)"],
  activity: ['gate(Activity.make("RecordSignoff", { success: Schema.Void }))', "gate(RecordSignoff)"],
  shadow: ["on(Platform.events.Approve, Platform.Pending)", "on(Reset, Platform.Pending)"],
}

export function assemble(choice: Case, repaired: boolean) {
  try {
    const chart =
      choice === "sibling"
        ? siblings(!repaired)
        : choice === "mount"
          ? branches(!repaired)
          : choice === "event"
            ? bareAddress(!repaired)
            : buildRollout(repaired && choice !== "reuse" ? "fresh" : choice)
    return { manifest: compile(chart).manifest }
  } catch (error) {
    if (error instanceof Violation) return { issue: String(error._tag), detail: error.detail }
    throw error
  }
}
