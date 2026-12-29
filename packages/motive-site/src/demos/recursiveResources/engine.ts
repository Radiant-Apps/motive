import { Simulator, type Frame } from "@radiantops/motive"
import {
  Delivery,
  Identity,
  Kernel,
  Publication,
  ResourceProtocol,
  type Stimulus,
} from "@radiantops/motive/driver"
import { Effect, Exit, Schema } from "effect"
import { operation } from "../../lessons/wave2d/lab.js"
import {
  Leaf,
  OwnerChart,
  Pool,
  Report,
  WorkerChart,
  makePoolHandlers,
  makeReportHandlers,
} from "./charts.js"

function provider(book: ResourceProtocol.LedgerTable, source: typeof Pool.source | typeof Report.source) {
  const found = Object.values(book).find((p) => p.resource === source)
  if (!found) throw new Error("Missing provider " + source.tag)
  return found
}

function scope(frame: Frame, id: string) {
  const binding = Object.values(frame.facets.delegations).find((d) => d.provider === id)
  return Schema.decodeUnknownSync(Schema.String)(binding?.scope)
}

function acquisition(book: ResourceProtocol.LedgerTable, frame: Frame) {
  const claim = frame.activities[0]!.claims![0]!
  return {
    ...ResourceProtocol.acquisition(book[claim.provider]!, claim),
    key: Schema.decodeUnknownSync(Schema.String)(claim.key),
    profile: undefined,
    provenance: { _tag: "ExternalAdmission" as const, admissionId: claim.owner },
  }
}

interface Shard {
  readonly name: string
  readonly key: string
  frame: Frame
}

// A simulator owns one instance. Pass the last decision's provider book to the
// next sibling, including when a release wakes it during a publication.
export class Descent {
  readonly owner = Effect.runSync(Simulator.make(OwnerChart, { publication: "manual" }))
  private book = this.owner.trace[0]!.step!.book
  private readonly shards: Shard[] = []
  private lease: string | undefined
  readonly depths: { depth: number; name: string; scope: string }[] = []
  readonly poolLog: string[] = []
  readonly reportLog: string[] = []
  private readonly pool = makePoolHandlers(this.poolLog)
  private readonly report = makeReportHandlers(this.reportLog)

  static atLeaves() {
    const run = new Descent()
    run.descend()
    return run
  }

  get input() {
    return provider(this.book, Pool.source)
  }
  get output() {
    return provider(this.book, Report.source)
  }

  get leaves() {
    return this.shards.map(({ name, key, frame }) => {
      const activity = frame.activities[0]
      const claim = activity?.claims?.[0]
      const entry = this.input.ledger.entries.find((e) => e.id === claim?.id)
      const state = frame.states.at(-1)
      if (!(state instanceof Leaf)) throw new Error("Expected a leaf")
      return {
        name,
        key,
        status: entry?.status ?? "Released",
        activity: activity?.status,
        result: state.result,
      }
    })
  }

  descend() {
    if (this.shards.length) return
    const visit = (parent: Frame) => {
      for (const member of parent.children) {
        const child = Effect.runSync(
          Simulator.make(WorkerChart, {
            input: Schema.decodeUnknownSync(Schema.String)(member.input),
            delegations: member.bindings!,
            book: this.book,
            depth: member.depth!,
            ancestors: parent.ancestry,
            name: Identity.child(member),
            publication: "manual",
          }),
        )
        this.book = child.trace[0]!.step!.book
        const frame = child.snapshot
        const name = member.key ?? "root"
        const depth = frame.facets.depth
        const prefix = scope(frame, this.input.id)
        if (this.depths[depth]?.scope !== prefix) this.depths.push({ depth, name, scope: prefix })
        if (frame.activities.length) {
          this.shards.push({ name, key: Schema.decodeUnknownSync(Schema.String)(member.input), frame })
          if (frame.activities[0]!.status === "Running")
            this.lease = Effect.runSync(this.pool.acquire(acquisition(this.book, frame)))
        } else visit(frame)
      }
    }
    visit(this.owner.snapshot)
  }

  private step(shard: Shard, stimulus: Stimulus) {
    const step = Kernel.step(shard.frame.program, shard.frame, stimulus, {
      book: this.book,
      beginOnArm: true,
      now: 0,
    })
    if (!step.committed) throw new Error("Uncommitted " + stimulus._tag)
    shard.frame = step.snapshot
    this.book = step.book
    return step
  }

  finish(name: string) {
    const shard = this.shards.find((s) => s.name === name)
    const member = shard?.frame.activities[0]
    if (!shard || member?.status !== "Running" || this.lease === undefined) return
    const grant = acquisition(this.book, shard.frame)
    const value = this.lease
    this.lease = undefined
    const material = { report: value }
    Effect.runSync(this.pool.release({ ...grant, value, exit: Exit.succeed(material) }))
    const report = Effect.runSync(
      this.report.prepare({
        ...ResourceProtocol.operation(this.output, member, ["report"]),
        profile: undefined,
        provenance: grant.provenance,
        material: material.report,
      }),
    )
    const exit = Exit.succeed({ report })
    const outputs = Publication.manifest(shard.frame.program.mounts[member.mount]!, member, exit, {})
    const step = this.step(shard, {
      ...member,
      _tag: "Publish",
      exit,
      outputs,
      finish: Delivery.finish(member.delivery!),
    })
    for (const [index, duty] of step.plan.entries()) {
      if (duty._tag === "Release") {
        Effect.runSync(
          this.pool.releaseGrant({
            ...grant,
            disposition: duty.disposition,
            commit: ResourceProtocol.commit(step.snapshot, step.snapshot.seq, index),
          }),
        )
      } else if (duty._tag === "Wake") {
        const next = this.shards.find((s) => s.frame.instanceId === duty.target.instanceId)!
        this.step(next, { ...duty.target, _tag: "Ready" })
        this.lease = Effect.runSync(this.pool.acquire(acquisition(this.book, next.frame)))
      } else if (duty._tag === "Settle") {
        Effect.runSync(this.report.settle({ ...operation(step, index) }))
        const row = step.snapshot.activities[0]!.publications![0]!
        this.step(shard, {
          ...member,
          _tag: "Published",
          confirmation: { provider: row.provider, keyId: row.keyId!, path: row.path },
        })
      }
    }
  }
}
