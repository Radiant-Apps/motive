import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { DateTime, Effect, PrimaryKey, Schema } from "effect"
import { ThreadChart } from "./thread.js"

export const Toggle = Schema.TaggedStruct("Toggle", {})
export const Send = Schema.TaggedStruct("Send", { request: Schema.String })
export const Confirm = Schema.TaggedStruct("Confirm", { seq: Schema.Int })
export const Fail = Schema.TaggedStruct("Fail", {})

type PublishBrand = { readonly brand: unique symbol }

export class Publish extends Schema.TaggedClass<Publish, PublishBrand>()("Publish", {
  request: Schema.String,
  edition: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}

export const PublishUnkeyed = Schema.TaggedStruct("PublishUnkeyed", { edition: Schema.Int })
export class Revise extends Schema.TaggedClass<Revise, { readonly brand: unique symbol }>()("Revise", {
  request: Schema.String,
  edition: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.request
  }
}
const IndexRequested = Schema.TaggedStruct("IndexRequested", { edition: Schema.Int })

const toolbar = Rules.of<typeof Toolbar>()
class Toolbar extends State.Compound<Toolbar>()("Toolbar") {
  static states = States.make(() => [Closed, Open])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = toolbar(this, ({ on }) => [on(Toggle, Open)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = toolbar(this, ({ on }) => [on(Toggle, Closed)])
}
export const ToolbarChart = Statechart.make(Toolbar, { accepts: Toggle })

const queue = Rules.of<typeof DraftQueue>()
export class DraftQueue extends State.Compound<DraftQueue>()("DraftQueue", { body: Schema.String }) {
  static states = States.make(() => [Idle, Sending, Failed, Confirmed])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = queue(this, ({ on }) => [on(Send, Sending, ({ event }) => ({ request: event.request }))])
}
export class Sending extends State.Atomic<Sending>()("Sending", { request: Schema.String }) {
  static rules = queue(this, ({ on }) => [
    on(Confirm, Confirmed, ({ event }) => ({ seq: event.seq })),
    on(Fail, Failed, ({ state }) => ({ request: state.request })),
  ])
}
export class Failed extends State.Atomic<Failed>()("Failed", { request: Schema.String }) {
  static rules = queue(this, ({ on }) => [on(Send, Sending, ({ state }) => ({ request: state.request }))])
}
export class Confirmed extends State.Atomic<Confirmed>()("Confirmed", { seq: Schema.Int }) {}
export const DraftQueueChart = Statechart.make(DraftQueue, {
  accepts: [Send, Confirm, Fail],
  input: Schema.Struct({ body: Schema.String }),
  init: ({ input }) => [new DraftQueue(input)],
})

const documentRules = Rules.of<typeof Document>()
class Document extends State.Compound<Document>()("Document") {
  static states = States.make(() => [Draft, Published])
}
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = documentRules(this, ({ on }) => [
    on([Publish, PublishUnkeyed], Published, ({ event }) => ({ edition: event.edition })).emit(
      IndexRequested,
      ({ event }) => ({ edition: event.edition }),
    ),
  ])
}
export class Published extends State.Atomic<Published>()("Published", { edition: Schema.Int }) {
  static rules = documentRules(this, ({ on }) => [
    on(Revise)
      .update(Published, ({ event }) => ({ edition: event.edition }))
      .emit(IndexRequested, ({ event }) => ({ edition: event.edition })),
  ])
}
export const DocumentChart = Statechart.make(Document, { accepts: [Publish, PublishUnkeyed, Revise] })

export const startAt = DateTime.makeUnsafe("2026-01-01T10:00:00Z")
export const startThread = () =>
  Effect.runSync(
    Simulator.make(ThreadChart, {
      startAt,
      input: undefined,
      timers: { Escalate: "30 seconds" },
    }),
  )
