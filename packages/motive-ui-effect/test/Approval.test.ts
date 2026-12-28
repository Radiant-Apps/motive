import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Layer, Queue, Schema } from "effect"
import { Dialog } from "effect/ui/kit"
import {
  Activity,
  Guard,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
} from "@radiantops/motive"
import { ChartUI, fromClient } from "@radiantops/motive-ui-effect"
import { layer, Locator, play, TestHost } from "@radiantops/motive-ui-effect/testing"

const Close = Schema.TaggedStruct("Close", {})
const Unlock = Schema.TaggedStruct("Unlock", {})
const Approve = Schema.TaggedStruct("Approve", { note: Schema.String })
const review = Rules.of<typeof Review>()
class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Locked, Open, Closed])
}
class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = review(this, ({ on }) => [on(Unlock, Open)])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = review(this, ({ on }) => [on(Close, Closed), on(Approve)])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
const ReviewChart = Statechart.make(Review, { accepts: [Close, Unlock, Approve] })

const Edit = Schema.TaggedStruct("Edit", { note: Schema.String })
const Submit = Schema.TaggedStruct("Submit", {})
const Draft = Schema.Struct({ editId: Schema.Int, note: Schema.String })
const Deliver = Activity.make("Deliver", {
  input: Draft,
  success: Schema.Void,
  error: Schema.Literals(["Refused", "Unconfirmed"]),
})
const composer = Rules.of<typeof ApprovalComposer>()
class ApprovalComposer extends State.Compound<ApprovalComposer>()("ApprovalComposer", Draft) {
  static states = States.make(() => [Editing, Submitting, Refused, Unconfirmed])
  static rules = composer(this, ({ on }) => [
    on(Edit).update(ApprovalComposer, ({ event, target }) => ({
      note: event.note,
      editId: target.editId + 1,
    })),
    on(Submit, Submitting, ({ state }) => ({ note: state.note, editId: state.editId })).when(
      Guard.inactive(Submitting),
    ),
  ])
}
class Editing extends State.Atomic<Editing>()("Editing") {}
class Submitting extends State.Atomic<Submitting>()("Submitting", Draft) {
  static rules = composer(this, ({ invoke, on }) => [
    invoke(Deliver, ({ state }) => ({ editId: state.editId, note: state.note })),
    on(Deliver.Done, Editing).update(ApprovalComposer, ({ target, state }) => ({
      note: target.editId === state.editId ? "" : target.note,
    })),
    on(Deliver.Error, Refused).when(({ event }) => event.error === "Refused"),
    on(Deliver.Error, Unconfirmed),
  ])
}
class Refused extends State.Atomic<Refused>()("Refused") {}
class Unconfirmed extends State.Atomic<Unconfirmed>()("Unconfirmed") {}
const ComposerChart = Statechart.make(ApprovalComposer, {
  input: Schema.Void,
  init: () => [new ApprovalComposer({ editId: 0, note: "" })],
  accepts: [Edit, Submit],
})

