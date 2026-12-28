import { createRequire } from "node:module"
import { Statechart, StatechartEngine } from "@radiantops/motive"
import { BrowserStatechartEngine, IndexedDbStorage } from "@radiantops/motive-browser"
import { Command, ReadModel } from "@radiantops/motive-ui"
import { Deferred, Effect, Layer, Option, Result, Stream } from "effect"
import { expect, it } from "vitest"
import { makeDiary, retainedStart } from "../src/workbench/diary.js"
import { historySize, WORKBENCH_SCENARIOS } from "../src/workbench/models.js"
import { openWorkbench } from "../src/workbench/session.js"

const incident = WORKBENCH_SCENARIOS.incident
const instanceId = Statechart.id("bounded")
const model = ReadModel.projectStatechart(incident.chart)
const seed = Effect.gen(function* () {
  const subject = yield* incident.connect(instanceId)
  yield* subject.start
  for (const request of incident.seed) yield* subject.dispatch(request)
  for (let i = 0; i < historySize; i++) yield* subject.dispatch({ tag: "Sample", fields: {} })
  return subject
})

it("reads only the missing rows, appends visit counts and rebuilds them when retention advances", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const subject = yield* seed
      const rows = (yield* subject.timeline({ fromSeq: 1, limit: 300 })).entries.map((row) =>
        ReadModel.inspectStepRow({ chartName: model.chartName, instanceId }, row),
      )
      const reads: number[][] = []
      const diary = makeDiary(model, (from, size) => {
        reads.push([from, size])
        return Effect.succeed(rows.slice(from - 1, from - 1 + size))
      })
      const reference = (start: number, head: number) =>
        Result.getOrThrow(
          ReadModel.projectTemporalIndex({
            model,
            rows: rows.slice(start - 1, head),
            retainedStartSeq: start,
            coherentHeadSeq: head,
          }),
        )
      expect(yield* diary.temporal(1, 210)).toEqual(reference(1, 210))
      expect(reads).toEqual([
        [1, 100],
        [101, 100],
        [201, 10],
      ])
      reads.length = 0
      const index = yield* diary.temporal(1, 212)
      expect(index).toEqual(reference(1, 212))
      expect(yield* diary.temporal(1, 212)).toBe(index)
      expect(reads).toEqual([[211, 2]])
      expect(yield* diary.temporal(6, 261)).toEqual(reference(6, 261))
      const cursor = { retainedStartSeq: 6, liveHeadSeq: 261, selectedSeq: 99, requestedWindow: null }
      const centered = yield* diary.window(cursor)
      expect(centered.pages).toEqual([
        { fromSeq: 50, toSeq: 148 },
        { fromSeq: 261, toSeq: 261 },
      ])
      expect(centered.rows).toHaveLength(100)
      reads.length = 0
      yield* diary.window({ ...cursor, selectedSeq: 100 })
      expect(reads).toEqual([[149, 1]])
      const scrolled = yield* diary.window({
        ...cursor,
        selectedSeq: 6,
        requestedWindow: { fromSeq: 195, toSeq: 227 },
      })
      expect(scrolled.rows).toHaveLength(100)
      expect(scrolled.rows[0]!.seq).toBe(6)
      expect(scrolled.rows.at(-1)!.seq).toBe(261)
      expect(scrolled.rows.filter(({ seq }) => seq >= 195 && seq <= 227)).toHaveLength(33)
      expect(retainedStart(1, 10_000)).toBe(9745)
      expect(retainedStart(4, 260)).toBe(5)
    }).pipe(
      Effect.provide(
        incident.registration.pipe(
          Layer.provideMerge(StatechartEngine.layerMemoryWith({ trace: true, timelineRetention: 300 })),
        ),
      ),
    ),
  ))

const browserRequire = createRequire(new URL("../../motive-browser/package.json", import.meta.url))
const { IDBFactory } = browserRequire("fake-indexeddb") as { IDBFactory: new () => IDBFactory }

it(
  "opens pruned IndexedDB history, scrolls away from live and forks its oldest visible step",
  () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          // Bind the chart client before the resident seals its vocabulary.
          const bound = yield* Deferred.make<Effect.Success<typeof seed>>()
          const tab = yield* Layer.build(
            BrowserStatechartEngine.layer(incident.registration, {
              beforeReady: seed.pipe(Effect.flatMap((subject) => Deferred.succeed(bound, subject))),
            }).pipe(
              Layer.provide(
                IndexedDbStorage.layer({
                  database: "site-diary",
                  namespace: "drawer",
                  indexedDB: new IDBFactory(),
                  retention: historySize + 1,
                }),
              ),
            ),
          )
          const subject = yield* Deferred.await(bound)
          const session = yield* openWorkbench(tab, subject, "incident", instanceId, false)
          const result = yield* session.pipe(
            Stream.tap(({ workbench: view }) =>
              Effect.sync(() => {
                expect(view.retainedStartSeq).toBe(6)
                expect(view.liveHeadSeq).toBe(261)
                expect(view.rows.length).toBeLessThanOrEqual(100)
                expect(view.inspection?.selected.identity.seq).toBe(view.selectedSeq)
                if (view.activeFork) return
                if (view.pinned) view.onForkAtStep!(view.selectedSeq)
                else if (view.rows.some((row) => row.seq === 60))
                  view.onCommand(new Command.SelectRetainedStart())
                else view.onCommand(new Command.RequestWindow({ fromSeq: 45, toSeq: 75 }))
              }),
            ),
            Stream.filter(({ workbench }) => Boolean(workbench.activeFork)),
            Stream.runHead,
          )
          expect(Option.getOrThrow(result).workbench.activeFork?.baseSeq).toBe(6)
        }),
      ).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("20 seconds")),
    ),
  30_000,
)
