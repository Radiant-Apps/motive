import { Cause, Exit, Schema } from "effect"
import { workKey } from "./Compile.js"
import type { Mount, Program } from "./Compile.js"
import type { Options, Signal, Produce, Change, Intent, Stimulus, StepMeta, Decision } from "./Decision.js"
import { slot } from "./Snapshot.js"
import type { Member, Cohort, Work, Frame, Identity } from "./Snapshot.js"
import * as Publication from "./Publication.js"
import * as Journal from "./RetryJournal.js"
import * as Protocol from "./ResourceProtocol.js"
import * as Delivery from "./Delivery.js"
import * as Ev from "./Event.js"
import * as Incident from "./Incident.js"
import { checkFamilyKey } from "./KeyLimit.js"
import { fail, isRecord } from "./Types.js"

function iterable(v: object): v is Iterable<unknown> {
  return Symbol.iterator in v
}
type Input = readonly [string, unknown]
function roster(value: unknown, withInput: boolean, family: string): readonly Input[] {
  const result: Input[] = []
  const keys = new Set<string>()
  function put(k: unknown, v: unknown) {
    if (typeof k !== "string") return fail("FamilyNeedsStringKey")
    checkFamilyKey(k, family)
    if (keys.has(k)) fail("DuplicateMember", k)
    keys.add(k)
    result.push([k, withInput ? v : undefined])
  }
  if (!isRecord(value)) return fail("InvalidFamilyMapping")
  if (iterable(value)) {
    for (const item of value) {
      if (Array.isArray(item) && item.length === 2) put(item[0], item[1])
      else if (!withInput) put(item, undefined)
      else fail("InvalidFamilyMapping")
    }
  } else for (const [k, v] of Object.entries(value)) put(k, v)
  return result.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}
