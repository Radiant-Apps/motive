// Generated from wave2a/charts. Refresh with wave2a.test.ts --update.
export const sources = {
  callFlat: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live, Muted])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Live)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Mute, Muted)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Unmute, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  callInside: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({
  Connect: {},
  HangUp: {},
  Mute: {},
  Unmute: {},
  DropNetwork: {},
})
const { Connect, HangUp, Mute, Unmute, DropNetwork } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected", {
  bitrate: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(48))),
}) {
  static states = States.make(() => [Live, Muted, Reconnecting])
  static rules = rules(this, ({ on }) => [on(HangUp, Idle)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted), on(DropNetwork, Reconnecting)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live), on(DropNetwork, Reconnecting)])
}
export class Reconnecting extends State.Atomic<Reconnecting>()("Reconnecting") {}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  callNested: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {}, Mute: {}, Unmute: {} })
const { Connect, HangUp, Mute, Unmute } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Mute, Muted)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(HangUp, Idle), on(Unmute, Live)])
}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  callOutside: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const CallEvent = Schema.TaggedUnion({
  Connect: {},
  HangUp: {},
  Mute: {},
  Unmute: {},
  DropNetwork: {},
})
const { Connect, HangUp, Mute, Unmute, DropNetwork } = CallEvent.cases
const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected, Reconnecting])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Connect, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected", {
  bitrate: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(48))),
}) {
  static states = States.make(() => [Live, Muted])
  static rules = rules(this, ({ on }) => [on(HangUp, Idle)])
}
export class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted), on(DropNetwork, Reconnecting)])
}
export class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live), on(DropNetwork, Reconnecting)])
}
export class Reconnecting extends State.Atomic<Reconnecting>()("Reconnecting") {}

export const CallChart = Statechart.make(Call, { accepts: CallEvent })`,
  deepEntry: `import { State, Statechart, States } from "@radiantops/motive"

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected], { initial: () => Muted })
}
export class Idle extends State.Atomic<Idle>()("Idle") {}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
}
export class Live extends State.Atomic<Live>()("Live") {}
export class Muted extends State.Atomic<Muted>()("Muted") {}

export const CallChart = Statechart.make(Call)`,
  deployment: `import { Rules, State, Statechart, States, type SnapshotOf } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const DeploymentInput = Schema.Struct({
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
  requestedBy: Schema.NonEmptyString,
  changeTicket: Schema.NonEmptyString,
})

const rolloutFields = {
  channel: Schema.NonEmptyString,
  startedBy: Schema.NonEmptyString,
  minPercent: Schema.Int,
  maxPercent: Schema.Int,
  maxErrorBps: Schema.Finite,
  dashboardUrl: Schema.NonEmptyString,
}
export const DeploymentEvent = Schema.TaggedUnion({
  RecordCheck: {},
  StartRollout: rolloutFields,
  BumpCanary: { minPercent: Schema.Int, maxPercent: Schema.Int },
  MuteAlerts: {},
  Promote: { promotedBy: Schema.NonEmptyString },
  Complete: { finishedBy: Schema.NonEmptyString },
  Rollback: { reason: Schema.NonEmptyString },
  RetryRollout: rolloutFields,
})
const { RecordCheck, StartRollout, BumpCanary, MuteAlerts, Promote, Complete, Rollback, RetryRollout } =
  DeploymentEvent.cases

export const TrafficBand = Schema.Struct({
  minPercent: Schema.Int,
  maxPercent: Schema.Int,
  maxErrorBps: Schema.FiniteFromString,
  retries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}).check(
  Schema.makeFilter(({ minPercent, maxPercent }) =>
    minPercent >= 0 && maxPercent <= 100 && minPercent <= maxPercent
      ? undefined
      : { path: ["maxPercent"], issue: "must stay within 0..100 and be >= minPercent" },
  ),
)
const rules = Rules.of<typeof Deployment>()

