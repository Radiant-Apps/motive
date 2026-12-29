import { Activity, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { ActivityHost, Identity } from "@radiantops/motive/driver"
import { Effect, Exit, Schedule, Schema } from "effect"
import { Runner, VirtualClock } from "./runner.js"

const input = Schema.Struct({ sku: Schema.String })
const ReserveStock = Activity.make("ReserveStock", { success: Schema.String, error: Schema.String })
const RetryStock = Retry.make("RetryStock")
const RetryFulfillment = Retry.make("RetryFulfillment")
type Response = "Succeed" | "Fail" | "Die"
interface Call {
  readonly attempt: number
  readonly key: string
}

function charts(innerRetry: boolean) {
  const rules = Rules.of<typeof FulfillmentJob>()
  class FulfillmentJob extends State.Compound<FulfillmentJob>()("FulfillmentJob", input) {
    static states = States.make(() => [Reserving, Reserved, OutOfStock])
  }
  class Reserving extends State.Atomic<Reserving>()("Reserving") {
    static rules = rules(this, ({ invoke, on }) => [
      innerRetry ? invoke(ReserveStock).retry(RetryStock) : invoke(ReserveStock),
      on(ReserveStock.Done, Reserved, ({ event }) => event.value),
      on(ReserveStock.Error, OutOfStock, ({ event }) => event.error),
    ])
  }
  class Reserved extends State.Done<Reserved>()("Reserved", Schema.String) {}
  class OutOfStock extends State.Error<OutOfStock>()("OutOfStock", Schema.String) {}
  const FulfillmentChart = Statechart.make(FulfillmentJob, {
    input,
    init: ({ input }) => [new FulfillmentJob(input)],
  })

  const FulfillmentSite = FulfillmentChart.as("Fulfillment")
  const orderRules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Fulfilling, Fulfilled, ManualReview, Halted])
  }
  class Fulfilling extends State.Atomic<Fulfilling>()("Fulfilling", input) {
    static rules = orderRules(this, ({ spawn, on }) => [
      spawn(FulfillmentSite, ({ state }) => ({ sku: state.sku })).retry(RetryFulfillment),
      on(FulfillmentSite.Done, Fulfilled, ({ event }) => ({ allocationId: event.value })),
      on(FulfillmentSite.Error, ManualReview, ({ event }) => ({ reason: event.error })),
      on(FulfillmentSite.Defect, Halted),
    ])
  }
  class Fulfilled extends State.Atomic<Fulfilled>()("Fulfilled", { allocationId: Schema.String }) {}
  class ManualReview extends State.Atomic<ManualReview>()("ManualReview", { reason: Schema.String }) {}
  class Halted extends State.Atomic<Halted>()("Halted") {}
  const OrderChart = Statechart.make(Order, { input, init: ({ input }) => [new Fulfilling(input)] })

  return {
    parent: OrderChart.registration({
      retries: { RetryFulfillment: () => ({ times: 1, schedule: Schedule.spaced("1 second") }) },
    }),
    child: (calls: Call[], response: () => Response) =>
      FulfillmentChart.registration({
        activities: {
          ReserveStock: ReserveStock.of(({ idempotencyKey }) =>
            Effect.gen(function* () {
              calls.push({ attempt: yield* Runtime.CurrentAttempt, key: idempotencyKey })
              switch (response()) {
                case "Succeed":
                  return "allocation-942"
                case "Fail":
                  return yield* Effect.fail("OutOfStock")
                case "Die":
                  return yield* Effect.die("Broken adapter")
              }
            }),
          ),
        },
        retries: { RetryStock: () => ({ times: 1, schedule: Schedule.spaced("500 millis") }) },
      }),
  }
}
const single = charts(false)
const nested = charts(true)

export class ChildBudgetRun {
  readonly clock = new VirtualClock()
  readonly parent: Runner
  readonly children: Array<{ runner: Runner; calls: Call[] }> = []
  private response: Response = "Succeed"

  constructor(readonly innerRetry = false) {
    this.parent = new Runner(this.clock, this.bindings.parent, "order-942", { sku: "M-42" })
    this.spawn()
  }

  private get bindings() {
    return this.innerRetry ? nested : single
  }
  get slot() {
    return this.parent.frame.children[0]
  }
  get child() {
    return this.children.at(-1)!.runner
  }
  get activity() {
    return this.child.frame.activities[0]
  }
  get total() {
    return this.children.reduce((n, child) => n + child.calls.length, 0)
  }
  get maximum() {
    return this.innerRetry ? 4 : 2
  }

  private spawn() {
    const slot = this.slot!
    const calls: Call[] = []
    const registration = this.bindings.child(calls, () => this.response)
    const runner = new Runner(
      this.clock,
      registration,
      Identity.child(slot),
      slot.input,
      this.parent.frame.ancestry,
    )
    this.children.push({ runner, calls })
  }

  dispatch(action: string) {
    const { activity, slot, clock, parent, child } = this
    if (!slot) return
    if (action === "Advance") {
      if (slot.status === "Retrying") {
        clock.now = slot.deadline!
        parent.step({ ...slot, _tag: "Retry" })
        this.spawn()
      } else if (activity?.status === "Retrying") {
        clock.now = activity.deadline!
        child.step({ ...activity, _tag: "Retry" })
      }
    } else if (
      activity?.status === "Running" &&
      (action === "Succeed" || action === "Fail" || action === "Die")
    ) {
      this.response = action
      clock.run(ActivityHost.run(child.host(activity)))
      const { frame } = child
      if (frame._tag === "Running") return
      const exit = frame.cause ? Exit.failCause(frame.cause) : Exit.succeed(frame.value)
      const through = slot.childThrough!
      child.dispose()
      if (!clock.run(ActivityHost.retryChild(parent.host(slot), exit, through))) {
        parent.step({ ...slot, _tag: "ChildOutcome", through, exit })
        parent.act.retries.delete(slot.ref)
      }
    }
  }

  dispose() {
    this.child.dispose()
    this.parent.dispose()
  }
}
