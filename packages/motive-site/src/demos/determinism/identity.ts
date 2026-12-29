import {
  Activity,
  Component,
  type Frame,
  Migration,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import {
  compile,
  Delivery,
  Identity,
  Kernel,
  ResourceProtocol,
  ruleDigest,
} from "@radiantops/motive/driver"
import { Schema } from "effect"

export const scenarios = {
  baseline: "Baseline (v1)",
  rules: "Reorder rules",
  rename: "Rename state (no stableId)",
  stable: "Rename state (with stableId)",
  chart: "Rename state machine (Statechart.named)",
  retry: "Retry (attempt 1 → 2)",
}
export type Scenario = keyof typeof scenarios

const Approve = Schema.TaggedStruct("Approve", {})
const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Check = Activity.make("Check", {
  input: Schema.Struct({ file: File.Input }),
  success: Schema.Never,
  error: Schema.String,
})
const Again = Retry.make("Again")
const input = () => ({ file: File.acquire("brief") })
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Running, Failed])
}
class Running extends State.Atomic<Running>()("Running") {}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
const worker = Statechart.make(Worker)

function desk(variant: Scenario) {
  const Review = Component.make(({ namespace }) => {
    const events = namespace(Schema.Union([Approve]))
    const rules = Rules.of<typeof Review>()
    class Review extends State.Compound<Review>()("Review") {
      static states = States.make(() => [Waiting, Approved])
    }
    class Waiting extends State.Atomic<Waiting>()(variant === "rename" ? "Pending" : "Waiting") {
      static rules = rules(this, ({ on, invoke, spawn }) => {
        const accept = on(events.Approve, Approved).when(() => true)
        const stay = on(events.Approve).when(() => true)
        return [
          invoke(Check, input).retry(Again),
          on(Check.Error),
          spawn(worker).retry(Again),
          on(worker.Error),
          ...(variant === "rules" ? [stay, accept] : [accept, stay]),
        ]
      })
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Review
  })
  const rules = Rules.of<typeof Desk>()
  class Desk extends State.Parallel<Desk>()("Desk") {
    static states = States.make(() => [Legal, Editorial, Intake])
    static rules = rules(this, ({ provide }) => [provide(File)])
  }
  class Legal extends Review.as<Legal>()("Legal") {}
  class Editorial extends Review.as<Editorial>()("Editorial") {}
  class Intake extends State.Atomic<Intake>()(variant === "stable" ? "Triage" : "Intake") {
    static stableId = "desk-intake"
    static rules = rules(this, ({ invoke, spawn, on }) => [
      invoke(Check, input).retry(Again),
      on(Check.Error),
      spawn(worker).retry(Again),
      on(worker.Error),
    ])
  }
  const chart = Statechart.make(Desk, { accepts: [Legal.events.Approve, Editorial.events.Approve] })
  return compile(variant === "chart" ? Statechart.named(chart, "PartnerDesk") : chart)
}

// Supply both failures at the same instant. The kernel retires the first
// grant and arms the next attempts, just as it would for a host's journal.
function retry(frame: Frame, owner: number) {
  const { program } = frame
  const mounted = (m: { mount: number }) => program.mounts[m.mount]!.owner === owner
  const activity = frame.activities.find(mounted)!
  const child = frame.children.find(mounted)!
  const journal = {
    policy: Again.name,
    version: "1",
    firstFailure: "offline",
    evaluations: [{ at: 1, error: "offline" }],
    deadline: 1001,
  }
  const waiting = Kernel.step(
    program,
    frame,
    {
      ...activity,
      _tag: "WaitRetry",
      finish: Delivery.finish(activity.delivery!),
      journal,
    },
    { now: 1 },
  ).snapshot
  const both = Kernel.step(
    program,
    waiting,
    {
      ...child,
      _tag: "ChildRetry",
      through: 0,
      journal,
    },
    { now: 1 },
  ).snapshot
  return [activity, child].reduce(
    (before, member) =>
      Kernel.step(program, before, { ...member, _tag: "Retry" }, { now: journal.deadline }).snapshot,
    both,
  )
}

function inspect(program: ReturnType<typeof desk>, pinned: boolean, retrying: boolean) {
  const manifest = Migration.versioned(program.manifest, { release: "1.0", build: "a" })
  const canonical = Migration.canonical(manifest)
  const state = program.nodes.find((node) =>
    pinned ? node.id === "desk-intake" : node.path.startsWith("Legal."),
  )!
  const initial = Kernel.boot(program, undefined, {
    instanceId: Statechart.id("desk-42"),
    beginOnArm: true,
  }).snapshot
  const snapshot = retrying ? retry(initial, state.index) : initial
  const mounted = (m: { mount: number }) => program.mounts[m.mount]!.owner === state.index
  const activity = snapshot.activities.find(mounted)!
  const child = snapshot.children.find(mounted)!
  const claim = activity.claims![0]!
  const mount = program.mounts[activity.mount]!
  const { ref, attempt } = activity
  const values = {
    "State machine name": manifest.name,
    "State path": state.path,
    "State ID": state.id,
    "Mount ID · Check": mount.id,
    "Occurrence ref · Check": ref,
    Attempt: String(attempt),
    "Child ID · Worker": Identity.child(child),
    "Activity idempotencyKey": Identity.digest(ref),
    "With includeAttempt": Identity.digest(JSON.stringify([ref, attempt])),
    "Resource grantId": ResourceProtocol.grantId(ref, attempt, claim.provider, claim.path),
    "Trace ruleDigest": ruleDigest(program),
    "Manifest SHA-256": Identity.digest(canonical),
  }
  // Compare the same event on independent branches. Historical trace
  // positions alone cannot tell a reader which rule would win today.
  const approval = Kernel.step(program, initial, {
    _tag: "Event",
    address: "Legal/Approve",
    event: Approve.make({}),
  })
  const approved = approval.snapshot.configuration.find((path) => path.startsWith("Legal."))!
  // Use the mount's durable owner, since its display path can change
  // independently of the mount and occurrence (the pinned rename).
  const owner = state.id.replace(/^state:/u, "")
  const previews: Record<string, string> = {
    [mount.id]: owner + "/…",
    [ref]: "Ref/v1 · " + (pinned ? manifest.name + "/" : "") + owner,
  }
  return { values, canonical, approved, previews }
}

const baseline = desk("baseline")
export function inspectScenario(id: Scenario) {
  const pinned = id === "stable"
  const original = inspect(baseline, pinned, false)
  const selected = inspect(
    id === "baseline" || id === "retry" ? baseline : desk(id),
    pinned,
    id === "retry",
  )
  const rows = Object.entries(original.values).map(([name, before]) => {
    const after = selected.values[name as keyof typeof selected.values]
    return { name, before, after, same: before === after }
  })
  const a = original.values
  const b = selected.values
  const verdict =
    a["State machine name"] !== b["State machine name"]
      ? "New state machine namespace"
      : original.canonical !== selected.canonical
        ? "CheckpointIncompatible (ManifestMismatch)"
        : a["Trace ruleDigest"] !== b["Trace ruleDigest"]
          ? "Manifest matches, ruleDigest changed"
          : a.Attempt !== b.Attempt
            ? "Same manifest, new attempts"
            : "Compatible manifests"
  return { id, rows, verdict, original, selected }
}
