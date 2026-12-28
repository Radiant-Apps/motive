/**
 * @module
 *
 * Type contract tests for renderer-neutral ReadModel anatomy and inspection.
 */
import type { Engine } from "@radiantops/motive/driver"
import type { Head, Step, MemberRow } from "@radiantops/motive-storage"
import type { DateTime, Option } from "effect"
import type * as Schema from "effect/Schema"
import { expectTypeOf, test } from "vitest"
import type * as ReadModel from "../src/ReadModel.js"

declare const model: ReadModel.StatechartReadModel
declare const state: ReadModel.StateFact
declare const views: ReadModel.NowView
declare const candidate: ReadModel.CandidateFact

test("the configured root is the sole public owner of chart declaration facts", () => {
  expectTypeOf(model.chartName).toBeString()
  expectTypeOf(model.root.identity.id).toBeString()
  expectTypeOf(model.root.identity.path).toBeString()
  expectTypeOf(model.root.anatomy.initialPaths).toEqualTypeOf<ReadonlyArray<string>>()
  expectTypeOf(model.root.anatomy.contracts).toEqualTypeOf<ReadModel.StateContractsFact | undefined>()

  // @ts-expect-error -- the flat read model has no implicit-document state list
  expectTypeOf(model.states).toBeNever()
  // @ts-expect-error -- exact optional contracts replaced the lossy boolean
  expectTypeOf(state.anatomy.hasData).toBeNever()
})

test("structured Now inspection retains semantic facts and honest optional evidence", () => {
  expectTypeOf(views.configuration).toEqualTypeOf<ReadonlyArray<ReadModel.ConfigurationFact>>()
  expectTypeOf(views.data).toEqualTypeOf<ReadonlyArray<ReadModel.DataFact>>()
  expectTypeOf(views.timers).toEqualTypeOf<ReadonlyArray<ReadModel.ArmedTimerFact>>()
  expectTypeOf<ReadModel.NowView["timers"][number]["remainingMillis"]>().toEqualTypeOf<
    Option.Option<number>
  >()
  expectTypeOf<ReadModel.NowView["activities"][number]["attempt"]>().toEqualTypeOf<Option.Option<number>>()
  expectTypeOf<ReadModel.NowView["childFamilies"][number]["exit"]>().toEqualTypeOf<
    Option.Option<Schema.Json>
  >()
})

test("macrostep vocabulary exposes its projections and facts", () => {
  expectTypeOf<ReturnType<typeof ReadModel.projectSelectedMacrostep>>().toEqualTypeOf<
    ReadModel.Projection<ReadModel.SelectedMacrostep>
  >()
  expectTypeOf<ReturnType<typeof ReadModel.projectMacrostepPosition>>().toEqualTypeOf<
    ReadModel.Projection<ReadModel.MacrostepPosition>
  >()
  expectTypeOf<ReturnType<typeof ReadModel.projectStepCandidates>>().toEqualTypeOf<
    ReadModel.Projection<ReadonlyArray<ReadModel.CandidateFact>>
  >()
  expectTypeOf<ReturnType<typeof ReadModel.findElement>>().toEqualTypeOf<
    Option.Option<ReadModel.StateFact | ReadModel.TransitionFact>
  >()
})

test("selected macrosteps retain effects, retry, and complete arming facts", () => {
  expectTypeOf<typeof ReadModel.SelectedMacrostep.Type.effects>().toEqualTypeOf<
    ReadonlyArray<ReadModel.PlanFact>
  >()
  expectTypeOf<typeof ReadModel.SelectedMacrostep.Type.retry>().toEqualTypeOf<
    Option.Option<ReadModel.RetryFact>
  >()
  expectTypeOf<typeof ReadModel.ScheduleFact.Type.armed>().toEqualTypeOf<
    ReadonlyArray<ReadModel.TimerArmedFact>
  >()
  expectTypeOf<typeof ReadModel.ScheduleFact.Type.started>().toEqualTypeOf<
    ReadonlyArray<ReadModel.ActivityStartedFact>
  >()
  // @ts-expect-error -- candidate honesty forbids invented evaluation verdicts
  expectTypeOf(candidate.verdict).toBeNever()
})

test("macrostep timestamps stay UTC in memory and strings on encoded schemas", () => {
  expectTypeOf<typeof ReadModel.EventFact.Type.receivedAt>().toEqualTypeOf<DateTime.Utc>()
  expectTypeOf<typeof ReadModel.SelectedMacrostep.Type.occurredAt>().toEqualTypeOf<DateTime.Utc>()
  expectTypeOf<typeof ReadModel.MacrostepPosition.Type.occurredAt>().toEqualTypeOf<DateTime.Utc>()

  expectTypeOf<typeof ReadModel.EventFact.Encoded.receivedAt>().toEqualTypeOf<string>()
  expectTypeOf<typeof ReadModel.SelectedMacrostep.Encoded.occurredAt>().toEqualTypeOf<string>()
  expectTypeOf<typeof ReadModel.MacrostepPosition.Encoded.occurredAt>().toEqualTypeOf<string>()

  // @ts-expect-error -- semantic timestamps are never strings above the encoded boundary
  const _eventTimestamp: ReadModel.EventFact["receivedAt"] = "2026-07-13T00:00:00.000Z"
  // @ts-expect-error -- semantic timestamps are never strings above the encoded boundary
  const _selectedTimestamp: ReadModel.SelectedMacrostep["occurredAt"] = "2026-07-13T00:00:00.000Z"
  // @ts-expect-error -- semantic timestamps are never strings above the encoded boundary
  const _positionTimestamp: ReadModel.MacrostepPosition["occurredAt"] = "2026-07-13T00:00:00.000Z"
})

test("macrostep sentence variants retain their tagged runtime vocabulary", () => {
  expectTypeOf<typeof ReadModel.MacrostepPosition.Type.cause>().toEqualTypeOf<ReadModel.StepCause>()
  expectTypeOf<typeof ReadModel.MacrostepPosition.Type.outcome>().toEqualTypeOf<ReadModel.StepOutcome>()
  expectTypeOf<Extract<ReadModel.StepCause, { _tag: "Timer" }>["timerId"]>().toBeString()
  expectTypeOf<Extract<ReadModel.StepOutcome, { _tag: "Stayed" }>["stateLeaf"]>().toEqualTypeOf<
    Option.Option<string>
  >()
})

test("public timeline and storage reads fit without a driver dependency in the browser", () => {
  expectTypeOf<Engine.Row>().toExtend<ReadModel.InspectStepRow>()
  type Window = Parameters<typeof ReadModel.inspectSteps>[0]
  expectTypeOf<Head>().toExtend<Window["head"]>()
  expectTypeOf<Head>().toExtend<ReadModel.InspectHeadRow>()
  expectTypeOf<Step>().toExtend<Window["steps"][number]>()
  expectTypeOf<MemberRow>().toExtend<Window["members"][number]>()
  expectTypeOf<ReturnType<typeof ReadModel.projectInspection>>().toEqualTypeOf<
    ReadModel.Projection<ReadModel.Inspection>
  >()
  expectTypeOf<ReadModel.RetryFact["verdict"]>().toEqualTypeOf<"retrying" | "exhausted">()
  expectTypeOf<ReadModel.StepCause["_tag"]>().toEqualTypeOf<
    | "External"
    | "Timer"
    | "InvokeDone"
    | "InvokeError"
    | "Completion"
    | "Defect"
    | "MemberResult"
    | "ChildResult"
    | "Interrupt"
    | "Migration"
    | "Resource"
    | "Engine"
    | "Uncertain"
  >()
})
