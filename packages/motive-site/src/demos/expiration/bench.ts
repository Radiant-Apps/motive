import { Resource, Simulator } from "@radiantops/motive"
import { Kernel, ResourceProtocol } from "@radiantops/motive/driver"
import { DateTime, Effect, Result, Schema } from "effect"
import { operation, request } from "../../lessons/wave2d/lab.js"
import { codeStore } from "./code-store.js"
import { AccessCode, AdmissionReceipt, Again, Close, CodeAdmitted, Read, Reopen, venue } from "./venue.js"

type Call = Resource.Settlement<typeof AccessCode.source>
interface Packet {
  call: Call
  deliveries: number
  material?: string
}
interface Generation {
  id: string
  start: number
  deadline: number
  winner?: Call["_tag"]
  end?: number
}

export const retentionScenarios = [
  ["first", "First publication", ["read", "publish"]],
  ["soft", "Soft expiry", ["publish", "tick", "tick", "read", "expire"]],
  ["detached", "Republish and exit", ["publish", "tick", "publish", "plus20", "close"]],
  ["race", "Ack vs. old alarm", ["publish", "tick", "ack", "publish"]],
] as const
export const wireScenarios = [
  ["late-expire", "Late Expire", ["publish", "hold", "expire", "plus20", "publish", "deliver-3"]],
  ["late-publish", "Late Publish", ["hold", "publish", "tick", "ack", "deliver-2"]],
] as const

const scenarios = [...retentionScenarios, ...wireScenarios]

