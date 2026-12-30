import { Activity, Rules, Simulator, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
const ToggleLock = Schema.TaggedStruct("ToggleLock", {})
const readEvent = Schema.decodeUnknownSync(Schema.Union([SaveDraft, SelectProfile, ToggleLock]))
const DraftTimer = Timer.relative("DraftTimer")
const AutosaveSync = Activity.make("AutosaveSync", { success: Schema.Never })

function editor(placement: "sibling" | "internal" | "reenter" | "priority") {
  const rules = Rules.of<typeof Editor>()
  class Editor extends State.Compound<Editor>()("Editor", {
    workspaceEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static states = States.make(() => [Workspace])
  }
  class Workspace extends State.Compound<Workspace>()("Workspace", {
    draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static states = States.make(
      (): readonly [typeof Overview | typeof LockableOverview, typeof Profile] => [
        placement === "priority" ? LockableOverview : Overview,
        Profile,
      ],
    )
    static rules = rules(this, ({ arm, entry, invoke, on }) => {
      const shared = [
        entry().update(Editor, ({ target }) => ({ workspaceEntries: target.workspaceEntries + 1 })),
        arm(DraftTimer),
        on(DraftTimer.Done),
        invoke(AutosaveSync),
        on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
      ] as const
      if (placement === "sibling") return shared
      const select = on(SelectProfile, Profile)
      return [...shared, placement === "internal" ? select : select.reenter()] as const
    })
  }
  class Profile extends State.Atomic<Profile>()("Profile") {}
  class Overview extends State.Atomic<Overview>()("Overview") {
    static rules =
      placement === "sibling" ? rules(this, ({ on }) => [on(SelectProfile, Profile)]) : undefined
  }
  class LockableOverview extends State.Atomic<LockableOverview>()("Overview", {
    locked: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
  }) {
    static rules = rules(this, ({ on }) => [
      on(ToggleLock).update(LockableOverview, ({ state }) => ({ locked: !state.locked })),
      on(SelectProfile, Profile).when(({ state }) => !state.locked),
    ])
  }

  const EditorChart = Statechart.make(Editor, {
    accepts: placement === "priority" ? [SaveDraft, SelectProfile, ToggleLock] : [SaveDraft, SelectProfile],
  })
  const start = () => {
    const initial = Effect.runSync(Simulator.make(EditorChart, { timers: { DraftTimer: "5 minutes" } }))
    return Result.getOrThrow(initial.send(SaveDraft.make({ draft: "Q3 budget" })))
  }
  return { Editor, Workspace, lock: placement === "priority" ? LockableOverview : undefined, start }
}

const sibling = editor("sibling")
const internal = editor("internal")
const reenter = editor("reenter")
const priority = editor("priority")

type Command = "SelectProfile" | "ToggleLock"
type Model = ReturnType<typeof editor>
type Run = ReturnType<Model["start"]>

interface EditorRun {
  readonly active: string[]
  readonly locked: boolean | undefined
  readonly priorLock: boolean | undefined
  readonly event: string
  readonly outcome: string
  readonly before: number
  readonly after: number
  readonly owner: string | undefined
  readonly domain: string | undefined
  readonly exits: string[]
  readonly entries: string[]
  readonly draft: string
  readonly count: number
  readonly draftChanged: boolean
  readonly countChanged: boolean
  readonly timer: ReturnType<typeof occurrence>
  readonly activity: ReturnType<typeof occurrence>
  send(command: Command): EditorRun
}

function cursor(model: Model, run: Run): EditorRun {
  return {
    ...inspectEditor(model, run),
    send(command) {
      const event = command === "ToggleLock" ? ToggleLock.make({}) : SelectProfile.make({})
      return cursor(model, Result.getOrThrow(run.send(event)))
    },
  }
}

export function startEditors(lab: "comparison" | "priority"): EditorRun[] {
  const saved = savedEditors(lab)
  return lab === "comparison" ? saved.map((frame) => frame.send("SelectProfile")) : saved
}

export function savedEditors(lab: "comparison" | "priority"): EditorRun[] {
  return (lab === "priority" ? [priority] : [sibling, internal, reenter]).map((model) =>
    cursor(model, model.start()),
  )
}

function occurrence(current: { ref: string; revision: number }, initial: string) {
  return {
    ref: current.ref,
    revision: current.revision,
    lifetime: current.ref === initial ? "Original" : "Replaced",
  }
}

function inspectEditor(model: Model, { trace, snapshot }: Run) {
  const step = trace.at(-1)!.step!
  const before = trace.at(-2)!.step!.snapshot
  // Compare fields and occurrence refs with the common post-SaveDraft snapshot.
  const initial = trace[1]!.step!.snapshot
  const draft = Option.getOrThrow(snapshot.at(model.Workspace)).draft
  const count = Option.getOrThrow(snapshot.at(model.Editor)).workspaceEntries
  const { nodes } = snapshot.program
  const tag = (index: number) => nodes[index]!.tag
  const micro = step.trace?.[0]
  const winner = micro?.winners[0]
  const edge =
    winner &&
    Object.values(nodes[winner.source]!.dispatch)
      .flat()
      .find((e) => e.position === winner.position)
  return {
    active: snapshot.active.map(tag),
    locked: model.lock && Option.getOrUndefined(snapshot.at(model.lock))?.locked,
    priorLock: model.lock && Option.getOrUndefined(before.at(model.lock))?.locked,
    event: readEvent(trace.at(-1)!.event)._tag,
    outcome: step.outcome,
    before: before.seq,
    after: snapshot.seq,
    owner: winner && tag(winner.source),
    domain: edge && edge.domain >= 0 ? tag(edge.domain) : undefined,
    exits: micro?.exits.map(tag) ?? [],
    entries: micro?.entries.map(tag) ?? [],
    draft,
    count,
    draftChanged: draft !== Option.getOrThrow(initial.at(model.Workspace)).draft,
    countChanged: count !== Option.getOrThrow(initial.at(model.Editor)).workspaceEntries,
    timer: occurrence(snapshot.timers[0]!, initial.timers[0]!.ref),
    activity: occurrence(snapshot.activities[0]!, initial.activities[0]!.ref),
  }
}
