import { Query, Simulator, type Frame } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { Cause, Effect, Predicate, Result, Schema } from "effect"
import { DepthExceeded, WorkItem } from "./plannerExecutor.js"
import { taskMachines, type Strategy, type TaskMachine } from "./taskMachines.js"

export function childOptions(parent: Frame): {
  name: string
  input: typeof WorkItem.Type
  ancestors: Frame["ancestry"]
  depth: number
} {
  const child = parent.children[0]
  if (!child || child.refusal || child.status !== "Running") throw new Error("No pending child")
  return {
    name: Identity.child(child),
    input: Schema.decodeUnknownSync(WorkItem)(child.input),
    ancestors: parent.ancestry,
    depth: child.depth!,
  }
}

function born(machine: TaskMachine, options: Simulator.MakeOptions<TaskMachine>) {
  return Effect.runSync(Simulator.make(machine, options))
}

// A handled defect retires the mount in the same step. Executor retains the
// evidence in its state. An unhandled one travels in the terminal Cause.
export function refusalOf(frame: Frame) {
  const owner = frame.states[0]
  const defect = frame.cause
    ? Cause.squash(frame.cause)
    : Predicate.hasProperty(owner, "refusal")
      ? owner.refusal
      : undefined
  return Schema.is(DepthExceeded)(defect) ? defect : undefined
}

export class TaskStack {
  readonly machines
  readonly runs: Simulator.Simulator<TaskMachine>[]
  step = 0

  constructor(
    readonly subtasks: number,
    readonly strategy: Strategy,
  ) {
    this.machines = taskMachines(strategy)
    this.runs = [
      born(this.machines.Planner, {
        name: "release-1",
        input: { task: "release", subtasksRemaining: subtasks },
      }),
    ]
  }
  get root() {
    return this.runs[0]!.snapshot
  }
  get frames() {
    return this.runs.map(({ snapshot }) => {
      const read = Query.snapshotArgs(snapshot.program.chart, snapshot)
      return {
        snapshot,
        task: Schema.decodeUnknownSync(WorkItem)(snapshot.states[0]).task,
        depth: Query.evaluateSnapshot(this.machines.Planner.depth, read),
        ancestryDepth: Query.evaluateSnapshot(Query.ancestryDepth, read),
      }
    })
  }
  next() {
    const index = this.runs.findLastIndex((run) => run.snapshot._tag === "Running")
    if (index < 0) return
    const parent = this.runs[index]!
    const frame = parent.snapshot
    const member = frame.children[0]!
    const site = frame.program.mounts[member.mount]!.site
    if (site.kind !== "Child") throw new Error("Expected a child mount")
    const child = this.runs[index + 1]?.snapshot
    if (!child) {
      const machine = site.spec.name === "Executor" ? this.machines.Executor : this.machines.Planner
      this.runs.push(born(machine, childOptions(frame)))
    } else {
      this.runs[index] = Result.getOrThrow(
        child._tag === "Escalated"
          ? parent.rejectChild(site, child.cause)
          : parent.resolveChild(site, child.value),
      )
    }
    this.step++
  }
  finish() {
    while (this.root._tag === "Running") this.next()
    return this
  }
}
