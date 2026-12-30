import { Simulator, StatechartEngine } from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { expectSend, layer, Locator, play, scene, TestHost } from "@radiantops/motive-ui-effect/testing"
import { Cause, Effect, Exit, Layer, Result } from "effect"
import { input, openTicket, Pause, TicketChart, Working } from "./model.js"

// Both the snapshot and live benches report the text the component rendered.
// @effect-diagnostics-next-line experimentalApiUsage:off
export const renderedText = (node: Parameters<typeof Locator.textOf>[0]) => Locator.textOf(node)

const working = TicketChart.at(Working).select()
const SnapshotPanel = ChartUI.mounted({
  name: "TicketHeader",
  chart: TicketChart,
  layer: TicketChart.toLayer(),
  input,
  reads: { working },
  view: (h, send) =>
    ChartUI.render(h.reads.working, {
      initial: () => h.p.children("Loading"),
      absent: () => h.p.children("Inactive"),
      failure: () => h.p.children("Unavailable"),
      present: () => h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign"),
    }),
})
function reason(cause: Cause.Cause<unknown>) {
  const value = Cause.squash(cause)
  return value instanceof Error ? value.message : String(value)
}
export function runScene(action: string) {
  return Effect.gen(function* () {
    const initial = yield* Simulator.make(TicketChart, { input })
    const paused = action === "absent"
    const sim = paused ? Result.getOrThrow(initial.send(Pause.make({ reason: "review" }))) : initial
    const steps = yield* scene(SnapshotPanel, {}, sim.snapshot)
    if (paused) {
      steps.expect(Locator.tag("p")).toHaveText("Inactive").expectNone()
      return { text: renderedText(steps.root), verdict: "No command", failed: false }
    }
    steps.expect(Locator.tag("button")).toHaveText("Assign").click("Assign")
    const event = { _tag: "Assign", assignee: action === "wrong" ? "Wrong" : "Sam" }
    const assertion = yield* Effect.exit(
      Effect.sync(() => {
        expectSend(steps, event).expectNone()
      }),
    )
    const actual = { _tag: "Assign", assignee: "Sam" }
    if (Exit.isFailure(assertion)) expectSend(steps, actual).expectNone()
    return {
      text: renderedText(steps.root),
      verdict: Exit.isFailure(assertion)
        ? "Expected\n" + JSON.stringify(event, null, 2) + "\nQueued\n" + JSON.stringify(actual, null, 2)
        : "Forward " + JSON.stringify(event),
      failed: Exit.isFailure(assertion),
    }
  }).pipe(Effect.scoped)
}

export function runPlay(block: boolean) {
  return Effect.gen(function* () {
    const client = yield* openTicket
    const source = fromClient(client)
    const replies: string[] = []
    const Panel = ChartUI.view({
      name: block ? "BlockedPanel" : "TicketHeader",
      chart: source,
      reads: { working: source.observe(working) },
      onResult: (exit) =>
        block
          ? Effect.never
          : Effect.sync(() => {
              replies.push(Exit.isSuccess(exit) ? exit.value._tag : "Failed")
            }),
      view: (h, send) =>
        ChartUI.render(h.reads.working, {
          initial: () => h.p.children("Loading"),
          failure: () => h.p.children("Unavailable"),
          absent: () => h.p.children("Inactive"),
          present: ({ substate }) =>
            substate._tag === "Assigned"
              ? h.button.on("click", send.Pause({ reason: "review" })).children("Pause")
              : h.button.on("click", send.Assign({ assignee: "Sam" })).children("Assign"),
        }),
    })
    let text = ""
    let pending = 0
    let work = ""
    const exit = yield* Effect.exit(
      Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* play(Panel, {})
          yield* TestHost.settle
          text = ui.root.text()
          yield* ui.click("Assign")
          text += " → " + ui.root.text()
          if (!block) {
            yield* ui.click("Pause")
            yield* TestHost.settle
            yield* ui.expect(Locator.tag("p")).toHaveText("Inactive")
            text += " → " + ui.root.text()
          }
          const tasks = ui.root.pending()
          pending = tasks.length
          if (pending) work = JSON.stringify(tasks, null, 2)
          if (ui.root.model() !== null || (!block && pending)) throw new Error("Unexpected UI state")
        }),
      ),
    )
    if (Exit.isFailure(exit) && (!block || !reason(exit.cause).includes("Pending UI work")))
      return yield* Effect.failCause(exit.cause)
    return {
      text,
      pending,
      failed: Exit.isFailure(exit),
      verdict: Exit.isFailure(exit) ? "Pending UI work\n" + work : "Closed · " + replies.join(", "),
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(layer))))
}
