import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Identity, type Stimulus } from "@radiantops/motive/driver"
import { Exit, Option, Schema } from "effect"
import * as stay from "../../lessons/wave2c/charts/done01.js"
import * as publish from "../../lessons/wave2c/charts/done02.js"
import { Run } from "../../lessons/wave2c/lab.js"

const Renderer = stay.RenderJobChart.as("Renderer")
const rules = Rules.of<typeof Publication>()
class Publication extends State.Compound<Publication>()("Publication", {
  lastResult: Schema.optionalKey(stay.RenderResult),
}) {
  static states = States.make(() => [Preparing])
}
class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done, Preparing)
      .reenter()
      .update(Publication, ({ event }) => ({ lastResult: event.value })),
  ])
}
const reenter = { ...stay, PublicationChart: Statechart.make(Publication) }

const modes = { stay, publish, reenter }
type Mode = keyof typeof modes
export const editions = {
  guide: { artifact: "guide.pdf", pages: 12 },
  notes: { artifact: "release-notes.pdf", pages: 4 },
}
type Packet = Extract<Stimulus, { _tag: "ChildOutcome" }>
type Delivery = { packet: Packet; child: Run; edition: keyof typeof editions }

function commit(run: Run, cause: string) {
  return { name: run.frame.chartName, seq: run.frame.seq, state: run.state, cause }
}

export class Handoff {
  readonly parent: Run
  child: Run
  pending?: Delivery
  delivered?: Delivery
  replay?: string
  edition: keyof typeof editions = "guide"
  readonly ledger: ReturnType<typeof commit>[]
  constructor(readonly mode: Mode = "stay") {
    this.parent = new Run(modes[mode].PublicationChart)
    this.child = new Run(modes[mode].RenderJobChart, this.parent)
    this.ledger = [commit(this.parent, "Start"), commit(this.child, "Spawn")]
  }
  get slot() {
    return this.parent.frame.children.at(0)
  }
  get canRender() {
    return this.slot?.status === "Running" && this.child.frame._tag === "Running"
  }
  get saved() {
    const exit = this.slot?.exit
    if (exit && Exit.isSuccess(exit)) return Schema.decodeUnknownSync(stay.RenderResult)(exit.value)
    if (this.mode === "reenter") return Option.getOrThrow(this.parent.frame.at(Publication)).lastResult
    if (this.mode === "publish") {
      const state = Option.getOrUndefined(this.parent.frame.at(publish.Published))
      if (state) return { artifact: state.artifact, pages: state.pages }
    }
    return undefined
  }
  finish() {
    const slot = this.slot
    if (!slot || !this.canRender) return
    const m = modes[this.mode]
    this.child.accept(this.child.sim.resolve(m.RenderEdition, editions[this.edition]))
    const value = Schema.decodeUnknownSync(m.RenderResult)(this.child.frame.value)
    const encoded = Schema.encodeSync(m.RenderJobChart.output)(value)
    const { site, subscriptions } = this.parent.frame.program.mounts[slot.mount]!
    if (site.kind !== "Child" || site.spec.output !== m.RenderJobChart.output)
      throw new Error("Expected a child mount")
    const decoded = Schema.decodeUnknownSync(m.RenderJobChart.output)(encoded)
    const through = this.child.plan.filter(
      (item) => item._tag === "Emit" && subscriptions.includes(item.address),
    ).length
    this.pending = {
      packet: { ...slot, _tag: "ChildOutcome", through, exit: Exit.succeed(decoded) },
      child: this.child,
      edition: this.edition,
    }
    this.ledger.push(commit(this.child, "RenderEdition.Done"))
    delete this.replay
  }
  deliver() {
    if (!this.pending) return
    const outcome = this.parent.step(this.pending.packet, "Renderer.Done")
    if (outcome !== "Handled") throw new Error("Unexpected child delivery: " + outcome)
    this.delivered = this.pending
    delete this.pending
    delete this.replay
    this.ledger.push(commit(this.parent, "Renderer.Done"))
    if (this.slot && Identity.child(this.slot) !== this.child.frame.instanceId) {
      this.child = new Run(modes[this.mode].RenderJobChart, this.parent)
      this.ledger.push(commit(this.child, "Spawn"))
    }
    this.ledger.splice(0, Math.max(0, this.ledger.length - 4))
  }
  act(action: string): Handoff {
    if (action === "reset") return new Handoff(this.mode)
    if (action === "stay" || action === "publish" || action === "reenter") {
      if (this.mode === action) return this
      // Compare the same edition at the same point in its handoff.
      const other = new Handoff(action)
      const last = this.pending ?? this.delivered
      other.edition = last?.edition ?? this.edition
      if (last) other.finish()
      if (last && !this.pending) other.deliver()
      return other
    }
    if (action === "render") this.finish()
    if (action === "deliver") this.deliver()
    if (action === "replay" && this.delivered) this.replay = this.parent.step(this.delivered.packet)
    if ((action === "guide" || action === "notes") && this.canRender) this.edition = action
    return this
  }
}
