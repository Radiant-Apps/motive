import { Simulator, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Option, Queue, Result } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { ConfirmOrder, Order, OrderWallChart, Rush, Stock } from "./order-wall.js"

const duration = "15 minutes"
const birth = () =>
  Effect.runSync(Simulator.make(OrderWallChart, { timers: { DispatchDeadline: duration } }))
type Snapshot = ReturnType<typeof birth>["snapshot"]

function head(snapshot: Snapshot) {
  return {
    seq: snapshot.seq,
    paths: snapshot.configuration.filter(Boolean),
    order: Option.getOrThrow(snapshot.at(Order)),
    stock: Option.getOrUndefined(snapshot.at(Stock)),
  }
}

// Each scenario starts from a fresh birth. Failed sends leave no decision in the trace.
export function fold(command: string) {
  const before = birth()
  const result =
    command === "Reset"
      ? Result.succeed(before)
      : before.send(
          command === "Rush"
            ? Rush.make({})
            : ConfirmOrder.make({ orderId: command === "Empty" ? "" : "A17" }),
        )
  const run = Result.isSuccess(result) ? result.success : before
  const { snapshot } = run
  const commits = run.trace.filter((row) => row.op !== "make" && row.step?.committed)
  const decision = commits.at(-1)?.step
  const trace = decision?.trace?.[0]
  const tag = (index: number) => snapshot.program.nodes[index]!.tag
  const plan = decision?.plan ?? []
  return {
    command,
    ...head(snapshot),
    committedRows: commits.length,
    failure: Result.isFailure(result) ? result.failure._tag : undefined,
    phases: trace && {
      exit: trace.exits.map(tag),
      transition: trace.winners.map((w) => tag(w.source)),
      entry: trace.entries.map(tag),
    },
    plan: plan.map((item) =>
      item._tag === "Emit"
        ? { kind: item._tag, name: item.address }
        : item._tag === "Start"
          ? { kind: item._tag, name: snapshot.program.mounts[item.member.mount]!.name }
          : { kind: item._tag, name: "" },
    ),
    emits: plan.filter((item) => item._tag === "Emit").map((item) => item.address),
    timers: snapshot.timers.map((timer) => ({
      name: snapshot.program.mounts[timer.mount]!.name,
      minutes: (timer.deadline! - decision!.meta.receivedAt) / 60000,
    })),
  }
}

export const maxAttempts = 4
interface Attempt {
  readonly redelivery: string
  readonly idempotencyKey: string
  readonly stamp: { readonly seq: number; readonly actionIndex: number }
  readonly status: number
  readonly exit: "Failure" | "Success"
}

export const openDelivery = Effect.gen(function* () {
  let healthy = false
  const results = yield* Queue.bounded<Attempt>(1)
  const attempts: Attempt[] = []
  const registration = OrderWallChart.toLayer(
    {
      timers: { DispatchDeadline: () => duration },
      emits: {
        OrderConfirmed: ({ stamp, idempotencyKey, redelivery }) =>
          Effect.suspend(() => {
            const status = healthy ? 200 : 500
            const webhook = status === 200 ? Effect.void : Effect.die(new Error("HTTP 500"))
            return webhook.pipe(
              Effect.onExit((exit) =>
                Queue.offer(results, { stamp, idempotencyKey, redelivery, status, exit: exit._tag }),
              ),
            )
          }),
      },
    },
    { redelivery: { maxAttempts, schedule: () => 1000 } },
  )
  const services = yield* Layer.build(
    registration.pipe(
      Layer.provideMerge(StatechartEngine.layerMemory),
      Layer.provideMerge(TestClock.layer({ warningDelay: Infinity })),
    ),
  )
  const client = (yield* Effect.provide(OrderWallChart.client, services))(Statechart.id("order"))
  yield* Effect.provide(client.start(), services)
  let outcome: string | undefined
  return (command: string) =>
    Effect.gen(function* () {
      if (command === "Healthy" || command === "Fail") healthy = command === "Healthy"
      if (command === "Confirm" && !outcome) {
        outcome = (yield* client.send.ConfirmOrder({ orderId: "A17" })).outcome
        if (outcome === "Handled") attempts.push(yield* Queue.take(results))
      }
      if (command === "Retry" && attempts.at(-1)?.exit === "Failure" && attempts.length < maxAttempts) {
        yield* TestClock.adjust(1000)
        attempts.push(yield* Queue.take(results))
      }
      return { ...head(yield* client.snapshot), outcome, healthy, attempts: attempts.slice() }
    }).pipe(Effect.provide(services))
})
export type Delivery = Effect.Success<ReturnType<Effect.Success<typeof openDelivery>>>
