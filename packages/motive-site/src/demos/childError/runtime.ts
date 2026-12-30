import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Cause, Exit, Option, Schema } from "effect"
import { Run } from "../../lessons/wave2c/lab.js"

const MissingAsset = Schema.TaggedStruct("MissingAsset", { file: Schema.NonEmptyString })
const AssetAuditFailed = Schema.TaggedStruct("AssetAuditFailed", {
  files: Schema.Array(Schema.NonEmptyString),
})
const Artwork = Schema.Literal("missing-artwork")
const Failure = Schema.Union([MissingAsset, AssetAuditFailed, Artwork])
const RenderEdition = Activity.make("RenderEdition", { success: Schema.Never, error: MissingAsset })
const CancelPublication = Schema.TaggedStruct("CancelPublication", {})

export const incoming = Cause.fromReasons(
  ["cover.svg", "map.png"].map((file) => Cause.makeFailReason(MissingAsset.make({ file }))),
)
const mixed = Cause.fromReasons([incoming.reasons[0]!, Cause.makeDieReason("Corrupt font table")])

function copy() {
  const rules = Rules.of<typeof RenderJob>()
  class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
    static states = States.make(() => [Rendering, RenderFailed])
  }
  class Rendering extends State.Atomic<Rendering>()("Rendering") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(RenderEdition),
      on(RenderEdition.Error, RenderFailed, ({ event }) => event.error),
    ])
  }
  class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", MissingAsset) {}
  return Statechart.make(RenderJob)
}

function translate() {
  const rules = Rules.of<typeof RenderJob>()
  class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
    static states = States.make(() => [Rendering, RenderFailed])
  }
  class Rendering extends State.Atomic<Rendering>()("Rendering") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(RenderEdition),
      on(RenderEdition.Error, RenderFailed, ({ event }) =>
        AssetAuditFailed.make({
          files: event.cause.reasons.filter(Cause.isFailReason).map((reason) => reason.error.file),
        }),
      ),
    ])
  }
  class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", AssetAuditFailed) {}
  return Statechart.make(RenderJob)
}

function forward() {
  const rules = Rules.of<typeof RenderJob>()
  class RenderJob extends State.Atomic<RenderJob>()("RenderJob") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(RenderEdition),
      on(RenderEdition.Error).escalate(),
      on(RenderEdition.Defect).escalate(),
    ])
  }
  return Statechart.make(RenderJob)
}

function nested() {
  const rules = Rules.of<typeof RenderJob>()
  class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
    static states = States.make(() => [AssetPass])
    static rules = rules(this, ({ on }) => [on(State.error(AssetPass)).escalate()])
  }
  class AssetPass extends State.Compound<AssetPass>()("AssetPass") {
    static states = States.make(() => [Rendering, RenderFailed])
  }
  class Rendering extends State.Atomic<Rendering>()("Rendering") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(RenderEdition),
      on(RenderEdition.Error, RenderFailed, () => "missing-artwork" as const),
    ])
  }
  class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", Artwork) {}
  return Statechart.make(RenderJob)
}

const children = { copy: copy(), translate: translate(), forward: forward(), nested: nested() }
type Path = keyof typeof children

function publication(path: Path, targetless: boolean) {
  const Renderer = children[path].as("Renderer")
  const rules = Rules.of<typeof Publication>()
  class Publication extends State.Compound<Publication>()("Publication") {
    static states = States.make(() => [Preparing, NeedsRevision, EscalatedToOps, Aborted])
  }
  class Preparing extends State.Atomic<Preparing>()("Preparing") {
    static rules = rules(this, ({ spawn, on }) => [
      spawn<typeof Renderer.spec, "Renderer">(Renderer),
      targetless
        ? on(Renderer.Error)
        : on(Renderer.Error, NeedsRevision, ({ event }) => ({
            error: event.error,
            cause: event.cause,
          })),
      on(Renderer.Defect, EscalatedToOps, ({ event }) => ({
        incident: event.incident,
        defect: event.defect,
      })),
      on(CancelPublication, Aborted),
    ])
  }
  class NeedsRevision extends State.Atomic<NeedsRevision>()("NeedsRevision", {
    error: Failure,
    cause: Schema.Cause(Failure, Schema.Defect()),
  }) {}
  class EscalatedToOps extends State.Atomic<EscalatedToOps>()("EscalatedToOps", {
    incident: Schema.Struct({
      origin: Schema.String,
      cause: Schema.Cause(Schema.Defect(), Schema.Defect()),
    }),
    defect: Schema.Defect(),
  }) {}
  class Aborted extends State.Atomic<Aborted>()("Aborted") {}
  return {
    chart: Statechart.make(Publication, { accepts: [CancelPublication] }),
    Renderer,
    NeedsRevision,
    EscalatedToOps,
  }
}

type Ending = "fail" | "mixed" | "interrupt" | "cancel"
type Phase = "ready" | "held" | "delivered"

// Replaying from birth lets a reader change either rule while keeping the
// same point of comparison. Only delivery advances the parent's timeline.
function simulate(path: Path, targetless: boolean, phase: Phase, ending: Ending = "fail") {
  const { chart, Renderer, NeedsRevision, EscalatedToOps } = publication(path, targetless)
  const parent = new Run(chart)
  const child = new Run(children[path], parent)
  if (ending === "cancel") {
    parent.accept(parent.sim.send(CancelPublication.make({})))
    if (parent.plan.some((intent) => intent._tag === "Stop")) child.step({ _tag: "Cancel" })
  } else if (ending === "interrupt") {
    // Interrupted frames have no stored Cause. Inject the unexpected
    // interrupt as a child outcome, not an Activity interruption.
    child.accept(child.sim.interrupt())
    parent.accept(parent.sim.rejectChild(Renderer, Cause.interrupt()))
  } else if (phase !== "ready") {
    child.accept(child.sim.reject(RenderEdition, ending === "mixed" ? mixed : incoming))
    if (phase === "delivered") parent.deliver(child, "ChildOutcome")
  }
  const slot = parent.frame.children[0]
  const saved = Option.getOrUndefined(parent.frame.at(NeedsRevision))
  const settled = slot?.exit && Exit.isFailure(slot.exit) ? slot.exit.cause : undefined
  const cause = saved?.cause ?? settled
  const error = saved?.error ?? settled?.reasons.find(Cause.isFailReason)?.error
  const ops = Option.getOrUndefined(parent.frame.at(EscalatedToOps))
  return {
    path,
    child: child.frame,
    childState: child.state,
    parent: parent.frame,
    state: parent.state,
    slot: slot?.status ?? "Retired",
    error,
    cause,
    ops,
  }
}

export function compare(phase: Phase, targetless: boolean, nestedSource: boolean) {
  const paths: Path[] = nestedSource ? ["nested"] : ["copy", "translate", "forward"]
  return paths.map((path) => simulate(path, targetless, phase))
}

export function gate(ending?: Ending) {
  return simulate("forward", false, ending ? "delivered" : "ready", ending)
}
