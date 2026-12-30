import {
  Guard,
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
  Violation,
} from "@radiantops/motive"
import { DateTime, Effect, Option, Predicate, Result, Schema, SchemaIssue } from "effect"

const Reassign = Schema.TaggedStruct("Reassign", {
  owner: Schema.NonEmptyString,
  order: Schema.Literals(["bare", "patch", "A", "B"]),
})
const Urgent = Schema.TaggedStruct("Urgent", {})
const UpdateRunbook = Schema.TaggedStruct("UpdateRunbook", { runbook: Schema.NonEmptyString })
const Escalate = Schema.TaggedStruct("Escalate", { lead: Schema.NonEmptyString, reason: Schema.String })
const LogNote = Schema.TaggedStruct("LogNote", { text: Schema.String })
const BumpSeverity = Schema.TaggedStruct("BumpSeverity", { delta: Schema.Int })
const empty = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const CheckInTimer = Timer.relative("CheckIn", { input: Schema.Struct({ severity: Schema.Int }) })
const zero = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.withConstructorDefault(Effect.succeed(0)),
)
const fields = {
  owner: Schema.NonEmptyString.pipe(Schema.withConstructorDefault(Effect.succeed("alex"))),
  previousOwner: empty,
  revision: zero,
  severity: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(4)).pipe(
    Schema.withConstructorDefault(Effect.succeed(2)),
  ),
  lastNote: empty,
}

type Data = Schema.Struct.Type<typeof fields>
type Probe = "exit" | "write" | "reentry"

// Each mounted lab owns its observers. Capture the second producer's actual
// input, including a candidate that will never reach a committed snapshot.
function incident(probe?: Probe, mode: TimerMode = "patch") {
  let intermediate: Data | undefined
  let candidate: Data | undefined
  const rules = Rules.of<typeof Incident>()
  class Incident extends State.Compound<Incident>()("Incident", fields) {
    static states = States.make(() => [Mitigating, Triaging, Escalated, Resolved])
    static rules = rules(this, ({ on }) => [
      probe === "write"
        ? on(LogNote)
            .when(Guard.active(Mitigating))
            // @ts-expect-error UpdateTargetMustBeActive: exercise the assembly check too.
            .update(Mitigating, ({ event }) => ({ runbook: event.text }))
        : on(LogNote)
            .when(Guard.active(Mitigating))
            .update(Incident, ({ event }) =>
              Query.gen(function* () {
                const active = yield* Mitigating
                return { lastNote: `[${active.runbook}] ${event.text}` }
              }),
            ),
    ])
  }
  class Mitigating extends State.Atomic<Mitigating>()("Mitigating", {
    runbook: Schema.NonEmptyString.pipe(Schema.withConstructorDefault(Effect.succeed("DB-07"))),
  }) {
    static rules = rules(this, ({ on, arm }) => [
      arm(
        CheckInTimer,
        Query.gen(function* () {
          return { severity: (yield* Incident).severity }
        }),
      ),
      on(CheckInTimer.Done),
      on(Reassign).when(({ event }) => event.order === "bare"),
      on(Reassign)
        .when(({ event }) => event.order === "patch")
        .update(Incident, ({ event }) => ({ owner: event.owner })),
      on(Reassign)
        .when(({ event }) => event.order === "A")
        .update(Incident, ({ target }) => ({
          previousOwner: target.owner,
          revision: target.revision + 1,
        }))
        .update(Incident, ({ target, event }) => {
          intermediate = target
          return { owner: event.owner }
        }),
      on(Reassign)
        .update(Incident, ({ event }) => ({ owner: event.owner }))
        .update(Incident, ({ target }) => {
          intermediate = target
          return { previousOwner: target.owner, revision: target.revision + 1 }
        }),
      on(BumpSeverity)
        .update(Incident, ({ target }) => ({ revision: target.revision + 1 }))
        .update(Incident, ({ target, event }) => {
          intermediate = target
          const severity = target.severity + event.delta
          const { owner, previousOwner, revision, lastNote } = target
          candidate = { owner, previousOwner, revision, severity, lastNote }
          return { severity }
        })
        .restart(CheckInTimer),
      on(UpdateRunbook).update(Mitigating, ({ event }) => ({ runbook: event.runbook })),
      probe === "reentry"
        ? // @ts-expect-error UpdateTargetMustRemainActive: reentry replaces the source.
          on(Urgent, Mitigating)
            .update(Mitigating, () => ({ runbook: "closed" }))
            .reenter()
        : mode === "patch"
          ? on(Urgent).update(Incident, () => ({ severity: 1 }))
          : mode === "restart"
            ? on(Urgent)
                .update(Incident, () => ({ severity: 1 }))
                .restart(CheckInTimer)
            : on(Urgent, Mitigating)
                .update(Incident, () => ({ severity: 1 }))
                .reenter(),
      probe === "exit"
        ? on(Escalate, Escalated, ({ event }) => ({ reason: event.reason }))
            // @ts-expect-error UpdateTargetMustRemainActive: Mitigating exits.
            .update(Mitigating, () => ({ runbook: "closed" }))
        : on(Escalate, Escalated, ({ event }) => ({ reason: event.reason })).update(
            Incident,
            ({ state, target, event }) => ({
              owner: event.lead,
              previousOwner: target.owner,
              revision: target.revision + 1,
              lastNote: `${state.runbook}: ${event.reason}`,
            }),
          ),
    ])
  }
  class Triaging extends State.Atomic<Triaging>()("Triaging") {}
  class Escalated extends State.Atomic<Escalated>()("Escalated", { reason: Schema.String }) {}
  class Resolved extends State.Atomic<Resolved>()("Resolved") {}
  const chart = Statechart.make(Incident, {
    accepts: [Reassign, UpdateRunbook, Urgent, BumpSeverity, Escalate, LogNote],
  })
  const start = Effect.runSync(
    Simulator.make(chart, {
      timers: { CheckIn: ({ input }) => (input.severity === 1 ? "5 minutes" : "15 minutes") },
    }),
  )
  function inspect(run: typeof start) {
    const { snapshot } = run
    const timer = snapshot.timers[0]
    return {
      data: Option.getOrThrow(snapshot.at(Incident)),
      seq: snapshot.seq,
      active: snapshot.active.map((index) => snapshot.program.nodes[index]!.tag),
      runbook: Option.getOrUndefined(snapshot.at(Mitigating))?.runbook,
      reason: Option.getOrUndefined(snapshot.at(Escalated))?.reason,
      entries: run.trace.flatMap(
        ({ step }) =>
          step?.trace?.flatMap(({ entries }) =>
            entries.filter((index) => snapshot.program.nodes[index]!.tag === "Mitigating"),
          ) ?? [],
      ).length,
      timer: timer && {
        input: timer.input,
        ref: timer.ref,
        due: timer.deadline! / 60000,
        remaining: (timer.deadline! - DateTime.toEpochMillis(run.now)) / 60000,
      },
    }
  }
  function branch(run: typeof start): Branch {
    return {
      current: inspect(run),
      advance: () => branch(Result.getOrThrow(run.advance("4 minutes"))),
      send(event) {
        intermediate = undefined
        candidate = undefined
        const result = run.send(event)
        const next = Result.isSuccess(result) ? result.success : run
        return {
          before: this.current,
          branch: branch(next),
          intermediate,
          candidate,
          error: Result.isFailure(result) ? diagnostic(result.failure) : undefined,
          outcome: Result.isSuccess(result) ? next.trace.at(-1)?.step?.outcome : undefined,
        }
      },
    }
  }
  return branch(start)
}

