import {
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  States,
  type Frame,
} from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

export const ShipmentInput = Schema.Struct({
  orderId: Schema.String,
  depot: Schema.String,
  tareKg: Schema.Finite,
  initialItemsKg: Schema.Finite,
  initialItemCount: Schema.Int,
})
export const AddItem = Schema.TaggedStruct("AddItem", {
  weightKg: Schema.Finite,
})
export const Seal = Schema.TaggedStruct("Seal", {
  carrier: Schema.String,
  maxWeightKg: Schema.Finite,
})
export const Dispatch = Schema.TaggedStruct("Dispatch", {})

const rules = Rules.of<typeof Shipment>()

export const fitsCarrierLimit = Query.fn(function* (maxWeightKg: number) {
  const { tareKg } = yield* Warehouse
  const { itemsKg, itemCount } = yield* Packing
  return itemCount > 0 && tareKg + itemsKg <= maxWeightKg
})

export const buildSealRecord = Query.fn(function* (carrier: string) {
  const { orderId } = yield* Shipment
  const { depot, tareKg } = yield* Warehouse
  const { itemsKg, itemCount } = yield* Packing
  const grossKg = tareKg + itemsKg
  return {
    carrier,
    manifest: `${orderId} · ${depot} -> ${carrier} (${itemCount} items, ${grossKg} kg)`,
    grossKg,
  }
})

export const warehouseHeadroom = Query.fn(function* (carrier: string, maxWeightKg: number) {
  const { orderId } = yield* Shipment
  const { depot, tareKg } = yield* Warehouse
  const packing = yield* Query.option(Packing)
  const grossKg = Option.map(packing, (state) => tareKg + state.itemsKg)
  const headroomKg = Option.map(grossKg, (kg) => maxWeightKg - kg)
  return {
    label: `${orderId} · ${depot} (${carrier})`,
    grossKg,
    headroomKg,
  }
})

export class Shipment extends State.Compound<Shipment>()("Shipment", {
  orderId: Schema.String,
}) {
  static states = States.make(() => [Warehouse, Dispatched])
}

export class Warehouse extends State.Compound<Warehouse>()("Warehouse", {
  depot: Schema.String,
  tareKg: Schema.Finite,
}) {
  static states = States.make(() => [Packing, Sealed])
}

export class Packing extends State.Atomic<Packing>()("Packing", {
  itemsKg: Schema.Finite,
  itemCount: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    on(AddItem).update(
      Packing,
      Query.fn(function* () {
        const { weightKg } = yield* Query.event(AddItem)
        const { itemsKg, itemCount } = yield* Packing
        return {
          itemsKg: itemsKg + weightKg,
          itemCount: itemCount + 1,
        }
      }),
    ),
    on(Seal, Sealed, ({ event }) => buildSealRecord(event.carrier)).when(({ event }) =>
      fitsCarrierLimit(event.maxWeightKg),
    ),
  ])
}

export class Sealed extends State.Atomic<Sealed>()("Sealed", {
  carrier: Schema.String,
  manifest: Schema.String,
  grossKg: Schema.Finite,
}) {
  static rules = rules(this, ({ on }) => [
    on(Dispatch, Dispatched, () =>
      Query.gen(function* () {
        const { orderId } = yield* Shipment
        const { carrier, grossKg } = yield* Sealed
        return { orderId, carrier, grossKg }
      }),
    ),
  ])
}

export class Dispatched extends State.Done<Dispatched>()(
  "Dispatched",
  Schema.Struct({
    orderId: Schema.String,
    carrier: Schema.String,
    grossKg: Schema.Finite,
  }),
) {}

export const ShipmentChart = Statechart.make(Shipment, {
  accepts: [AddItem, Seal, Dispatch],
  input: ShipmentInput,
  init: ({ input }) => [
    new Shipment({ orderId: input.orderId }),
    new Warehouse({ depot: input.depot, tareKg: input.tareKg }),
    new Packing({ itemsKg: input.initialItemsKg, itemCount: input.initialItemCount }),
  ],
})

export const initialInput = {
  orderId: "ORD-408",
  depot: "West",
  tareKg: 1.5,
  initialItemsKg: 4,
  initialItemCount: 2,
}

export function startShipment() {
  return Effect.runSync(Simulator.make(ShipmentChart, { input: initialInput }))
}

export function sendShipment(
  run: ReturnType<typeof startShipment>,
  command: typeof AddItem.Type | typeof Seal.Type | typeof Dispatch.Type,
) {
  const next = Result.getOrThrow(run.send(command))
  const outcome = next.trace.at(-1)?.outcome
  if (outcome !== "Step" && outcome !== "Unhandled")
    throw new Error("Unexpected shipment outcome: " + outcome)
  return { run: next, outcome: outcome === "Step" ? "Handled" : "Refused" } as const
}

export function evaluatePlacement(
  snapshot: Frame,
  placement: "strict" | "optional" | "invalid",
  carrier: string,
  maxWeightKg: number,
) {
  if (placement === "invalid") return undefined
  if (placement === "optional") {
    const headroom = ShipmentChart.at(Warehouse).select(warehouseHeadroom(carrier, maxWeightKg))
    return { placement, headroom: Selection.option(headroom, snapshot) } as const
  }
  const record = ShipmentChart.at(Packing).select(buildSealRecord(carrier))
  const fits = ShipmentChart.at(Packing).select(fitsCarrierLimit(maxWeightKg))
  return {
    placement,
    record: Selection.option(record, snapshot),
    fits: Selection.option(fits, snapshot),
  } as const
}