export class Deployment extends State.Compound<Deployment>()("Deployment", {
  deploymentId: Schema.NonEmptyString,
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Preflight, Rollout, Live, RolledBack])
}

export class Preflight extends State.Atomic<Preflight>()("Preflight", {
  requestedBy: Schema.NonEmptyString,
  checksPassed: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(RecordCheck).update(Preflight, ({ target }) => ({
      checksPassed: target.checksPassed + 1,
    })),
    on(StartRollout, Rollout, [
      [Rollout, ({ event }) => ({ channel: event.channel, startedBy: event.startedBy })],
      [
        Canary,
        ({ event }) => ({
          minPercent: event.minPercent,
          maxPercent: event.maxPercent,
          maxErrorBps: event.maxErrorBps,
        }),
      ],
      [Telemetry, ({ event }) => ({ dashboardUrl: event.dashboardUrl })],
    ]),
  ])
}

export class Rollout extends State.Parallel<Rollout>()("Rollout", {
  channel: Schema.NonEmptyString,
  startedBy: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Traffic, Telemetry])
  static rules = rules(this, ({ on }) => [
    on(Rollback, RolledBack, ({ event }) => ({ reason: event.reason })),
  ])
}

export class Traffic extends State.Compound<Traffic>()("Traffic") {
  static states = States.make(() => [Canary, Full])
}

export class Canary extends State.Atomic<Canary>()("Canary", TrafficBand) {
  static rules = rules(this, ({ on }) => [
    on(BumpCanary).update(Canary, ({ target, event }) => ({
      minPercent: event.minPercent,
      maxPercent: event.maxPercent,
      retries: target.retries + 1,
    })),
    on(Promote, Full, ({ event }) => ({ promotedBy: event.promotedBy })),
  ])

  get span(): number {
    return this.maxPercent - this.minPercent
  }
}

export class Full extends State.Atomic<Full>()("Full", {
  promotedBy: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Complete, Live, ({ event }) => ({ finishedBy: event.finishedBy })),
  ])
}

export class Telemetry extends State.Atomic<Telemetry>()("Telemetry", {
  dashboardUrl: Schema.NonEmptyString,
  alertsMuted: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [on(MuteAlerts).update(Telemetry, () => ({ alertsMuted: true }))])
}

export class Live extends State.Atomic<Live>()("Live", { finishedBy: Schema.NonEmptyString }) {}

export class RolledBack extends State.Atomic<RolledBack>()("RolledBack", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(RetryRollout, Rollout, [
      [Rollout, ({ event }) => ({ channel: event.channel, startedBy: event.startedBy })],
      [
        Canary,
        ({ event }) => ({
          minPercent: event.minPercent,
          maxPercent: event.maxPercent,
          maxErrorBps: event.maxErrorBps,
        }),
      ],
      [Telemetry, ({ event }) => ({ dashboardUrl: event.dashboardUrl })],
    ]),
  ])
}

export const DeploymentChart = Statechart.make(Deployment, {
  accepts: DeploymentEvent,
  input: DeploymentInput,
  init: ({ input, instanceId }) => [
    new Deployment({
      deploymentId: instanceId,
      service: input.service,
      commitSha: input.commitSha,
    }),
    new Preflight({ requestedBy: input.requestedBy }),
  ],
})

export function read(snapshot: SnapshotOf<typeof DeploymentChart>) {
  const deployment = snapshot.at(Deployment) // Some through every child transition
  const canary = snapshot.at(Canary) // None after Promote or Rollback
  const rollback = snapshot.at(RolledBack) // Some only during RolledBack
  return { deployment, canary, rollback }
}`,
  door: `import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

export const DoorInput = Schema.Struct({
  location: Schema.NonEmptyString,
})

