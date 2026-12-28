import { expect, it } from "@effect/vitest"
import { Cause, Effect } from "effect"
import { TestClock } from "effect/testing"
import { Statechart, StatechartEngine as Engine, Simulator } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import {
  BatchChart,
  batchBranches,
  branchWitness,
  Call,
  LoanChart,
  registerBatch,
  SessionChart,
  TaskChart,
  Write,
} from "../fixtures/Branches.js"
import { ok, type EngineFactory, waitFor } from "./contract.js"

/** Name each winner by its state, its rule and, for a match, its branch. */
export function winnersOf(
  trace: Engine.Row["trace"] | undefined,
  chart: Parameters<typeof compile>[0] = LoanChart,
) {
  const { nodes } = compile(chart)
  return trace?.map(({ winners }) =>
    winners.map(({ source, position, branch }) =>
      [nodes[source]!.path + "#" + position, ...(branch === undefined ? [] : [branch])].join("/"),
    ),
  )
}

export function branches<E>(layer: EngineFactory<E>) {
  const id = Statechart.id("one")
  it.effect("records which branch of a match ran, in the reply and in the saved step", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* LoanChart.register()
      yield* engine.start(LoanChart.name, id)
      let sim = yield* Simulator.make(LoanChart)
      for (const { event, winners } of branchWitness) {
        const reply = yield* engine.send(LoanChart.name, id, event)
        sim = ok(sim.send(event))
        const simulated = sim.trace.at(-1)?.step?.trace
        expect(winnersOf(simulated)).toEqual(winners)
        expect("result" in reply && reply.result.trace).toEqual(simulated)
      }
      const { entries } = yield* engine.timeline(LoanChart.name, id)
      expect(entries.map(({ trace }) => trace)).toEqual(sim.trace.map(({ step }) => step?.trace))
    }).pipe(Effect.provide(layer("branches"))),
  )

  it.effect("records the branch chosen by a timer, a Resource an activity made and a child", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* registerBatch
      yield* engine.start(BatchChart.name, id)
      yield* TestClock.adjust(101)
      const end = yield* engine.awaitTerminal(BatchChart.name, id)
      expect(end.configuration).toEqual(["", "Ready"])
      const { entries } = yield* engine.timeline(BatchChart.name, id)
      const saved = entries.flatMap(({ trace }) => winnersOf(trace, BatchChart) ?? []).flat()
      expect(saved).toEqual(batchBranches)
      const waiting = yield* Simulator.make(BatchChart, { timers: { Wake: 100 } })
      const writing = ok(waiting.advance(101))
      const delegating = ok(writing.resolve(Write, { file: "published" }))
      const ready = ok(delegating.resolveChild(TaskChart, { size: 7 }))
      expect(ready.trace.flatMap(({ step }) => winnersOf(step?.trace, BatchChart) ?? []).flat()).toEqual(
        saved,
      )
    }).pipe(Effect.provide(layer("branchwork"))),
  )

  for (const [error, status, expected] of [
    ["stop", "Escalated", ["Left#0/0"]],
    ["continue", "Running", ["Left#0/1", "Right.Pending#0/1"]],
  ] as const) {
    it.effect(`records only the branches that ran when the regions hear "${error}"`, () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        let audits = 0
        yield* SessionChart.register({
          activities: { Call: () => Effect.fail(error) },
          emits: {
            Audited: () =>
              Effect.sync(() => {
                audits++
              }),
          },
        })
        yield* engine.start(SessionChart.name, id)
        const end = yield* waitFor(engine, SessionChart.name, id, ({ seq }) => seq === 2)
        expect(end._tag).toBe(status)
        const moved = status === "Running"
        expect(end.configuration).toContain(moved ? "Right.Fixed" : "Right.Pending")
        const { entries } = yield* engine.timeline(SessionChart.name, id)
        expect(winnersOf(entries[1]?.trace, SessionChart)?.[0]).toEqual(expected)
        const sim = ok((yield* Simulator.make(SessionChart)).reject(Call, Cause.fail(error)))
        expect(sim.trace.at(-1)?.step?.trace).toEqual(entries[1]?.trace)
        expect(sim.trace.at(-1)?.step?.plan.some(({ _tag }) => _tag === "Emit")).toBe(moved)
        if (!moved) expect(audits).toBe(0)
      }).pipe(Effect.provide(layer(error))),
    )
  }
}
