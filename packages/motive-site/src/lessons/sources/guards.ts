// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  doorAccess: `import { Guard, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterPin = Schema.TaggedStruct("EnterPin", {
  pin: Schema.String,
  clearance: Schema.Int,
  badgeId: Schema.String,
})
export const Lock = Schema.TaggedStruct("Lock", {})
export const ResetLockout = Schema.TaggedStruct("ResetLockout", {})
export const AuditSession = Schema.TaggedStruct("AuditSession", { badgeId: Schema.String })
export const CheckShift = Schema.TaggedStruct("CheckShift", {})
export const CheckLock = Schema.TaggedStruct("CheckLock", {})
const SessionAudited = Schema.TaggedStruct("SessionAudited", {
  doorId: Schema.String,
  badgeId: Schema.String,
  clearance: Schema.Int,
})
const ShiftChecked = Schema.TaggedStruct("ShiftChecked", { shift: Schema.String })

const policy = {
  doorId: Schema.String,
  expectedPin: Schema.String,
  overridePin: Schema.String,
  minClearance: Schema.Int,
  maxAttempts: Schema.Int,
}
const rules = Rules.of<typeof DoorAccess>()

const matchesStandardAccess = Query.gen(function* () {
  const event = yield* Query.event(EnterPin)
  const door = yield* DoorAccess
  return event.pin === door.expectedPin && event.clearance >= door.minClearance
})
const recordsFailedAttempt = Query.gen(function* () {
  const { pin } = yield* Query.event(EnterPin)
  const door = yield* DoorAccess
  return pin !== door.expectedPin && pin !== door.overridePin
})
const tripsLockout = Query.gen(function* () {
  return (
    (yield* recordsFailedAttempt) && (yield* Locked).failedAttempts + 1 >= (yield* DoorAccess).maxAttempts
  )
})

const matchesOverridePin = Query.gen(function* () {
  const event = yield* Query.event(EnterPin)
  return event.pin === (yield* DoorAccess).overridePin
})
const hasClearance = Query.fn(function* (minimum: number) {
  return (yield* Query.event(EnterPin)).clearance >= minimum
})
const supervisorOverride = Guard.and(matchesOverridePin, hasClearance(4))
const sessionData = Query.gen(function* () {
  const { badgeId, clearance } = yield* Query.event(EnterPin)
  return { badgeId, clearance }
})

export const matchesActiveBadge = Query.gen(function* () {
  return (yield* Unlocked).badgeId === (yield* Query.event(AuditSession)).badgeId
})
const buildAuditRecord = Query.gen(function* () {
  const door = yield* DoorAccess
  const session = yield* Unlocked
  return { doorId: door.doorId, badgeId: session.badgeId, clearance: session.clearance }
})
const readShift = Query.gen(function* () {
  return { shift: (yield* Operational).shift }
})