export const DoorEvent = Schema.TaggedUnion({
  UnlockDoor: {},
  LockDoor: {},
  OpenDoor: {},
  CloseDoor: {},
})
const { UnlockDoor, LockDoor, OpenDoor, CloseDoor } = DoorEvent.cases
const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door", {
  location: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Closed, Open])
}
export class Closed extends State.Compound<Closed>()("Closed") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(UnlockDoor, Unlocked)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {
  static rules = rules(this, ({ on }) => [on(LockDoor, Locked), on(OpenDoor, Open)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, Closed)])
}

export const DoorChart = Statechart.make(Door, {
  input: DoorInput,
  accepts: DoorEvent,
  init: ({ input }) => [new Door({ location: input.location })],
})

export const DoorLive = DoorChart.toLayer()
export const live = DoorLive.pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const startDoors = Effect.gen(function* () {
  const makeDoor = yield* DoorChart.client
  const frontDoor = makeDoor(Statechart.id("front-door"))
  yield* frontDoor.start({ location: "Main lobby" })
  const backDoor = makeDoor(Statechart.id("back-door"))
  yield* backDoor.start({ location: "Service alley" })
  const secondHandle = makeDoor(Statechart.id("front-door"))
  return { frontDoor, backDoor, secondHandle }
})

export const program = Effect.gen(function* () {
  const { frontDoor, backDoor, secondHandle } = yield* startDoors
  yield* frontDoor.send.UnlockDoor()
  return {
    front: yield* frontDoor.snapshot,
    sameDoor: yield* secondHandle.snapshot,
    back: yield* backDoor.snapshot,
  }
}).pipe(Effect.provide(live), Effect.scoped)`,
  editorDeep: `import {
  HistoryDefault,
  Rules,
  Simulator,
  type Snapshot,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
export const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Recent)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing, Recent])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Autosave),
    on(Autosave.Done),
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}
export class Recent extends State.DeepHistory()("Recent") {
  static default = HistoryDefault.make(this, () => Browsing)
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })
const timers = { Autosave: 30_000 }
export const start = Simulator.make(EditorChart, { timers })
export const fork = (saved: Snapshot.Of<typeof EditorChart>) =>
  Simulator.fromSnapshot(EditorChart, saved, { timers })`,
  editorOrdinary: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Workspace)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ on }) => [
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })`,
  editorShallow: `import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor") {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Recent)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing, Recent])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ on }) => [
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}
export class Recent extends State.ShallowHistory()("Recent") {
  static default = HistoryDefault.make(this, () => Browsing)
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })`,
  editorTimed: `import {
  HistoryDefault,
  Rules,
  Simulator,
  type Snapshot,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EditorEvent = Schema.TaggedUnion({
  Resume: {},
  EditWorkspace: { label: Schema.String },
  BeginEditing: {},
  RenameDraft: { title: Schema.String },
  EditBody: {},
  WriteBody: { text: Schema.String },
  Pause: {},
})
const { Resume, EditWorkspace, BeginEditing, RenameDraft, EditBody, WriteBody, Pause } = EditorEvent.cases
export const Autosave = Timer.relative("Autosave")
const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Paused, Workspace])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Recent)])
}
export class Workspace extends State.Compound<Workspace>()("Workspace", {
  workspaceLabel: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Personal"))),
}) {
  static states = States.make(() => [Browsing, Editing, Recent])
  static rules = rules(this, ({ on }) => [
    on(EditWorkspace).update(Workspace, ({ event }) => ({ workspaceLabel: event.label })),
    on(Pause, Paused),
  ])
}
export class Browsing extends State.Atomic<Browsing>()("Browsing") {
  static rules = rules(this, ({ on }) => [on(BeginEditing, Editing)])
}
export class Editing extends State.Compound<Editing>()("Editing", {
  draftTitle: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Untitled"))),
}) {
  static states = States.make(() => [Title, Body])
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    arm(Autosave),
    on(Autosave.Done),
    on(RenameDraft).update(Editing, ({ event }) => ({ draftTitle: event.title })),
  ])
}
export class Title extends State.Atomic<Title>()("Title") {
  static rules = rules(this, ({ on }) => [on(EditBody, Body)])
}
export class Body extends State.Atomic<Body>()("Body", {
  bodyText: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(WriteBody).update(Body, ({ event }) => ({ bodyText: event.text })),
  ])
}
export class Recent extends State.ShallowHistory()("Recent") {
  static default = HistoryDefault.make(this, () => Browsing)
}

export const EditorChart = Statechart.make(Editor, { accepts: EditorEvent })
const timers = { Autosave: 30_000 }
export const start = Simulator.make(EditorChart, { timers })
export const fork = (saved: Snapshot.Of<typeof EditorChart>) =>
  Simulator.fromSnapshot(EditorChart, saved, { timers })`,
  facets: `import { Rules, Simulator, type Snapshot, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("order-123"))),
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(["label", "seal"]))),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, { accepts: FinishPacking })

export function facets(snapshot: Snapshot.Frame) {
  return { list: snapshot.at(PackingList), collecting: snapshot.at(Collecting) }
}

export const finish = Effect.gen(function* () {
  const start = yield* Simulator.make(PackingListChart)
  const next = Result.getOrThrow(start.send(FinishPacking.make({})))
  return { before: facets(start.snapshot), after: facets(next.snapshot) }
})`,
  facetsSeeded: `import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: FinishPacking,
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Collecting({ items: input.initialItems }),
  ],
})

export const order = { orderId: "order-123", initialItems: ["label", "seal"] }
export const start = Simulator.make(PackingListChart, { input: order })`,
  jobAlternate: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [on(State.error(this)).escalate()])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  jobAtomic: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Failed])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed)])
}
export class Failed extends State.Atomic<Failed>()("Failed") {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  jobConsume: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Retry = Schema.TaggedStruct("Retry", {})
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [on(State.error(this)), on(Retry, Attempt).reenter()])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: [FailJob, Retry] })`,
  jobEnd: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Retry = Schema.TaggedStruct("Retry", {})
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Failed])
  // Every accepted command needs a listener. An ended job never runs this one.
  static rules = rules(this, ({ on }) => [on(Retry)])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: [FailJob, Retry] })`,
  jobEscalate: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Retry = Schema.TaggedStruct("Retry", {})
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt])
  // Every accepted command needs a listener. An ended job never runs this one.
  static rules = rules(this, ({ on }) => [on(Retry)])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [on(State.error(this)).escalate()])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: [FailJob, Retry] })`,
  jobNested: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt, NeedsAttention])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [
    on(State.error(this), NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  jobRecover: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Retry = Schema.TaggedStruct("Retry", {})
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt, NeedsAttention])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [
    on(State.error(this), NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [on(Retry, Attempt)])
}

export const JobChart = Statechart.make(Job, { accepts: [FailJob, Retry] })`,
  jobRetry: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Retry = Schema.TaggedStruct("Retry", {})
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Failed])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed)])
}
export class Failed extends State.Atomic<Failed>()("Failed") {
  static rules = rules(this, ({ on }) => [on(Retry, Working)])
}

