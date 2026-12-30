import {
  Statechart,
  StatechartEngine,
  type ChartNotRegistered,
  type InstanceEnded,
  type SendResult,
  type StartAck,
  type SnapshotOf,
  type StatechartClient,
} from "@radiantops/motive"
import { Deferred, Effect, Layer, Option } from "effect"
import {
  AwaitingOfficerReview,
  Clear,
  Flagged,
  IdentityCheckChart,
  RunSanctionsCheck,
  Screening,
  type ScreeningReport,
} from "./identityCheck.js"
import { OnboardingChart, Submitted, Verification } from "./onboarding.js"

export type Mode = "lifecycle" | "registration"
type Receipt = StartAck | SendResult | InstanceEnded | ChartNotRegistered
export interface Lab {
  readonly parent: SnapshotOf<typeof OnboardingChart> | undefined
  readonly child: SnapshotOf<typeof IdentityCheckChart> | undefined
  readonly timeline: readonly StatechartEngine.Row[]
  readonly activity: string | undefined
  readonly registered: boolean
  readonly receipt: Receipt | undefined
  readonly submitted: boolean
}
export const onboardingId = "onb-42"
const applicantId = "app-42"

export const openLab = Effect.fnUntraced(function* (mode: Mode) {
  const report = yield* Deferred.make<typeof ScreeningReport.Type>()
  const entered = yield* Deferred.make<void>()
  const interrupted = yield* Deferred.make<void>()
  const bindings = {
    activities: {
      RunSanctionsCheck: RunSanctionsCheck.of(() =>
        Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(report)),
          Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
        ),
      ),
    },
  }
  const parentLayer = OnboardingChart.toLayer()
  const charts =
    mode === "lifecycle" ? Layer.mergeAll(parentLayer, IdentityCheckChart.toLayer(bindings)) : parentLayer
  const context = yield* Layer.build(charts.pipe(Layer.provideMerge(StatechartEngine.layerMemory)))
  const make = yield* OnboardingChart.client.pipe(Effect.provideContext(context))
  const onboarding = make(Statechart.id(onboardingId))
  let registered = mode === "lifecycle"
  let started = false
  let receipt: Receipt | undefined
  // Keep the original mailbox after the parent unmounts the occurrence.
  let verification: StatechartClient.ChildClient<typeof Verification> | undefined
  return Effect.fnUntraced(function* (action: string) {
    if (!started && (action === "Start" || (action === "start" && mode === "lifecycle"))) {
      receipt = yield* onboarding.start({ applicantId })
      started = true
    } else if (started && !verification) {
      if (action === "Register" && !registered) {
        yield* IdentityCheckChart.register(bindings).pipe(Effect.provideContext(context))
        registered = true
        receipt = undefined
      } else if (action === "Begin" || action === "Retry") {
        receipt = yield* onboarding.send
          .BeginVerification()
          .pipe(Effect.catchTag("ChartNotRegistered", Effect.succeed))
        if (receipt._tag === "Handled") {
          verification = yield* onboarding.child(Verification)
          yield* Deferred.await(entered)
        }
      }
    } else if (verification && mode === "lifecycle") {
      const frame = yield* verification.snapshot
      if (action === "Late" && frame._tag === "Cancelled") {
        receipt = yield* verification.send
          .ApproveReview({ officer: "Dana" })
          .pipe(Effect.catchTag("InstanceEnded", Effect.succeed))
      } else if (action === "Withdraw" && frame._tag === "Running") {
        receipt = yield* onboarding.send.WithdrawApplication({ reason: "Applicant withdrew" })
        yield* verification.awaitTerminal
        if (Option.isSome(frame.at(Screening))) yield* Deferred.await(interrupted)
      } else if (
        frame._tag === "Running" &&
        (action === "Clear" || action === "Flagged") &&
        Option.isSome(frame.at(Screening))
      ) {
        const referenceId = "chk-" + Option.getOrThrow(frame.at(Screening)).applicantId
        const result =
          action === "Clear"
            ? Clear.make({ referenceId })
            : Flagged.make({ referenceId, reason: "Name match requires officer review" })
        yield* Deferred.succeed(report, result)
        receipt = undefined
        if (action === "Flagged")
          yield* verification.awaitPresent(IdentityCheckChart.at(AwaitingOfficerReview))
        else yield* onboarding.awaitTerminal
      } else if (
        frame._tag === "Running" &&
        (action === "Approve" || action === "Decline") &&
        Option.isSome(frame.at(AwaitingOfficerReview))
      ) {
        receipt =
          action === "Approve"
            ? yield* verification.send.ApproveReview({ officer: "Dana" })
            : yield* verification.send.DeclineReview({ reason: "Name match confirmed" })
        yield* onboarding.awaitTerminal
      }
    }

    const parent = started ? yield* onboarding.snapshot : undefined
    const timeline = started ? (yield* onboarding.timeline()).entries : []
    const child = verification ? yield* verification.snapshot : undefined
    const activity = !child
      ? undefined
      : (yield* Deferred.isDone(interrupted))
        ? "Interrupted"
        : (yield* Deferred.isDone(report))
          ? "Completed"
          : child.activities[0]?.status
    const lab: Lab = {
      parent,
      child,
      timeline,
      activity,
      registered,
      receipt,
      submitted: !!parent && Option.isSome(parent.at(Submitted)),
    }
    return lab
  })
})