export class DoorAccess extends State.Compound<DoorAccess>()("DoorAccess", policy) {
  static states = States.make(() => [Operational, Lockout])
  static rules = rules(this, ({ on }) => [
    on(CheckShift)
      .when(Guard.or(Guard.active(Unlocked), Guard.active(Locked)))
      .emit(ShiftChecked, readShift),
    // StrictReadMustBeProvablyActive<"Unlocked", "rule, before any later .when">
    // on(CheckShift).when(Guard.or(Guard.active(Unlocked), Guard.active(Locked))).emit(SessionAudited, buildAuditRecord),
  ])
}
export class Operational extends State.Compound<Operational>()("Operational", {
  shift: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("day"))),
}) {
  static states = States.make(() => [Locked, Unlocked])
  static rules = rules(this, ({ on }) => [
    on(EnterPin, Unlocked, sessionData).when(supervisorOverride),
    on(AuditSession)
      .when(Guard.and(Guard.active(Unlocked), matchesActiveBadge))
      .emit(SessionAudited, buildAuditRecord),
    // StrictReadMustBeProvablyActive<"Unlocked", "guard">
    // on(AuditSession).when(Guard.and(matchesActiveBadge, Guard.active(Unlocked))),
    // StrictReadMustBeProvablyActive<"Unlocked", "rule, before any later .when">
    // on(AuditSession).emit(SessionAudited, buildAuditRecord).when(Guard.active(Unlocked)),
  ])
}
export class Locked extends State.Atomic<Locked>()("Locked", {
  failedAttempts: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(EnterPin, Unlocked, sessionData).when(matchesStandardAccess),
    on(EnterPin, Lockout, ({ state }) => ({
      failedAttempts: state.failedAttempts + 1,
    })).when(tripsLockout),
    on(EnterPin)
      .when(recordsFailedAttempt)
      .update(Locked, ({ state }) => ({ failedAttempts: state.failedAttempts + 1 })),
    on(CheckLock).when(Guard.inactive(Lockout)),
    // ActiveGuardIsVacuous<"Operational">
    // on(CheckLock).when(Guard.active(Operational)),
    // InactiveGuardIsImpossible<"Operational">
    // on(CheckLock).when(Guard.inactive(Operational)),
    // UseActiveOrInactive
    // on(CheckLock).when(Guard.not(Guard.active(Lockout))),
    // StateCannotComplete
    // on(CheckLock).when(Guard.done(Operational)),
  ])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked", {
  badgeId: Schema.String,
  clearance: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [on(Lock, Locked)])
}
export class Lockout extends State.Atomic<Lockout>()("Lockout", { failedAttempts: Schema.Int }) {
  static rules = rules(this, ({ on }) => [on(ResetLockout, Operational)])
}

export const DoorAccessChart = Statechart.make(DoorAccess, {
  input: Schema.Struct(policy),
  init: ({ input }) => [new DoorAccess(input)],
  accepts: [EnterPin, Lock, ResetLockout, AuditSession, CheckShift, CheckLock],
})`,
  dualCustody: `import { Guard, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const ApprovePrimary = Schema.TaggedStruct("ApprovePrimary", {})
const ApproveEscort = Schema.TaggedStruct("ApproveEscort", {})
const RemindPrimary = Schema.TaggedStruct("RemindPrimary", {})
const rules = Rules.of<typeof DualCustody>()

class DualCustody extends State.Parallel<DualCustody>()("DualCustody") {
  static states = States.make(() => [PrimaryCheck, EscortCheck])
  static rules = rules(this, ({ on }) => [on(RemindPrimary).when(Guard.not(Guard.done(PrimaryCheck)))])
}
class PrimaryCheck extends State.Compound<PrimaryCheck>()("PrimaryCheck") {
  static states = States.make(() => [AwaitingPrimary, PrimaryApproved])
}
class AwaitingPrimary extends State.Atomic<AwaitingPrimary>()("AwaitingPrimary") {
  static rules = rules(this, ({ on }) => [on(ApprovePrimary, PrimaryApproved)])
}
class PrimaryApproved extends State.Done<PrimaryApproved>()("PrimaryApproved") {}
class EscortCheck extends State.Compound<EscortCheck>()("EscortCheck") {
  static states = States.make(() => [AwaitingEscort, EscortApproved])
}
class AwaitingEscort extends State.Atomic<AwaitingEscort>()("AwaitingEscort") {
  static rules = rules(this, ({ on }) => [on(ApproveEscort, EscortApproved).when(Guard.done(PrimaryCheck))])
}
class EscortApproved extends State.Done<EscortApproved>()("EscortApproved") {}

export const DualCustodyChart = Statechart.make(DualCustody, {
  accepts: [ApprovePrimary, ApproveEscort, RemindPrimary],
})`,
  keypad01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(EnterCode, Unlocked)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode] })`,
  keypad02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [
    on(EnterCode, Unlocked).when(({ event }) => event.code === "1234"),
  ])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode] })`,
  keypad03: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
const rules = Rules.of<typeof Keypad>()
const codeMatches = Query.gen(function* () {
  const event = yield* Query.event(EnterCode)
  const keypad = yield* Keypad
  return event.code === keypad.accessCode
})

export class Keypad extends State.Compound<Keypad>()("Keypad", {
  accessCode: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("1234"))),
}) {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(EnterCode, Unlocked).when(codeMatches)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode] })`,
}
