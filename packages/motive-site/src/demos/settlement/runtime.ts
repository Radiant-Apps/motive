import { Resource, type Frame } from "@radiantops/motive"
import { ResourceProtocol, type Decision } from "@radiantops/motive/driver"
import { Effect, Exit } from "effect"
import { operation, request, Run } from "../../lessons/wave2d/lab.js"
import { Cancel, CheckoutChart, Receipt, RedemptionFailed } from "./checkout.js"
import { RetainedCheckout } from "./retained.js"
import { wallet } from "./wallet.js"
import { apply } from "./cell.js"

type Policy = "retain" | "consumeOnSuccess"
type Settlement = ReturnType<typeof operation>

export class Redemption {
  readonly run: Run
  readonly store = wallet()
  readonly intents = new Map<string, Settlement>()
  private readonly receipts = new Map<string, string>()
  private readonly staged = new Map<string, string>()
  private readonly hooks = Receipt.of({
    prepare: ({ material }) =>
      Effect.sync(() => {
        this.staged.set("receipt-1", material)
        return "receipt-1"
      }),
    settle: ({ key }) =>
      Effect.sync(() => {
        this.receipts.set(key, this.staged.get(key)!)
        this.staged.delete(key)
      }),
  })
  private readonly grant: ReturnType<typeof request>
  private pending?: { operation: Settlement; member: Frame["activities"][number] } | undefined

  constructor(readonly policy: Policy = "retain") {
    this.run = new Run(policy === "retain" ? RetainedCheckout : CheckoutChart)
    this.grant = request(this.run.snapshot)
  }
  get state() {
    return this.run.snapshot.configuration.at(-1)!
  }
  get activity() {
    return this.run.member?.status ?? (this.state === "Cancelled" ? "Cancelled" : "Delivered")
  }
  get receipt() {
    return this.pending ? "Publishing" : this.receipts.size ? "Published" : "None"
  }
  get consume() {
    return this.intents.values().next().value
  }
  private deliver(step: Decision) {
    if (!step.committed) return
    for (const [index, item] of step.plan.entries()) {
      if (item._tag === "Release") {
        const commit = ResourceProtocol.commit(step.snapshot, step.snapshot.seq, index)
        Effect.runSync(
          this.store.hooks.releaseGrant({ ...this.grant, disposition: item.disposition, commit }),
        )
      } else if (item._tag === "Settle") {
        const op = operation(step, index)
        if (op._tag === "Consume") {
          this.intents.set(op.commit.id, op)
          Effect.runSync(this.store.hooks.settle({ ...op }))
        } else if (op._tag === "Publish") {
          this.pending = { operation: op, member: this.run.member }
        }
      }
    }
  }
  dispatch(command: string) {
    const { run, pending, consume, store } = this
    if (command === "replay" && consume) {
      Effect.runSync(store.hooks.settle({ ...consume }))
    } else if (command === "confirm" && pending) {
      // The provider can finish the job even after the owning state exits.
      Effect.runSync(this.hooks.settle({ ...pending.operation }))
      this.pending = undefined
      this.deliver(run.confirm(pending.member.publications![0]!, pending.member))
    } else if (command === "cancel" && this.activity === "Publishing") {
      this.deliver(run.step({ _tag: "Event", event: Cancel.make({}) }))
    } else if (this.activity === "Running" && ["redeem", "reject", "cancel"].includes(command)) {
      const grant = this.grant
      const value = Effect.runSync(store.hooks.acquire({ ...grant }))
      const exit =
        command === "cancel"
          ? Exit.interrupt()
          : command === "reject"
            ? Exit.fail(RedemptionFailed.make({ reason: "Declined" }))
            : Exit.succeed({ credit: value.credit, receipt: "Receipt for voucher-1" })
      Effect.runSync(store.hooks.release({ ...grant, value, exit }))
      if (Exit.isSuccess(exit)) {
        const provider = Object.values(run.snapshot.facets.providers).find(
          (p) => p.resource.tag === Receipt.tag,
        )!
        const receipt = Effect.runSync(
          this.hooks.prepare({
            ...ResourceProtocol.operation(provider, run.member, ["receipt"]),
            provenance: grant.provenance,
            profile: undefined,
            material: exit.value.receipt,
          }),
        )
        this.deliver(run.finish(Exit.succeed({ credit: exit.value.credit, receipt })))
      } else if (command === "cancel") {
        this.deliver(run.step({ _tag: "Event", event: Cancel.make({}) }))
      } else this.deliver(run.finish(exit))
    }
  }
}

export const queue = [
  { _tag: "Publish", order: 2, credit: 25 },
  { _tag: "Consume", order: 5 },
  { _tag: "Publish", order: 7, credit: 40 },
  { _tag: "Publish", order: 3, credit: 10 },
] as const

type Cell = Resource.SettlementCell<{ credit: number }>
export class Deliveries {
  readonly commits = new Set<string>()
  readonly delivered = new Set<number>()
  naive: number | undefined
  cell: Cell | undefined
  callbacks = 0
  mutations = 0
  held = false
  last = ""
  dispatch(command: string) {
    if (command === "hold" && !this.delivered.has(5)) {
      this.held = true
      this.last = "Consume 5 is in transit."
      return
    }
    const delivery = queue.find((entry) => String(entry.order) === command)
    if (!delivery) return
    const { order } = delivery
    if (order === 5) this.held = false
    const commit = ResourceProtocol.commit({ chartName: "Wallet", instanceId: "demo" }, order, 0)
    this.delivered.add(order)
    this.callbacks++
    if (!this.commits.has(commit.id)) {
      this.commits.add(commit.id)
      this.naive = delivery._tag === "Publish" ? delivery.credit : undefined
    }
    const current = this.cell
    const next = apply(
      current,
      delivery,
      () => {
        if (delivery._tag !== "Publish") throw new Error("Only Publish carries material")
        return { credit: delivery.credit }
      },
      (cell) => {
        this.cell = cell
        this.mutations++
      },
    )
    const label = delivery._tag + " " + order
    this.last =
      next === current
        ? label +
          (order === current.order ? " replayed" : " arrived late") +
          ". Same cell (next === current)."
        : label + " saved a new cell."
  }
}
