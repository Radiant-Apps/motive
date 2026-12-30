import { Activity, Resource, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const PublishBundle = Resource.make("PublishBundle", {
  key: Schema.NonEmptyString,
  resource: Schema.String,
}).pipe(Resource.consumeOnSuccess)

export const BuildBundle = Activity.make("BuildBundle", {
  success: Schema.Struct({ bundle: PublishBundle.Output }),
})

export const DeliverBundle = Activity.make("DeliverBundle", {
  input: Schema.Struct({ body: PublishBundle.Input.pipe(Resource.wait) }),
  success: Schema.Void,
  error: Schema.Literal("Offline"),
})

export const RetryDelivery = Retry.make("RetryDelivery")

const rules = Rules.of<typeof DraftDelivery>()

export class DraftDelivery extends State.Compound<DraftDelivery>()("DraftDelivery") {
  static states = States.make(() => [Building, Delivering, Delivered, DeliveryFailed])
  static rules = rules(this, ({ provide }) => [provide(PublishBundle, { exclusive: true })])
}

export class Building extends State.Atomic<Building>()("Building") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(BuildBundle),
    on(BuildBundle.Done, Delivering, ({ event }) => ({ bundleKey: event.value.bundle })),
    on(BuildBundle.Error, DeliveryFailed),
  ])
}

export class Delivering extends State.Atomic<Delivering>()("Delivering", {
  bundleKey: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(DeliverBundle, ({ state }) => ({
      body: PublishBundle.acquire(state.bundleKey),
    })).retry(RetryDelivery),
    on(DeliverBundle.Done, Delivered),
    on(DeliverBundle.Error, DeliveryFailed),
  ])
}

export class Delivered extends State.Done<Delivered>()("Delivered") {}
export class DeliveryFailed extends State.Error<DeliveryFailed>()("DeliveryFailed") {}

export const DraftDeliveryChart = Statechart.make(DraftDelivery)
