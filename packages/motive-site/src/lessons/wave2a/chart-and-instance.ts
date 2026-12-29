import { doorInstancesExplorable } from "../../demos/DoorInstancesExplorable.js"
import { defineLesson, excerpt } from "../authoring.js"
import { sources } from "./sources.js"

export const chartAndInstance = defineLesson({
  id: "state-modeling/chart-and-instance",
  title: "State Machines & Instances",
  examplePrefix: "chart-and-instance",
  pageLayout: "reference",
  beats: [],
  exercises: [],
  deck: "A compiled state machine holds only rules and schemas, and an addressed handle points at one instance ID without starting it. Running instances own their active states, fields, and commit sequence, and every handle to the same ID for the same state machine on the same engine observes and drives the same run.",
  summary:
    "Separate compiled state machine definitions, addressed client handles, and running instances on `StatechartEngine.layerMemory`, including `InstanceNotStarted`, `Started`, `AlreadyStarted`, `InputMismatch`, independent IDs, and synced handles to the same ID.",
  keywords: ["identity", "client", "registration", "configuration", "Door", "UnlockDoor", "NotStarted"],
  symbols: [
    "Statechart.make",
    "Statechart.id",
    "Statechart.RootInstanceId",
    "chart.toLayer",
    "chart.client",
    "StatechartEngine.layerMemory",
  ],
  diagnostics: ["InstanceNotStarted", "InputMismatch", "InvalidStatechartIdentity"],
  proseSections: [
    {
      id: "chart-definition",
      heading: "Define and register the state machine once",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Statechart.make` compiles an immutable state machine holding the state tree, field schemas, accepted events, and transition rules, with no current state or running work. Building `DoorChart.toLayer()` registers those rules once with an engine and starts zero instances.",
        },
        {
          _tag: "Code",
          filename: "door.ts",
          language: "ts",
          expand: false,
          code: excerpt(sources.door, "import", "export const startDoors"),
        },
      ],
    },
    {
      id: "addressed-handles",
      heading: "An addressed handle does not start an instance",
      blocks: [
        doorInstancesExplorable,
        {
          _tag: "Paragraph",
          text: 'Yielding `DoorChart.client` declares the state machine on the engine and returns a handle factory. Calling `makeDoor(Statechart.id("front-door"))` is synchronous and allocates only an immutable handle bound to `(engine, DoorChart, id)`: no memory cell, storage row, or state exists yet. That lets request handlers, workers, and UI components address an existing instance without risking accidental creation or threading one handle across modules.',
        },
        {
          _tag: "Paragraph",
          text: "Observation never creates an instance: `snapshot`, `read`, `awaitTerminal`, `changes`, and `observe` all fail with typed `InstanceNotStarted` before birth. Because `DoorChart` declares `input`, an awaited `send` returns `NotStarted` without committing, while `front.send.UnlockDoor({}, { discard: true })` fails with `InstanceNotStarted`.",
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Trusted and untrusted IDs",
          text: '`Statechart.id("front-door")` validates a root ID synchronously and throws `InvalidStatechartIdentity` on bad input: IDs must be non-empty, up to 255 UTF-8 bytes (510 bytes after JSON escaping, excluding quotes), with no NUL, leading BOM, lone surrogates, or reserved `"child-"` prefix. For HTTP parameters or user input, decode with the `Statechart.RootInstanceId` schema so invalid strings stay typed failures.\n\nA root ID grants a root handle with `start` and `interrupt`, while a derived `child-...` ID grants only a component handle without root lifecycle methods.',
        },
      ],
    },
    {
      id: "starting-an-instance",
      heading: "Starting front-door: Started, AlreadyStarted, and InputMismatch",
      blocks: [
        {
          _tag: "Paragraph",
          text: '`front.start({ location: "Main lobby" })` is the explicit birth step. The client encodes the input against `DoorInput`. The engine validates it, runs `init` to seed `Door` with `{ location: "Main lobby" }`, follows the compound initial path twice (`Door` → `Closed` → `Locked`), commits snapshot `#1`, and returns `{ outcome: "Started", position }`.',
        },
        {
          _tag: "Paragraph",
          text: 'At snapshot `#1`, `(yield* front.snapshot).configuration` is `["", "Closed", "Closed.Locked"]`, where the empty string `""` stands for the root state `Door`. Calling `front.start` again behaves predictably under retries and races.',
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`Started`",
              detail:
                'First birth for that ID. Commits `#1` and returns `{ outcome: "Started", position: { chart: "Door", instance: "front-door", seq: 1 } }`.',
            },
            {
              lead: "`AlreadyStarted`",
              detail:
                'Repeat call with equal encoded input (compared by canonical JSON digest, ignoring object key order). Returns `{ outcome: "AlreadyStarted", position }` at the instance’s current sequence without resetting states, re-running `init`, or incrementing `seq`.',
            },
            {
              lead: "`InputMismatch`",
              detail:
                'Repeat call on the same ID with different encoded input, such as `{ location: "Loading dock" }`. Fails with typed `InputMismatch` without disclosing either input and without mutating `"front-door"`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "On a state machine without declared `input`, reads still fail with `InstanceNotStarted`, while an awaited `send` can implicitly start at `#1` and handle the event at `#2`; calling `start()` explicitly keeps both cases uniform.",
        },
      ],
    },
    {
      id: "independent-and-aliased-handles",
      heading: "Independent doors and multiple handles to the same ID",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Two handles created from the same `makeDoor` factory behave differently depending on whether they name different IDs or the same ID.",
        },
        {
          _tag: "Code",
          filename: "door-clients.ts",
          language: "ts",
          expand: true,
          code: `import { Statechart } from "@radiantops/motive"
import { Effect } from "effect"
import { DoorChart, live } from "./door.js"

export const program = Effect.gen(function* () {
  const makeDoor = yield* DoorChart.client
  const front = makeDoor(Statechart.id("front-door"))
  const secondFront = makeDoor(Statechart.id("front-door"))
  const back = makeDoor(Statechart.id("back-door"))

  // Before start, all three handles report InstanceNotStarted.
  yield* front.start({ location: "Main lobby" })
  // Both front and secondFront now read #1 · Closed.Locked ("Main lobby").
  // back still reports InstanceNotStarted.

  yield* back.start({ location: "Service alley" })
  yield* secondFront.send.UnlockDoor()
  // front and secondFront both read #2 · Closed.Unlocked ("Main lobby").
  // back stays at #1 · Closed.Locked ("Service alley").
  return [yield* front.snapshot, yield* secondFront.snapshot, yield* back.snapshot]
}).pipe(Effect.provide(live))`,
        },
        {
          _tag: "Paragraph",
          text: '`"front-door"` and `"back-door"` share one compiled `DoorChart` and engine registration with zero shared runtime state, while `front` and `secondFront` are separate objects (`front !== secondFront`) with no handle-local cache routing to the same `("Door", "front-door")` engine cell. Sending an unhandled event such as `UnlockDoor` while already `Unlocked` returns `Refused` with `seq` unchanged, and `CloseDoor` targets `Closed`, entering its initial child `Locked`.',
        },
      ],
    },
    {
      id: "outcomes-and-lifetime",
      heading: "Handle outcomes and engine lifetime",
      blocks: [
        {
          _tag: "Table",
          headers: [
            'Call on `front` (`"front-door"`)',
            "Before `start` (unborn)",
            'After `start({ location: "Main lobby" })`',
          ],
          rows: [
            [
              "`front.snapshot`",
              "Fails with `InstanceNotStarted`",
              "Returns the current snapshot with `seq`, `configuration`, and `Door.location`.",
            ],
            [
              "`front.read(selection)`",
              "Fails with `InstanceNotStarted`",
              "Returns an `Option` with the selected value when present.",
            ],
            [
              "`front.changes`",
              "Fails with `InstanceNotStarted`",
              "Streams the current snapshot, then subsequent commits.",
            ],
            [
              '`front.start({ location: "Main lobby" })`',
              "`Started` at `#1`",
              "`AlreadyStarted` at the current position. State unchanged.",
            ],
            [
              '`front.start({ location: "Loading dock" })`',
              "`Started` at `#1`",
              "Fails with `InputMismatch`. Neither input disclosed, state unchanged.",
            ],
            [
              "`front.send.UnlockDoor()` while `Locked`",
              "`NotStarted`",
              "`Handled` with a new position. Increments `seq` and enters `Closed.Unlocked`.",
            ],
            [
              "`front.send.UnlockDoor()` while `Unlocked`",
              "`NotStarted`",
              "`Refused`. Sequence unchanged.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "`Statechart.id` gives an instance its logical identity, while the engine owns its lifetime and durability. With `StatechartEngine.layerMemory`, running instances live inside the Effect `Scope` that built the Layer. Close that scope and build a fresh Layer, and both doors are unborn again.",
        },
        {
          _tag: "Paragraph",
          text: "With a browser SharedWorker backed by IndexedDB or Effect Cluster backed by SQLite or PostgreSQL, the same `DoorChart`, `Statechart.id`, `start`, and `client.send` code can retain each instance’s configuration, sequence, and birth input digest across reloads and process restarts.",
        },
        {
          _tag: "Paragraph",
          text: "Next, see how leaf and compound states compose in [Atomic States](/docs/state-modeling/atomic-states), compare memory, browser, and cluster lifetimes in [Engines](/docs/run-and-observe/engines), or inspect snapshot cursors and timelines in [Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline).",
        },
      ],
    },
  ],
})
