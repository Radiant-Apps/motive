# @radiantops/motive-ui

Data for tools that draw or inspect a Motive state machine. It turns a machine and its saved steps into plain values such as states, transitions, timers and changes, and defines the layout contract and the Workbench's own state machine. It renders nothing and runs in browsers and Node.js.

Most applications do not need it directly. Use [`@radiantops/motive-workbench`](https://www.npmjs.com/package/@radiantops/motive-workbench) for ready-made diagrams and inspectors, or [`@radiantops/motive-ui-effect`](https://www.npmjs.com/package/@radiantops/motive-ui-effect) to build an application's interface.

## Read a state machine

```sh
pnpm add @radiantops/motive-ui @radiantops/motive effect
```

```ts
import { Rules, State, Statechart, States } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Schema } from "effect"

const Open = Schema.TaggedStruct("Open", {})
const rules = Rules.of<typeof Door>()

class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Opened])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(Open, Opened)])
}
class Opened extends State.Atomic<Opened>()("Opened") {}

const model = ReadModel.projectStatechart(Statechart.make(Door, { accepts: [Open] }))
for (const state of ReadModel.stateFactsInSemanticOrder(model)) console.log(state.identity.id)
```

This prints `Door`, `Closed` and `Opened`.

## Modules

Each module is also a subpath, such as `@radiantops/motive-ui/ReadModel`.

| Module                                                   | Contents                                                                     |
| -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `ReadModel`                                              | A machine's structure, and what each saved step changed                      |
| `DiagramModel`                                           | The nodes and labels of a diagram, before layout                             |
| `Layout`                                                 | The layout service and its request and result types                          |
| `TransitionLabel`                                        | Short labels for transitions                                                 |
| `WorkbenchChart`                                         | The state machine behind the Workbench: selection, playback and live updates |
| `Command`                                                | The commands the Workbench accepts                                           |
| `WorkbenchFact`, `DiagramIdentity`, `ReadModelTraversal` | Supporting values used by the modules above                                  |

`@radiantops/motive` and `effect` are peer dependencies. Install one version of each for the whole application.
