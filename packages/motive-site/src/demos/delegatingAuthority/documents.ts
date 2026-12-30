import type { ResourceScheduling } from "@radiantops/motive/driver"
import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Classes: ResourceScheduling.Classes<"urgent" | "normal"> = Resource.ServiceClass.make([
  "urgent",
  "normal",
])
export const Limit = Schema.Struct({ prefix: Schema.String, max: Schema.Int, tier: Classes.schema })
export const Request = Schema.Struct({
  path: Schema.String,
  permits: Schema.Int,
  serviceClass: Classes.schema,
})
export type Limit = typeof Limit.Type
export type Request = typeof Request.Type

// Keep the field results available to the inspector even if the first check fails.
export function narrows(parent: Limit, child: Limit) {
  return [
    child.prefix.startsWith(parent.prefix),
    child.max <= parent.max,
    Classes.isNoHigherThan(child.tier, parent.tier),
  ]
}

export function allows(scope: Limit, claim: { key: string; permits: number; serviceClass: string }) {
  return [
    claim.key.startsWith(scope.prefix),
    claim.permits <= scope.max,
    Classes.isNoHigherThan(claim.serviceClass, scope.tier),
  ]
}

export const DocumentStore = Resource.make("DocumentStore", {
  key: Schema.String,
  resource: Schema.String,
})
  .classify(Classes)
  .attenuate({
    scope: Limit,
    allows: ({ scope, claim }) => allows(scope, claim).every(Boolean),
    narrows: ({ parent, child }) => narrows(parent, child).every(Boolean),
  })

const Job = Schema.Struct({ scope: Limit, request: Request })
const Read = Activity.make("Read", {
  input: Schema.Struct({ document: DocumentStore.Input }),
  success: Schema.String,
})
const read = Rules.of<typeof Reader>()
export class Reader extends State.Atomic<Reader>()("Reader", {
  request: Request,
  value: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Resource.Unavailable(DocumentStore)),
}) {
  static rules = read(this, ({ invoke, on }) => [
    invoke(Read, ({ state: { request } }) => ({
      document: DocumentStore.acquire(request.path, {
        permits: request.permits,
        serviceClass: request.serviceClass,
      }),
    })),
    on(Read.Done).update(Reader, ({ event }) => ({ value: event.value })),
    on(Read.Error).update(Reader, ({ event }) => ({ error: event.error })),
  ])
}
export const reader = Statechart.make(Reader, {
  input: Request,
  init: ({ input }) => [new Reader({ request: input })],
})

const relay = Rules.of<typeof Middle>()
class Middle extends State.Atomic<Middle>()("Middle", Job) {
  static rules = relay(this, ({ spawn }) => [
    spawn(reader, ({ state }) => state.request).attenuate(DocumentStore, ({ state }) => state.scope),
  ])
}
export const middle = Statechart.make(Middle, {
  input: Job,
  init: ({ input }) => [new Middle(input)],
})

const rules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner", Job) {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(DocumentStore, { capacity: 3, discipline: Resource.Discipline.strictPriority }),
    spawn(middle, ({ state }) => ({ request: state.request, scope: state.scope })).attenuate(
      DocumentStore,
      { prefix: "acme/", max: 2, tier: "normal" },
    ),
  ])
}
export const owner = Statechart.make(Owner, {
  input: Job,
  init: ({ input }) => [new Owner(input)],
})
