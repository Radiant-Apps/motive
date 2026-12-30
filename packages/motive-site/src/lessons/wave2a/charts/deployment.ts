import { Rules, State, Statechart, States, type SnapshotOf } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const DeploymentInput = Schema.Struct({
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
  requestedBy: Schema.NonEmptyString,
  changeTicket: Schema.NonEmptyString,
})

const rolloutFields = {
  channel: Schema.NonEmptyString,
  startedBy: Schema.NonEmptyString,
  minPercent: Schema.Int,
  maxPercent: Schema.Int,
  maxErrorBps: Schema.Finite,
  dashboardUrl: Schema.NonEmptyString,
}
export const DeploymentEvent = Schema.TaggedUnion({
  RecordCheck: {},
  StartRollout: rolloutFields,
  BumpCanary: { minPercent: Schema.Int, maxPercent: Schema.Int },
  MuteAlerts: {},
  Promote: { promotedBy: Schema.NonEmptyString },
  Complete: { finishedBy: Schema.NonEmptyString },
  Rollback: { reason: Schema.NonEmptyString },
  RetryRollout: rolloutFields,
})
const { RecordCheck, StartRollout, BumpCanary, MuteAlerts, Promote, Complete, Rollback, RetryRollout } =
  DeploymentEvent.cases

export const TrafficBand = Schema.Struct({
  minPercent: Schema.Int,
  maxPercent: Schema.Int,
  maxErrorBps: Schema.FiniteFromString,
  retries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}).check(
  Schema.makeFilter(({ minPercent, maxPercent }) =>
    minPercent >= 0 && maxPercent <= 100 && minPercent <= maxPercent
      ? undefined
      : { path: ["maxPercent"], issue: "must stay within 0..100 and be >= minPercent" },
  ),
)
const rules = Rules.of<typeof Deployment>()

export class Deployment extends State.Compound<Deployment>()("Deployment", {
  deploymentId: Schema.NonEmptyString,
  service: Schema.NonEmptyString,
  commitSha: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Preflight, Rollout, Live, RolledBack])
}

export class Preflight extends State.Atomic<Preflight>()("Preflight", {
  requestedBy: Schema.NonEmptyString,
  checksPassed: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(RecordCheck).update(Preflight, ({ target }) => ({
      checksPassed: target.checksPassed + 1,
    })),
    on(StartRollout, Rollout, [
      [Rollout, ({ event }) => ({ channel: event.channel, startedBy: event.startedBy })],
      [
        Canary,
        ({ event }) => ({
          minPercent: event.minPercent,
          maxPercent: event.maxPercent,
          maxErrorBps: event.maxErrorBps,
        }),
      ],
      [Telemetry, ({ event }) => ({ dashboardUrl: event.dashboardUrl })],
    ]),
  ])
}

export class Rollout extends State.Parallel<Rollout>()("Rollout", {
  channel: Schema.NonEmptyString,
  startedBy: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Traffic, Telemetry])
  static rules = rules(this, ({ on }) => [
    on(Rollback, RolledBack, ({ event }) => ({ reason: event.reason })),
  ])
}

export class Traffic extends State.Compound<Traffic>()("Traffic") {
  static states = States.make(() => [Canary, Full])
}

export class Canary extends State.Atomic<Canary>()("Canary", TrafficBand) {
  static rules = rules(this, ({ on }) => [
    on(BumpCanary).update(Canary, ({ target, event }) => ({
      minPercent: event.minPercent,
      maxPercent: event.maxPercent,
      retries: target.retries + 1,
    })),
    on(Promote, Full, ({ event }) => ({ promotedBy: event.promotedBy })),
  ])

  get span(): number {
    return this.maxPercent - this.minPercent
  }
}

export class Full extends State.Atomic<Full>()("Full", {
  promotedBy: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(Complete, Live, ({ event }) => ({ finishedBy: event.finishedBy })),
  ])
}

export class Telemetry extends State.Atomic<Telemetry>()("Telemetry", {
  dashboardUrl: Schema.NonEmptyString,
  alertsMuted: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [on(MuteAlerts).update(Telemetry, () => ({ alertsMuted: true }))])
}

export class Live extends State.Atomic<Live>()("Live", { finishedBy: Schema.NonEmptyString }) {}

export class RolledBack extends State.Atomic<RolledBack>()("RolledBack", {
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(RetryRollout, Rollout, [
      [Rollout, ({ event }) => ({ channel: event.channel, startedBy: event.startedBy })],
      [
        Canary,
        ({ event }) => ({
          minPercent: event.minPercent,
          maxPercent: event.maxPercent,
          maxErrorBps: event.maxErrorBps,
        }),
      ],
      [Telemetry, ({ event }) => ({ dashboardUrl: event.dashboardUrl })],
    ]),
  ])
}

export const DeploymentChart = Statechart.make(Deployment, {
  accepts: DeploymentEvent,
  input: DeploymentInput,
  init: ({ input, instanceId }) => [
    new Deployment({
      deploymentId: instanceId,
      service: input.service,
      commitSha: input.commitSha,
    }),
    new Preflight({ requestedBy: input.requestedBy }),
  ],
})

export function read(snapshot: SnapshotOf<typeof DeploymentChart>) {
  const deployment = snapshot.at(Deployment) // Some through every child transition
  const canary = snapshot.at(Canary) // None after Promote or Rollback
  const rollback = snapshot.at(RolledBack) // Some only during RolledBack
  return { deployment, canary, rollback }
}
