import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Classes: ResourceScheduling.Classes<"urgent" | "normal"> = Resource.ServiceClass.make([
  "urgent",
  "normal",
])
const Limit = Schema.Struct({ prefix: Schema.String, max: Schema.Int, tier: Classes.schema })
const Request = Schema.Struct({ path: Schema.String, permits: Schema.Int, serviceClass: Classes.schema })
export const DocumentStore = Resource.make("DocumentStore", { key: Schema.String, resource: Schema.String })
  .classify(Classes)
  .attenuate({
    scope: Limit,
    allows: ({ scope, claim }) =>
      claim.key.startsWith(scope.prefix) &&
      claim.permits <= scope.max &&
      Classes.isNoHigherThan(claim.serviceClass, scope.tier),
    narrows: ({ parent, child }) =>
      child.prefix.startsWith(parent.prefix) &&
      child.max <= parent.max &&
      Classes.isNoHigherThan(child.tier, parent.tier),
  })
const Read = Activity.make("Read", {
  input: Schema.Struct({ document: DocumentStore.Input }),
  success: Schema.String,
})
export const handbook = { path: "acme/public/handbook.md", permits: 1, serviceClass: "normal" } as const
const read = Rules.of<typeof Reader>()
export class Reader extends State.Atomic<Reader>()("Reader", {
  request: Request,
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = read(this, ({ invoke, on }) => [
    invoke(Read, ({ state: { request } }) => ({
      document: DocumentStore.acquire(request.path, {
        permits: request.permits,
        serviceClass: request.serviceClass,
      }),
    })),
    on(Read.Done).update(Reader, ({ event }) => ({ result: event.value })),
    on(Read.Error).update(Reader, ({ event }) => ({ result: event.error.reason })),
  ])
}
export const reader = Statechart.make(Reader, {
  input: Request,
  init: ({ input }) => [new Reader({ request: input })],
})
export const narrower = { prefix: "acme/public/", max: 1, tier: "normal" } as const
const relay = Rules.of<typeof Middle>()
class Middle extends State.Atomic<Middle>()("Middle", { scope: Limit, request: Request }) {
  static rules = relay(this, ({ spawn }) => [
    spawn(reader, ({ state }) => state.request).attenuate(DocumentStore, ({ state }) => state.scope),
  ])
}
export const middle = Statechart.make(Middle, {
  input: Request,
  init: ({ input }) => [new Middle({ scope: narrower, request: input })],
})
const rules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner", { request: Request }) {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(DocumentStore, { capacity: 3, discipline: Resource.Discipline.strictPriority }),
    spawn(middle, ({ state }) => state.request).attenuate(DocumentStore, {
      prefix: "acme/",
      max: 2,
      tier: "normal",
    }),
  ])
}
export const chart = Statechart.make(Owner, {
  input: Request,
  init: ({ input }) => [new Owner({ request: input })],
})

export default chart

export const simulation = Simulator.make(chart, { input: handbook })