export const JobChart = Statechart.make(Job, { accepts: [FailJob, Retry] })`,
  jobSupervised: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
export const Verify = Activity.make("Verify", { success: Schema.Never })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Attempt, NeedsAttention, Halted])
}
export class Attempt extends State.Compound<Attempt>()("Attempt") {
  static states = States.make(() => [Working, Failed])
  static rules = rules(this, ({ on }) => [
    on(State.error(this), NeedsAttention, ({ event }) => ({ reason: event.error })),
  ])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Verify),
    on(FailJob, Failed, ({ event }) => event.reason),
    on(Verify.Defect, Halted),
  ])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export class NeedsAttention extends State.Atomic<NeedsAttention>()("NeedsAttention", {
  reason: Schema.String,
}) {}
export class Halted extends State.Atomic<Halted>()("Halted") {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  jobTerminal: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const FailJob = Schema.TaggedStruct("FailJob", { reason: Schema.String })
const rules = Rules.of<typeof Job>()

export class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Working, Failed])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(FailJob, Failed, ({ event }) => event.reason)])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const JobChart = Statechart.make(Job, { accepts: FailJob })`,
  orderFlat: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const OrderEvent = Schema.TaggedUnion({ OpenDoor: {}, CloseDoor: {}, Pay: {}, Refund: {} })