it.effect(
  "leaves a refused kit Dialog open and preserves a newer controlled edit across a late approval",
  () =>
    Effect.gen(function* () {
      yield* ReviewChart.register()
      const reviewClient = (yield* ReviewChart.client)(Statechart.id("review"))
      yield* reviewClient.start()
      const requests = yield* Queue.unbounded<{
        draft: typeof Draft.Type
        reply: Deferred.Deferred<void, "Unconfirmed">
      }>()
      yield* ComposerChart.register({
        activities: {
          Deliver: ({ input }) =>
            Effect.gen(function* () {
              const reply = yield* Deferred.make<void, "Unconfirmed">()
              yield* Queue.offer(requests, { draft: input, reply })
              yield* Deferred.await(reply)
              const receipt = yield* reviewClient.send.Approve({ note: input.note }).pipe(Effect.orDie)
              if (receipt._tag !== "Handled") return yield* Effect.fail("Refused" as const)
            }),
        },
      })
      const draft = (yield* ComposerChart.client)(Statechart.id("note"))
      yield* draft.start()
      const review = fromClient(reviewClient)
      const composer = fromClient(draft)
      const replies: string[] = []
      const Approval = ChartUI.view({
        name: "Approval",
        chart: { review, composer },
        reads: {
          open: review.observe(
            ReviewChart.select(Query.map(Query.substate(Review), (s) => s._tag !== "Closed")),
          ),
          draft: composer.observe(ComposerChart.select()),
        },
        onResult: (exit, message) =>
          Effect.sync(() => {
            if (Exit.isSuccess(exit))
              replies.push(message.target + "." + message.address + " " + exit.value._tag)
          }),
        view(h, send) {
          const open = ChartUI.render(h.reads.open, {
            initial: () => false,
            failure: () => false,
            absent: () => false,
            present: (open) => open,
          })
          return Dialog(h, {
            props: { open, topLayer: false },
            onEmit: {
              RequestedOpen: () => undefined,
              RequestedClose: () => send.review.Close(),
              Settled: () => undefined,
            },
            view: (parts) =>
              h.div.children(
                parts.portal(h.div)?.children(
                  parts.popup(h.div).children(
                    parts.title(h.h2).children("Review request"),
                    ChartUI.render(h.reads.draft, {
                      initial: () => "Loading",
                      failure: () => "Unavailable",
                      absent: () => "No draft",
                      present: ({ state, substate }) =>
                        h.div.children(
                          h.input
                            .attr("aria-label", "Note")
                            .value(state.note)
                            .on("input", ({ value }) => send.composer.Edit({ note: value })),
                          h.p.children(substate._tag),
                          h.button.on("click", send.composer.Submit()).children("Submit"),
                        ),
                    }),
                    h.button.on("click", send.review.Unlock()).children("Unlock"),
                    parts.close(h.button).children("Close"),
                  ),
                ),
              ),
          })
        },
      })
      const ui = yield* play(Approval, {})
      yield* TestHost.settle
      const input = Locator.tag("input")
      const edit = (value: string) => ui.fire(input, "input", { value })
      const check = (status: string, note: string) =>
        Effect.gen(function* () {
          yield* TestHost.settle
          expect(ui.root.get(input).props?.value).toBe(note)
          yield* ui.expect(Locator.tag("p")).toHaveText(status)
        })
      yield* check("Editing", "")
      yield* ui.click("Close")
      expect(replies).toEqual(["review.Close Refused"])
      expect(ui.root.text()).toContain("Review request")
      yield* edit("A")
      yield* ui.click("Submit")
      const first = yield* Queue.take(requests)
      yield* check("Submitting", "A")
      yield* Deferred.succeed(first.reply, undefined)
      yield* draft.awaitPresent(ComposerChart.at(Refused))
      yield* check("Refused", "A")
      yield* ui.click("Unlock")
      yield* ui.click("Submit")
      const second = yield* Queue.take(requests)
      yield* Deferred.fail(second.reply, "Unconfirmed")
      yield* draft.awaitPresent(ComposerChart.at(Unconfirmed))
      yield* check("Unconfirmed", "A")
      yield* ui.click("Submit")
      const third = yield* Queue.take(requests)
      expect(third.draft).toEqual({ editId: 1, note: "A" })
      yield* edit("B")
      yield* check("Submitting", "B")
      yield* Deferred.succeed(third.reply, undefined)
      yield* draft.awaitPresent(ComposerChart.at(Editing))
      yield* check("Editing", "B")
      yield* ui.click("Submit")
      const latest = yield* Queue.take(requests)
      expect(latest.draft).toEqual({ editId: 2, note: "B" })
      yield* Deferred.succeed(latest.reply, undefined)
      yield* draft.awaitPresent(ComposerChart.at(Editing))
      yield* check("Editing", "")
      yield* ui.click("Close")
      expect(replies.at(-1)).toBe("review.Close Handled")
      expect(ui.root.model()).toBeNull()
      expect(ui.root.pending()).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory.pipe(Layer.provideMerge(layer)))),
)
