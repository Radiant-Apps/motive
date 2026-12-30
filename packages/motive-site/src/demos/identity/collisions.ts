import {
  Activity,
  type Migration,
  Namespace,
  Rules,
  State,
  Statechart,
  States,
  Violation,
} from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"
import { gate, RecordSignoff, Reset } from "./rollout.js"

export const faults = {
  sibling: {
    label: "Duplicate sibling tag",
    accepted: "Security and Platform have distinct sibling tags.",
    broken: 'PlatformGate.as<Platform>()("Security")',
    fixed: 'PlatformGate.as<Platform>()("Platform")',
    reason: "Both gates use the tag Security under Rollout. Give Platform its own tag.",
  },
  mount: {
    label: "Reuse placed state",
    accepted: "Security.Pending appears only under Security.",
    broken: "[Security, Platform, Security.Pending]",
    fixed: "[Security, Platform]",
    reason: "Security already owns Pending. Remove the second mount at the root.",
  },
  event: {
    label: "Split schema",
    accepted: "Platform/Approve uses the same schema in both rules.",
    broken: 'on(Motive.Namespace.make("Platform", [Schema.TaggedStruct("Approve", {})]).Approve)',
    fixed: "on(Platform.events.Approve)",
    reason: "Two schemas claim Platform/Approve. Use the event from the placement.",
  },
  activity: {
    label: "Split activity",
    accepted: "Both gates share one RecordSignoff definition.",
    broken:
      'const SecurityGate = gate(RecordSignoff)\nconst PlatformGate = gate(Activity.make("RecordSignoff", { success: Schema.Void }))',
    fixed: "const SecurityGate = gate(RecordSignoff)\nconst PlatformGate = gate(RecordSignoff)",
    reason: "Two activities share the tag RecordSignoff. Pass the same definition to both gates.",
  },
  shadow: {
    label: "Shadow rule",
    accepted: "The host handles Reset and leaves Approve to the gate.",
    broken: "on(Platform.events.Approve, Platform.Pending), on(Reset, Platform.Pending)",
    fixed: "on(Reset, Platform.Pending)",
    reason: "The host takes Approve first. Keep only Reset on the host.",
  },
}
export type Fault = keyof typeof faults

function buildRollout(fault?: Fault) {
  const SecurityGate = gate(RecordSignoff)
  const PlatformGate = gate(
    fault === "activity" ? Activity.make("RecordSignoff", { success: Schema.Void }) : RecordSignoff,
  )
  const host = Rules.of<typeof Rollout>()
  class Rollout extends State.Parallel<Rollout>()("Rollout") {
    static states = States.make(() =>
      // @ts-expect-error SiblingTagsMustBeDistinct when Platform takes Security's tag.
      fault === "mount" ? [Security, Platform, Security.Pending] : [Security, Platform],
    )
    static rules = host(this, ({ on }) => [
      on(
        fault === "event"
          ? Namespace.make("Platform", [Schema.TaggedStruct("Approve", {})]).Approve
          : Platform.events.Approve,
      ),
    ])
  }
  class Security extends SecurityGate.as<Security>()("Security") {}
  class Platform extends PlatformGate.as<Platform>()(fault === "sibling" ? "Security" : "Platform") {
    static rules = host(this, ({ on }) =>
      fault === "shadow"
        ? [on(Platform.events.Approve, Platform.Pending), on(Reset, Platform.Pending)]
        : [on(Reset, Platform.Pending)],
    )
  }
  // @ts-expect-error StateMountsAtMostOnce when Pending is also a direct child.
  return Statechart.make(Rollout, {
    accepts: [Security.events.Approve, Platform.events.Approve, Reset],
  })
}

export function assemble(
  choice: Fault,
  repaired: boolean,
): { manifest: Migration.Manifest; issue?: never } | { manifest?: never; issue: string; detail: string } {
  try {
    return { manifest: compile(buildRollout(repaired ? undefined : choice)).manifest }
  } catch (error) {
    if (error instanceof Violation) return { issue: String(error._tag), detail: error.detail }
    throw error
  }
}