const { OpenDoor, CloseDoor, Pay, Refund } = OrderEvent.cases
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [ClosedUnpaid, OpenUnpaid, ClosedPaid, OpenPaid])
}
export class ClosedUnpaid extends State.Atomic<ClosedUnpaid>()("ClosedUnpaid") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, OpenUnpaid), on(Pay, ClosedPaid)])
}
export class OpenUnpaid extends State.Atomic<OpenUnpaid>()("OpenUnpaid") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, ClosedUnpaid), on(Pay, OpenPaid)])
}
export class ClosedPaid extends State.Atomic<ClosedPaid>()("ClosedPaid") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, OpenPaid), on(Refund, ClosedUnpaid)])
}
export class OpenPaid extends State.Atomic<OpenPaid>()("OpenPaid") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, ClosedPaid), on(Refund, OpenUnpaid)])
}

export const OrderChart = Statechart.make(Order, { accepts: OrderEvent })`,
  orderParallel: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const OrderEvent = Schema.TaggedUnion({ OpenDoor: {}, CloseDoor: {}, Pay: {}, Refund: {} })
const { OpenDoor, CloseDoor, Pay, Refund } = OrderEvent.cases
const rules = Rules.of<typeof Order>()

export class Order extends State.Parallel<Order>()("Order") {
  static states = States.make(() => [Door, Payment])
}
export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Open])
}
export class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, Open)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, Closed)])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Unpaid, Paid])
}
export class Unpaid extends State.Atomic<Unpaid>()("Unpaid") {
  static rules = rules(this, ({ on }) => [on(Pay, Paid)])
}
export class Paid extends State.Atomic<Paid>()("Paid") {
  static rules = rules(this, ({ on }) => [on(Refund, Unpaid)])
}

export const OrderChart = Statechart.make(Order, { accepts: OrderEvent })

export const regions = OrderChart.at(Order).select(Query.substates(Order))
export const door = OrderChart.at(Door).select(Query.substate(Door))
export const payment = OrderChart.at(Payment).select(Query.substate(Payment))`,
  orderReset: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const OrderEvent = Schema.TaggedUnion({
  OpenDoor: {},
  CloseDoor: {},
  Pay: {},
  Refund: {},
  Reset: {},
})
const { OpenDoor, CloseDoor, Pay, Refund, Reset } = OrderEvent.cases
const rules = Rules.of<typeof Order>()

export class Order extends State.Parallel<Order>()("Order") {
  static states = States.make(() => [Door, Payment])
}
export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Open])
}
export class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, Open)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, Closed), on(Reset, Closed)])
}
export class Payment extends State.Compound<Payment>()("Payment") {
  static states = States.make(() => [Unpaid, Paid])
}
export class Unpaid extends State.Atomic<Unpaid>()("Unpaid") {
  static rules = rules(this, ({ on }) => [on(Pay, Paid)])
}
export class Paid extends State.Atomic<Paid>()("Paid") {
  static rules = rules(this, ({ on }) => [on(Refund, Unpaid), on(Reset, Unpaid)])
}

export const OrderChart = Statechart.make(Order, { accepts: OrderEvent })

export const regions = OrderChart.at(Order).select(Query.substates(Order))
export const door = OrderChart.at(Door).select(Query.substate(Door))
export const payment = OrderChart.at(Payment).select(Query.substate(Payment))`,
  "packing-list": `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const AddItem = Schema.TaggedStruct("AddItem", { item: Schema.String })
export const ClearItems = Schema.TaggedStruct("ClearItems", {})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
export const ReopenPacking = Schema.TaggedStruct("ReopenPacking", {
  items: Schema.Array(Schema.String),
})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}

