import { Rules, State, Statechart, States } from "@radiantops/motive"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { Schema } from "effect"

const events = Schema.TaggedUnion({ SwitchOn: {}, SwitchOff: {}, Brighten: {}, Dim: {} })
const { SwitchOn, SwitchOff, Brighten, Dim } = events.cases

function cycle() {
  const rules = Rules.of<typeof Lamp>()

  class Lamp extends State.Compound<Lamp>()("Lamp") {
    static states = States.make(() => [Off, Dimmed])
  }
  class Off extends State.Atomic<Off>()("Off") {
    static rules = rules(this, ({ on }) => [on(SwitchOn, Dimmed)])
  }
  class Dimmed extends State.Atomic<Dimmed>()("Dimmed") {
    static rules = rules(this, ({ on }) => [on(SwitchOff, Off)])
  }

  return ReadModel.projectStatechart(Statechart.make(Lamp, { accepts: [SwitchOn, SwitchOff] }))
}

function threeLevels() {
  const rules = Rules.of<typeof Lamp>()

  class Lamp extends State.Compound<Lamp>()("Lamp") {
    static states = States.make(() => [Off, Dimmed, Bright])
  }
  class Off extends State.Atomic<Off>()("Off") {
    static rules = rules(this, ({ on }) => [on(SwitchOn, Dimmed)])
  }
  class Dimmed extends State.Atomic<Dimmed>()("Dimmed") {
    static rules = rules(this, ({ on }) => [on(SwitchOff, Off), on(Brighten, Bright)])
  }
  class Bright extends State.Atomic<Bright>()("Bright") {
    static rules = rules(this, ({ on }) => [on(SwitchOff, Off), on(Dim, Dimmed)])
  }

  return ReadModel.projectStatechart(Statechart.make(Lamp, { accepts: events }))
}

function nested() {
  const rules = Rules.of<typeof Lamp>()

  class Lamp extends State.Compound<Lamp>()("Lamp") {
    static states = States.make(() => [Off, On])
  }
  class Off extends State.Atomic<Off>()("Off") {
    static rules = rules(this, ({ on }) => [on(SwitchOn, On)])
  }
  class On extends State.Compound<On>()("On") {
    static states = States.make(() => [Dimmed, Bright])
  }
  class Dimmed extends State.Atomic<Dimmed>()("Dimmed") {
    static rules = rules(this, ({ on }) => [on(SwitchOff, Off), on(Brighten, Bright)])
  }
  class Bright extends State.Atomic<Bright>()("Bright") {
    static rules = rules(this, ({ on }) => [on(SwitchOff, Off), on(Dim, Dimmed)])
  }

  return ReadModel.projectStatechart(Statechart.make(Lamp, { accepts: events }))
}

function consolidated() {
  const rules = Rules.of<typeof Lamp>()

  class Lamp extends State.Compound<Lamp>()("Lamp") {
    static states = States.make(() => [Off, On])
  }
  class Off extends State.Atomic<Off>()("Off") {
    static rules = rules(this, ({ on }) => [on(SwitchOn, On)])
  }
  class On extends State.Compound<On>()("On") {
    static states = States.make(() => [Dimmed, Bright])
    static rules = rules(this, ({ on }) => [on(SwitchOff, Off)])
  }
  class Dimmed extends State.Atomic<Dimmed>()("Dimmed") {
    static rules = rules(this, ({ on }) => [on(Brighten, Bright)])
  }
  class Bright extends State.Atomic<Bright>()("Bright") {
    static rules = rules(this, ({ on }) => [on(Dim, Dimmed)])
  }

  return ReadModel.projectStatechart(Statechart.make(Lamp, { accepts: events }))
}

class Lamp extends State.Atomic<Lamp>()("Lamp") {}
class Signal extends State.Atomic<Signal>()("Signal") {}

export const lamps = [
  cycle(),
  threeLevels(),
  nested(),
  consolidated(),
  ReadModel.projectStatechart(Statechart.make(Lamp)),
  ReadModel.projectStatechart(Statechart.make(Signal)),
] as const
