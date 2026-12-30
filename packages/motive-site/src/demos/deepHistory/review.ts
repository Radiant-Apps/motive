import { Component, HistoryDefault, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

const commands = Schema.TaggedUnion({
  Approve: {},
  Read: {},
  Pause: {},
  ResumeDeep: {},
  ResumeShallow: {},
})
const { Approve, Read, Pause, ResumeDeep, ResumeShallow } = commands.cases
const CopyDesk = Component.make(() => {
  const rules = Rules.of<typeof CopyDesk>()
  class CopyDesk extends State.Compound<CopyDesk>()("CopyDesk") {
    static states = States.make(() => [Waiting, InReview])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on }) => [on(Read, InReview)])
  }
  class InReview extends State.Atomic<InReview>()("InReview") {}
  return CopyDesk
})

const rules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk", {
  completions: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Reviewing, Paused])
  static rules = rules(this, ({ on }) => [
    on(State.done(Legal)).update(Desk, ({ target }) => ({ completions: target.completions + 1 })),
  ])
}
class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Editorial, Deep, Shallow])
  static rules = rules(this, ({ on }) => [on(Pause, Paused)])
}
class Legal extends State.Compound<Legal>()("Legal") {
  static states = States.make(() => [Waiting, Approved])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = rules(this, ({ on }) => [on(Approve, Approved)])
}
class Approved extends State.Done<Approved>()("Approved") {}
class Editorial extends CopyDesk.as<Editorial>()("Editorial") {}
class Deep extends State.DeepHistory()("Deep") {
  static default = HistoryDefault.make(this, () => Waiting)
}
class Shallow extends State.ShallowHistory()("Shallow") {
  static default = HistoryDefault.make(this, () => Waiting)
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(ResumeDeep, Deep), on(ResumeShallow, Shallow)])
}
const chart = Statechart.make(Desk, { accepts: commands })

export const startReview = () => Effect.runSync(Simulator.make(chart))
type Review = ReturnType<typeof startReview>
export function sendReview(run: Review, command: keyof typeof commands.cases) {
  return Result.getOrThrow(run.send(commands.cases[command].make({})))
}
export function inspectReview({ snapshot }: Review) {
  const region = (name: string) =>
    snapshot.configuration
      .find((path) => path.startsWith("Reviewing." + name + "."))
      ?.split(".")
      .at(-1)
  return {
    legal: region("Legal"),
    editorial: region("Editorial"),
    completions: Option.getOrThrow(snapshot.at(Desk)).completions,
    paused: Option.isSome(snapshot.at(Paused)),
    seq: snapshot.seq,
  }
}
