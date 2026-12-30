import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { StatechartEngine } from "@radiantops/motive"
import { layerSingle } from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"
import { Cause, Effect, Layer, Option, Schedule, Schema, Stream } from "effect"
import * as modeled from "../src/demos/modeledError/orderReview.js"
import * as causes02 from "../src/lessons/wave2c/charts/causes02.js"
import { WorkNodeBatch } from "../src/demos/depthRecursion/engine.js"

const busy = new modeled.ReviewUnavailable({ code: "TIMEOUT", message: "busy" })
const offline = new Error("offline")
const mixed = Cause.fromReasons([Cause.makeFailReason(busy), Cause.makeDieReason(offline)])
const interrupted = { _tag: "ActivityInterruptedWithoutCancellation" }
const review = (cause: Cause.Cause<typeof busy>) => ({
  activities: { ReviewOrder: () => Effect.failCause(cause) },
})
const lessons = {
  modeled: {
    name: modeled.OrderReviewChart.name,
    input: StatechartEngine.StartInput.make({ input: { orderId: "ORD-42" } }),
    Halted: modeled.Halted,
    register: (cause: typeof mixed) =>
      modeled.OrderReviewChart.register({
        ...review(cause),
        retries: { ReviewBackoff: () => ({ times: 2, schedule: Schedule.spaced("20 millis") }) },
      }),
  },
  causes02: {
    name: causes02.ReviewChart.name,
    input: undefined,
    Halted: causes02.Halted,
    register: (cause: typeof mixed) => causes02.ReviewChart.register(review(cause)),
  },
}

// The Simulator saves nothing, so a lesson's chart can work there and nowhere else.
for (const [name, { name: chart, input, Halted, register }] of Object.entries(lessons))
  for (const [kind, cause, expected] of [
    ["an Error", Cause.die(offline), offline],
    // The modeled failure is the defect here. Saving it drops its _tag.
    [
      "an Error beside a modeled failure",
      mixed,
      name === "modeled"
        ? Object.assign(new Error(busy.message), { name: busy.name })
        : new Error(busy.message),
    ],
    ["an interrupted handler", Cause.interrupt(), expect.objectContaining(interrupted)],
  ] as const)
    it.live(`${name} keeps the defect of ${kind} through a restart`, () =>
      Effect.gen(function* () {
        const folder = yield* Effect.acquireRelease(
          Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-defects-"))),
          (path) => Effect.sync(() => rmSync(path, { recursive: true })),
        )
        const run = <A, E>(
          use: (engine: StatechartEngine.StatechartEngine["Service"]) => Effect.Effect<A, E>,
        ) =>
          Effect.gen(function* () {
            yield* register(cause)
            return yield* use(yield* StatechartEngine.StatechartEngine)
          }).pipe(
            Effect.provide(
              layerSingle({ clusterPrefix: "lesson" }).pipe(
                Layer.provideMerge(StatechartStorage.layerSqlite({ filename: join(folder, "lesson.db") })),
              ),
            ),
          )
        yield* run((engine) =>
          Effect.flatMap(engine.start(chart, "a", input), ({ position }) =>
            Stream.runHead(engine.changes(chart, "a", { after: position })),
          ),
        )
        const saved = (yield* run((engine) => engine.snapshot(chart, "a"))).at(Halted)
        const { defect, incident } = Option.getOrThrow(saved)
        expect(defect).toEqual(expected)
        expect(Cause.squash(incident.cause)).toEqual(expected)
        if (cause === mixed) {
          const [failure, die] = incident.cause.reasons
          expect(incident.cause.reasons).toHaveLength(2)
          expect(failure?._tag).toBe("Fail")
          expect(die?._tag).toBe("Die")
          if (failure?._tag === "Fail") {
            expect(failure.error).toBeInstanceOf(Error)
            expect(failure.error).not.toHaveProperty("_tag")
          }
          if (die?._tag === "Die") expect(die.defect).toEqual(offline)
        }
      }).pipe(Effect.timeout("20 seconds")),
    )

// Its children have no Activity, so they never die with an Error. A copy's children can.
it("WorkNodeBatch can save an Error in its fallback field", () => {
  const codec = Schema.toCodecJson(WorkNodeBatch)
  const saved = Schema.encodeSync(codec)(new WorkNodeBatch({ otherDefect: offline }))
  expect(Schema.decodeSync(codec)(saved).otherDefect).toEqual(offline)
})
