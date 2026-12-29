import { HistoryDefault, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { Assign, Pause, Resume } from "./coreTicket.js"
import { active, assign, pause, resume } from "./ticket.js"

const EnterDispatch = Schema.TaggedStruct("EnterDispatch", {})

function chart(depth: "none" | "shallow" | "deep") {
  const rules = Rules.of<typeof Ticket>()
  function bookmark() {
    const History: State.History<"LastWorking", "Deep" | "Shallow"> =
      depth === "deep" ? State.DeepHistory()("LastWorking") : State.ShallowHistory()("LastWorking")
    return class LastWorking extends History {
      static default = HistoryDefault.make(this, () => Intake)
    }
  }
  const LastWorking = depth === "none" ? undefined : bookmark()
  class Ticket extends State.Compound<Ticket>()("Ticket") {
    static states = States.make(() => [Working, Paused])
  }
  class Working extends State.Compound<Working>()("Working") {
    static states =
      LastWorking === undefined
        ? States.make(() => [Intake, Dispatch])
        : States.make(() => [Intake, Dispatch, LastWorking])
    static rules = rules(this, ({ on }) => [on(Pause, Paused, ({ event }) => ({ reason: event.reason }))])
  }
  class Paused extends State.Atomic<Paused>()("Paused", { reason: Schema.String }) {
    static rules = rules(this, ({ on }) => [
      LastWorking === undefined ? on(Resume, Working) : on(Resume, LastWorking),
    ])
  }
  class Intake extends State.Atomic<Intake>()("Intake") {
    static rules = rules(this, ({ on }) => [on(EnterDispatch, Dispatch)])
  }
  class Dispatch extends State.Compound<Dispatch>()("Dispatch") {
    static states = States.make(() => [Unassigned, Assigned])
  }
  class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
    static rules = rules(this, ({ on }) => [
      on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
    ])
  }
  class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {}
  const ticket = Statechart.make(Ticket, { accepts: [EnterDispatch, Assign, Pause, Resume] })
  const first = Effect.runSync(Simulator.make(ticket))
  const dispatch = Result.getOrThrow(first.send(EnterDispatch.make({})))
  const paused = Result.getOrThrow(Result.getOrThrow(dispatch.send(assign)).send(pause))
  const bookmarks = Object.values(paused.snapshot.history)
  return (restore: boolean) => {
    const run = restore ? Result.getOrThrow(paused.send(resume)) : paused
    const { snapshot } = run
    return {
      depth,
      path: active(snapshot),
      bookmarks: bookmarks.map((bookmark) =>
        Object.keys(bookmark).map((i) => snapshot.program.nodes[Number(i)]!.tag),
      ),
      assignee: Option.getOrUndefined(snapshot.at(Assigned))?.assignee,
      reason: Option.getOrUndefined(snapshot.at(Paused))?.reason,
    }
  }
}
const lanes = [chart("none"), chart("shallow"), chart("deep")]
export const race = (restore: boolean) => lanes.map((lane) => lane(restore))
