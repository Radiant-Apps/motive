import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PassScan = Schema.TaggedStruct("PassScan", { reportId: Schema.NonEmptyString })
export const FailScan = Schema.TaggedStruct("FailScan", { finding: Schema.NonEmptyString })
export const SignAudit = Schema.TaggedStruct("SignAudit", { reviewer: Schema.NonEmptyString })
export const Abort = Schema.TaggedStruct("Abort", { reason: Schema.NonEmptyString })
const rules = Rules.of<typeof Release>()

export class Release extends State.Compound<Release>()("Release", {
  version: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Gate, Shipped, Blocked, Cancelled])
  static rules = rules(this, ({ on }) => [
    on(State.done(Gate), ({ match }) =>
      match
        .when(
          [
            [Security, ScanPassed],
            [Compliance, AuditSigned],
          ],
          (then) =>
            then(Shipped, ({ event }) => ({
              reportId: event.value.Security.value.reportId,
              reviewer: event.value.Compliance.value.reviewer,
            })),
        )
        .orElse((then) => then(Blocked)),
    ),
  ])
}
export class Gate extends State.Parallel<Gate>()("Gate") {
  static states = States.make(() => [Security, Compliance])
  static rules = rules(this, ({ on }) => [on(Abort, Cancelled, ({ event }) => ({ reason: event.reason }))])
}

export class Security extends State.Compound<Security>()("Security") {
  static states = States.make(() => [ScanPending, ScanPassed, ScanFailed])
}
export class ScanPending extends State.Atomic<ScanPending>()("ScanPending") {
  static rules = rules(this, ({ on }) => [
    on(PassScan, ScanPassed, ({ event }) => ({ reportId: event.reportId })),
    on(FailScan, ScanFailed, ({ event }) => ({ finding: event.finding })),
  ])
}
export class ScanPassed extends State.Done<ScanPassed>()(
  "ScanPassed",
  Schema.Struct({ reportId: Schema.NonEmptyString }),
) {}
export class ScanFailed extends State.Error<ScanFailed>()(
  "ScanFailed",
  Schema.Struct({ finding: Schema.NonEmptyString }),
) {}

export class Compliance extends State.Compound<Compliance>()("Compliance") {
  static states = States.make(() => [AuditPending, AuditSigned])
}
export class AuditPending extends State.Atomic<AuditPending>()("AuditPending") {
  static rules = rules(this, ({ on }) => [
    on(SignAudit, AuditSigned, ({ event }) => ({ reviewer: event.reviewer })),
  ])
}
export class AuditSigned extends State.Done<AuditSigned>()(
  "AuditSigned",
  Schema.Struct({ reviewer: Schema.NonEmptyString }),
) {}

export class Shipped extends State.Done<Shipped>()(
  "Shipped",
  Schema.Struct({ reportId: Schema.NonEmptyString, reviewer: Schema.NonEmptyString }),
) {}
export class Blocked extends State.Atomic<Blocked>()("Blocked") {}
export class Cancelled extends State.Atomic<Cancelled>()("Cancelled", {
  reason: Schema.NonEmptyString,
}) {}

export const ReleaseChart = Statechart.make(Release, {
  input: Schema.Struct({ version: Schema.NonEmptyString }),
  accepts: [PassScan, FailScan, SignAudit, Abort],
  init: ({ input }) => [new Release({ version: input.version })],
})