export function eventValue(e: Ev.Event, input: unknown): unknown {
  const s = Ev.address(e).schema
  const value = Schema.isSchema(s) ? s : Schema.make<Schema.Top>(s.ast)
  return value.make(input === undefined ? {} : input)
}
function value(s: Schema.Constraint | undefined, input: unknown): unknown {
  if (!s) return undefined
  const schema = Schema.isSchema(s) ? s : Schema.make<Schema.Top>(s.ast)
  return schema.make(input === undefined && s.ast._tag === "Objects" ? {} : input)
}
function cancelled(member: Member): Member {
  const {
    deadline: _deadline,
    publications: _outputs,
    confirmed: _confirmed,
    publicationRetry: _publicationRetry,
    ...rest
  } = member
  return Object.freeze({
    ...rest,
    status: "Settled",
    exit: Exit.interrupt(),
    ...(member.delivery && { delivery: Object.freeze({ ...member.delivery, finished: true }) }),
  })
}
function running(c: Cohort) {
  return Object.values(c.rows).some((r) => r.status !== "Settled")
}
function live(m: Member | undefined) {
  return m && m.status !== "Settled" && m.status !== "Waiting" && m.status !== "Publishing"
}
function equal(a: Member | undefined, b: Member | undefined) {
  return a?.ref === b?.ref && a?.attempt === b?.attempt && a?.status === b?.status
}
function original(work: Work, m: Member) {
  return work[m.mount]?.rows[slot(m.key)]
}
export interface Environment extends Identity {
  readonly options: Options
  readonly program: Program
  readonly meta: StepMeta
  readonly depth: number
  readonly before: Frame | undefined
  readonly ancestors: readonly Identity[]
  readonly index: number
  readonly produce: Produce
  readonly record: (intent: Intent) => void
  readonly enqueue: (signal: Signal) => void
}
export class Workset {
  readonly changes: Change[] = []
  readonly transaction: Protocol.Transaction
  readonly rows: Record<number, Cohort>
  private readonly initial: Work
  private readonly sends: Array<Extract<Intent, { _tag: "Send" }>> = []
  private readonly controlled = new Set<number>()
  private ordinal = 0
  private step = -1
  private staging: Work | undefined
  private count = 0
  constructor(readonly env: Environment) {
    this.transaction = new Protocol.Transaction(
      env.program,
      env,
      env.meta.receivedAt,
      env.options,
      env.record,
    )
    this.initial = env.before?.work ?? {}
    this.rows = { ...this.initial }
    for (const c of Object.values(this.rows))
      for (const r of Object.values(c.rows)) if (r.key !== undefined) this.count++
  }
  get visible() {
    return this.staging ?? this.rows
  }
  private generation(mount: Mount, key?: string) {
    if (this.step !== this.env.index) {
      this.step = this.env.index
      this.ordinal = 0
    }
    const revision = this.env.meta.seq,
      microstep = this.step,
      ordinal = this.ordinal++
    return {
      revision,
      microstep,
      ordinal,
      ref: Delivery.ref(
        this.env.chartName,
        this.env.instanceId,
        mount.id,
        key,
        revision,
        microstep,
        ordinal,
        this.env.options.startId,
      ),
    }
  }
  private change(tag: Change["_tag"], m: Member) {
    if (m.key === undefined) return
    this.changes.push(Object.freeze({ _tag: tag, mount: m.mount, key: m.key, ref: m.ref }))
    if (tag === "Added") this.count++
    if (tag === "Removed") this.count--
    if (this.env.program.mounts[m.mount]!.mode === "each" && (tag === "Added" || tag === "Removed"))
      this.env.enqueue({
        key: workKey(m.mount, "Member" + tag),
        event: { key: m.key, ref: m.ref },
        member: true,
      })
  }
  private batch(m: Mount, c: Cohort) {
    if (m.mode !== "batch" || running(c)) return
    const entries = Object.values(c.rows)
    if (entries.some((e) => e.refusal !== undefined && e.depth !== undefined)) return
    const value = Object.freeze(Object.fromEntries(entries.map((e) => [e.key!, e.exit])))
    this.env.enqueue({
      key: workKey(m.index, "Done"),
      event: { value },
      batch: { mount: m.index, token: c.token },
    })
  }
  private put(m: Mount, next: Record<string, Member>, token: string) {
    const previous = this.rows[m.index]
    const current = Object.freeze({ token, rows: Object.freeze(next) })
    this.rows[m.index] = current
    if (m.mode === "each" && previous) {
      if (running(previous) && !running(current))
        this.env.enqueue({ key: workKey(m.index, "Settled"), event: {} })
      if (Object.keys(previous.rows).length && !Object.keys(next).length)
        this.env.enqueue({ key: workKey(m.index, "Empty"), event: {} })
    }
  }
  private update(m: Member) {
    const c = this.rows[m.mount]!
    this.put(this.env.program.mounts[m.mount]!, { ...c.rows, [slot(m.key)]: m }, c.token)
  }
  capacity(m: Mount) {
    const result = this.env.produce(m.options.capacity, m.scope) ?? Infinity
    return typeof result === "number" ? result : fail("InvalidCapacity", m.name)
  }
  private arm(m: Mount, raw: unknown, key?: string, captured?: Member): Member {
    const site = m.site
    if (site.kind === "Provider") return fail("InvalidArming")
    let input: unknown
    try {
      input = captured ? captured.input : value(m.inputPlan?.producer ?? site.spec.input, raw)
    } catch (cause) {
      if (site.kind === "Child")
        return fail("ChildArmingDefect", m.name + " " + (key ?? "") + " " + String(cause), {
          cause,
          site: m.name,
          key,
        })
      throw cause
    }
    const extra = { member: { key, input } }
    const retry = m.declaration.retry
    const retryInput = captured
      ? captured.retryInput
      : retry
        ? value(retry.spec.input, this.env.produce(m.declaration.retryInput, m.scope, extra))
        : undefined
    const generation = this.generation(m, key)
    const member: Member = {
      ...generation,
      mount: m.index,
      attempt: 1,
      input,
      status: "Running",
      ...(key !== undefined && { key }),
      ...(retry && { retryInput }),
      ...(site.kind === "Child" && { childThrough: 0 }),
    }
    if (site.kind === "Child") {
      const group = site.spec.recursive
      const depth = group && this.env.program.chart.spec.recursive === group ? this.env.depth + 1 : 0
      if (group && depth > group.maximumDepth) {
        const defect = Object.freeze({
          _tag: "RecursiveDepthExceeded",
          chart: site.spec.name,
          maximumDepth: group.maximumDepth,
          depth,
        })
        this.defect(m, member, Cause.die(defect))
        return Object.freeze({
          ...member,
          depth,
          status: "Settled",
          refusal: defect,
          exit: Exit.die(defect),
        })
      }
      const bindings = Protocol.delegate(this.env.program, this.env, m, this.env.options, (v) =>
        this.env.produce(v, m.scope, extra),
      )
      return Object.freeze({ ...member, bindings, depth })
    }
    if (site.kind === "Activity") {
      const attempt = captured
        ? Protocol.reissue({
            ...member,
            attempt: 0,
            ...(captured.claims && { claims: captured.claims }),
            ...(captured.bindings && { bindings: captured.bindings }),
          })
        : Protocol.durable(this.env.program, this.env, m, member, this.env.options)
      return this.begin(attempt)
    }
    return Object.freeze(member)
  }
  private begin(member: Member): Member {
    const epoch = this.env.options.ownerEpoch ?? 1
    const armed = { ...Delivery.arm(member.ref, epoch), attempt: member.attempt }
    const delivery = this.env.options.beginOnArm
      ? Delivery.advance(armed, { ...armed, _tag: "Begin", delivery: 1 }).cursor!
      : armed
    return Object.freeze({ ...member, delivery: Object.freeze(delivery) })
  }
  private cohort(m: Mount, items: readonly Input[], prior?: Cohort) {
    const token = prior?.token ?? this.generation(m).ref
    const rows: Record<string, Member> = {}
    const removed = new Set(Object.keys(prior?.rows ?? {}))
    const changes: Array<readonly ["Added" | "Removed", Member]> = []
    for (const [key, input] of items) {
      const id = slot(key)
      const old = prior?.rows[id]
      removed.delete(id)
      const entry = old ?? this.arm(m, input, key)
      rows[id] = entry
      if (!old) changes.push(["Added", entry])
    }
    for (const id of removed) {
      const member = prior!.rows[id]!
      this.drop(member, "Cancelled")
      changes.push(["Removed", member])
    }
    if (prior && !changes.length) return false
    changes.sort(([, a], [, b]) => (a.key! < b.key! ? -1 : a.key! > b.key! ? 1 : 0))
    for (const [tag, member] of changes) this.change(tag, member)
    this.put(m, rows, token)
    this.batch(m, this.rows[m.index]!)
    return true
  }
  private single(m: Mount) {
    const member = this.arm(m, this.env.produce(m.input, m.scope))
    this.put(m, { [slot()]: member }, member.ref)
  }
  beforeEntry(owner: number) {
    const ids = this.env.program.nodes[owner]!.mounts
    for (const i of ids) {
      const m = this.env.program.mounts[i]!
      this.controlled.delete(i)
      if (m.site.kind === "Provider") this.transaction.open(m, this.capacity(m), m.options.profile)
      else if (m.mode === "each") this.put(m, {}, this.generation(m).ref)
    }
    // As on later passes, read the same empty roster for every newly
    // mounted family. Keep child input capture ahead of entry actions.
    if (this.env.program.families.length) this.staging = { ...this.rows }
    for (const i of ids) {
      const m = this.env.program.mounts[i]!
      if (m.site.kind === "Provider") continue
      if (m.mode === "each" || (m.site.kind === "Child" && m.mode === "batch")) {
        this.cohort(
          m,
          roster(this.env.produce(m.input, m.scope), !!m.site.spec.input, m.name),
          this.rows[i],
        )
      } else if (m.site.kind === "Child") this.single(m)
    }
    this.staging = undefined
  }
  afterEntry(owner: number) {
    for (const i of this.env.program.nodes[owner]!.mounts) {
      const m = this.env.program.mounts[i]!
      if (
        m.site.kind === "Provider" ||
        m.site.kind === "Child" ||
        m.mode === "each" ||
        this.controlled.has(i)
      )
        continue
      if (m.mode === "single") this.single(m)
      else this.cohort(m, roster(this.env.produce(m.input, m.scope), !!m.site.spec.input, m.name))
    }
  }
  /** Evaluate every mapping against the same previous view. Never let the
   * position of a declaration decide which generation a follower observes. */
  reconcile(): boolean {
    let changed = false
    this.staging = { ...this.rows }
    for (const i of this.env.program.families) {
      const c = this.rows[i]
      if (!c) continue
      const m = this.env.program.mounts[i]!
      if (m.site.kind === "Provider") continue
      if (this.cohort(m, roster(this.env.produce(m.input, m.scope), !!m.site.spec.input, m.name), c))
        changed = true
    }
    this.staging = undefined
    return changed
  }
  private drop(m: Member, why: "Cancelled" | "Interrupted" | "Superseded") {
    if (m.status !== "Settled" && m.status !== "Publishing") this.transaction.release(m, why)
  }
  depart(owner: number, why: "Cancelled" | "Interrupted" = "Cancelled") {
    for (const i of this.env.program.nodes[owner]!.mounts) {
      const m = this.env.program.mounts[i]!
      if (m.site.kind === "Provider") this.transaction.close(m)
      const c = this.rows[i]
      if (!c) continue
      for (const member of Object.values(c.rows)) {
        this.drop(member, why)
        this.change("Removed", member)
      }
      delete this.rows[i]
    }
  }
  control(m: Mount, selector: unknown, restart: boolean) {
    const c = this.rows[m.index]
    if (m.mode === "single") {
      if (m.site.kind !== "Timer") fail("TimerControlRequiresTimer")
      this.controlled.add(m.index)
      if (restart) this.single(m)
      else delete this.rows[m.index]
      return
    }
    if (m.mode !== "each" || !c) return fail("ControlRequiresOpenFamily")
    const member =
      typeof selector === "string"
        ? c.rows[slot(selector)]
        : Object.values(c.rows).find((r) => isRecord(selector) && r.ref === selector.ref)
    if (!member) return fail("StaleMember", m.name)
    if (!restart && member.exit) fail("MemberAlreadySettled", m.name)
    this.drop(member, restart ? "Superseded" : "Cancelled")
    const next = restart ? this.arm(m, member.input, member.key, member) : cancelled(member)
    this.change(restart ? "Restarted" : "Settled", next)
    this.update(next)
  }
  send(m: Mount, event: Ev.Event, payload: unknown) {
    const key =
      m.mode === "single"
        ? undefined
        : isRecord(payload) && typeof payload.key === "string"
          ? payload.key
          : fail("ChildSendNeedsDestination")
    const member = this.rows[m.index]?.rows[slot(key)]
    if (!member) return fail("ChildSendTargetMustExist", m.name + " " + (key ?? ""))
    if (member.status !== "Running") fail("SendTargetMustBeRunning", member.ref)
    const input = m.mode === "single" ? payload : isRecord(payload) ? payload.input : undefined
    this.sends.push({ _tag: "Send", member, address: Ev.name(event), event: eventValue(event, input) })
  }
  acknowledge(m: Mount, payload: unknown) {
    if (!isRecord(payload) || !("key" in payload)) return fail("InvalidAcknowledgement")
    const id = Protocol.providerId(this.env, m, this.transaction.book)
    const p = this.transaction.book[id] ?? fail("ProviderRequired", m.name)
    const arming = this.env.meta.messageId
    this.transaction.settle(
      id,
      "Acknowledge",
      payload.key,
      {
        provider: id,
        owner: this.env.instanceId,
        path: [],
        profile: p.profile,
        grant: { id: arming, arming, attempt: 1 },
      },
      payload.evidence,
    )
  }
  private defect(m: Mount, member: Member, cause: Cause.Cause<unknown>): Signal {
    const { chartName, instanceId, ancestors, meta, options } = this.env
    const target = Object.freeze({ chartName, instanceId })
    const incident = Incident.make({
      cause,
      target,
      ancestry: ancestors.length ? [ancestors[0]!, ...ancestors.slice(1), target] : [target],
      origin: m.site.kind === "Child" ? "Child" : "Activity",
      occurredAt: meta.receivedAt,
      seq: meta.seq,
      messageId: meta.messageId,
      stimulus: m.mode === "single" ? "Defect" : "MemberDefect",
      provenance: options.provenance ?? { _tag: "ExternalAdmission", admissionId: meta.messageId },
    })
    const s = {
      key: workKey(m.index, m.mode === "single" ? "Defect" : "MemberDefect"),
      event: {
        incident,
        defect: Cause.squash(cause),
        ...(member.key !== undefined && { key: member.key }),
      },
      defect: { cause, owner: m.owner },
    }
    this.env.enqueue(s)
    return s
  }
  private outcome(m: Mount, member: Member, exit: Exit.Exit<unknown, unknown>) {
    const c = this.rows[m.index]!
    if (member.status !== "Publishing")
      this.transaction.release(member, Exit.isSuccess(exit) ? "Succeeded" : "Failed")
    const key = member.key === undefined ? {} : { key: member.key }
    const prefix = m.mode === "single" ? "" : "Member"
    if (Exit.isSuccess(exit)) {
      this.env.enqueue({ key: workKey(m.index, prefix + "Done"), event: { ...key, value: exit.value } })
    } else {
      const failure = exit.cause.reasons.find(Cause.isFailReason)
      if (failure && !Cause.hasDies(exit.cause))
        this.env.enqueue({
          key: workKey(m.index, prefix + "Error"),
          event: { ...key, error: failure.error, cause: exit.cause },
        })
      else
        this.defect(
          m,
          member,
          Cause.hasDies(exit.cause)
            ? exit.cause
            : Cause.die({
                _tag:
                  m.site.kind === "Child"
                    ? "ChildInterruptedWithoutCancellation"
                    : "ActivityInterruptedWithoutCancellation",
                cause: exit.cause,
                statePath: this.env.program.nodes[m.owner]!.path,
                activity: m.tag,
                occurrence: m.name,
                arming: member.ref,
                attempt: member.attempt,
                ...key,
              }),
        )
    }
    if (m.mode === "single" && m.site.kind !== "Child") delete this.rows[m.index]
    else {
      const {
        publications: _outputs,
        confirmed: _confirmed,
        publicationRetry: _retry,
        deadline: _deadline,
        ...rest
      } = member
      const settled = Object.freeze({ ...rest, status: "Settled" as const, exit })
      this.change("Settled", settled)
      this.put(m, { ...c.rows, [slot(member.key)]: settled }, c.token)
      this.batch(m, this.rows[m.index]!)
    }
  }
  accept(s: Extract<Stimulus, { readonly mount: number }>): Decision["outcome"] {
    const current = this.rows[s.mount]?.rows[slot(s.key)]
    if (!current || current.ref !== s.ref || current.attempt !== s.attempt || current.status === "Settled")
      return "Stale"
    const m = this.env.program.mounts[s.mount]!
    if (s._tag === "ChildOutcome" || s._tag === "ChildRetry") {
      if (
        m.site.kind !== "Child" ||
        current.status !== "Running" ||
        !Number.isSafeInteger(s.through) ||
        s.through < current.childThrough!
      )
        return "Stale"
      if (s.through !== current.childThrough) return "Gap"
    }
    let finished = current
    if (s._tag === "Outcome" || s._tag === "Publish" || s._tag === "WaitRetry") {
      if (
        m.site.kind !== "Activity" ||
        !current.delivery ||
        s.finish?._tag !== "Finish" ||
        current.status !== "Running"
      )
        return "Stale"
      const result = Delivery.advance(current.delivery, s.finish, this.env.options.ownerEpoch)
      if (!result.cursor) return result.outcome === "Gap" ? "Gap" : "Stale"
      finished = Object.freeze({ ...current, delivery: Object.freeze(result.cursor) })
    }
    if (s._tag === "Ready") {
      if (current.status !== "Waiting") return "Stale"
      const active = this.transaction.admit(m, current, s.refusal)
      if (active.status === "Waiting") return "Stale"
      this.update(active)
    } else if (s._tag === "Retry") {
      if (current.status !== "Retrying") return "Stale"
      const next = Protocol.reissue(current)
      this.update(m.site.kind === "Activity" ? this.begin(next) : next)
    } else if (s._tag === "Published") {
      if (current.status !== "Publishing" || !current.exit || !s.confirmation || !current.publications)
        return "Stale"
      const id = Publication.address(s.confirmation)
      if (current.confirmed?.includes(id)) return "Duplicate"
      if (
        !current.publications.some((o) => Publication.address(o) === id && o.keyId === s.confirmation.keyId)
      )
        return "Stale"
      const confirmed = Object.freeze([...(current.confirmed ?? []), id])
      if (confirmed.length !== current.publications.length)
        this.update(Object.freeze({ ...current, confirmed }))
      else if (current.publicationRetry) {
        const {
          publications: _outputs,
          confirmed: _confirmed,
          exit: _exit,
          publicationRetry,
          ...rest
        } = current
        this.update(
          Object.freeze({
            ...rest,
            status: "Retrying",
            deadline: publicationRetry.deadline,
            retryJournal: publicationRetry,
          }),
        )
      } else this.outcome(m, current, current.exit)
    } else if (current.status !== "Running") return "Stale"
    else if (s._tag === "WaitRetry" || s._tag === "ChildRetry") {
      const journal = Journal.append(m, current, s.journal)
      this.transaction.release(current, "Failed")
      this.update(
        Object.freeze({
          ...finished,
          status: "Retrying",
          deadline: journal.deadline,
          retryJournal: journal,
        }),
      )
    } else if (s._tag === "Timer") {
      if (m.site.kind !== "Timer") return fail("NotATimer", m.name)
      this.outcome(m, current, Exit.succeed(undefined))
    } else if (s._tag === "Outcome" || s._tag === "ChildOutcome") {
      if (Publication.manifest(m, current, s.exit, this.env.options).length)
        return fail("PublicationRequired", m.name)
      this.outcome(m, finished, s.exit)
    } else if (s._tag === "Publish") {
      const publications = Publication.verify(m, current, s.exit, s.outputs, this.env.options)
      const publicationRetry = s.journal && Journal.append(m, current, s.journal, s.exit)
      this.transaction.release(current, Exit.isSuccess(s.exit) ? "Succeeded" : "Failed")
      for (const o of publications) {
        const p = this.transaction.book[o.provider] ?? fail("BoundOutputAuthorityConflict", m.name)
        this.transaction.settle(
          p.id,
          "Publish",
          o.key,
          Protocol.operation(p, current, o.path),
          undefined,
          o.keyId,
        )
      }
      this.update(
        Object.freeze({
          ...finished,
          status: "Publishing",
          publications,
          exit: s.exit,
          ...(publicationRetry && { publicationRetry }),
        }),
      )
    } else if (s._tag === "Progress") {
      if (
        !current.delivery ||
        m.site.kind !== "Activity" ||
        (s.packet?._tag !== "Begin" && s.packet?._tag !== "Send")
      )
        return "Stale"
      const result = Delivery.advance(current.delivery, s.packet, this.env.options.ownerEpoch)
      if (!result.cursor)
        return result.outcome === "Gap" || result.outcome === "Duplicate" ? result.outcome : "Stale"
      this.update(Object.freeze({ ...current, delivery: Object.freeze(result.cursor) }))
      if (s.packet._tag === "Send") {
        const { address } = Delivery.resolveEvent(m, "sends", s.address)
        this.env.enqueue({ key: "e:" + address, event: s.event })
      }
    } else if (s._tag === "ChildEmit") {
      if (m.site.kind !== "Child" || !Number.isSafeInteger(s.n) || s.n < 1) return "Stale"
      if (s.n <= current.childThrough!) return "Duplicate"
      if (s.n !== current.childThrough! + 1) return "Gap"
      this.update(Object.freeze({ ...current, childThrough: s.n }))
      // The child sent this before a migration ended the subscription. Count it,
      // or the next event and the result would look out of order.
      if (!m.subscriptions.includes(s.address)) return "Handled"
      this.env.enqueue({
        key: workKey(m.index, "Emit", s.address),
        event: current.key === undefined ? s.event : { payload: { key: current.key, event: s.event } },
      })
    } else if (s._tag === "ActivityEmit") {
      if (!current.delivery || m.site.kind !== "Activity") return "Stale"
      const result = Delivery.emit(current.delivery, s.packet, this.env.options.ownerEpoch)
      if (!result.cursor)
        return result.outcome === "Gap" || result.outcome === "Duplicate" ? result.outcome : "Stale"
      this.update(Object.freeze({ ...current, delivery: Object.freeze(result.cursor) }))
      const { address } = Delivery.resolveEvent(m, "emits", s.address)
      this.env.record({
        _tag: "Emit",
        address,
        event: s.event,
        origin: Object.freeze({
          phase: "activity",
          microstep: 0,
          ancestry: this.env.before!.ancestry,
          address: Object.freeze({
            statePath: this.env.program.nodes[m.owner]!.path,
            occurrence: m.name,
            ...(current.key !== undefined && { key: current.key }),
          }),
          subject: Object.freeze({
            ref: current.ref,
            attempt: current.attempt,
            epoch: s.packet.epoch,
            delivery: s.packet.delivery,
          }),
          ordinal: s.packet.n,
        }),
      })
    } else return "Stale"
    return "Handled"
  }
  finish(active: readonly number[]) {
    const limit = this.env.options.maximumDynamicOccurrencesPerInstance ?? 4096
    if (this.count > limit && this.changes.some((c) => c._tag === "Added"))
      fail("DynamicOccurrenceLimitExceeded", String(limit), {
        requested: this.count,
        limit,
        changes: this.changes,
      })
    for (const i of this.env.program.providers) {
      const m = this.env.program.mounts[i]!
      if (active.includes(m.owner)) this.transaction.resize(m, this.capacity(m))
    }
    this.transaction.flush()
    for (const c of Object.values(this.initial))
      for (const member of Object.values(c.rows)) {
        const next = original(this.rows, member)
        if (live(member) && !equal(next, member)) this.env.record({ _tag: "Stop", member })
      }
    for (const c of Object.values(this.rows))
      for (const m of Object.values(c.rows)) {
        const prev = original(this.initial, m)
        if (equal(prev, m) || !live(m)) continue
        const mount = this.env.program.mounts[m.mount]!
        // A wake has already gone through admission. Replacement at the same
        // key (even replacing a waiter) still needs its own grant.
        const woken = prev?.status === "Waiting" && prev.ref === m.ref && prev.attempt === m.attempt
        const next =
          m.status === "Running" && mount.site.kind === "Activity" && m.bindings && !woken
            ? this.transaction.admit(mount, m)
            : m
        if (next !== m) this.update(next)
        if (live(next)) this.env.record({ _tag: "Start", member: next })
      }
    this.transaction.flush()
    for (const send of this.sends) {
      const target = original(this.rows, send.member)
      if (target?.ref === send.member.ref && target.status === "Running") this.env.record(send)
      else if (original(this.initial, send.member)?.ref === send.member.ref)
        fail("SendTargetMustBeRunning", send.member.ref)
      // A birth and its send that both vanished before commit leave no duty.
    }
    return Object.freeze(this.rows)
  }
}
