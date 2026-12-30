import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { DateTime, Effect, Layer, Option, Result, Schema } from "effect"
import { DocumentChart } from "../../lessons/wave2e/charts/document.js"
import { TicketChart, AddNote, Assign, Resolve, address } from "../../lessons/wave2e/charts/ticket.js"
import { archive } from "./archive.js"

// A separate compiled release. Only the order of the two Assigned rules changes.
const rules = Rules.of<typeof Ticket>()
class Ticket extends State.Compound<Ticket>()("Ticket", { subject: Schema.String }) {
  static states = States.make(() => [Unassigned, Assigned, Resolved])
}
class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee, note: Option.none() })),
  ])
}
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  note: Schema.Option(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(Resolve, Resolved, ({ state }) => state.assignee),
    on(AddNote).update(Assigned, ({ event }) => ({ note: Option.some(event.text) })),
  ])
}
class Resolved extends State.Done<Resolved>()("Resolved", Schema.String) {}
const reordered = Statechart.make(Ticket, {
  accepts: [Assign, AddNote, Resolve],
  input: Schema.Struct({ subject: Schema.optionalKey(Schema.String) }),
  init: ({ input }) => [new Ticket({ subject: input.subject ?? "Missing receipt" })],
})

export const builds = {
  "helpdesk-2": ReadModel.exportStatechart(TicketChart),
  "publishing-1": ReadModel.exportStatechart(DocumentChart.pipe(Statechart.named("Ticket"))),
  "helpdesk-v2": ReadModel.exportStatechart(reordered),
}
type Build = keyof typeof builds

export const openGuard = Effect.gen(function* () {
  const context = yield* Layer.build(
    TicketChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemoryWith({ trace: true }))),
  )
  const { client } = yield* address.pipe(Effect.provideContext(context))
  yield* client.start()
  yield* client.send.Assign({ assignee: "Mina" })
  const read = Effect.gen(function* () {
    const frame = yield* client.snapshot
    const entries = (yield* client.timeline()).entries
    const target = { chartName: frame.chartName, instanceId: frame.instanceId }
    return { ...archive(frame, entries), rows: entries.map((row) => ReadModel.inspectStepRow(target, row)) }
  })
  let live = yield* read
  let cached = live
  let build: Build = "helpdesk-2"
  let published:
    | {
        inspection: ReadModel.Inspection
        candidates: ReturnType<typeof ReadModel.projectStepCandidates>
      }
    | undefined
  return Effect.fnUntraced(function* (action: string) {
    if (action === "advance" && live.head.seq < 4) {
      if (live.head.seq === 2) yield* client.send.AddNote({ text: "Call after lunch" })
      else yield* client.send.Resolve()
      live = yield* read
    }
    if (action === "refresh") cached = yield* read
    if (action === "helpdesk-2" || action === "publishing-1" || action === "helpdesk-v2") build = action
    const document = builds[build]
    const { members, steps } = cached
    const decoded = ReadModel.decodeStatechart("Ticket", document)
    const window = Result.flatMap(decoded, (model) =>
      ReadModel.inspectSteps({ model, head: live.head, members, steps }),
    )
    const evidence = { build, document, live: live.rows.at(-1)!, selected: cached.rows.at(-1)!, window }
    // Never interpret a stale suffix using the newly selected build.
    if (Result.isFailure(window) || Result.isFailure(decoded)) {
      if (!published) return yield* Effect.die("No coherent initial ticket")
      return {
        ...evidence,
        held: true,
        projected: undefined,
        published: published.inspection,
        candidates: published.candidates,
      }
    }
    const rows = window.success
    const selected = rows.at(-1)!
    const model = decoded.success
    const projected = ReadModel.projectInspection({
      model,
      selected,
      predecessor: rows.at(-2),
      armingRows: rows,
      coherentHead: { ...cached.head, members },
      referenceTime: DateTime.makeUnsafe(selected.occurredAt),
    })
    const candidates = ReadModel.projectStepCandidates(selected, model)
    if (Result.isSuccess(projected)) published = { inspection: projected.success, candidates }
    if (!published) return yield* Effect.die("No coherent initial ticket")
    return {
      ...evidence,
      held: false,
      projected,
      candidates,
      published: published.inspection,
    }
  })
})