export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(AddItem).update(Collecting, ({ target, event }) => ({
      items: [...target.items, event.item],
    })),
    on(ClearItems).update(Collecting, () => ({ items: [] })),
    on(FinishPacking, Ready),
  ])
}

export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [
    on(ReopenPacking, Collecting, ({ event }) => ({ items: event.items })),
  ])
}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: [AddItem, ClearItems, FinishPacking, ReopenPacking],
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Collecting({ items: input.initialItems }),
  ],
})`,
  "packing-queries": `import * as Motive from "@radiantops/motive"
import { Option } from "effect"
import { Collecting, PackingList, PackingListChart } from "./packing-list.js"

const { Guard, Query } = Motive
const collecting = Query.gen(function* () {
  return yield* Collecting
})

const itemCount = Query.map(collecting, (c) => c.items.length)

const summary = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { items } = yield* Collecting
  return \`\${orderId} · \${items.length} items\`
})

export const count = PackingListChart.at(Collecting).select(itemCount)
export const label = PackingListChart.at(Collecting).select(summary)

const first = Query.map(collecting, ({ items }) => Option.fromUndefinedOr(items[0]))
export const firstItem = PackingListChart.at(Collecting).select(first)
export const root = PackingListChart.at(PackingList).select()

const hasItems = Query.map(collecting, (c) => c.items.length > 0)
const collectingWithItems = Guard.and(Guard.active(Collecting), hasItems)
export const readyToShip = PackingListChart.when(collectingWithItems).select(summary)

export const orderStatus = PackingListChart.at(PackingList).select(
  Query.gen(function* () {
    const { orderId } = yield* PackingList
    const activeItems = Option.map(yield* Query.option(Collecting), ({ items }) => items.length)
    return { orderId, activeItems }
  }),
)`,
  reportAlternate: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Publishing])
}
export class Publishing extends State.Compound<Publishing>()("Publishing") {
  static states = States.make(() => [Drafting, Completed])
  static rules = rules(this, ({ on }) => [on(State.done(this))])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  reportAtomic: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Drafting, Completed])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed)])
}
export class Completed extends State.Atomic<Completed>()("Completed") {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  reportNested: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Publishing, Archived])
}
export class Publishing extends State.Compound<Publishing>()("Publishing") {
  static states = States.make(() => [Drafting, Completed])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Archived, ({ event }) => ({ summary: event.value })),
  ])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}