export interface Snapshot {
  data: Data
  seq: number
  active: string[]
  runbook: string | undefined
  reason: string | undefined
  entries: number
  timer: { input: unknown; ref: string; due: number; remaining: number } | undefined
}
export interface Branch {
  current: Snapshot
  advance: () => Branch
  send: (
    event:
      | typeof Reassign.Type
      | typeof Urgent.Type
      | typeof UpdateRunbook.Type
      | typeof LogNote.Type
      | typeof Escalate.Type
      | typeof BumpSeverity.Type,
  ) => Step
}
export interface Step {
  before: Snapshot
  branch: Branch
  intermediate: Data | undefined
  candidate: Data | undefined
  error: string | undefined
  outcome: string | undefined
}
export const startIncident = (): Branch => incident()

export type TimerMode = "patch" | "restart" | "reenter"
export function atFourMinutes(mode: TimerMode) {
  return incident(undefined, mode)
    .send({ _tag: "UpdateRunbook", runbook: "DB-12" })
    .branch.advance()
    .send({ _tag: "Urgent" })
}

export function assembly(probe: Probe) {
  try {
    incident(probe)
  } catch (error) {
    if (error instanceof Violation) {
      const issue: unknown = Array.isArray(error.context) ? error.context[0] : undefined
      return Predicate.hasProperty(issue, "detail")
        ? error._tag + " (" + String(issue.detail) + ")"
        : error.message
    }
    throw error
  }
  throw new Error("Unexpectedly accepted " + probe)
}

const Abort = Schema.TaggedStruct("Abort", {})
const rules = Rules.of<typeof Incident>()
class Incident extends State.Compound<Incident>()("Incident") {
  static states = States.make(() => [Active, Resolved])
}
class Active extends State.Parallel<Active>()("Active") {
  static states = States.make(() => [Engineering, Comms])
}
class Engineering extends State.Atomic<Engineering>()("Engineering") {
  static rules = rules(this, ({ on }) => [on(Abort, Resolved)])
}
class Comms extends State.Atomic<Comms>()("Comms", { count: zero }) {
  static rules = rules(this, ({ on }) => [
    on(Abort).update(Comms, ({ target }) => ({ count: target.count + 1 })),
  ])
}
class Resolved extends State.Atomic<Resolved>()("Resolved") {}
const parallel = Statechart.make(Incident, { accepts: [Abort] })

export function abort() {
  const run = Effect.runSync(Simulator.make(parallel))
  function inspect({ snapshot }: typeof run) {
    return {
      seq: snapshot.seq,
      active: snapshot.active.map((index) => snapshot.program.nodes[index]!.tag),
      count: Option.getOrUndefined(snapshot.at(Comms))?.count,
    }
  }
  const before = inspect(run)
  const result = run.send(Abort.make({}))
  return {
    before,
    after: inspect(Result.isSuccess(result) ? result.success : run),
    error: Result.isFailure(result) ? diagnostic(result.failure) : undefined,
  }
}

function diagnostic(error: Violation | Schema.SchemaError) {
  if (
    error instanceof Violation &&
    error.context instanceof Error &&
    SchemaIssue.isIssue(error.context.cause)
  ) {
    return error.context.message + ": " + SchemaIssue.makeFormatterDefault()(error.context.cause)
  }
  return error.message
}
