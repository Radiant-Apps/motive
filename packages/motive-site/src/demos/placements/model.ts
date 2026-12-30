import { Violation } from "@radiantops/motive"
import { Identity, type Intent } from "@radiantops/motive/driver"
import * as placed from "../../lessons/wave2d/charts/playback02.js"
import { Run } from "../../lessons/wave2d/lab.js"
import { enact } from "../../lessons/wave2d/recursion.js"
import { assemble, type Mode } from "./host.js"

export class Boundary {
  readonly inline = new Run(placed.chart)
  readonly remote = new Run(placed.remote)
  readonly child = enact(this.remote.snapshot, placed.transport)
  pending: Extract<Intent, { _tag: "Send" }> | undefined

  send() {
    if (this.pending) return
    const packet = { _tag: "Event", event: placed.Toggle.make({}) } as const
    this.inline.step(packet)
    const step = this.remote.step(packet)
    this.pending = step.plan.find((item) => item._tag === "Send")
    if (!this.pending || Identity.child(this.pending.member) !== this.child.snapshot.instanceId)
      throw new Error("Expected mail for the running Transport")
  }

  deliver() {
    if (!this.pending) return
    const { address, event } = this.pending
    this.child.step({ _tag: "Event", address, event })
    this.pending = undefined
  }
}

export class RulesRun {
  readonly run: ReturnType<typeof assemble> | undefined
  readonly failure: Violation | undefined

  constructor(readonly mode: Mode) {
    try {
      this.run = assemble(mode)
    } catch (error) {
      if (!(error instanceof Violation) || error._tag !== "HostArmMustNotShadowDefinitionArm") throw error
      this.failure = error
    }
  }

  send(command: "toggle" | "reset" | "lock") {
    if (!this.run || (command === "lock" && this.mode !== "guarded")) return
    this.run.send(command)
  }

  get reading() {
    if (!this.run) return
    const { snapshot, step, selection, locked, blocked } = this.run.read()
    const row = step?.trace?.[0]
    const winner = row?.winners[0]
    const source = winner && snapshot.program.nodes[winner.source]
    const edge = source && source.dispatch[row!.trigger]?.find((e) => e.position === winner.position)
    // Only the definition's Toggle at the placement root targets Playing.
    // Read the winning edge from the trace even after its source has exited.
    const tier =
      !edge || !source?.path
        ? undefined
        : source.path !== "Player"
          ? "leaf"
          : edge.targets.some((index) => snapshot.program.nodes[index]!.path === "Player.Playing")
            ? "definition"
            : "host"
    return {
      seq: snapshot.seq,
      path: snapshot.configuration.at(-1)!,
      selection,
      locked,
      blocked,
      tier,
      trigger: row?.trigger,
      guarded: !!edge?.guards.length,
    }
  }
}
