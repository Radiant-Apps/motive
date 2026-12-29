import { Rules, Selection, Simulator, State, Statechart, States, type Frame } from "@radiantops/motive"
import { Effect, Result } from "effect"
import { action } from "../../lessons/runtime.js"
import { Assign, Pause, Resolve, Resume, strict, optional, simulation } from "./coreTicket.js"

const rules = Rules.of<typeof FlatTicket>()
class FlatTicket extends State.Compound<FlatTicket>()("FlatTicket") {
  static states = States.make(() => [
    Unassigned,
    Assigned,
    PausedFromUnassigned,
    PausedFromAssigned,
    Resolved,
  ])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [on(Assign, Assigned), on(Pause, PausedFromUnassigned)])
}
class Assigned extends State.Atomic<Assigned>()("Assigned") {
  static rules = rules(this, ({ on }) => [on(Pause, PausedFromAssigned), on(Resolve, Resolved)])
}
class PausedFromUnassigned extends State.Atomic<PausedFromUnassigned>()("PausedFromUnassigned") {
  static rules = rules(this, ({ on }) => [on(Resume, Unassigned)])
}
class PausedFromAssigned extends State.Atomic<PausedFromAssigned>()("PausedFromAssigned") {
  static rules = rules(this, ({ on }) => [on(Resume, Assigned)])
}
class Resolved extends State.Done<Resolved>()("Resolved") {}
const flat = Statechart.make(FlatTicket, { accepts: [Assign, Pause, Resume, Resolve] })

export const assign = Assign.make({ assignee: "Sam" })
export const pause = Pause.make({ reason: "waiting" })
export const resume = Resume.make({})
const commands = [assign, pause, resume, Resolve.make({ summary: "done" })]
function command(id: string) {
  const event = commands.find((e) => e._tag === id)
  if (!event) throw new Error("Unknown Ticket command " + id)
  return event
}

export function active(frame: Frame) {
  return frame.active.map((i) => frame.program.nodes[i]!.tag)
}
export function controls(frame: Frame) {
  return commands.map(({ _tag }) =>
    action(
      _tag,
      _tag,
      "send",
      frame.active.some((i) => frame.program.nodes[i]!.dispatch["e:" + _tag]?.length),
    ),
  )
}
export const startTicket = () => Effect.runSync(simulation)
export const sendTicket = (run: ReturnType<typeof startTicket>, id: string) =>
  Result.getOrThrow(run.send(command(id)))

// Both machines receive each event. Switching projections never resets the ticket.
export function hierarchy() {
  return { flat: Effect.runSync(Simulator.make(flat)), nested: startTicket() }
}
export function advancePair(pair: ReturnType<typeof hierarchy>, id: string) {
  return { flat: Result.getOrThrow(pair.flat.send(command(id))), nested: sendTicket(pair.nested, id) }
}

export type Read = "strict" | "rejected" | "optional"

// A rejected selection never runs. For valid selections, preserve both the
// outer Option (anchor present) and the inner Option (field present).
export function checkQuery(snapshot: Frame, read: Read) {
  if (read === "optional") return Selection.option(optional, snapshot)
  if (read === "strict") return Selection.option(strict, snapshot)
  return undefined
}
