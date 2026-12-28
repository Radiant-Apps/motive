import { expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import { Cause, Context, Effect, Exit, Layer, Schema, SchemaGetter } from "effect"
import type { AtomRegistry } from "effect/reactivity"
import { type Component } from "effect/ui"
import {
  Namespace,
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  type SendResult,
  View,
} from "@radiantops/motive"
import { ChartUI, fromClient, fromView } from "@radiantops/motive-ui-effect"
import { expectSend, layer, play, scene } from "@radiantops/motive-ui-effect/testing"

class Encode extends Context.Service<Encode, (s: string) => string>()("Encode") {}
const Text = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((value) => value),
    encode: SchemaGetter.transformEffect((value: string) => Effect.map(Encode, (encode) => encode(value))),
  }),
)
const Form = Namespace.make("Form", [Schema.TaggedStruct("Edit", { note: Text })])
const rules = Rules.of<typeof Draft>()
class Draft extends State.Atomic<Draft>()("Draft", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Form.Edit).update(Draft, ({ event }) => ({ note: event.note })),
  ])
}
const Chart = Statechart.make(Draft, { accepts: [Form.Edit] })
const Live = Layer.merge(
  Engine.layerMemory,
  Layer.succeed(Encode, (s) => s.toLowerCase()),
).pipe(Layer.provideMerge(layer))

it.effect("retains encoder requirements and receipts on a widened chart record", () =>
  Effect.gen(function* () {
    yield* Chart.register()
    const client = (yield* Chart.client)(Statechart.id("widened"))
    yield* client.start()
    const source = fromClient(client)
    const charts: Record<string, typeof source> = { draft: source }
    const Editor = ChartUI.view({
      name: "Widened",
      chart: charts,
      onResult: (exit) => {
        expectTypeOf(exit).toEqualTypeOf<Exit.Exit<SendResult, Engine.SendError>>()
        return Effect.void
      },
      view: (h, send) => h.button.on("click", send.draft!.Form.Edit({ note: "EDIT" })).children("Edit"),
    })
    expectTypeOf<Component.Requirements<typeof Editor>>().toEqualTypeOf<Encode>()
    const ui = yield* play(Editor, {})
    yield* ui.click("Edit")
    expect(yield* client.read(Chart.select())).toMatchObject({ value: { note: "edit" } })
  }).pipe(Effect.provide(Live)),
)

it.effect("preserves encoder services, qualified addresses and receipts through a record of charts", () =>
  Effect.gen(function* () {
    yield* Chart.register()
    const client = (yield* Chart.client)(Statechart.id("draft"))
    yield* client.start()
    const source = fromClient(client)
    const pending = source.send.Form.Edit({ note: "A" })
    expectTypeOf(pending).toEqualTypeOf<Effect.Effect<SendResult, Engine.SendError, Encode>>()
    const replies: SendResult[] = []
    const Editor = ChartUI.view({
      name: "Editor",
      chart: { draft: source },
      props: Schema.Struct({ text: Schema.String }),
      reads: { draft: source.observe(Chart.select()) },
      onResult: (exit) =>
        Effect.sync(() => {
          if (Exit.isSuccess(exit)) replies.push(exit.value)
        }),
      view(h, send) {
        return h.button.on("click", send.draft.Form.Edit({ note: h.props.text })).children(
          ChartUI.render(h.reads.draft, {
            initial: () => "Loading",
            failure: () => "Error",
            absent: () => "Missing",
            present: ({ note }) => note || "Edit",
          }),
        )
      },
    })
    expectTypeOf<Component.Requirements<typeof Editor>>().toEqualTypeOf<
      Encode | AtomRegistry.AtomRegistry
    >()
    const props = { text: "APPROVE" }
    const simulator = yield* Simulator.make(Chart)
    const preview = yield* scene(Editor, props, simulator.snapshot)
    expectSend(preview.click("Edit"), { _tag: "Form/Edit", note: "APPROVE" }, "draft").expectNone()
    const ui = yield* play(Editor, props)
    yield* ui.click("Edit")
    expect(ui.root.text()).toBe("approve")
    expect(replies).toMatchObject([{ _tag: "Handled", position: { seq: 2 } }])
  }).pipe(Effect.provide(Live)),
)

it.effect("requires a service-free codec only for the selected View and retains event encoders", () =>
  Effect.gen(function* () {
    const note = Chart.select(
      Query.gen(function* () {
        return (yield* Draft).note
      }),
    )
    const surface = View.make(Chart)
      .withView("rich", note, { schema: Text, error: Schema.Never })
      .withView("plain", note, { schema: Schema.String, error: Schema.Never })
      .withSend(Form.Edit)
    yield* Chart.register()
    const client = (yield* Chart.client)(Statechart.id("new"))
    yield* client.start()
    const handle = yield* View.client(surface, "new")
    const source = fromView(surface, handle, "plain")
    const sent = source.send.Form.Edit({ note: "NEW" })
    expectTypeOf<Effect.Services<typeof sent>>().toEqualTypeOf<Encode>()
    const receipt = yield* sent
    const confirmation = source.readAfter(receipt.position)
    expectTypeOf<Effect.Services<typeof confirmation>>().toEqualTypeOf<never>()
    expect((yield* confirmation).value).toMatchObject({ _tag: "Some", value: "new" })
  }).pipe(Effect.provide(Live)),
)

it.effect("refuses to finish Play with a forwarding command still pending", () =>
  Effect.gen(function* () {
    yield* Chart.register()
    const client = (yield* Chart.client)(Statechart.id("draft"))
    yield* client.start()
    const Blocked = ChartUI.view({
      name: "Blocked",
      chart: fromClient(client),
      onResult: () => Effect.never,
      view: (h, send) => h.button.on("click", send.Form.Edit({ note: "A" })).children("Edit"),
    })
    const outcome = yield* Effect.exit(
      Effect.scoped(
        Effect.gen(function* () {
          const ui = yield* play(Blocked, {})
          yield* ui.click("Edit")
        }),
      ),
    )
    if (Exit.isSuccess(outcome)) throw new Error("Accepted pending work")
    expect(Cause.pretty(outcome.cause)).toContain("Pending UI work")
  }).pipe(Effect.provide(Live)),
)
