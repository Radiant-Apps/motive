import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { event, internal, infer as inferChart } from "@radiantops/motive/experimental"
import { Effect, Schema } from "effect"
import { Assign, TicketChart, banner } from "./Ticket.js"

export const Request = Schema.TaggedStruct("Request", { number: Schema.Int })
export const Verified = Schema.TaggedStruct("Verified", {})
export const Cancel = Schema.TaggedStruct("Cancel", {})

// A chart with only a private raise has no public ingress.
const explicit = Rules.of<typeof ByList>()
export class ByList extends State.Atomic<ByList>()("ByList") {
  static rules = explicit(this, ({ on }) => [on(Request).raise(Verified), on(Verified), on(Cancel)])
}
export const byList = Statechart.make(ByList, { accepts: [Request, Cancel] })
const limited = Rules.of<typeof Limited>()
class Limited extends State.Atomic<Limited>()("Limited") {
  static rules = limited(this, ({ on }) => [on(Request).raise(Verified), on(Verified)])
}
export const forgotten = Statechart.make(Limited, { accepts: [Request] })
class Closed extends State.Atomic<Closed>()("Closed") {}
export const closed = Statechart.make(Closed)

// Authorship policy on each declaration. The forward contract compares the whole public language.
export const request = event(Request)
export const cancel = event(Cancel)
export const verified = internal(Verified)
const marked = Rules.of<typeof ByOrigin>()
export class ByOrigin extends State.Atomic<ByOrigin>()("ByOrigin") {
  static rules = marked(this, ({ on }) => [on(request).raise(verified), on(verified), on(cancel)])
}
export const inferred = inferChart(ByOrigin)
export const promised = Statechart.contract({
  name: "ByOrigin",
  output: Schema.Never,
  error: Schema.Never,
  accepts: [Request, Cancel],
}).make(ByOrigin)

export type Listed = Statechart.Client<typeof byList>
export type Marked = Statechart.Client<typeof inferred>
export function sameCommand(a: Listed, b: Marked) {
  return [
    a.send.Request({ number: 7 }),
    b.send.Request({ number: 7 }),
    a.send.Cancel(),
    b.send.Cancel(),
  ] as const
}

// The server owns the selection and the codec. The browser can request only the named view.
export const Denied = Schema.TaggedStruct("Denied", { policy: Schema.String })
export const reader = View.make(TicketChart).withView("banner", banner, {
  schema: Schema.Struct({ id: Schema.String, who: Schema.String }),
  error: Denied,
})
export const operator = reader.withSend(Assign)
export type Reader = View.Handle<typeof reader, "42">
export type Operator = View.Handle<typeof operator, "42">
export function show(handle: Reader) {
  return handle.read("banner")
}
export function watch(handle: Reader) {
  return handle.observe("banner")
}
export function assign(handle: Operator) {
  return handle.send.Assign({ assignee: "Sam" })
}
export function afterAssignment(author: Operator, other: Reader) {
  return Effect.gen(function* () {
    const receipt = yield* author.send.Assign({ assignee: "Sam" })
    return yield* other.read("banner", { after: receipt.position })
  })
}
export const privateReason = TicketChart.select(Query.of("never published"))
