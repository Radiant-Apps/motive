import type { DocBlock } from "../../contracts.js"

export const recordOwner = `.update(Incident, ({ target }) => ({
  previousOwner: target.owner,
  revision: target.revision + 1,
}))`
export const overwrite = `.update(Incident, ({ event }) => ({
  owner: event.owner,
}))`
export const transition = "on(Escalate, Escalated, ({ event }) => ({ reason: event.reason }))"
export const ancestor = `on(Escalate, Escalated, ({ event }) => ({
  reason: event.reason,
})).update(Incident, ({ state, target, event }) => ({
  owner: event.lead,
  previousOwner: target.owner,
  revision: target.revision + 1,
  lastNote: \`\${state.runbook}: \${event.reason}\`,
}))`
export const exiting = `${transition}
  .update(Mitigating, () => ({ runbook: "closed" }))`
const guarded = `on(LogNote)
  .when(Guard.active(Mitigating))`
export const read = `${guarded}
  .update(Incident, ({ event }) =>
    Query.gen(function* () {
      const active = yield* Mitigating
      return { lastNote: \`[\${active.runbook}] \${event.text}\` }
    }),
  )`
export const write = `${guarded}
  .update(Mitigating, ({ event }) => ({ runbook: event.text }))`

const events = {
  Reassign: `const Reassign = Schema.TaggedStruct("Reassign", {
  owner: Schema.NonEmptyString,
})`,
  Urgent: `const Urgent = Schema.TaggedStruct("Urgent", {})`,
  UpdateRunbook: `const UpdateRunbook = Schema.TaggedStruct("UpdateRunbook", {
  runbook: Schema.NonEmptyString,
})`,
  Escalate: `const Escalate = Schema.TaggedStruct("Escalate", {
  lead: Schema.NonEmptyString, reason: Schema.String,
})`,
  LogNote: `const LogNote = Schema.TaggedStruct("LogNote", { text: Schema.String })`,
  BumpSeverity: `const BumpSeverity = Schema.TaggedStruct("BumpSeverity", { delta: Schema.Int })`,
}
const timer = `const CheckInTimer = Timer.relative("CheckIn", {
  input: Schema.Struct({ severity: Schema.Int }),
})
const rules = Rules.of<typeof Incident>()`

const parent = `class Incident extends State.Compound<Incident>()("Incident", {
  owner: Schema.NonEmptyString.pipe(Schema.withConstructorDefault(Effect.succeed("alex"))),
  previousOwner: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  severity: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(4),
  ).pipe(Schema.withConstructorDefault(Effect.succeed(2))),
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
    Schema.withConstructorDefault(Effect.succeed(0)),
  ),
  lastNote: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Mitigating, Triaging, Escalated, Resolved])`

const indent = (code: string, spaces: number) => code.replace(/^(.+)$/gmu, " ".repeat(spaces) + "$1")
const commented = (rule: string) => rule.replace(/^/gmu, "// ")

// Keep the rejected alternatives beside their legal replacements so the
// copied module always runs. The compile tests also try the uncommented rules.
function program(
  filename: string,
  event: keyof typeof events,
  child: string,
  {
    owner = "",
    parameter = "",
    excerpt = owner || child,
    extra,
    accepts = [event],
  }: {
    owner?: string
    parameter?: string
    excerpt?: string
    extra?: keyof typeof events
    accepts?: (keyof typeof events)[]
  } = {},
): DocBlock {
  const code = `import { ${owner ? "Guard, " : ""}Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

${events[event]}
${extra ? events[extra] + "\n" : ""}${timer}

${parent}${
    owner
      ? `
  static rules = rules(this, ({ on }) => [
${indent(owner, 4)}
  ])`
      : ""
  }
}

class Mitigating extends State.Atomic<Mitigating>()("Mitigating", {
  runbook: Schema.NonEmptyString.pipe(Schema.withConstructorDefault(Effect.succeed("DB-07"))),
}) {
  static rules = rules(this, ({ arm, on }) => [
${child ? indent(child, 4) + "\n" : ""}    arm(CheckInTimer, Query.gen(function* () {
      return { severity: (yield* Incident).severity }
    })),
    on(CheckInTimer.Done),
  ])
}
class Triaging extends State.Atomic<Triaging>()("Triaging") {}
class Escalated extends State.Atomic<Escalated>()("Escalated", { reason: Schema.String }) {}
class Resolved extends State.Atomic<Resolved>()("Resolved") {}

${parameter ? "const " + parameter + "\n" : ""}export const IncidentChart = Statechart.make(Incident, {
  accepts: [${accepts.join(", ")}],
})`
  return {
    _tag: "Code",
    language: "ts",
    filename,
    code,
    ...(excerpt && { excerpt }),
    expand: false,
  }
}

