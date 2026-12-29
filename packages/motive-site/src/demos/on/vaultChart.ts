import { Rules, Simulator, State, Statechart, States, type CompiledState } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

const Unlock = Schema.TaggedStruct("Unlock", { badge: Schema.NonEmptyString })
const Ping = Schema.TaggedStruct("Ping", {})
const Audit = Schema.TaggedStruct("Audit", { inspector: Schema.NonEmptyString })
const Lock = Schema.TaggedStruct("Lock", {})
const EmergencySeal = Schema.TaggedStruct("EmergencySeal", { reason: Schema.NonEmptyString })
const AllVaultEvents = Schema.Union([Unlock, Ping, Audit, Lock, EmergencySeal])

const rules = Rules.of<typeof Vault>()

class Vault extends State.Compound<Vault>()("Vault", {
  pings: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Sealed, Open, Inspecting])
}

class Sealed extends State.Atomic<Sealed>()("Sealed", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("initial"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Unlock, Open, ({ event }) => ({ badge: event.badge })),
    on(
      Audit,
      [DoorCheck, SensorCheck],
      [
        [Inspecting, ({ event }) => ({ inspector: event.inspector })],
        [DoorCheck, () => ({ bolt: "checked" })],
        [SensorCheck, () => ({ seal: "armed" })],
      ],
    ),
  ])
}

class Open extends State.Atomic<Open>()("Open", {
  badge: Schema.NonEmptyString,
  unlocks: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Ping).update(Vault, ({ target }) => ({ pings: target.pings + 1 })),
    on(Unlock, Open, ({ state, event }) => ({
      badge: event.badge,
      unlocks: state.unlocks + 1,
    })).reenter(),
    on([Lock, EmergencySeal], Sealed, ({ event }) => ({
      note: event._tag === "EmergencySeal" ? event.reason : "locked",
    })),
  ])
}

class Inspecting extends State.Parallel<Inspecting>()("Inspecting", {
  inspector: Schema.NonEmptyString,
}) {
  static states = States.make(() => [DoorCheck, SensorCheck])
  static rules = rules(this, ({ on }) => [
    on(Unlock).when(() => false),
    on(AllVaultEvents, Sealed).except([Unlock], ({ event }) => ({
      note: "complement:" + event._tag,
    })),
  ])
}

class DoorCheck extends State.Atomic<DoorCheck>()("DoorCheck", { bolt: Schema.String }) {}
class SensorCheck extends State.Atomic<SensorCheck>()("SensorCheck", { seal: Schema.String }) {}

export const VaultChart = Statechart.make(Vault, { accepts: AllVaultEvents })
export const startVault = () => Effect.runSync(Simulator.make(VaultChart))
type Run = ReturnType<typeof startVault>

function commands(run: Run) {
  const open = run.snapshot.at(Open)
  return [
    Unlock.make({ badge: Option.isSome(open) && open.value.badge === "Ada" ? "Sam" : "Ada" }),
    Ping.make({}),
    Audit.make({ inspector: "Lin" }),
    Lock.make({}),
    EmergencySeal.make({ reason: "alarm" }),
  ]
}

export function sendVault(run: Run, command: string) {
  const event = commands(run).find((e) => e._tag === command)
  if (!event) throw new Error("Unknown vault command " + command)
  return Result.getOrThrow(run.send(event))
}

function fields(data: object) {
  return Object.entries(data)
    .filter(([key]) => key !== "_tag")
    .map(([key, value]) => key + ": " + JSON.stringify(value))
    .join(", ")
}

// A tuple or complement has one compiled edge shared by several dispatch keys.
function listeners(node: CompiledState) {
  return Array.from(new Set(Object.values(node.dispatch).flat())).sort((a, b) => a.position - b.position)
}

export function inspectVault(run: Run) {
  const { snapshot, trace } = run
  const { nodes } = snapshot.program
  const tag = (index: number) => nodes[index]!.tag
  const last = trace.at(-1)
  const sent = last?.op === "send" ? last : undefined
  const command = Schema.is(AllVaultEvents)(sent?.event) ? sent.event._tag : undefined
  const step = sent?.step
  const micro = step?.trace?.[0]
  const winner = micro?.winners[0]
  const edge = winner && listeners(nodes[winner.source]!).find((e) => e.position === winner.position)
  const active = snapshot.active.map((i) => nodes[i]!)
  const declined =
    command === "Unlock" && step?.outcome === "Refused" && active.some((node) => node.ref === Inspecting)

  function ruleStatus(e: NonNullable<typeof edge>): "matched" | "declined" | "excluded" | undefined {
    if (e === edge) return "matched"
    if (declined && nodes[e.source]!.ref === Inspecting) return e.guards.length ? "declined" : "excluded"
    return undefined
  }

  function describe(e: NonNullable<typeof edge>) {
    const owner = nodes[e.source]!
    const triggers = e.triggers.map((key) => key.slice(2))
    const targets = e.targets.map(tag)
    const base = { source: owner.tag, status: ruleStatus(e) }
    if (e.guards.length) return { ...base, code: "on(Unlock).when(() => false)", form: "Guarded sibling" }
    if (owner.ref === Inspecting)
      return {
        ...base,
        code: "on(AllVaultEvents, Sealed).except([Unlock], …)",
        form: "Complement .except([Unlock])",
      }
    if (!targets.length) return { ...base, code: "on(Ping).update(Vault, …)", form: "Targetless on(E)" }
    const args = [
      triggers.length > 1 ? "[" + triggers.join(", ") + "]" : triggers[0],
      targets.length > 1 ? "[" + targets.join(", ") + "]" : targets[0],
      targets.length > 1 ? "[…]" : "…",
    ]
    return {
      ...base,
      code: "on(" + args.join(", ") + ")" + (e.reentry ? ".reenter()" : ""),
      form: e.reentry
        ? "Self-target .reenter()"
        : targets.length > 1
          ? "Parallel multi-target pair list"
          : triggers.length > 1
            ? "Tuple on([" + triggers.join(", ") + "])"
            : "Single target + producer",
    }
  }

  return {
    tree: active.map((node) => ({
      tag: node.tag,
      depth: node.ancestors.length - 1,
      fields: fields(snapshot.data[node.index]!),
    })),
    rules: active.flatMap((node) => listeners(node).map(describe)),
    winner: edge && describe(edge),
    command,
    outcome: step?.outcome,
    before: trace.at(-2)?.step?.snapshot.seq ?? snapshot.seq,
    after: snapshot.seq,
    exits: micro?.exits.map(tag) ?? [],
    entries: micro?.entries.map(tag) ?? [],
    declined,
    controls: commands(run).map((event) => ({ id: event._tag, payload: fields(event) })),
  }
}
