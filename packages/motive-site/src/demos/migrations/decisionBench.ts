import { Migration, Selection, Simulator, Violation, type Snapshot } from "@radiantops/motive"
import { Delivery, Kernel } from "@radiantops/motive/driver"
import { Cause, DateTime, Effect, Exit, Option, Result, Schema } from "effect"
import * as V1 from "../../lessons/charts/decisionV1.js"
import * as V2 from "../../lessons/charts/decisionV2.js"

export const presets = ["Deferred (active work)", "Paused (deep history)", "Round 0 draft"] as const
export const actions = ["retain", "replace", "cancel", "omit"] as const
export const histories = ["History.clear", "History.carry", "Copy array (bug)"] as const
export const statuses = ["Running", "Retrying"] as const
export const Choices = Schema.Struct({
  preset: Schema.Literals(presets),
  timer: Schema.Literals(actions),
  activity: Schema.Literals(actions),
  history: Schema.Literals(histories),
  status: Schema.Literals(statuses),
})
export type Choices = typeof Choices.Type
export const initial: Choices = {
  preset: presets[0],
  timer: "retain",
  activity: "retain",
  history: "History.clear",
  status: "Running",
}
const startAt = DateTime.makeUnsafe("2026-09-08T10:00:00Z")
export const now = DateTime.toEpochMillis(startAt) + 12 * 60_000

// Simulator.reject delivers the final outcome. A host that has chosen to
// retry commits WaitRetry instead, before dispatching any Error rule.
function waitForRetry(frame: Snapshot.Frame) {
  const member = frame.activities[0]!
  const error = V1.FetchTimeout.make({})
  return Kernel.step(
    frame.program,
    frame,
    {
      ...member,
      _tag: "WaitRetry",
      finish: Delivery.finish(member.delivery!),
      journal: {
        policy: V1.EnrichRetry.name,
        version: V1.EnrichRetry.spec.version,
        firstFailure: error,
        evaluations: [{ at: now, error }],
        deadline: now + 60_000,
      },
    },
    { now },
  ).snapshot
}

function snapshot({ preset, status }: Choices) {
  const draft = preset === presets[2]
  const birth = Effect.runSync(
    Simulator.make(V1.DecisionV1Chart, {
      input: { cardId: "N-001", round: draft ? 0 : 2 },
      startAt,
      timers: { ReviewSla: "30 minutes" },
    }),
  )
  const card = Result.getOrThrow(birth.advanceTo(DateTime.makeUnsafe(now)))
  if (draft) return card.snapshot
  const deferred = Result.getOrThrow(card.send(V1.Defer.make({})))
  if (preset === presets[1])
    return Result.getOrThrow(deferred.send(V1.Pause.make({ reason: "Waiting on legal" }))).snapshot
  return status === "Running" ? deferred.snapshot : waitForRetry(deferred.snapshot)
}

const MigrationRejected = Schema.TaggedStruct("MigrationRejected", { reason: Schema.NonEmptyString })
const v1Root = V1.DecisionV1Chart.select()
function declaration({ timer, activity, history }: Choices) {
  return Migration.make({
    migrationId: "decision-v2-parallel-verification",
    from: V1.DecisionV1Chart,
    to: V2.DecisionV2Chart,
    rejection: MigrationRejected,
    migrate: (source) =>
      Effect.gen(function* () {
        const root = Option.getOrThrow(Selection.option(v1Root, source.snapshot)).state
        if (root.round < 1)
          return yield* Effect.fail(
            MigrationRejected.make({ reason: "Cards on round 0 cannot migrate yet" }),
          )
        const decision = new V2.Decision({ cardId: root.cardId, round: root.round })
        const paused = source.snapshot.at(V1.Paused)
        if (Option.isSome(paused)) {
          return yield* V2.DecisionV2Chart.restore({
            _tag: "Running",
            configuration: [decision, new V2.Paused({ reason: paused.value.reason })],
            history:
              history === "History.carry"
                ? source.history.map((id) => Migration.History.carry(id, V2.LastWorking))
                : Migration.History.clear(
                    history === "History.clear" ? source.history : [...source.history],
                  ),
          })
        }
        const sla = Option.getOrThrow(source.timer(V1.ReviewSla))
        const enrich = Option.getOrThrow(source.activity(V1.EnrichCard))
        return yield* V2.DecisionV2Chart.restore({
          _tag: "Running",
          configuration: [
            decision,
            new V2.Working(),
            new V2.Ready(),
            new V2.Review(),
            Option.isSome(source.snapshot.at(V1.Deferred)) ? new V2.Deferred() : new V2.InInbox(),
            new V2.FactVerification(),
            new V2.FactIdle(),
          ],
          history: Migration.History.clear(source.history),
          dispositions: [
            ...(timer === "omit"
              ? []
              : [
                  timer === "cancel"
                    ? Migration.cancel(sla)
                    : timer === "replace"
                      ? Migration.replace(sla, V2.ReviewSlaV2)
                      : Migration.retain(sla, V2.ReviewSlaV2),
                ]),
            ...(activity === "omit"
              ? []
              : [
                  activity === "cancel"
                    ? Migration.cancel(enrich)
                    : activity === "replace"
                      ? Migration.replace(enrich, V2.EnrichCardV2)
                      : Migration.retain(enrich, V2.EnrichCardV2),
                ]),
          ],
        })
      }),
  })
}

export function prepareBench(choices: Choices) {
  const source = Migration.source({ chart: V1.DecisionV1Chart, snapshot: snapshot(choices) })
  const result = Effect.runSyncExit(
    Migration.prepare(declaration(choices), source, {
      now,
      resolveTimer: ({ meta }) => Effect.succeed(DateTime.makeUnsafe(meta.receivedAt + 3_600_000)),
    }),
  )
  if (Exit.isSuccess(result)) return { source, prepared: result.value }
  const failure = Cause.squash(result.cause)
  if (Schema.is(MigrationRejected)(failure)) return { source, rejection: failure }
  if (failure instanceof Violation) return { source, violation: failure }
  throw failure
}
