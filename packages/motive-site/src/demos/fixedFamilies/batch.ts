import { Activity, Query, Rules, Selection, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Cause, Effect, Exit, Option, Result, Schema } from "effect"

const SetDesired = Schema.TaggedStruct("SetDesired", { keys: Schema.Array(Schema.String) })
const SetDefectMode = Schema.TaggedStruct("SetDefectMode", { exitOnDefect: Schema.Boolean })
const Rearm = Schema.TaggedStruct("Rearm", {
  keys: Schema.optional(Schema.Array(Schema.String)),
  exitOnDefect: Schema.Boolean,
})
const Abort = Schema.TaggedStruct("Abort", {})
const initial = ["auth", "billing", "search"]
const results = Schema.Record(Schema.String, Schema.Exit(Schema.String, Schema.String, Schema.Defect()))

const VerifyCheck = Activity.make("VerifyCheck", {
  input: Schema.String,
  success: Schema.String,
  error: Schema.String,
})
const Checks = VerifyCheck.batch("Checks")
const fields = {
  desired: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed(initial))),
  memberLog: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}
type Roster = Schema.Struct<typeof fields>["Type"]

function mode({ event }: { event: typeof SetDefectMode.Type | typeof Rearm.Type }) {
  return { exitOnDefect: event.exitOnDefect }
}
function capture({ event, target }: { event: typeof Rearm.Type; target: Roster }) {
  return { desired: event.keys ?? target.desired, memberLog: [] }
}
function edit({ event }: { event: typeof SetDesired.Type }) {
  return { desired: event.keys }
}
function log(name: string) {
  return ({
    target,
    event,
  }: {
    target: Roster
    event: { key: string; value?: string; error?: string; defect?: unknown }
  }) => ({
    memberLog: [
      ...target.memberLog,
      event.key + " " + name + "(" + String(event.value ?? event.error ?? event.defect) + ")",
    ],
  })
}

const rules = Rules.of<typeof Preflight>()
class Preflight extends State.Compound<Preflight>()("Preflight", fields) {
  static states = States.make(() => [Checking, Reviewed, Aborted, Halted])
  static rules = rules(this, ({ on }) => [
    on(SetDesired).update(Preflight, edit),
    on(Rearm, Checking, mode).update(Preflight, capture),
  ])
}
class Checking extends State.Atomic<Checking>()("Checking", {
  exitOnDefect: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      Checks,
      Query.gen(function* () {
        return (yield* Preflight).desired.map((key) => [key, key] as const)
      }),
    ),
    on(Checks.MemberDone).update(Preflight, log("MemberDone")),
    on(Checks.MemberError).update(Preflight, log("MemberError")),
    on(Checks.MemberDefect, ({ match }) =>
      match
        .when(
          ({ state }) => state.exitOnDefect,
          (then) =>
            then(Halted, ({ event }) => ({ key: event.key })).update(Preflight, log("MemberDefect")),
        )
        .orElse((then) => then.update(Preflight, log("MemberDefect"))),
    ),
    on(Checks.Done, Reviewed, ({ event }) => ({ results: event.value })),
    on(SetDefectMode).update(Checking, mode),
    on(Abort, Aborted),
    on(Rearm, Checking, mode).reenter().update(Preflight, capture),
  ])
}
export class Reviewed extends State.Atomic<Reviewed>()("Reviewed", { results }) {}
class Aborted extends State.Atomic<Aborted>()("Aborted") {}
class Halted extends State.Atomic<Halted>()("Halted", { key: Schema.String }) {}
export const SupervisedPreflightChart = Statechart.make(Preflight, {
  accepts: [SetDesired, SetDefectMode, Rearm, Abort],
})
const optionalChecks = SupervisedPreflightChart.at(Preflight).select(Query.option(Checks))

// A second declaration omits MemberDefect entirely. The simulator decides whether to escalate.
const unhandled = Rules.of<typeof EscalatingPreflight>()
class EscalatingPreflight extends State.Compound<EscalatingPreflight>()("EscalatingPreflight", fields) {
  static states = States.make(() => [Unsupervised, Reviewed, Aborted])
  static rules = unhandled(this, ({ on }) => [
    on(SetDesired).update(EscalatingPreflight, edit),
    on(Rearm, Unsupervised).update(EscalatingPreflight, capture),
  ])
}
class Unsupervised extends State.Atomic<Unsupervised>()("Unsupervised") {
  static rules = unhandled(this, ({ invoke, on }) => [
    invoke(
      Checks,
      Query.gen(function* () {
        return (yield* EscalatingPreflight).desired.map((key) => [key, key] as const)
      }),
    ),
    on(Checks.MemberDone).update(EscalatingPreflight, log("MemberDone")),
    on(Checks.MemberError).update(EscalatingPreflight, log("MemberError")),
    on(Checks.Done, Reviewed, ({ event }) => ({ results: event.value })),
    on(Abort, Aborted),
    on(Rearm, Unsupervised).reenter().update(EscalatingPreflight, capture),
  ])
}
export const EscalatingPreflightChart = Statechart.make(EscalatingPreflight, {
  accepts: [SetDesired, Rearm, Abort],
})
const escalatingChecks = EscalatingPreflightChart.at(EscalatingPreflight).select(Query.option(Checks))

