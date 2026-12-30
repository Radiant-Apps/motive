import { Rules, State, Statechart, States, Violation } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { RecordSubmission, Submit } from "../../lessons/wave2b/charts/raise03.js"
import { start, type Run } from "../../lessons/wave2b/trials.js"

export type Variant =
  | { mode: "public" | "single" | "emit" }
  | { mode: "fifo"; reverse: boolean; listener: "active" | "departed" | "guarded" }
  | { mode: "priority"; listener: "Submitted" | "Validating" | "loop" }

export function listenerOf(v: Variant) {
  if (v.mode === "priority" && v.listener === "Validating") return "Validating"
  if (v.mode === "fifo" && v.listener === "departed") return "Editing"
  return "Submitted"
}

interface Write {
  id: string
  before: readonly string[]
  after: readonly string[]
}

const orderId = "order-123"

// Observe the actual producers in this simulation. A skipped delivery never
// makes a trace row, so we also need the inputs and the guard verdicts.
export function checkout(v: Variant): {
  accepts: readonly string[]
  initial: Snapshot
  submit: () => CheckoutRun
  record: (run?: Run) => CheckoutRun
} {
  const enqueued: string[] = []
  const writes: Write[] = []
  const declined = new Set<string>()
  const owner = listenerOf(v)
  const loop = v.mode === "priority" && v.listener === "loop"
  const reverse = v.mode === "fifo" && v.reverse
  function enqueue(id: string) {
    enqueued.push(id)
    return { orderId: id }
  }
  function record({ target, event }: { target: Checkout; event: typeof RecordSubmission.Type }) {
    const before = target.recordedIds
    const after = [...before, event.orderId]
    writes.push({ id: event.orderId, before, after })
    return { recordedIds: after }
  }
  const rules = Rules.of<typeof Checkout>()
  class Checkout extends State.Compound<Checkout>()("Checkout", {
    recordedIds: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  }) {
    static states = States.make(() =>
      v.mode === "priority" ? [Editing, Validating, Submitted] : [Editing, Submitted],
    )
  }
  class Editing extends State.Atomic<Editing>()("Editing") {
    static rules = rules(this, ({ on }) => {
      if (v.mode === "public") return [on(Submit, Submitted)]
      if (v.mode === "emit")
        return [on(Submit, Submitted).emit(RecordSubmission, ({ event }) => ({ orderId: event.orderId }))]
      if (v.mode === "priority")
        return [on(Submit, Validating).raise(RecordSubmission, ({ event }) => enqueue(event.orderId))]
      if (v.mode === "single")
        return [on(Submit, Submitted).raise(RecordSubmission, ({ event }) => enqueue(event.orderId))]
      const edge = on(Submit, Submitted)
        .raise(RecordSubmission, ({ event }) => enqueue(reverse ? "audit:" + event.orderId : event.orderId))
        .raise(RecordSubmission, ({ event }) => enqueue(reverse ? event.orderId : "audit:" + event.orderId))
      return owner === "Editing" ? [edge, on(RecordSubmission).update(Checkout, record)] : [edge]
    })
  }
  class Validating extends State.Atomic<Validating>()("Validating") {
    static rules = rules(this, ({ always, on }) =>
      owner === "Validating"
        ? [always(Submitted), on(RecordSubmission).update(Checkout, record)]
        : [always(Submitted)],
    )
  }
  class Submitted extends State.Atomic<Submitted>()("Submitted") {
    static rules =
      owner !== "Submitted"
        ? undefined
        : rules(this, ({ on }) => {
            if (loop)
              return [on(RecordSubmission).raise(RecordSubmission, ({ event }) => enqueue(event.orderId))]
            const edge = on(RecordSubmission)
            if (v.mode === "fifo" && v.listener === "guarded")
              return [
                edge
                  .when(({ event }) => {
                    const accept = !event.orderId.startsWith("audit:")
                    if (!accept) declined.add(event.orderId)
                    return accept
                  })
                  .update(Checkout, record),
              ]
            return [edge.update(Checkout, record)]
          })
  }
  const chart = Statechart.make(Checkout, {
    accepts: v.mode === "public" ? [Submit, RecordSubmission] : Submit,
  })
  const initial = start(chart)
  function inspect({ snapshot }: Run) {
    return {
      seq: snapshot.seq,
      active: snapshot.active.map((i) => snapshot.program.nodes[i]!.tag),
      ids: Option.getOrThrow(snapshot.at(Checkout)).recordedIds,
    }
  }
  function send(run: Run, event: typeof Submit.Type | typeof RecordSubmission.Type) {
    enqueued.length = 0
    writes.length = 0
    declined.clear()
    const result = run.send(event)
    const before = inspect(run)
    if (Result.isFailure(result)) {
      if (!(result.failure instanceof Violation)) throw result.failure
      return { error: result.failure, snapshot: inspect(run), before, run }
    }
    const next = result.success
    const step = next.trace.at(-1)!.step!
    const node = (i: number) => next.snapshot.program.nodes[i]!.tag
    let active = before.active
    let ids = before.ids
    let writeIndex = 0
    let popped = 0
    const rows = step.trace!.map(({ index, trigger, exits, entries, winners }) => {
      const left = exits.map(node)
      active = [...active.filter((tag) => !left.includes(tag)), ...entries.map(node)]
      const write = trigger === "e:RecordSubmission" ? writes[writeIndex++] : undefined
      if (write) {
        ids = write.after
        // The two payloads are distinct. A declined head can precede a match.
        popped = enqueued.indexOf(write.id) + 1
      }
      return { index, trigger, left, active, ids, write, popped, owner: node(winners[0]!.source) }
    })
    const slots = enqueued.map((id) => ({
      id,
      matched: rows.find((row) => row.write?.id === id)?.index,
      declined: declined.has(id),
    }))
    return { run: next, before, snapshot: inspect(next), decision: { rows, slots, step } }
  }
  return {
    accepts: initial.snapshot.program.manifest.accepts,
    initial: inspect(initial),
    submit: () => send(initial, Submit.make({ orderId })),
    record: (run = initial) => send(run, RecordSubmission.make({ orderId })),
  }
}
interface Snapshot {
  seq: number
  ids: readonly string[]
  active: string[]
}
export interface CheckoutRun {
  run: Run
  before: Snapshot
  snapshot: Snapshot
  error?: Violation
  decision?: {
    step: NonNullable<Run["trace"][number]["step"]>
    slots: { id: string; matched: number | undefined; declined: boolean }[]
    rows: {
      index: number
      trigger: string
      active: string[]
      left: string[]
      owner: string
      popped: number
      ids: readonly string[]
      write: Write | undefined
    }[]
  }
}
