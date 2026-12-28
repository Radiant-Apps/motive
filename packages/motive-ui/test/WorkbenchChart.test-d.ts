import type {
  Activity,
  Rules,
  Selection,
  SendResult,
  Simulator,
  Statechart,
  Timer,
} from "@radiantops/motive"
import { Query } from "@radiantops/motive"
import type { Effect, Option } from "effect"
import { expectTypeOf, test } from "vitest"
import { type Command, type Layout, WorkbenchChart as W, type WorkbenchFact as Fact } from "../src/index.js"

type Chart = typeof W.chart
type Client = Statechart.Client<Chart>
type Commands = Client["send"]

test("dispatch exposes exactly the public commands and host facts, retaining class identity", () => {
  type Public = Command.WorkbenchCommand | Fact.WorkbenchFact
  expectTypeOf<Statechart.EventOf<Chart>>().toEqualTypeOf<Public>()
  expectTypeOf<keyof Commands>().toEqualTypeOf<Public["_tag"]>()
  expectTypeOf<Commands["SelectMacrostep"]>().toEqualTypeOf<
    Statechart.Command<typeof Command.SelectMacrostep>
  >()
  expectTypeOf<Parameters<Commands["SelectMacrostep"]>[0]>().toEqualTypeOf<{ readonly seq: number }>()
  expectTypeOf<Parameters<Commands["Focus"]>[0]["id"]>().toEqualTypeOf<Layout.SemanticId>()
  expectTypeOf<
    Effect.Success<ReturnType<Commands["SelectPreviousMacrostep"]>>
  >().toEqualTypeOf<SendResult>()
})

test("the registration requires all four activities and the relative playback timer", () => {
  type Work = Rules.TableOf<typeof W.Workbench>["work"]
  type Readers = Extract<Work, { unit: Activity.Any }>["unit"]
  type Clock = Extract<Work, { unit: Timer.Timer }>["unit"]
  expectTypeOf<Readers["tag"]>().toEqualTypeOf<
    "CatchUp" | "ResolveWindow" | "ResolveScrubWindow" | "ResolvePlaybackWindow"
  >()
  expectTypeOf<Clock>().toEqualTypeOf<typeof W.PlaybackCadence>()
  expectTypeOf<keyof Simulator.MakeOptions<Chart>["timers"]>().toEqualTypeOf<"PlaybackCadence">()
  type Reader = typeof W.ResolveWindow | typeof W.ResolveScrubWindow | typeof W.ResolvePlaybackWindow
  expectTypeOf<Activity.ActivityInputOf<Reader>>().toEqualTypeOf<{ readonly pendingSeq: number }>()
  expectTypeOf<Activity.ActivitySuccessOf<Reader>>().toEqualTypeOf<{
    readonly fromSeq: number
    readonly toSeq: number
  }>()
  expectTypeOf<Activity.Failure<Reader["spec"]>>().toEqualTypeOf<Fact.RowResolutionError>()
  expectTypeOf<Activity.Failure<typeof W.CatchUp.spec>>().toEqualTypeOf<W.CatchUpFailed>()
  expectTypeOf<Activity.ActivityInputOf<typeof W.CatchUp>>().toEqualTypeOf<undefined>()
})

test("selections distinguish the pending cursor, the visible pin and optional focus", () => {
  const cursor = W.chart.at(W.Resolving).select(
    Query.gen(function* () {
      const { pendingSeq, pendingOrigin, pendingTarget, selectedSeq } = yield* W.Workbench
      return { pendingSeq, pendingOrigin, pendingTarget, selectedSeq }
    }),
  )
  const availability = W.chart.at(W.Availability).select()
  const focus = W.chart.select(Query.option(W.Focused))
  expectTypeOf<Selection.ResultOf<typeof cursor>>().toEqualTypeOf<{
    pendingSeq: number
    pendingOrigin: "FromHead" | "FromPinned"
    pendingTarget: "pin" | "live"
    selectedSeq: number
  }>()
  expectTypeOf<Selection.ResultOf<typeof availability>["substate"]>().toEqualTypeOf<
    W.CatchingUp | W.Ready | W.Reconnecting | W.OwnerDeposed
  >()
  expectTypeOf<Selection.ResultOf<typeof focus>>().toEqualTypeOf<Option.Option<W.Focused>>()
})
