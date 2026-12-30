import { Query } from "@radiantops/motive"
import { Exit, Schema } from "effect"
import { Run } from "../../lessons/wave2d/lab.js"
import { enact } from "../../lessons/wave2d/recursion.js"
import * as guarded from "./dependencyAudit.js"
import * as unguarded from "./unguarded.js"

export class AuditTree {
  readonly machine
  readonly chain: Run[]
  constructor(readonly guard = true) {
    this.machine = guard ? guarded : unguarded
    this.chain = [
      new Run(this.machine.DependencyAuditChart, { packageName: "api-gateway" }, { instanceId: "audit-1" }),
    ]
  }
  get frames() {
    return this.chain.map(({ snapshot }) => {
      const read = Query.snapshotArgs(this.machine.DependencyAuditChart, snapshot)
      return {
        snapshot,
        packageName: Schema.decodeUnknownSync(guarded.AuditInput)(snapshot.states[0]).packageName,
        depth: Query.evaluateSnapshot(this.machine.Self.depth, read),
        next: Query.evaluateSnapshot(this.machine.nextDependencies, read),
        report:
          snapshot._tag === "Done"
            ? Schema.decodeUnknownSync(guarded.AuditReport)(snapshot.value)
            : undefined,
      }
    })
  }
  get action() {
    const tip = this.chain.at(-1)!.snapshot
    if (tip.configuration.includes("Queued")) return "start"
    if (tip.children[0]?.status === "Running") return "spawn"
    if (tip._tag === "Done" && this.chain[0]!.snapshot._tag === "Running") return "deliver"
    return undefined
  }
  advance() {
    const tip = this.chain.at(-1)!
    switch (this.action) {
      case "start":
        tip.step({ _tag: "Event", event: guarded.StartAudit.make({}) }, "StartAudit")
        break
      case "spawn":
        this.chain.push(enact(tip.snapshot, this.machine.DependencyAuditChart))
        break
      case "deliver": {
        const index = this.chain.findLastIndex((run) => run.snapshot._tag === "Running")
        const parent = this.chain[index]!
        const child = this.chain[index + 1]!.snapshot
        parent.step(
          {
            ...parent.snapshot.children[0]!,
            _tag: "ChildOutcome",
            through: 0,
            exit: Exit.succeed(child.value),
          },
          "MemberDone",
        )
        break
      }
    }
  }
}
