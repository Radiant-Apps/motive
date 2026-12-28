import { Selection, Statechart } from "@radiantops/motive"
import { Effect, ManagedRuntime, Option, Stream } from "effect"
import { BrowserInspect, BrowserStatechartClient } from "../src/index.js"
import { BrowserSendChart, Composer, Delivering, retryOffer, submitted } from "./vision-send-model.js"

const tab = ManagedRuntime.make(
  BrowserStatechartClient.layerResident({ workerUrl: "/worker.js", workerName: "vision-send" }),
)
window.addEventListener("pagehide", () => void tab.dispose())
const client = await tab.runPromise(BrowserSendChart.client)
const editor = client(Statechart.id("editor"))
const inspect = await tab.runPromise(BrowserInspect)

function actions(composer: typeof editor) {
  return {
    start: () => tab.runPromise(composer.start()),
    edit: (editId: string, text: string) =>
      tab.runPromise(composer.send.EditDraft({ draft: submitted(editId, text) })),
    send: () =>
      tab.runPromise(
        Effect.gen(function* () {
          const { draft } = Option.getOrThrow((yield* composer.snapshot).at(Composer))
          return yield* composer.send.SendDraft(Option.getOrThrow(draft))
        }),
      ),
    retry: () => tab.runPromise(composer.send.RetryDelivery()),
    // Report either outcome. A wrong outcome should fail an assertion immediately.
    settled: () =>
      tab.runPromise(
        composer.changes.pipe(
          Stream.filter((snapshot) => Option.isNone(snapshot.at(Delivering))),
          Stream.runHead,
          Effect.map((current) => {
            const snapshot = Option.getOrThrow(current)
            const { draft, queue, retired } = Option.getOrThrow(snapshot.at(Composer))
            const offer = Selection.option(retryOffer, snapshot)
            return {
              seq: snapshot.seq,
              draft: Option.getOrNull(draft),
              queue,
              retired,
              retryOffer: Option.isSome(offer)
                ? { pending: offer.value.pending, reason: offer.value.reason }
                : null,
            }
          }),
        ),
      ),
  }
}

const [navigation] = performance.getEntriesByType("navigation")
Object.assign(window, {
  proof: {
    bootId: crypto.randomUUID(),
    navigation: navigation instanceof PerformanceNavigationTiming ? navigation.type : undefined,
    editor: actions(editor),
    other: actions(client(Statechart.id("other-editor"))),
    checkpoint: () =>
      tab.runPromise(
        inspect.headCheckpoint({ chartName: editor.chartName, instanceId: editor.id }).pipe(
          Effect.map((row) => {
            const { seq, head } = Option.getOrThrow(row)
            return { seq, head }
          }),
        ),
      ),
  },
})