type Policy = "Record" | "Halt" | "Escalate"
export interface BatchLab {
  readonly run: Simulator.Simulator<typeof SupervisedPreflightChart | typeof EscalatingPreflightChart>
  readonly policy: Policy
  readonly diagnostic?: string
}

export function startBatch(policy: Policy = "Record"): BatchLab {
  if (policy === "Escalate")
    return { policy, run: Effect.runSync(Simulator.make(EscalatingPreflightChart)) }
  const run = Effect.runSync(Simulator.make(SupervisedPreflightChart))
  return {
    policy,
    run: policy === "Halt" ? Result.getOrThrow(run.send(SetDefectMode.make({ exitOnDefect: true }))) : run,
  }
}

export function describeExit(exit: Exit.Exit<string, string>) {
  if (Exit.isSuccess(exit))
    return { status: "Success", code: "Exit.succeed(" + JSON.stringify(exit.value) + ")" }
  const defect = Cause.hasDies(exit.cause)
  const method = defect ? "die" : "fail"
  return {
    status: defect ? "Defect" : "Failure",
    code: "Exit." + method + "(" + JSON.stringify(Cause.squash(exit.cause)) + ")",
  }
}

export function readBatch({ run: { snapshot, trace }, policy }: BatchLab) {
  const escalates = policy === "Escalate"
  const { desired, memberLog } = Option.getOrThrow(snapshot.at(escalates ? EscalatingPreflight : Preflight))
  const optional = Option.getOrThrow(
    Selection.option(escalates ? escalatingChecks : optionalChecks, snapshot),
  )
  const reviewed = Option.getOrUndefined(snapshot.at(Reviewed))?.results
  const halted = escalates ? undefined : Option.getOrUndefined(snapshot.at(Halted))
  const phase =
    snapshot._tag === "Escalated"
      ? "Escalated"
      : reviewed
        ? "Reviewed"
        : halted
          ? "Halted"
          : Option.isSome(optional)
            ? "Checking"
            : "Aborted"
  const active = phase === "Checking" && escalates ? "Unsupervised" : phase
  const members = Option.isSome(optional)
    ? Object.entries(optional.value).map(([key, { ref, exit }]) => ({
        key,
        ref,
        exit: Option.getOrUndefined(exit),
      }))
    : Object.entries(reviewed ?? {}).map(([key, exit]) => ({ key, ref: undefined, exit }))
  const captured = members.map(({ key }) => key)
  const drift =
    phase === "Checking" &&
    (desired.length !== captured.length || desired.some((key, i) => key !== captured[i]))
  const triggers =
    trace.at(-1)?.step?.trace?.map(({ trigger }) => {
      const [kind, name, channel] = trigger.split(":")
      if (trigger === "boot") return snapshot.program.chart.name
      return kind === "w" ? Checks.name + "." + channel : kind === "e" ? name : trigger
    }) ?? []
  return {
    desired,
    captured,
    drift,
    memberLog,
    optional,
    reviewed,
    halted,
    phase,
    active,
    members,
    triggers,
    seq: snapshot.seq,
  }
}

export function stepBatch(lab: BatchLab, command: string): BatchLab {
  const { run, policy } = lab
  if (command === "Reset") return startBatch()
  const { phase, desired } = readBatch(lab)
  if (command === "Record" || command === "Halt" || command === "Escalate") {
    if (command === policy) return lab
    if (command === "Escalate" || policy === "Escalate") return startBatch(command)
    return {
      policy: command,
      run:
        phase === "Checking"
          ? Result.getOrThrow(run.send(SetDefectMode.make({ exitOnDefect: command === "Halt" })))
          : run,
    }
  }
  if (phase === "Escalated") return lab
  if (command === "Toggle") {
    const keys = desired.includes("webhooks")
      ? desired.filter((k) => k !== "webhooks")
      : [...desired, "webhooks"]
    return { policy, run: Result.getOrThrow(run.send(SetDesired.make({ keys }))) }
  }
  if (command === "Rearm" || command === "Empty" || command === "Duplicate") {
    // Edit and capture in one decision. A rejected capture cannot commit even the desired keys.
    const keys = command === "Empty" ? [] : command === "Duplicate" ? ["auth", "auth"] : desired
    const next = run.send(Rearm.make({ keys, exitOnDefect: policy === "Halt" }))
    if (Result.isFailure(next) && next.failure._tag === "DuplicateMember" && "detail" in next.failure)
      return {
        policy,
        run,
        diagnostic: `Rearm([${keys.map((key) => JSON.stringify(key)).join(", ")}]) → ${next.failure._tag}: ${next.failure.detail}`,
      }
    return { policy, run: Result.getOrThrow(next) }
  }
  if (phase !== "Checking") return lab
  if (command === "Abort") return { policy, run: Result.getOrThrow(run.send(Abort.make({}))) }
  const [action, key] = command.split(":")
  if (!key || !run.snapshot.activities.some((m) => m.key === key && m.status === "Running")) return lab
  if (action === "Done") return { policy, run: Result.getOrThrow(run.resolve(Checks, "200 OK", { key })) }
  if (action === "Fail" || action === "Die")
    return {
      policy,
      run: Result.getOrThrow(
        run.reject(Checks, action === "Die" ? Cause.die("crash") : Cause.fail("rate_limited"), { key }),
      ),
    }
  return lab
}
