import type { DocBlock } from "../../contracts.js"

export const recordOwner = `.update(Incident, ({ target }) => ({
  previousOwner: target.owner,
  revision: target.revision + 1,
}))`
export const overwrite = ".update(Incident, ({ event }) => ({ owner: event.owner }))"
export const transition = "on(Escalate, Escalated, ({ event }) => ({ reason: event.reason }))"
export const ancestor = `${transition}
  .update(Incident, ({ state, target, event }) => ({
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
  runbook: Schema.NonEmptyString.pipe(Schema.withConstructorDefault(Effect.succeed("DB-07"))),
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
  owner = "",
  parameter = "",
): DocBlock {
  const code = `import { ${owner ? "Guard, " : ""}Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

${events[event]}
${filename === "update-exit.ts" ? events.Reassign + "\n" : ""}${timer}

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
  accepts: [${event}],
})`
  const revealLine = code.split("\n").findIndex((line) => line.includes("static rules")) + 1
  return {
    _tag: "Code",
    language: "ts",
    filename,
    code,
    revealLine,
    expand: filename !== "update-explicit.ts",
  }
}

export const explicit = program(
  "update-explicit.ts",
  "Reassign",
  `patch
  // Explicit patch: updates only owner, preserves every other field on Incident
  ? on(Reassign)${overwrite}
  // Bare handler: commits Handled, leaves Incident.owner unchanged
  : on(Reassign),`,
  "",
  "patch: boolean = true",
)
export const order = program(
  "update-order.ts",
  "Reassign",
  `snapshotFirst
  // Order A: record previousOwner first, then overwrite owner
  ? on(Reassign)
${indent(recordOwner, 6)}
      ${overwrite}
  // Order B: overwrite owner first, then read target.owner
  : on(Reassign)
      ${overwrite}
${indent(recordOwner, 6)},`,
  "",
  "snapshotFirst: boolean = true",
)
export const escalate = program("update-ancestor.ts", "Escalate", ancestor + ",")
export const exit = program(
  "update-exit.ts",
  "Escalate",
  `${transition},
// Rejected (UpdateTargetMustRemainActive): Mitigating exits on Escalate -> Escalated
${commented(exiting + ",")}
// Rejected (UpdateTargetMustRemainActive): .reenter() exits and rebuilds Mitigating
${commented(`on(Reassign, Mitigating, ({ event }) => ({ runbook: event.runbook }))
  .update(Mitigating, ({ event }) => ({ runbook: event.runbook }))
  .reenter(),`)}`,
)
export const guard = program(
  "update-guard.ts",
  "LogNote",
  "",
  `// Valid: Guard.active(Mitigating) proves the strict read, while .update() patches Incident
${read},
// Rejected (UpdateTargetMustBeActive): a guard proof does not authorize patching a child
${commented(write + ",")}`,
)
export const bump = program(
  "update-severity.ts",
  "BumpSeverity",
  `// BumpSeverity accepts any integer. Incident.severity requires an integer in 1..4.
on(BumpSeverity)
  .update(Incident, ({ target }) => ({ revision: target.revision + 1 }))
  .update(Incident, ({ target, event }) => ({ severity: target.severity + event.delta }))
  .restart(CheckInTimer),`,
)
