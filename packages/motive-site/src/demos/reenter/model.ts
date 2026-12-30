import { Activity, Rules, Simulator, State, Statechart, States, Timer, Violation } from "@radiantops/motive"
import { DateTime, Effect, Option, Predicate, Result, Schema } from "effect"
import { paths, type Run } from "../../lessons/wave2b/trials.js"

const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
const ResetWorkspace = Schema.TaggedStruct("ResetWorkspace", {})
const DraftTimer = Timer.relative("DraftTimer")
const AutosaveSync = Activity.make("AutosaveSync", { success: Schema.Never })
const counters = {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  exits: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}

function editor(reenter: boolean) {
  const rules = Rules.of<typeof Editor>()
  class Editor extends State.Compound<Editor>()("Editor", counters) {
    static states = States.make(() => [Workspace])
  }
  class Workspace extends State.Compound<Workspace>()("Workspace", {
    draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static states = States.make(() => [Overview, Profile])
    static rules = rules(this, ({ arm, entry, exit, invoke, on }) => [
      entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
      exit().update(Editor, ({ target }) => ({ exits: target.exits + 1 })),
      arm(DraftTimer),
      on(DraftTimer.Done),
      invoke(AutosaveSync),
      on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
      reenter ? on(SelectProfile, Profile).reenter() : on(SelectProfile, Profile),
      reenter ? on(ResetWorkspace, Workspace).reenter() : on(ResetWorkspace, Workspace),
    ])
  }
  class Overview extends State.Atomic<Overview>()("Overview") {}
  class Profile extends State.Atomic<Profile>()("Profile") {}

  const chart = Statechart.make(Editor, { accepts: [SaveDraft, SelectProfile, ResetWorkspace] })
  const start = Effect.runSync(Simulator.make(chart, { timers: { DraftTimer: "5 minutes" } }))
  const saved = Result.getOrThrow(start.send(SaveDraft.make({ draft: "Q3 plan" })))
  const baseline = Result.getOrThrow(saved.advance("2 minutes"))
  function read(run: typeof baseline) {
    const { entries, exits } = Option.getOrThrow(run.snapshot.at(Editor))
    const { draft } = Option.getOrThrow(run.snapshot.at(Workspace))
    return { ...inspect(run), entries, exits, value: draft, activity: run.snapshot.activities[0]! }
  }
  return { baseline, read }
}

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Reminder = Timer.relative("Reminder")
const makeAssignee = ({ event }: { event: typeof Assign.Type }) => ({ assignee: event.assignee })
export type Intention = "missing" | "update" | "reenter"

function ticket(mode: Intention) {
  const rules = Rules.of<typeof Ticket>()
  class Ticket extends State.Compound<Ticket>()("Ticket") {
    static states = States.make(() => [Working])
  }
  class Working extends State.Compound<Working>()("Working", counters) {
    static states = States.make(() => [Unassigned, Assigned])
  }
  class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
    static rules = rules(this, ({ on }) => [on(Assign, Assigned, makeAssignee)])
  }
  class Assigned extends State.Atomic<Assigned>()("Assigned", {
    assignee: Schema.NonEmptyString,
  }) {
    static rules =
      mode === "missing"
        ? rules(this, ({ arm, on }) => [
            arm(Reminder),
            on(Reminder.Done),
            // @ts-expect-error TransitionPropsTargetMustBeEntered: also exercise assembly.
            on(Assign, Assigned, makeAssignee),
          ])
        : rules(this, ({ arm, entry, exit, on }) => [
            entry().update(Working, ({ target }) => ({ entries: target.entries + 1 })),
            exit().update(Working, ({ target }) => ({ exits: target.exits + 1 })),
            arm(Reminder),
            on(Reminder.Done),
            mode === "update"
              ? on(Assign).update(Assigned, makeAssignee)
              : on(Assign, Assigned, makeAssignee).reenter(),
          ])
  }
  const chart = Statechart.make(Ticket, { accepts: [Assign] })
  const start = Effect.runSync(Simulator.make(chart, { timers: { Reminder: "30 minutes" } }))
  const sam = Result.getOrThrow(start.send(Assign.make({ assignee: "Sam" })))
  const baseline = Result.getOrThrow(sam.advance("12 minutes"))
  function read(run: typeof baseline) {
    const { entries, exits } = Option.getOrThrow(run.snapshot.at(Working))
    const { assignee } = Option.getOrThrow(run.snapshot.at(Assigned))
    return { ...inspect(run), entries, exits, value: assignee }
  }
  return { baseline, read }
}

function inspect(run: Pick<Run, "snapshot" | "trace" | "now">) {
  const { snapshot, trace } = run
  return {
    seq: snapshot.seq,
    clock: DateTime.toEpochMillis(run.now) / 60000,
    active: snapshot.active.map((index) => snapshot.program.nodes[index]!.tag).join(" → "),
    exited: paths(run, "exits"),
    entered: paths(run, "entries"),
    outcome: trace.at(-1)?.step?.outcome,
    timer: snapshot.timers[0]!,
  }
}

function probe(run: Pick<Run, "trace" | "snapshot">) {
  const { op, outcome, reason } = run.trace.at(-1)!
  return { op, outcome, reason, seq: run.snapshot.seq, timer: run.snapshot.timers[0]! }
}

// Each rule variant keeps its immutable post-save cursor, including time already elapsed.
export function workspace(reenter: boolean) {
  const { baseline, read } = editor(reenter)
  const saved = read(baseline)
  function branch(run: typeof baseline) {
    const current = read(run)
    return {
      saved,
      current,
      send: (self: boolean) => {
        const event = self ? ResetWorkspace.make({}) : SelectProfile.make({})
        return branch(Result.getOrThrow(run.send(event)))
      },
      fire: () => probe(Result.getOrThrow(run.fireTimer(DraftTimer, { ref: saved.timer.ref }))),
    }
  }
  return branch(baseline)
}

export function reassign(mode: Intention, assignee: string) {
  if (mode === "missing") {
    try {
      ticket(mode)
      throw new Error("Expected a retained self-target to reject its producer")
    } catch (error) {
      if (!(error instanceof Violation && error._tag === "TransitionPropsTargetMustBeEntered")) throw error
      const { baseline, read } = ticket("update")
      const issue: unknown = Array.isArray(error.context) ? error.context[0] : undefined
      if (!Predicate.hasProperty(issue, "path")) throw error
      return { saved: read(baseline), error: error._tag, path: String(issue.path) }
    }
  }
  const { baseline, read } = ticket(mode)
  const saved = read(baseline)
  const next = Result.getOrThrow(baseline.send(Assign.make({ assignee })))
  return {
    saved,
    current: read(next),
    fire: () => probe(Result.getOrThrow(next.fireTimer(Reminder, { ref: saved.timer.ref }))),
  }
}
