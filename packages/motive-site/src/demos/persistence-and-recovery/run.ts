import { Simulator } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import { Approve, Charge, Charging, PaymentChart } from "./payment.js"

export const Command = Schema.Literals([
  "Approve",
  "Crash before delivery",
  "Crash before outcome",
  "Commit outcome",
])
export type Command = typeof Command.Type
export const Leaf = Schema.Literals(["Pending", "Charging", "Settled"])
export type Leaf = typeof Leaf.Type

type Instance = Simulator.Simulator<typeof PaymentChart>
/** One payment, what its provider remembers, and where its first runner stopped. */
interface World {
  readonly instance: Instance
  /** The highest epoch installed beside the provider's own data. */
  readonly fence: number
  readonly ledger: string | null
  readonly crash: "delivery" | "outcome" | null
  /** The provider turned a write from an older epoch away. */
  readonly blocked: boolean
}

const start: World = {
  instance: Effect.runSync(
    Simulator.make(PaymentChart, {
      input: { paymentId: "pay-42-a1", amount: "$420" },
      startAt: DateTime.makeUnsafe("2027-01-04T14:00:00Z"),
      timers: { Deadline: "10 minutes" },
    }),
  ),
  fence: 1,
  ledger: null,
  crash: null,
  blocked: false,
}

/** Each lost owner raises the epoch by one. */
const epochOf = ({ trace }: Instance) => 1 + trace.filter(({ op }) => op === "crash").length
const charge = ({ snapshot }: Instance) =>
  snapshot.activities.find(({ status }) => status === "Running")?.input as
    | typeof Charge.spec.input.Type
    | undefined

/** What `ProviderFence` does in the provider's own transaction: only the installed epoch may write. */
function write(world: World, runner: Instance): World {
  const payment = charge(runner)
  return payment && epochOf(runner) === world.fence
    ? { ...world, ledger: payment.paymentId }
    : { ...world, blocked: true }
}
/** Two minutes later another runner resumes the committed head, and installs its epoch at the provider. */
function takeover(world: World, crash: NonNullable<World["crash"]>): World {
  const later = Result.getOrThrow(world.instance.advance("2 minutes"))
  const instance = Result.getOrThrow(later.crash())
  return { ...world, instance, fence: epochOf(instance), crash }
}

const steps: Readonly<Record<Command, (world: World) => World>> = {
  Approve: (world) => ({
    ...world,
    instance: Result.getOrThrow(world.instance.send(Approve.make({ paymentId: "pay-42-a1" }))),
  }),
  "Crash before delivery": (world) => takeover(world, "delivery"),
  // The first runner's call was already on its way, so it reaches the provider after the takeover.
  "Crash before outcome": (world) => write(takeover(world, "outcome"), world.instance),
  "Commit outcome": (world) => ({
    ...write(world, world.instance),
    blocked: world.blocked,
    instance: Result.getOrThrow(world.instance.resolve(Charge, undefined)),
  }),
}

/** What the plate shows. Work and data are null while no active state owns them. */
export interface Reading {
  readonly seq: number
  readonly leaf: Leaf
  readonly epoch: number
  readonly fence: number
  readonly amount: string | null
  readonly deadline: string | null
  readonly outbox: string | null
  readonly ledger: string | null
  readonly crash: World["crash"]
  readonly blocked: boolean
  readonly accepts: readonly Command[]
}

function read({ instance, fence, ledger, crash, blocked }: World): Reading {
  const { snapshot } = instance
  const leaf = Schema.decodeUnknownSync(Leaf)(snapshot.configuration.at(-1))
  const due = snapshot.timers.find(({ status }) => status === "Running")?.deadline
  const ready: Readonly<Record<Command, boolean>> = {
    Approve: leaf === "Pending",
    "Crash before delivery": leaf === "Charging" && crash === null,
    "Crash before outcome": leaf === "Charging" && crash === null,
    "Commit outcome": leaf === "Charging",
  }
  return {
    seq: snapshot.seq,
    leaf,
    epoch: epochOf(instance),
    fence,
    amount: Option.getOrNull(Option.map(snapshot.at(Charging), ({ amount }) => amount)),
    deadline: due === undefined ? null : new Date(due).toISOString().slice(11, 16),
    outbox: charge(instance)?.paymentId ?? null,
    ledger,
    crash,
    blocked,
    accepts: Command.literals.filter((command) => ready[command]),
  }
}

/** Plays every command from the first Snapshot, and keeps the reading before the last one. */
export function play(commands: readonly Command[]) {
  let world = start
  let before: Reading | null = null
  for (const command of commands) {
    before = read(world)
    world = steps[command](world)
  }
  return { now: read(world), before }
}
