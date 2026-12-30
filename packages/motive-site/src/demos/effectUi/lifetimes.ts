import { type SendResult, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { Effect, Exit, Layer, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Component } from "effect/ui"
import { type Draw } from "../scopedInstrument.js"
import { openTicket, selectOwner, selectPhase, TriageNoteChart } from "./model.js"

export function openPanels(notify: (action: string) => Effect.Effect<void>) {
  return Effect.gen(function* () {
    const services = yield* Layer.build(Engine.layerMemory)
    const client = yield* openTicket.pipe(Effect.provide(services))
    let opens = 0
    let closes = 0
    let receipt = "None yet"
    let local = "Opening"
    let localSeq: number | undefined
    let readNote: Effect.Effect<void> = Effect.void
    const refresh = notify("refresh")
    const measured = {
      ...client,
      changes: Stream.suspend(() => {
        opens++
        return client.changes.pipe(
          Stream.tap(() => refresh),
          Stream.ensuring(
            Effect.suspend(() => {
              closes++
              return refresh
            }),
          ),
        )
      }),
    }
    const onResult = (result: Exit.Exit<SendResult, unknown>) =>
      Effect.suspend(() => {
        receipt = Exit.isFailure(result)
          ? "Failed"
          : result.value._tag === "Handled"
            ? "Handled #" + result.value.position.seq
            : result.value._tag
        return refresh
      })
    const header = fromClient(measured)
    const Header = ChartUI.view({
      name: "TicketHeader",
      chart: header,
      reads: { owner: header.observe(selectOwner) },
      onResult,
      view: (h, send) =>
        h.div.class("eui-body").children(
          h.strong(
            ChartUI.render(h.reads.owner, {
              initial: () => "Loading",
              failure: () => "Unavailable",
              absent: () => "Unassigned",
              present: ({ id, who }) => id + ": " + who,
            }),
          ),
          h.div.class("eui-bar").children(
            ...["Sam", "Ada"].map((assignee) =>
              h.button
                .attr("type", "button")
                .on("click", send.Assign({ assignee }))
                .children("Assign " + assignee),
            ),
          ),
        ),
    })
    const controls = fromClient(measured)
    const Controls = ChartUI.view({
      name: "TriageControls",
      chart: controls,
      reads: { phase: controls.observe(selectPhase) },
      onResult,
      view: (h, send) =>
        h.div.class("eui-body").children(
          h.strong(
            ChartUI.render(h.reads.phase, {
              initial: () => "Loading",
              failure: () => "Unavailable",
              absent: () => "Inactive",
              present: ({ phase, audits }) => phase + " · audits " + audits,
            }),
          ),
          h.div.class("eui-bar").children(
            h.button
              .attr("type", "button")
              .on("click", send.Pause({ reason: "review" }))
              .children("Pause"),
            h.button.attr("type", "button").on("click", send.Resume()).children("Resume"),
            h.button.attr("type", "button").on("click", send.LogAudit()).children("Log audit"),
          ),
        ),
    })
    const Fresh = Component.provide(Controls, Layer.fresh(AtomRegistry.layer))
    const id = Statechart.id("note")
    // ChartUI starts after registration and interrupts before this finalizer.
    const spy = Layer.effectDiscard(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const snapshot = engine
          .snapshot(TriageNoteChart.name, id)
          .pipe(
            Effect.retry({ while: (error) => error._tag === "InstanceNotStarted", times: 10 }),
            Effect.orDie,
          )
        const report: Effect.Effect<void> = Effect.gen(function* () {
          const frame = yield* snapshot
          if (readNote !== report) return
          local = frame._tag
          localSeq = frame._tag === "Running" ? frame.seq : undefined
          if (frame._tag !== "Running") readNote = Effect.void
          yield* refresh
        })
        readNote = report
        yield* Effect.addFinalizer(() => report)
        yield* Effect.yieldNow.pipe(Effect.andThen(report), Effect.forkScoped)
      }),
    )
    const Notes = ChartUI.mounted({
      name: "TriageNote",
      chart: TriageNoteChart,
      id,
      input: undefined,
      layer: Layer.merge(TriageNoteChart.toLayer(), spy),
      reads: { note: TriageNoteChart.select() },
      onResult: () => readNote,
      view: (h, send) =>
        h.div.class("eui-body").children(
          h.strong(
            ChartUI.render(h.reads.note, {
              initial: () => "Loading",
              failure: () => "Unavailable",
              absent: () => "Inactive",
              present: ({ note, draftEdits }) => (note || "Empty") + " · edits " + draftEdits,
            }),
          ),
          h.div.class("eui-bar").children(
            ...["escalate", "billing"].map((tag) =>
              h.button
                .attr("type", "button")
                .on("click", send.AppendTag({ tag }))
                .children('Add "' + tag + '"'),
            ),
            h.button.attr("type", "button").on("click", send.ClearNote()).children("Clear"),
          ),
        ),
    })
    const panels: Record<string, Draw> = {
      A: (h) => Header(h, { key: "header", props: {} }),
      B: (h) => Controls(h, { key: "shared", props: {} }),
      fresh: (h) => Fresh(h, { key: "fresh", props: {} }),
      C: (h) => Notes(h, { key: "notes", props: {} }),
    }
    return {
      panels,
      read: Effect.map(client.snapshot, (frame) => ({
        opens,
        closes,
        receipt,
        local,
        localSeq,
        resident: frame._tag,
        seq: frame.seq,
        state: frame.configuration.at(-1)?.split(".").at(-1),
      })),
    }
  })
}
