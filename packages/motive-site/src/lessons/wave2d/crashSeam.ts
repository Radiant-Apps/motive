import { Resource, Simulator, type Activity } from "@radiantops/motive"
import { Publication, ResourceProtocol, type Decision } from "@radiantops/motive/driver"
import { Effect, Exit, Option, Result, Schema, Scope } from "effect"
import {
  AppendMessage,
  Cancel,
  Submission,
  Submit,
  Thread,
  ThreadChart,
  Transcript,
} from "./charts/overview01.js"
import { serialize } from "./serialize.js"

export const sentinel = "Meet at 5pm"
export const blob = "enc(sample-42)"
export const submission = "sub-a"
export const revision = "rev-42"
const start = () => Effect.runSync(Simulator.make(ThreadChart, { publication: "manual" }))
export function submissions() {
  return new Map([
    [submission, sentinel],
    ["sub-b", "Next message"],
  ])
}

export const producer = Resource.ProducerSchemaOf(AppendMessage.spec.input)
export const durable = Resource.DurableSchemaOf(AppendMessage.spec.input)
const handler = Resource.HandlerSchemaOf(AppendMessage.spec.input)
const material = Resource.HandlerSchemaOf(AppendMessage.spec.success)
const receipt = Submission.source.evidence

export function scan(json: string) {
  return json.split(sentinel).length - 1
}

function append(input: Activity.ActivityInputOf<typeof AppendMessage>) {
  // Fixed sample material stands in for the encrypted bytes. No encryption runs here.
  return Effect.sync(() => {
    if (input.submission.text !== sentinel) throw new Error("Unexpected submission")
    return material.make({ head: { encryptedBlob: blob } })
  })
}

type Staged = { readonly key: string; readonly encryptedBlob: string }
type Line = { readonly name: string; readonly detail: string }
export type Call = Line & { readonly process: number }
type Duty = Line & { readonly provider: string; readonly deliver: () => void }

function requireValue<A>(value: A | undefined): A {
  if (value === undefined) throw new Error("Missing provider record")
  return value
}

// The simulator owns the decisions. This small host plays the two stores and
// holds the resulting calls back so a reader can stop between deliveries.
export class ResourceRun {
  readonly mode = "Resource"
  run = Result.getOrThrow(start().send(Submit.make({ key: submission })))
  phase = 1
  process = 1
  killed = false
  cancelled = false
  notice = ""
  readonly trace: Call[] = []
  readonly duties: Duty[] = []
  readonly preparations: string[] = []
  readonly acquisitions: string[] = []
  readonly releases: Resource.Disposition[] = []
  readonly submissions = submissions()
  readonly staged = new Map<string, Staged>()
  readonly published = new Map<string, Resource.SettlementCell<string>>()
  readonly erased = new Map<string, Resource.SettlementCell<never>>()
  readonly initialGrant = this.run.snapshot.activities[0]!.claims![0]!.grant.id
  readonly grantOrder = this.grant!.order
  private scope?: Scope.Closeable | undefined
  local?: { readonly text: string } | undefined
  key?: string | undefined

  get checkpoint() {
    return serialize(this.run.snapshot)
  }
  get head() {
    return Option.getOrThrow(this.run.snapshot.at(Thread)).head
  }
  private get grant() {
    const { snapshot } = this.run
    const claim = snapshot.activities[0]?.claims?.[0]
    return claim && snapshot.facets.providers[claim.provider]!.ledger.entries.find((e) => e.id === claim.id)
  }
  get held() {
    return this.grant?.status === "Granted"
  }
  get finished() {
    return this.cancelled || this.phase === 6
  }
  get canCancel() {
    return !this.killed && !this.cancelled && this.phase <= 4
  }
  get visible() {
    return this.published.get(revision)?._tag === "Published"
  }
  get exists() {
    return this.submissions.has(submission)
  }
  get state() {
    return this.run.snapshot.configuration.at(-1)!
  }
  get input() {
    return Schema.decodeUnknownSync(durable)(this.run.snapshot.activities[0]!.input).submission
  }

  private record(name: string, detail: string) {
    this.trace.push({ process: this.process, name, detail })
  }