function simulation(consume: boolean) {
  const { VenueChart, Check, Issue } = venue(consume)
  const initial: Simulator.Simulator = Effect.runSync(
    Simulator.make(VenueChart, { timers: { Retention: 100 } }),
  )
  let run = initial
  const provider = () => Object.values(run.snapshot.facets.providers)[0]!
  const retained = () => Object.values(provider().retention)[0]
  const now = () => DateTime.toEpochMillis(run.now)
  const generations: Generation[] = []
  const packets: Packet[] = []
  const store = codeStore()
  const commits = new Set<string>()
  let naive: string | undefined
  let decision = ""
  let held = false
  let version = 0
  let notice = ""
  let readOutcome = ""
  let beforePublication = false
  let acquired = 0
  let handler = 0
  let reader: { start: number; value: string } | undefined
  let release: Resource.Disposition | undefined
  const cell = () => store.cells.values().next().value

  // Simulator drives admission but does no I/O. Run the reader hook only for
  // an actual grant. Neither comparison store controls the admission decision.
  const readerHooks = AccessCode.of({
    acquire: ({ key }) =>
      Effect.sync(() => {
        acquired++
        return key
      }),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    settle: store.hooks.settle,
  })
  function check(value: string) {
    handler++
    reader = { start: now(), value }
  }
  function deliver(packet: Packet) {
    const { call, material } = packet
    if (!commits.has(call.commit.id)) {
      commits.add(call.commit.id)
      naive = material
    }
    const previous = cell()
    Effect.runSync(store.hooks.settle(call))
    packet.deliveries++
    decision =
      previous && previous === cell()
        ? "current.order (" +
          previous.order +
          ") ≥ incoming.order (" +
          call.order +
          "). Returned unchanged."
        : call._tag + " #" + call.order + " wrote a " + cell()!._tag + " cell."
  }
  function advance(next: typeof run, material?: string) {
    const rows = next.trace.slice(run.trace.length)
    run = next
    for (const { step, to } of rows) {
      if (!step) continue
      for (const [index, item] of step.plan.entries()) {
        if (item._tag === "Release") release = item.disposition
        if (item._tag !== "Settle") continue
        const { evidence: _ignored, ...committed } = operation(step, index)
        const call: Call = {
          ...committed,
          ...(item.operation.evidence !== undefined && {
            evidence: Schema.decodeUnknownSync(AdmissionReceipt)(item.operation.evidence),
          }),
        }
        if (call._tag === "Publish") {
          const live = retained()!
          if (generations.at(-1)?.id !== live.generation)
            generations.push({ id: live.generation, start: to, deadline: live.deadline! })
        } else {
          const generation = generations.at(-1)!
          generation.winner = call._tag
          generation.end = to
        }
        const packet = { call, deliveries: 0, ...(material !== undefined && { material }) }
        packets.push(packet)
        if (!held) deliver(packet)
      }
    }
    if (!provider().ledger.entries.length) reader = undefined
  }

  function read() {
    beforePublication = version === 0
    acquired = 0
    handler = 0
    release = undefined
    // Closed has no local Check invocation. Probe its actual ledger with a
    // Check claim from the initial branch, without committing a new event.
    const branch = Result.getOrThrow((provider().open ? run : initial).send(Read.make({})))
    const start = branch.trace
      .slice(provider().open ? run.trace.length : initial.trace.length)
      .flatMap((t) => t.step?.plan ?? [])
      .find((item) => item._tag === "Start")
    if (start?._tag !== "Start") throw new Error("Missing reader start")
    let refusal = start.member.refusal
    if (provider().open) advance(branch)
    else {
      const frame = run.snapshot
      const probe = new ResourceProtocol.Transaction(
        frame.program,
        frame,
        now(),
        { book: frame.facets.providers },
        () => {},
      )
      refusal = probe.admit(frame.program.mounts[start.member.mount]!, start.member).refusal
    }
    if (refusal !== undefined) {
      const error = Schema.decodeUnknownSync(Resource.Unavailable(AccessCode))(refusal)
      readOutcome = error.reason
    } else {
      readOutcome = provider().ledger.entries[0]!.status
      check(Effect.runSync(readerHooks.acquire({ ...request(run.snapshot) })))
    }
  }

  function step(action: string) {
    const live = retained()
    notice = ""
    const ready = run.snapshot.configuration.includes("Open.Ready")
    const running = run.snapshot._tag === "Running"
    const prior = generations.at(-2)
    if (action === "read" && (ready || !provider().open)) read()
    if (action === "publish" && ready && running) {
      advance(Result.getOrThrow(run.send(Again.make({}))))
      const member = run.snapshot.activities[0]!
      const material = "code-1 (v" + ++version + ")"
      const key = Effect.runSync(
        store.hooks.prepare({
          ...ResourceProtocol.operation(provider(), member, ["code"]),
          profile: undefined,
          provenance: { _tag: "ExternalAdmission", admissionId: member.ref },
          material,
        }),
      )
      advance(Result.getOrThrow(run.resolve(Issue, { code: key })), material)
    }
    if (action === "finish" && reader) advance(Result.getOrThrow(run.resolve(Check, reader.value)))
    if (action === "ack" && provider().open) {
      const count = packets.length
      advance(Result.getOrThrow(run.send(CodeAdmitted.make({ key: "code-1", evidence: { gate: "A" } }))))
      if (count === packets.length) notice = "CodeAdmitted handled. No live entry to acknowledge."
    }
    if (action === "tick" || action === "plus20")
      advance(Result.getOrThrow(run.advance(action === "tick" ? 40 : 20)))
    if (action === "expire" && live) advance(Result.getOrThrow(run.advance(live.deadline! - now())))
    if (action === "close" && running)
      advance(Result.getOrThrow(run.send(provider().open ? Close.make({}) : Reopen.make({}))))
    if (action === "interrupt" && running) advance(Result.getOrThrow(run.interrupt()))
    if (action === "stale" && live && prior) {
      const frame = run.snapshot
      const result = Kernel.step(
        frame.program,
        frame,
        {
          _tag: "Expire",
          provider: provider().id,
          key: live.key,
          generation: prior.id,
        },
        { now: live.deadline! },
      )
      if (result.committed || result.snapshot !== frame)
        throw new Error("An old alarm changed the live generation")
      notice =
        result.outcome +
        " · gen-" +
        (generations.length - 1) +
        " alarm, gen-" +
        generations.length +
        " unchanged"
    }
    if (action === "hold") held = true
    if (action === "auto") {
      held = false
      for (const packet of packets) if (!packet.deliveries) deliver(packet)
    }
    const selected = packets.find((packet) => action === "deliver-" + packet.call.order)
    if (selected) deliver(selected)
    return {
      consume,
      now: now(),
      open: provider().open,
      live: retained(),
      state: run.snapshot._tag === "Running" ? run.snapshot.configuration.at(-1) : run.snapshot._tag,
      readOutcome,
      beforePublication,
      version,
      acquired,
      handler,
      reader,
      release,
      readers: provider().ledger.entries.length,
      generations,
      packets,
      held,
      notice,
      naive,
      cell: cell(),
      loads: store.loads(),
      decision,
    }
  }
  return step
}

export function bench() {
  let consume = false
  let step = simulation(consume)
  let scenario = ""
  return (action: string) => {
    if (action === "retain" || action === "consume") {
      const next = action === "consume"
      if (consume !== next) {
        consume = next
        action = scenario || "first"
      }
    }
    const preset = scenarios.find(([id]) => id === action)
    if (preset) {
      step = simulation(consume)
      scenario = action
      for (const command of preset[2]) step(command)
    }
    return { ...step(action), scenario }
  }
}
export type View = ReturnType<ReturnType<typeof bench>>
