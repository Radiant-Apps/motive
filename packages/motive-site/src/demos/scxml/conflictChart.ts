import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const Advance = Schema.TaggedStruct("Advance", {})
export const Leave = Schema.TaggedStruct("Leave", {})
export const Escalate = Schema.TaggedStruct("Escalate", {})
export const Pin = Schema.TaggedStruct("Pin", {})
export const Pinned = Schema.TaggedStruct("Pinned", {})

const rules = Rules.of<typeof Desk>()

export class Desk extends State.Compound<Desk>()("Desk", {
  notes: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Pair, Sent, Archived])
}

export class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ on }) => [on(Escalate, Archived)])
}

export class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [Draft, Ready])
  static rules = rules(this, ({ on }) => [on(Leave, Sent)])
}

export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [on(Advance, Ready), on(Pin, Sent)])
}

export class Ready extends State.Atomic<Ready>()("Ready") {}

export class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Cold, Warm])
  static rules = rules(this, ({ on }) => [on(Leave, Archived)])
}

export class Cold extends State.Atomic<Cold>()("Cold") {
  static rules = rules(this, ({ on }) => [
    on(Advance, Warm),
    on(Escalate, Warm),
    on(Pin)
      .update(Desk, ({ target }) => ({ notes: target.notes + 1 }))
      .emit(Pinned),
  ])
}

export class Warm extends State.Atomic<Warm>()("Warm") {}
export class Sent extends State.Atomic<Sent>()("Sent") {}
export class Archived extends State.Atomic<Archived>()("Archived") {}

export const DeskChart = Statechart.make(Desk, {
  accepts: [Advance, Leave, Escalate, Pin],
})

const commands = [Advance, Leave, Escalate, Pin].map((event) => event.make({}))
export const startDesk = () => Effect.runSync(Simulator.make(DeskChart))
type Run = ReturnType<typeof startDesk>

export function sendDesk(run: Run, command: string) {
  if (command === "Reset") return startDesk()
  const event = commands.find(({ _tag }) => _tag === command)
  if (!event) throw new Error("Unknown Desk command " + command)
  return Result.getOrThrow(run.send(event))
}

export function inspectDesk({ snapshot, trace }: Run) {
  const { nodes } = snapshot.program
  const step = trace.at(-1)!.step!
  const row = step.trace![0]!
  const tag = (index: number) => nodes[index]!.tag
  const desk = snapshot.data[0]
  if (!(desk instanceof Desk)) throw new Error("Missing Desk root")

  return {
    seq: snapshot.seq,
    notes: desk.notes,
    active: snapshot.active.map(tag),
    event: row.trigger === "boot" ? "Initial entry" : row.trigger.slice(2),
    // All rules here are unguarded, so an active listener guarantees a step.
    controls: commands.map(({ _tag }) => ({
      id: _tag,
      enabled: snapshot.active.some((i) => nodes[i]!.dispatch["e:" + _tag]?.length),
    })),
    winners: row.winners.map(({ source, position, branch }) => {
      const edge = nodes[source]!.dispatch[row.trigger]!.find(
        (e) => e.position === position && e.branch === branch,
      )!
      return { source: tag(source), domain: edge.domain === -2 ? "targetless (-2)" : tag(edge.domain) }
    }),
    exits: row.exits.map(tag),
    entries: row.entries.map(tag),
    emits: step.plan.flatMap((intent) =>
      intent._tag === "Emit" && intent.origin.phase === "transition"
        ? [`Emit ${intent.address} from ${intent.origin.statePath} (${intent.origin.phase})`]
        : [],
    ),
  }
}