  private readonly inputHooks = Submission.of({
    acquire: ({ key, grant }) =>
      Effect.sync(() => {
        this.acquisitions.push(grant.id)
        this.record("acquire", key + " · handle #" + this.process)
        return { text: requireValue(this.submissions.get(key)) }
      }),
    release: (_args) => Effect.sync(() => this.record("release", "handle #" + this.process)),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        this.releases.push(disposition)
        this.record("releaseGrant", disposition)
      }),
    settle: (op) =>
      Effect.sync(() => {
        if (
          op._tag !== "Acknowledge" ||
          this.published.get(op.evidence?.revision ?? "")?._tag !== "Published"
        )
          throw new Error("Expected evidence for a published revision")
        const cell = Resource.orderedSettlement(this.erased.get(op.key), op, () => {
          throw new Error("Unexpected submission publication")
        })
        this.erased.set(op.key, cell)
        if (cell._tag === "Deleted") this.submissions.delete(op.key)
        this.record("Acknowledge", op.key + " erased")
      }),
  })

  // This Activity has one output path. Abandonment addresses the entire
  // provider/attempt scope (empty path), never a possibly missing output key.
  private readonly outputHooks = Transcript.of({
    prepare: ({ grant, material, path }) =>
      Effect.sync(() => {
        const id = JSON.stringify([grant.id, path])
        this.preparations.push(id)
        const existing = this.staged.get(grant.id)
        const row = existing ?? { ...material, key: revision }
        this.staged.set(grant.id, row)
        this.record("prepare", row.key + (existing ? " · reused" : " · staged"))
        return row.key
      }),
    abandon: ({ grant, path }) =>
      Effect.sync(() => {
        if (path.length) throw new Error("Expected attempt scope")
        this.staged.delete(grant.id)
        this.record("abandon", "staging cleared")
      }),
    settle: (op) =>
      Effect.sync(() => {
        const cell = Resource.orderedSettlement(
          this.published.get(op.key),
          op,
          () => requireValue(this.staged.get(op.grant.id)).encryptedBlob,
        )
        this.published.set(op.key, cell)
        this.staged.delete(op.grant.id)
        this.record("Publish", op.key + " visible")
      }),
  })

  private acquire() {
    const { snapshot } = this.run
    const claim = snapshot.activities[0]!.claims![0]!
    const provider = snapshot.facets.providers[claim.provider]!
    const args = {
      ...ResourceProtocol.acquisition(provider, claim),
      provenance: { _tag: "ExternalAdmission" as const, admissionId: claim.owner },
      profile: undefined,
      key: Schema.decodeUnknownSync(Submission.source.spec.key)(claim.key),
    }
    this.scope = Scope.makeUnsafe()
    this.local = Effect.runSync(
      Effect.acquireRelease(this.inputHooks.acquire(args), (value, exit) =>
        this.inputHooks.release({ ...args, value, exit }),
      ).pipe(Effect.provideService(Scope.Scope, this.scope)),
    )
  }

  private operation(path: ResourceProtocol.Output["path"]) {
    const { snapshot } = this.run
    const member = snapshot.activities[0]!
    const provider = requireValue(
      Object.values(snapshot.facets.providers).find((p) => p.resource.tag === Transcript.tag),
    )
    return {
      ...ResourceProtocol.operation(provider, member, path),
      profile: undefined,
      provenance: { _tag: "ExternalAdmission" as const, admissionId: member.ref },
    }
  }

  private prepare() {
    const result = Effect.runSync(append(handler.make({ submission: requireValue(this.local) })))
    // ActivityHost closes the handler's scope before projecting its outputs.
    Effect.runSync(Scope.close(requireValue(this.scope), Exit.succeed(result)))
    this.local = this.scope = undefined
    this.key = Effect.runSync(
      this.outputHooks.prepare({
        ...this.operation(Publication.pathFor(["head"])),
        material: result.head,
      }),
    )
  }

  private enqueue(step: Decision) {
    const { chartName, instanceId, seq } = step.snapshot
    step.plan.forEach((item, actionIndex) => {
      const provenance = {
        _tag: "CommittedIntent" as const,
        owner: { chartName, instanceId },
        seq,
        actionIndex,
      }
      const commit = ResourceProtocol.commit(step.snapshot, seq, actionIndex)
      if (item._tag === "Release") {
        const args = {
          ...item.acquisition,
          profile: undefined,
          provenance,
          commit,
          disposition: item.disposition,
          key: Schema.decodeUnknownSync(Submission.source.spec.key)(item.acquisition.key),
        }
        this.duties.push({
          provider: item.provider.resource.tag,
          name: "releaseGrant",
          detail: args.disposition,
          deliver: () => Effect.runSync(this.inputHooks.releaseGrant(args)),
        })
      }
      if (item._tag !== "Settle") return
      const { evidence, ...rest } = item.operation
      const op = {
        ...rest,
        provenance,
        commit,
        profile: undefined,
        key: Schema.decodeUnknownSync(Schema.NonEmptyString)(rest.key),
      }
      this.duties.push({
        provider: item.provider.resource.tag,
        name: op._tag,
        detail: op.key + " · order " + op.order,
        deliver: () => {
          if (op._tag === "Publish") Effect.runSync(this.outputHooks.settle(op))
          else
            Effect.runSync(
              this.inputHooks.settle({ ...op, evidence: Schema.decodeUnknownSync(receipt)(evidence) }),
            )
        },
      })
    })
  }

  private deliver(name: string) {
    const index = this.duties.findIndex((d) => d.name === name)
    if (index < 0) throw new Error("Missing committed " + name)
    this.duties[index]!.deliver()
    this.duties.splice(index, 1)
  }

  private publish() {
    this.deliver("Publish")
    this.run = Result.getOrThrow(this.run.confirmPublication(requireValue(this.run.pendingPublications[0])))
    const reply = this.run.trace.at(-1)!
    if (reply.step) this.enqueue(reply.step)
    return reply
  }

  next() {
    if (this.killed || this.finished) return
    this.notice = ""
    switch (this.phase) {
      case 1:
        this.acquire()
        break
      case 2:
        this.prepare()
        break
      case 3:
        this.run = Result.getOrThrow(this.run.resolve(AppendMessage, { head: requireValue(this.key) }))
        this.key = undefined
        this.enqueue(this.run.trace.at(-1)!.step!)
        break
      case 4:
        this.publish()
        break
      case 5:
        this.deliver("Acknowledge")
        this.deliver("releaseGrant")
    }
    this.phase++
  }

  cancel() {
    if (!this.canCancel) return
    const staging = this.key ? this.operation([]) : undefined
    this.run = Result.getOrThrow(this.run.send(Cancel.make({})))
    const step = this.run.trace.at(-1)!.step!
    if (!step.committed || this.run.snapshot.activities.length) throw new Error("Attempt still live")
    this.enqueue(step)
    const release = this.scope && Scope.closeUnsafe(this.scope, Exit.interrupt())
    if (release) Effect.runSync(release)
    this.scope = this.local = this.key = undefined
    if (staging) Effect.runSync(this.outputHooks.abandon(staging))
    if (this.phase === 4) {
      const reply = this.publish()
      if (reply.outcome !== "Stale" || reply.reason !== "Superseded" || this.head !== undefined)
        throw new Error("Unexpected delivery after exit")
      this.notice =
        "Appending exited after commit. Publication still finished, AppendMessage.Done was suppressed as stale, and head stays unset."
    } else {
      this.notice = staging
        ? "Exiting Appending cancelled the attempt. The provider ran abandon to remove staging and kept the submission."
        : "Exiting Appending cancelled the attempt."
    }
    this.deliver("releaseGrant")
    this.cancelled = true
  }

  power() {
    if (this.finished) return
    if (!this.killed) {
      this.killed = true
      this.notice = this.local
        ? "SIGKILL skipped release. The grant is still held."
        : this.key
          ? "The worker lost the prepared key. The attempt is still live and the staged revision is still private."
          : this.phase === 4
            ? "The worker died after commit. The replacement still owes publication of rev-42."
            : "SIGKILL cleared process memory. The checkpoint and provider stores survived."
      this.scope = this.local = this.key = undefined
      this.run = Result.getOrThrow(this.run.crash())
      return
    }
    this.killed = false
    this.process++
    if (this.phase < 4) {
      this.acquire()
      if (this.phase === 3) this.prepare()
      else this.phase = 2
      this.notice =
        this.phase === 3
          ? "The replacement called prepare with the same identity. It reused rev-42 and left the staging intact."
          : "The replacement reopened sub-a under the same grant with a fresh local handle."
    } else {
      const publish = this.phase === 4
      while (this.phase < 6) this.next()
      this.notice = publish
        ? "The replacement published rev-42, delivered Done and finished cleanup without running the handler again."
        : "The head was already saved. The replacement finished cleanup without publishing again."
    }
  }
}
