import {
  Activity,
  Resource,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  Violation,
} from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

export const cases = {
  matching: "Same key, matching options",
  conflict: "Same key, mismatched options",
  distinct: "Two waiting keys",
}
type Shape = keyof typeof cases

// A separate studio keeps the pool empty so we test the input before contention.
export const inspectInput = Effect.fnUntraced(function* (shape: Shape) {
  const RenderPool = Resource.make("RenderPool", { key: Schema.String, resource: Schema.String })
  const waiting = RenderPool.Input.pipe(Resource.wait)
  const Review = Activity.make("Review", {
    input: Schema.Struct({ primary: waiting, audit: shape === "conflict" ? RenderPool.Input : waiting }),
    success: Schema.Never,
  })
  const audit = shape === "distinct" ? "gpu-b" : "gpu-a"
  const permits = shape === "conflict" ? 2 : 1
  const rules = Rules.of<typeof ReviewStudio>()
  class ReviewStudio extends State.Atomic<ReviewStudio>()("ReviewStudio") {
    static rules = rules(this, ({ provide, invoke, on }) => [
      provide(RenderPool, { capacity: 2 }),
      invoke(Review, () => ({
        primary: RenderPool.acquire("gpu-a", { permits: 1 }),
        audit: RenderPool.acquire(audit, { permits }),
      })),
      on(Review.Error),
    ])
  }
  const chart = Statechart.make(ReviewStudio)
  const result = yield* Effect.result(Simulator.make(chart))
  const fields = [
    "primary · gpu-a · 1p Wait",
    `audit · ${audit} · ${permits}p ${shape === "conflict" ? "FailFast" : "Wait"}`,
  ]
  if (Result.isFailure(result)) {
    const error = result.failure
    if (
      !(error instanceof Violation) ||
      !["ResourceClaimConflict", "MultipleWaitingResourceClaims"].includes(error._tag)
    )
      throw error
    return { shape, fields, diagnostic: error._tag, grants: 0, paths: [] }
  }
  const frame = result.success.snapshot
  const requests = Option.getOrThrow(Selection.option(chart.resource(RenderPool).ledger, frame)).requests
  const paths = frame.activities.flatMap(
    (member) => member.claims?.flatMap((claim) => [claim.path, ...(claim.aliases ?? [])]) ?? [],
  )
  return {
    shape,
    fields,
    diagnostic: undefined,
    grants: requests.filter((r) => r.status === "Granted").length,
    paths: paths.map((path) => [...path]),
  }
})