export const reassign = `on(Reassign)
${indent(overwrite, 2)}`
export const explicit = program(
  "update-explicit.ts",
  "Reassign",
  `patch
  // Explicit patch: updates only owner, preserves every other field on Incident
  ? ${indent(reassign, 4).trimStart()}
  // Bare handler: commits Handled, leaves Incident.owner unchanged
  : on(Reassign),`,
  { parameter: "patch: boolean = true", excerpt: "" },
)
const urgentPatch = `.update(Incident, () => ({
    severity: 1,
  }))`
export const timerRules = {
  patch: `on(Urgent)\n  ${urgentPatch}`,
  restart: `on(Urgent)\n  ${urgentPatch}\n  .restart(CheckInTimer)`,
  reenter: `on(Urgent, Mitigating)\n  ${urgentPatch}\n  .reenter()`,
}
export const lifetime = program(
  "update-timer.ts",
  "Urgent",
  `on(UpdateRunbook).update(Mitigating, ({ event }) => ({ runbook: event.runbook })),
mode === "patch"
  ? ${indent(timerRules.patch, 4).trimStart()}
  : mode === "restart"
    ? ${indent(timerRules.restart, 6).trimStart()}
    : ${indent(timerRules.reenter, 6).trimStart()},`,
  {
    parameter: 'mode: "patch" | "restart" | "reenter" = "patch"',
    excerpt: "",
    extra: "UpdateRunbook",
    accepts: ["Urgent", "UpdateRunbook"],
  },
)

const first = `on(Reassign)
${indent(recordOwner, 2)}
${indent(overwrite, 2)}`
export const order = program(
  "update-order.ts",
  "Reassign",
  `snapshotFirst
  ? ${indent(first, 4).trimStart()}
  : on(Reassign)
${indent(overwrite, 6)}
${indent(recordOwner, 6)},`,
  { parameter: "snapshotFirst: boolean = true", excerpt: first },
)
export const escalate = program("update-ancestor.ts", "Escalate", ancestor + ",", { excerpt: ancestor })
const exitRules = `${transition},
// Rejected: Mitigating exits on Escalate.
${commented(exiting + ",")}
// Rejected: reentry also ends the current lifetime.
${commented(`on(UpdateRunbook, Mitigating, ({ event }) => ({ runbook: event.runbook }))
  .update(Mitigating, ({ event }) => ({ runbook: event.runbook }))
  .reenter(),`)}`
export const exit = program("update-exit.ts", "Escalate", exitRules, { extra: "UpdateRunbook" })
export const guard = program("update-guard.ts", "LogNote", "", {
  owner: `${read},
// Rejected: the guard proves a read, not a patch.
${commented(write + ",")}`,
})
const severity = `on(BumpSeverity)
  .update(Incident, ({ target }) => ({
    revision: target.revision + 1,
  }))
  .update(Incident, ({ target, event }) => ({
    severity: target.severity + event.delta,
  }))
  .restart(CheckInTimer)`
export const bump = program("update-severity.ts", "BumpSeverity", severity + ",", { excerpt: severity })
