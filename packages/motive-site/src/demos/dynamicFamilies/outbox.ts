import { Activity, Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { Cause, DateTime, Effect, Option, Result, Schema } from "effect"

export const threads = ["billing", "deploy"] as const
const Thread = Schema.Literals(threads)
const Enqueue = Schema.TaggedStruct("Enqueue", { thread: Thread })
const RetryHead = Schema.TaggedStruct("RetryHead", { thread: Thread })
const AddUrgent = Schema.TaggedStruct("AddUrgent", {})

const Item = Schema.Struct({ id: Schema.String, label: Schema.String, blocked: Schema.Boolean })
const Receipt = Schema.Struct({ id: Schema.String, expiresAtMs: Schema.Finite })
const DeliverSend = Activity.make("DeliverSend", {
  input: Schema.Struct({ thread: Thread, label: Schema.String }),
  success: Schema.Void,
  error: Schema.String,
})
export const Deliveries = DeliverSend.each("Deliveries")
const RetireReceipt = Timer.absolute("RetireReceipt", { input: Schema.Finite })
export const Retirement = RetireReceipt.each("Retirement")

export function receiptKey(receipt: typeof Receipt.Type) {
  return receipt.id + "@" + receipt.expiresAtMs
}

function block(queues: Active["queues"], key: string, blocked: boolean) {
  const thread = threads.find((name) => queues[name][0]?.id === key)!
  const [head, ...tail] = queues[thread]
  return { ...queues, [thread]: [{ ...head!, blocked }, ...tail] }
}

const rules = Rules.of<typeof Active>()
class Active extends State.Atomic<Active>()("Active", {
  queues: Schema.Struct({ billing: Schema.Array(Item), deploy: Schema.Array(Item) }).pipe(
    Schema.withConstructorDefault(
      Effect.succeed({
        billing: [
          { id: "b-1", label: "Invoice #401", blocked: false },
          { id: "b-2", label: "Receipt #402", blocked: false },
        ],
        deploy: [{ id: "d-1", label: "Release v1.8", blocked: false }],
      }),
    ),
  ),
  nextSeq: Schema.Struct({ billing: Schema.Int, deploy: Schema.Int, urgent: Schema.Int }).pipe(
    Schema.withConstructorDefault(Effect.succeed({ billing: 3, deploy: 2, urgent: 1 })),
  ),
  receipts: Schema.Array(Receipt).pipe(
    Schema.withConstructorDefault(Effect.succeed([{ id: "r-0", expiresAtMs: 12000 }])),
  ),
  retired: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  log: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = rules(this, ({ invoke, arm, on }) => [
    // Keep a failed head mapped. Its settled exit survives until RetryHead.
    invoke(Deliveries, ({ state }) =>
      threads.flatMap((thread) => {
        const head = state.queues[thread][0]
        return head ? [[head.id, { thread, label: head.label }] as const] : []
      }),
    ),
    arm(Retirement, ({ state }) => {
      const first = state.receipts.reduce<typeof Receipt.Type | undefined>(
        (best, current) => (!best || current.expiresAtMs < best.expiresAtMs ? current : best),
        undefined,
      )
      return first ? [[receiptKey(first), first.expiresAtMs] as const] : []
    }),
    on(Enqueue).update(Active, ({ state, event: { thread } }) => {
      const seq = state.nextSeq[thread]
      const id = thread[0] + "-" + seq
      const label = thread === "billing" ? "Invoice #" + (400 + seq) : "Release v1." + (7 + seq)
      return {
        queues: { ...state.queues, [thread]: [...state.queues[thread], { id, label, blocked: false }] },
        nextSeq: { ...state.nextSeq, [thread]: seq + 1 },
        log: ["Enqueue " + id],
      }
    }),
    on(Deliveries.MemberDone).update(Active, ({ state, event, meta }) => {
      const thread = threads.find((name) => state.queues[name][0]?.id === event.key)!
      const receipt = { id: "r-" + event.key, expiresAtMs: meta.receivedAt + 15000 }
      return {
        queues: { ...state.queues, [thread]: state.queues[thread].slice(1) },
        receipts: [...state.receipts, receipt],
        log: [event.key + " MemberDone"],
      }
    }),
    on(Deliveries.MemberError).update(Active, ({ state, event }) => ({
      queues: block(state.queues, event.key, true),
      log: [event.key + " MemberError"],
    })),
    on(RetryHead)
      .when(({ state, event }) => state.queues[event.thread][0]?.blocked === true)
      .restart(Deliveries, ({ state, event }) => state.queues[event.thread][0]!.id)
      .update(Active, ({ state, event }) => {
        const key = state.queues[event.thread][0]!.id
        return { queues: block(state.queues, key, false), log: ["RetryHead " + key] }
      }),
    on(AddUrgent).update(Active, ({ state, meta }) => {
      const id = "urgent-" + state.nextSeq.urgent
      return {
        receipts: [...state.receipts, { id, expiresAtMs: meta.receivedAt + 4000 }],
        nextSeq: { ...state.nextSeq, urgent: state.nextSeq.urgent + 1 },
        log: ["AddUrgent " + id],
      }
    }),
    on(Retirement.MemberDone).update(Active, ({ state, event }) => {
      const expired = state.receipts.find((receipt) => receiptKey(receipt) === event.key)!
      return {
        receipts: state.receipts.filter((receipt) => receipt !== expired),
        retired: [...state.retired, expired.id],
        log: [expired.id + " MemberDone"],
      }
    }),
  ])
}
export const OutboxChart = Statechart.make(Active, { accepts: [Enqueue, RetryHead, AddUrgent] })

export function startKeyedPatterns() {
  return Effect.runSync(
    Simulator.make(OutboxChart, {
      startAt: DateTime.makeUnsafe(0),
      timers: { RetireReceipt: ({ input }) => DateTime.makeUnsafe(input) },
    }),
  )
}
export type Outbox = ReturnType<typeof startKeyedPatterns>

export function readOutbox(run: Outbox) {
  const { snapshot } = run
  const state = Option.getOrThrow(snapshot.at(Active))
  const timer = snapshot.timers[0]
  const latest = run.trace.findLast((entry) => entry.step)?.step
  const changes =
    latest?.family
      .filter((change) => change._tag !== "Settled")
      .map(({ _tag, key, ref }) => ({ _tag, key, ref })) ?? []
  return { state, timer, changes, now: DateTime.toEpochMillis(run.now) }
}

export function stepKeyedPatterns(run: Outbox, command: string): Outbox {
  const { state, timer } = readOutbox(run)
  if (command === "Reset") return startKeyedPatterns()
  if (command === "AddUrgent") return Result.getOrThrow(run.send(AddUrgent.make({})))
  if (command === "Advance") return Result.getOrThrow(run.advance(5000))
  if (command === "Next" && timer?.deadline !== undefined)
    return Result.getOrThrow(run.advanceTo(DateTime.makeUnsafe(timer.deadline)))
  const [action, thread] = command.split(":")
  if (!Schema.is(Thread)(thread)) return run
  if (action === "Enqueue") return Result.getOrThrow(run.send(Enqueue.make({ thread })))
  const head = state.queues[thread][0]
  if (!head) return run
  if (head.blocked)
    return action === "Retry" ? Result.getOrThrow(run.send(RetryHead.make({ thread }))) : run
  if (action === "Deliver") return Result.getOrThrow(run.resolve(Deliveries, undefined, { key: head.id }))
  if (action === "Fail")
    return Result.getOrThrow(run.reject(Deliveries, Cause.fail("timeout"), { key: head.id }))
  return run
}
