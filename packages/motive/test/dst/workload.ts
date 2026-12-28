import {
  Activity,
  HistoryDefault,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Permit = Resource.make("Permit", { key: Schema.String, resource: Schema.Int })
export const Work = Activity.make("Process", {
  input: Schema.Struct({ grant: Permit.Input.pipe(Resource.wait), stamp: Schema.Int }),
  success: Schema.Int,
  error: Schema.String,
}).each("Work")
export const Fixed = Activity.make("Check", { success: Schema.Int, error: Schema.String }).batch("Fixed")
export const Beat = Timer.relative("Beat")
export const Hide = Schema.TaggedStruct("Hide", {})
export const Deep = Schema.TaggedStruct("Deep", {})
export const Shallow = Schema.TaggedStruct("Shallow", {})
export const Reset = Schema.TaggedStruct("Reset", {})
export const Toggle = Schema.TaggedStruct("Toggle", {})
export const Flip = Schema.TaggedStruct("Flip", {})
export const Arm = Schema.TaggedStruct("Arm", {})
export const Stop = Schema.TaggedStruct("Stop", {})
export const Cancel = Schema.TaggedStruct("Cancel", { key: Schema.String })
export const Restart = Schema.TaggedStruct("Restart", { key: Schema.String })
export const Change = Schema.TaggedStruct("Change", {
  roster: Schema.Array(Schema.String),
  cap: Schema.Int,
  stamp: Schema.Int,
})
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const rules = Rules.of<typeof Machine>()
export class Machine extends State.Compound<Machine>()("Bench", {
  cap: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
  roster: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["a", "b"]))),
  stamp: zero,
  batches: zero,
  successes: zero,
  failures: zero,
  beats: zero,
}) {
  static states = States.make(() => [Board, Away])
  static rules = rules(this, ({ on, provide }) => [
    provide(Permit, { capacity: ({ state }) => state.cap }),
    on(Change).update(Machine, ({ event }) => ({
      cap: event.cap,
      roster: event.roster,
      stamp: event.stamp,
    })),
  ])
}
class Board extends State.Parallel<Board>()("Board") {
  static states = States.make(() => [Left, Right, Last, Top])
  static rules = rules(this, ({ on, invoke, arm }) => [
    on(Hide, Away),
    on(Reset, Board).reenter(),
    arm(Beat),
    on(Arm).restart(Beat),
    on(Stop).cancel(Beat),
    on(Beat.Done)
      .update(Machine, ({ target }) => ({ beats: target.beats + 1 }))
      .restart(Beat),
    invoke(
      Fixed,
      Query.gen(function* () {
        return (yield* Machine).roster
      }),
    ),
    on(Fixed.Done).update(Machine, ({ target }) => ({ batches: target.batches + 1 })),
    invoke(
      Work,
      Query.gen(function* () {
        const { roster, stamp } = yield* Machine
        return new Map(roster.map((k) => [k, { stamp, grant: Permit.acquire(k) }]))
      }),
    ),
    on(Work.MemberDone).update(Machine, ({ target, event }) => ({
      successes: target.successes + event.value,
    })),
    on(Work.MemberError).update(Machine, ({ target }) => ({ failures: target.failures + 1 })),
    on(Cancel).cancel(Work, ({ event }) => event.key),
    on(Restart).restart(Work, ({ event }) => event.key),
  ])
}
class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [Off, On])
}
class Off extends State.Atomic<Off>()("Off") {
  static rules = rules(this, ({ on }) => [on(Toggle, On)])
}
class On extends State.Atomic<On>()("On") {
  static rules = rules(this, ({ on }) => [on(Toggle, Off)])
}
class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Down, Up])
}
class Down extends State.Atomic<Down>()("Down") {
  static rules = rules(this, ({ on }) => [on([Flip, Toggle], Up)])
}
class Up extends State.Atomic<Up>()("Up") {
  static rules = rules(this, ({ on }) => [on([Flip, Toggle], Down)])
}
class Last extends State.DeepHistory()("Last") {
  static default = HistoryDefault.make(this, () => Off)
}
class Top extends State.ShallowHistory()("Top") {
  static default = HistoryDefault.make(this, () => Off)
}
class Away extends State.Atomic<Away>()("Away") {
  static rules = rules(this, ({ on }) => [on(Deep, Last), on(Shallow, Top)])
}
export const workload = Statechart.make(Machine, {
  accepts: [Change, Hide, Deep, Shallow, Reset, Arm, Stop, Toggle, Flip, Cancel, Restart],
})
