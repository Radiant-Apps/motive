import { HistoryDefault, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Events = Schema.TaggedUnion({
  ResumeOrdinary: {},
  ResumeShallow: {},
  ResumeDeep: {},
  AdvanceLegal: {},
  AdvanceSecurity: {},
  Pause: {},
})
const { ResumeOrdinary, ResumeShallow, ResumeDeep, AdvanceLegal, AdvanceSecurity, Pause } = Events.cases
const rules = Rules.of<typeof ReleaseDesk>()

class ReleaseDesk extends State.Compound<ReleaseDesk>()("ReleaseDesk") {
  static states = States.make(() => [Intake, Reviewing, Suspended])
}

class Intake extends State.Atomic<Intake>()("Intake") {
  static rules = rules(this, ({ on }) => [
    on(ResumeOrdinary, Reviewing),
    on(ResumeShallow, ShallowDesk),
    on(ResumeDeep, DeepDesk),
  ])
}

class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
  static states = States.make(() => [Legal, Security, ShallowDesk, DeepDesk])
  static rules = rules(this, ({ on }) => [on(Pause, Suspended)])
}

export class Legal extends State.Compound<Legal>()("Legal", {
  reviewer: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("unassigned"))),
}) {
  static states = States.make(() => [LegalQueue, LegalReview])
}

class LegalQueue extends State.Atomic<LegalQueue>()("LegalQueue") {
  static rules = rules(this, ({ on }) => [
    on(AdvanceLegal, LegalReview, () => ({ note: "NDA checked" })).update(Legal, () => ({
      reviewer: "Ada",
    })),
  ])
}

export class LegalReview extends State.Atomic<LegalReview>()("LegalReview", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Pending review"))),
}) {}

export class Security extends State.Compound<Security>()("Security", {
  profile: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("baseline"))),
}) {
  static states = States.make(() => [SecurityQueue, SecurityAudit])
}

class SecurityQueue extends State.Atomic<SecurityQueue>()("SecurityQueue") {
  static rules = rules(this, ({ on }) => [
    on(AdvanceSecurity, SecurityAudit, () => ({ ticket: "SEC-14" })).update(Security, () => ({
      profile: "strict",
    })),
  ])
}

export class SecurityAudit extends State.Atomic<SecurityAudit>()("SecurityAudit", {
  ticket: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("SEC-00"))),
}) {}

class ShallowDesk extends State.ShallowHistory()("ShallowDesk") {
  static default = HistoryDefault.make(this, () => LegalReview)
}

class DeepDesk extends State.DeepHistory()("DeepDesk") {
  static default = HistoryDefault.make(this, () => SecurityAudit)
}

class Suspended extends State.Atomic<Suspended>()("Suspended") {
  static rules = rules(this, ({ on }) => [
    on(ResumeOrdinary, Reviewing),
    on(ResumeShallow, ShallowDesk),
    on(ResumeDeep, DeepDesk),
  ])
}

class LegalFirst extends State.Compound<LegalFirst>()("LegalFirst") {
  static states = States.make(() => [Intake, Reviewing, Suspended], {
    initial: () => LegalReview,
  })
}

class BothReviews extends State.Compound<BothReviews>()("BothReviews") {
  static states = States.make(() => [Intake, Reviewing, Suspended], {
    initial: () => [LegalReview, SecurityAudit],
  })
}

export const desks = {
  Default: Statechart.make(ReleaseDesk, { accepts: Events }),
  Single: Statechart.make(LegalFirst, { accepts: Events }),
  Both: Statechart.make(BothReviews, { accepts: Events }),
}
