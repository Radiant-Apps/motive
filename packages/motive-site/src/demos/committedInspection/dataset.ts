import { Activity, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Inspection, ResourceProtocol, type Engine } from "@radiantops/motive/driver"
import { IndexedDbInspect, type BrowserInspectApi, type Target } from "@radiantops/motive-browser"
import type { InspectRpc } from "@radiantops/motive-rpc"
import { Context, DateTime, Deferred, Effect, Layer, Option, Schema } from "effect"
import { waitForPark } from "../operations/waitForPark.js"
import { archive } from "./archive.js"

const Pick = Schema.TaggedStruct("Pick", {})
const Label = Schema.TaggedStruct("Label", {})
const WebhookNotice = Schema.TaggedStruct("WebhookNotice", {})
const DispatchWebhook = Schema.TaggedStruct("DispatchWebhook", {})
const Pack = Activity.make("PackItem", { input: Schema.String, success: Schema.Void }).each("Pack")
const rules = Rules.of<typeof Fulfillment>()
class Fulfillment extends State.Compound<Fulfillment>()("Fulfillment") {
  static states = States.make(() => [Processing])
}
class Processing extends State.Atomic<Processing>()("Processing", {
  units: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
  items: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["sku-1", "sku-2"])),
  ),
}) {
  static rules = rules(this, ({ entry, invoke, on }) => [
    entry().emit(Pick).emit(Label),
    invoke(Pack, ({ state }) => Object.fromEntries(state.items.map((item) => [item, item]))),
    on(Pack.MemberDone),
    on(DispatchWebhook).emit(WebhookNotice),
  ])
}
export const FulfillmentChart = Statechart.make(Fulfillment, { accepts: DispatchWebhook })

interface Emission {
  event: { readonly _tag: string }
  stamp: { seq: number; actionIndex: number }
  origin: unknown
  provenance: Engine.Provenance
}

// The engine supplies payloads, stamps, provenance and the park incident.
// Delivery progress is fixture data. No external sink is contacted.
function seed(instanceId: string, park: boolean) {
  return Effect.gen(function* () {
    const target = { chartName: FulfillmentChart.name, instanceId }
    const duties: Inspection.Duty[] = []
    const captured = yield* Deferred.make<void>()
    const fault = yield* Deferred.make<void>()
    const emit = ({ event, stamp, origin, provenance }: Emission) =>
      Effect.gen(function* () {
        const { seq, actionIndex } = stamp
        const destination = event._tag
        const exhausted = destination === "WebhookNotice"
        const delivering = destination === "Label"
        duties.push({
          ...target,
          seq,
          actionIndex,
          id: ResourceProtocol.commit(target, seq, actionIndex).id,
          kind: "Emit",
          source: seq === 1 ? "Boot" : "Step",
          destination,
          lane: "emit/" + destination,
          payload: yield* Schema.decodeUnknownEffect(Schema.JsonObject)({
            kind: "Emit",
            address: destination,
            event,
            origin,
            provenance,
          }).pipe(Effect.orDie),
          origin: provenance,
          status: exhausted ? "exhausted" : delivering ? "delivering" : "pending",
          attempts: exhausted ? 3 : delivering ? 1 : 0,
          failures: exhausted ? 3 : 0,
          redriven: false,
          ...(exhausted && { lastError: [{ kind: "Fail" as const, index: 0 }] }),
          claimEpoch: delivering ? 1 : null,
          nextDeliverAt: Option.none(),
        })
        if (duties.length === 3) yield* Deferred.succeed(captured, undefined)
      })
    const layer = FulfillmentChart.toLayer({
      activities: {
        PackItem: ({ input }) =>
          park && input === "sku-1"
            ? Effect.andThen(Deferred.await(fault), Effect.die("Packing fault"))
            : Effect.never,
      },
      emits: { Pick: emit, Label: emit, WebhookNotice: emit },
    }).pipe(Layer.provideMerge(StatechartEngine.layerMemoryWith({ trace: true })))
    const context = yield* Layer.build(layer)
    const client = (yield* FulfillmentChart.client.pipe(Effect.provideContext(context)))(
      Statechart.id(instanceId),
    )
    yield* client.start()
    yield* client.send.DispatchWebhook()
    yield* Deferred.await(captured)
    const frame = yield* client.snapshot
    const entries = (yield* client.timeline()).entries
    yield* Deferred.succeed(fault, undefined)
    const incident = park
      ? yield* waitForPark(Context.get(context, StatechartEngine.StatechartOps), target.chartName)
      : undefined
    const journal: Inspection.ParkEntry[] = incident
      ? [
          {
            incidentId: incident.incidentId,
            seq: incident.seq,
            occurredAt: DateTime.makeUnsafe(incident.occurredAt),
            cause: incident.cause,
          },
        ]
      : []
    return {
      ...archive(frame, entries, incident),
      duties: duties.sort((a, b) => a.seq - b.seq || a.actionIndex - b.actionIndex),
      journal,
    }
  }).pipe(Effect.scoped, Effect.timeout("5 seconds"))
}

