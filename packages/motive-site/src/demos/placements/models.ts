import { Namespace, type Frame, type Simulator } from "@radiantops/motive"
import { eventName } from "@radiantops/motive/driver"
import { Effect, Option, Result } from "effect"
import * as board from "./switchboard-chart.js"
import * as review from "./reset-domain-chart.js"

export type Side = "Left" | "Right"

function lane(
  snapshot: Frame,
  placement: typeof board.Left | typeof board.Right | typeof review.Left | typeof review.Right,
) {
  const { program } = snapshot
  const mount = program.locate(placement.Waiting.timers.Reminder)
  const site = program.mounts[mount]!
  const owner = program.nodes[site.owner]!
  const timerPath = owner.path + ".timers." + site.name
  const root = program.nodes[owner.parent]!
  const path = snapshot.configuration.find((path) => path.startsWith(root.path + "."))!
  return { path, mount, timerPath, timer: snapshot.timers.find((t) => t.mount === mount) }
}

function reading(snapshot: typeof initial.snapshot, side: Side) {
  const placement = board[side]
  return {
    ...lane(snapshot, placement),
    count: Option.getOrThrow(snapshot.at(placement)).count,
  }
}

const initial = Effect.runSync(board.simulation)
const { Left, Right, Ping, Global, Reminder } = board
const { prepare } = Namespace

export class Switchboard {
  sim: Simulator.Simulator<typeof board.chart> = initial
  expression: string | undefined
  outcome = "Step #" + initial.snapshot.seq
  detail = ""
  changed: Side[] = []

  tone: "commit" | "rejected" | "stale" | "neutral" = "commit"

  get addresses() {
    return this.sim.snapshot.program.chart.accepts.map(eventName)
  }

  read(side: Side) {
    return { ...reading(this.sim.snapshot, side), original: reading(initial.snapshot, side).timer! }
  }

  dispatch(command: string) {
    const sim = this.sim
    const originalRef = this.read("Left").original.ref
    switch (command) {
      case "left":
        return this.apply(
          "sim.send(Namespace.prepare(Left.events.Ping, Ping.make({})))",
          sim.send(prepare(Left.events.Ping, Ping.make({}))),
        )
      case "right":
        return this.apply(
          "sim.send(Namespace.prepare(Right.events.Ping, Ping.make({})))",
          sim.send(prepare(Right.events.Ping, Ping.make({}))),
        )
      case "global":
        return this.apply(
          "sim.send(Namespace.prepare(Global.Ping, Ping.make({})))",
          sim.send(prepare(Global.Ping, Ping.make({}))),
        )
      case "bare-ping":
        return this.apply("sim.send(Ping.make({}))", sim.send(Ping.make({})))
      case "bare-timer":
        return this.apply("sim.fireTimer(Reminder)", sim.fireTimer(Reminder))
      case "fire-left":
        return this.apply(
          "sim.fireTimer(Left.Waiting.timers.Reminder)",
          sim.fireTimer(Left.Waiting.timers.Reminder),
        )
      case "fire-right":
        return this.apply(
          "sim.fireTimer(Right.Waiting.timers.Reminder)",
          sim.fireTimer(Right.Waiting.timers.Reminder),
        )
      case "replay":
        return this.apply(
          "sim.fireTimer(Left.Waiting.timers.Reminder, { ref: originalRef })",
          sim.fireTimer(Left.Waiting.timers.Reminder, { ref: originalRef }),
        )
      case "advance":
        return this.apply('sim.advance("5 seconds")', sim.advance("5 seconds"))
      case "reset":
        Object.assign(this, new Switchboard())
    }
  }

  private apply(expression: string, result: ReturnType<typeof initial.send>) {
    this.expression = expression
    this.changed = []
    this.detail = ""
    if (Result.isFailure(result)) {
      this.tone = "rejected"
      this.outcome = result.failure._tag
      this.detail = "detail" in result.failure ? result.failure.detail : result.failure.message
      if (this.outcome === "AmbiguousEventAddress") {
        const tag = this.detail
        this.detail = this.addresses.filter((address) => address.split("/").at(-1) === tag).join(", ")
      } else if (this.outcome === "AmbiguousInjection") {
        this.detail = [this.read("Left").timerPath, this.read("Right").timerPath].join(", ")
      }
      return
    }
    const before = this.sim
    this.sim = result.success
    for (const side of ["Left", "Right"] as const) {
      const a = reading(before.snapshot, side)
      const b = this.read(side)
      if (a.count !== b.count || a.timer?.ref !== b.timer?.ref || a.path !== b.path) this.changed.push(side)
    }
    const entries = this.sim.trace.slice(before.trace.length)
    const last = entries.at(-1)!
    this.tone = last.step?.committed ? "commit" : last.outcome === "Stale" ? "stale" : "neutral"
    this.outcome = entries
      .map(({ outcome, reason, step }) =>
        reason ? outcome + " · " + reason : step?.committed ? "Step #" + step.meta.seq : outcome,
      )
      .join(" · ")
  }
}

const approved = Effect.runSync(review.approved)
export class ResetDomain {
  sim: Simulator.Simulator<typeof review.desk> = approved

  read(side: Side) {
    return lane(this.sim.snapshot, review[side])
  }

  get transition() {
    const { nodes } = this.sim.snapshot.program
    const trace = this.sim.trace.at(-1)!.step!.trace!
    const { trigger, winners } = trace[0]!
    const winner = winners[0]!
    const source = nodes[winner.source]!
    const edge = source.dispatch[trigger]!.find(
      (e) => e.position === winner.position && e.branch === winner.branch,
    )!
    const domain = nodes[edge.domain]!
    const target = nodes[edge.targets[0]!]!
    const address = trigger.slice(2)
    const name = address.split("/").at(-1)!
    const paths = (id: number) => nodes[id]!.path
    const exits = trace.flatMap((row) => row.exits.map(paths))
    const entries = trace.flatMap((row) => row.entries.map(paths))
    return {
      address,
      rule:
        "on(local." +
        name +
        ", " +
        (target.kind === "Compound" ? "Review" : target.tag) +
        ")" +
        (edge.reentry ? ".reenter()" : ""),
      source: source.path,
      domain: domain.path || domain.tag,
      exits,
      entries,
      crossed: trace.some((row) => row.exits.some((id) => nodes[id]!.kind === "Parallel")),
    }
  }

  dispatch(command: string) {
    const { Left, Right, Approve, Reset, Reopen, ResetFromRoot } = review
    if (command === "restore") {
      this.sim = approved
      return
    }
    const event =
      command === "reset-leaf"
        ? prepare(Left.events.Reset, Reset.make({}))
        : command === "reopen"
          ? prepare(Left.events.Reopen, Reopen.make({}))
          : command === "reset-root"
            ? prepare(Left.events.ResetFromRoot, ResetFromRoot.make({}))
            : command === "approve" && this.read("Right").timer
              ? prepare(Right.events.Approve, Approve.make({}))
              : undefined
    if (event) this.sim = Result.getOrThrow(this.sim.send(event))
  }
}