export class Archived extends State.Atomic<Archived>()("Archived", { summary: Schema.String }) {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  reportTerminal: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Finish = Schema.TaggedStruct("Finish", {})
const rules = Rules.of<typeof Report>()

export class Report extends State.Compound<Report>()("Report") {
  static states = States.make(() => [Drafting, Completed])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}

export const ReportChart = Statechart.make(Report, { accepts: Finish })`,
  sibling: `import { Query, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const warehouse = Query.gen(function* () {
  return (yield* Ready).warehouse
})

export class PackingList extends State.Compound<PackingList>()("PackingList") {
  static states = States.make(() => [Packing])
}
export class Packing extends State.Compound<Packing>()("Packing") {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting") {}
export class Ready extends State.Atomic<Ready>()("Ready", {
  warehouse: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("West"))),
}) {}

export const PackingListChart = Statechart.make(PackingList)
export const valid = PackingListChart.at(Ready).select(warehouse)

// StrictReadMustBeProvablyActive<"Ready", "perspective">
// export const illegal = PackingListChart.at(Collecting).select(warehouse)`,
  warehouse: `import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PackingListInput = Schema.Struct({
  orderId: Schema.String,
  warehouse: Schema.String,
  initialItems: Schema.Array(Schema.String),
})
export const FinishPacking = Schema.TaggedStruct("FinishPacking", {})
const rules = Rules.of<typeof PackingList>()

export class PackingList extends State.Compound<PackingList>()("PackingList", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Packing])
}
export class Packing extends State.Compound<Packing>()("Packing", {
  warehouse: Schema.String,
}) {
  static states = States.make(() => [Collecting, Ready])
}
export class Collecting extends State.Atomic<Collecting>()("Collecting", {
  items: Schema.Array(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [on(FinishPacking, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}

export const PackingListChart = Statechart.make(PackingList, {
  accepts: FinishPacking,
  input: PackingListInput,
  init: ({ input }) => [
    new PackingList({ orderId: input.orderId }),
    new Packing({ warehouse: input.warehouse }),
    new Collecting({ items: input.initialItems }),
  ],
})

export const order = { orderId: "order-123", warehouse: "West", initialItems: ["label", "seal"] }
export const start = Simulator.make(PackingListChart, { input: order })

const packingList = Query.gen(function* () {
  return yield* PackingList
})
const packing = Query.gen(function* () {
  return yield* Packing
})
const collecting = Query.gen(function* () {
  return yield* Collecting
})
export const callbackSummary = Query.zipWith(
  packingList,
  Query.zipWith(packing, collecting, ({ warehouse }, { items }) => ({ warehouse, count: items.length })),
  ({ orderId }, { warehouse, count }) => \`\${orderId} · \${warehouse} · \${count} items\`,
)
export const callback = PackingListChart.at(Collecting).select(callbackSummary)

export const packingSummary = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return \`\${orderId} · \${warehouse} · \${items.length} items\`
})
export const generator = PackingListChart.at(Collecting).select(packingSummary)

export const compactStatus = Query.gen(function* () {
  yield* PackingList
  yield* Packing
  const { items } = yield* Collecting
  return \`\${items.length} left\`
})
export const detailedStatus = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return \`\${orderId} · \${warehouse} · \${items.length} items remaining\`
})
export const compact = PackingListChart.at(Collecting).select(compactStatus)
export const detailed = PackingListChart.at(Collecting).select(detailedStatus)

type StatusFormat = "compact" | "detailed"
export const packingStatus = Query.fn(function* (format: StatusFormat) {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return format === "compact"
    ? \`\${items.length} left\`
    : \`\${orderId} · \${warehouse} · \${items.length} items remaining\`
})
export const warehouseLabel = Query.fn(function* (prefix: string) {
  return prefix + (yield* Packing).warehouse
})
export const short = PackingListChart.at(Collecting).select(packingStatus("compact"))
export const long = PackingListChart.at(Collecting).select(packingStatus("detailed"))
export const location = PackingListChart.at(Packing).select(warehouseLabel("Warehouse "))

export const packingView = Query.gen(function* () {
  const { orderId } = yield* PackingList
  const { warehouse } = yield* Packing
  const { items } = yield* Collecting
  return \`\${orderId} · \${warehouse} · \${items.length} items · packing\`
})
export const original = PackingListChart.at(Collecting).select(packingView)

const phase = Query.of("packing")
const orderId = Query.gen(function* () {
  return (yield* PackingList).orderId
})
const warehouse = Query.gen(function* () {
  return (yield* Packing).warehouse
})
const itemCount = Query.gen(function* () {
  return (yield* Collecting).items.length
})
export const fields = Query.all({ phase, orderId, warehouse, itemCount })
export const pair = Query.all([orderId, itemCount])
export const formatted = Query.map(
  fields,
  ({ phase, orderId, warehouse, itemCount }) => \`\${orderId} · \${warehouse} · \${itemCount} items · \${phase}\`,
)
export const itemLabel = Query.flatMap(itemCount, (count) =>
  count === 0 ? Query.of("Empty") : Query.map(warehouse, (name) => \`\${count} items in \${name}\`),
)
export const record = PackingListChart.at(Collecting).select(formatted)
export const tuple = PackingListChart.at(Collecting).select(pair)
export const label = PackingListChart.at(Collecting).select(itemLabel)`,
}