const record = Schema.fromJsonString(
  Schema.Struct({
    head: Inspection.Head,
    members: Schema.Array(Inspection.Member),
    steps: Schema.Array(Inspection.Step),
    duties: Schema.Array(Inspection.Duty),
    journal: Schema.Array(Inspection.ParkEntry),
  }),
)
const size = (limit = 100) => (Number.isInteger(limit) ? Math.max(1, Math.min(limit, 1000)) : 100)
function later(time: DateTime.Utc, id: string, after?: Inspection.TimeCursor) {
  if (!after) return true
  const diff = DateTime.toEpochMillis(time) - DateTime.toEpochMillis(after[0])
  return diff > 0 || (diff === 0 && id > after[1])
}

// Only JSON survives the writer scopes. No read path has an engine or
// access to the registry. Both surfaces share this in-memory archive.
export const openDataset = Effect.gen(function* () {
  const stored = [yield* seed("42", false), yield* seed("99", true)].map((row) =>
    Schema.encodeSync(record)(row),
  )
  const rows = stored.map((row) => Schema.decodeSync(record)(row))
  const find = (target: Target) =>
    rows.find(({ head }) => head.chartName === target.chartName && head.instanceId === target.instanceId)
  const stats = { queries: 0 }
  const read = <A>(query: () => A) =>
    Effect.sync(() => {
      stats.queries++
      return query()
    })
  const browser: BrowserInspectApi = {
    headCheckpoint: (target) => read(() => Option.fromUndefinedOr(find(target)?.head)),
    members: (target) => read(() => find(target)?.members ?? []),
    steps: (target) =>
      read(() =>
        (find(target)?.steps ?? [])
          .filter((row) => row.seq >= (target.fromSeq ?? 1) && row.seq <= (target.toSeq ?? Infinity))
          .slice(0, size(target.limit)),
      ),
    outboxPending: (target) =>
      read(() => {
        const [seq, index] = target.after ?? [0, -1]
        return (find(target)?.duties ?? [])
          .filter((row) => row.seq > seq || (row.seq === seq && row.actionIndex > index))
          .slice(0, size(target.limit))
      }),
    instancesByStatus: ({ chartName, status, after, limit }) =>
      read(() =>
        rows
          .map(({ head }) => head)
          .filter(
            (head) =>
              head.chartName === chartName &&
              head.status === status &&
              later(head.updatedAt, head.instanceId, after),
          )
          .slice(0, size(limit))
          .map(({ instanceId, seq, updatedAt, incidentId }) => ({
            chartName,
            instanceId,
            status,
            seq,
            updatedAt,
            incidentId,
          })),
      ),
    parkJournal: (target) =>
      read(() =>
        (find(target)?.journal ?? [])
          .filter((row) => later(row.occurredAt, row.incidentId, target.after))
          .slice(0, size(target.limit)),
      ),
  }
  const portable: InspectRpc.Reader = IndexedDbInspect.portable(browser)
  return { browser, portable, stats }
})
