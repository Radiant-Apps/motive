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
    broken: 'Gate.as<Duplicate>()("Security")',
    fixed: 'Gate.as<Platform>()("Platform")',
    reason: "Both gates use the tag Security under Rollout. Give Platform its own tag.",
  },
  mount: {
    label: "Reuse placed state",
    broken: "[Security, Platform, Security.Pending]",
    fixed: "[Security, Platform]",
    reason: "Security already owns Pending. Remove the second mount at the root.",
  },
  event: {
    label: "Split schema",
    broken: 'on(Namespace.make("Platform", [Schema.TaggedStruct("Approve", {})]).Approve)',
    fixed: "on(Platform.events.Approve)",
    reason: "Two schemas claim Platform/Approve. Use the event from the placement.",
  },
  activity: {
    label: "Split activity",
    broken: 'gate(Activity.make("RecordSignoff", { success: Schema.Void }))',
    fixed: "gate(RecordSignoff)",
    reason: "Two activities share the tag RecordSignoff. Pass the same definition to both gates.",
  },
  shadow: {
    label: "Shadow rule",
    broken: "on(Platform.events.Approve, Platform.Pending)",
    fixed: "on(Reset, Platform.Pending)",
    reason: "The host intercepts Platform/Approve before the gate can approve. Reset needs its own event.",
  },
}
export type Fault = keyof typeof faults

function buildRollout(fault?: Fault) {
  const first = gate(RecordSignoff)
  const Gate = gate(
    fault === "activity" ? Activity.make("RecordSignoff", { success: Schema.Void }) : RecordSignoff,
  )
  const host = Rules.of<typeof Rollout>()
  class Rollout extends State.Parallel<Rollout>()("Rollout") {
    static states = States.make(() => [Security, Platform])
    static rules = host(this, ({ on }) => [
      on(
        fault === "event"
          ? Namespace.make("Platform", [Schema.TaggedStruct("Approve", {})]).Approve
          : Platform.events.Approve,
      ),
    ])
  }
  class Security extends first.as<Security>()("Security") {}
  class Platform extends Gate.as<Platform>()("Platform") {
    static rules = host(this, ({ on }) => [
      on(fault === "shadow" ? Platform.events.Approve : Reset, Platform.Pending),
    ])
  }
  if (fault === "sibling") {
    class Duplicate extends Gate.as<Duplicate>()("Security") {}
    // @ts-expect-error SiblingTagsMustBeDistinct. Exercise the runtime check too.
    Object.assign(Rollout, { states: States.make(() => [Security, Duplicate]) })
  }
  if (fault === "mount") {
    Object.assign(Rollout, { states: States.make(() => [Security, Platform, Security.Pending]) })
  }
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
