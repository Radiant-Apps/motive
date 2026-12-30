const root = "DoorAccess"
const operational = root + ", Operational"
const unlocked = operational + ", Unlocked"
const locked = operational + ", Locked"
const actionRead = 'StrictReadMustBeProvablyActive<"Unlocked", "rule, before any later .when">'
export const scenarios = [
  ["and", "Guard.and"],
  ["reversed", "Reversed Guard.and"],
  ["early", "Action before .when"],
  ["or", "Guard.or intersection"],
  ["presence", "Vacuous / Guard.not"],
] as const

const checks = [
  ["active", "Guard.active(Operational)", 'ActiveGuardIsVacuous<"Operational">'],
  ["inactive", "Guard.inactive(Operational)", 'InactiveGuardIsImpossible<"Operational">'],
  ["not", "Guard.not(Guard.active(Lockout))", "UseActiveOrInactive"],
  ["fix", "Guard.inactive(Lockout)", ""],
] as const

export function proof(scenario: string, choice: string) {
  if (scenario === "presence") {
    const [, condition, error] = checks.find(([key]) => key === choice) ?? checks[0]
    return {
      event: "CheckLock",
      choices: checks,
      source: locked,
      stage: "After .when",
      facts: error ? "" : locked,
      error,
      token: condition,
      code: `// Locked
static rules = rules(this, ({ on }) => [
  on(CheckLock)
    .when(${condition}),
])`,
    }
  }
  if (scenario === "or") {
    const invalid = choice === "Unlocked"
    const state = invalid ? "Unlocked" : "Operational"
    return {
      event: "CheckShift",
      choices: [
        ["Operational", "yield* Operational"],
        ["Unlocked", "yield* Unlocked"],
      ] as const,
      source: root,
      stage: "Branch 1 ∩ Branch 2",
      facts: operational,
      error: invalid ? actionRead : "",
      token: "yield* " + state,
      code: `// DoorAccess
on(CheckShift)
  .when(Guard.or(
    Guard.active(Unlocked),
    Guard.active(Locked),
  ))
  .emit(${invalid ? "SessionAudited, buildAuditRecord" : "ShiftChecked, readShift"})
// ${invalid ? "buildAuditRecord" : "readShift"} reads: yield* ${state}`,
    }
  }
  const reversed = scenario === "reversed"
  const early = scenario === "early"
  return {
    event: "AuditSession",
    choices: [],
    source: operational,
    stage: early ? "Before .when" : reversed ? "At clause 1" : "After clause 1",
    facts: early || reversed ? operational : unlocked,
    error: reversed ? 'StrictReadMustBeProvablyActive<"Unlocked", "guard">' : early ? actionRead : "",
    token: early ? "buildAuditRecord" : reversed ? "matchesActiveBadge" : "yield* Unlocked",
    code: early
      ? `// Operational
on(AuditSession)
  .emit(SessionAudited, buildAuditRecord)
  .when(Guard.active(Unlocked))
// buildAuditRecord reads: yield* Unlocked`
      : `// Operational
on(AuditSession)
  .when(Guard.and(
    ${reversed ? "matchesActiveBadge" : "Guard.active(Unlocked)"},
    ${reversed ? "Guard.active(Unlocked)" : "matchesActiveBadge"},
  ))
  .emit(SessionAudited, buildAuditRecord)
// matchesActiveBadge reads: yield* Unlocked`,
  }
}
