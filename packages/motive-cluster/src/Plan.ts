import { Effect, Exit } from "effect"
import type { Migration } from "@radiantops/motive"
import {
  Delivery,
  Identity,
  outgoingMessage,
  ResourceProtocol as Protocol,
  type Decision,
  type Registration,
  Engine,
  type Intent,
  type Snapshot,
  type Stimulus,
  type StepMeta,
} from "@radiantops/motive/driver"
import {
  Births,
  type Enqueue,
  type Job,
  type Storage,
  type Target,
} from "@radiantops/motive-storage/internal"
import * as Original from "@radiantops/motive/internal"
import * as Expiry from "./Expiry.js"
import * as Staging from "./Staging.js"
import { bindings, chartExit, convert, inputSchema, type WireFrame } from "./Codec.js"
import type { Domain } from "./Fold.js"
import { header, coordinate, eventOf, packet, type Message } from "./Packets.js"
import {
  defined,
  handler,
  json,
  parse,
  readRecord,
  record,
  reject,
  whoOf,
  type Reader,
  type Registry,
} from "./Runtime.js"

type Birth = Births.Birth
type Release = Extract<Intent, { _tag: "Release" }>
type Settlement = Extract<Intent, { _tag: "Settle" }>
export type Operation =
  | Settlement["operation"]
  | (Release["acquisition"] & { readonly disposition: Release["disposition"] })
export type Task =
  | Staging.Abandon
  | {
      readonly kind: "Discard"
      readonly raw: unknown
      readonly key?: string
    }
  | {
      readonly kind: "Activity"
      readonly mountId: string
      readonly key?: string
      readonly ref: string
      readonly attempt: number
      readonly meta: StepMeta
    }
  | { readonly kind: "Birth" | "Cancel"; readonly target: Target }
  | { readonly kind: "Send"; readonly target: Target; readonly address: string; readonly event: unknown }
  | {
      readonly kind: "Emit"
      readonly address: string
      readonly event: unknown
      readonly origin: object
      readonly provenance: Engine.Provenance
    }
  | { readonly kind: "Deliver"; readonly target: Target; readonly message: Message }
  | {
      readonly kind: "Wake"
      readonly target: Protocol.Requester
      readonly refusal?: "Closed" | "ExceedsCapacity"
    }
  | {
      readonly kind: "Expiry"
      readonly target: Target
      readonly provider: string
      readonly key: unknown
      readonly generation: string
    }
  | {
      readonly kind: "Settlement"
      readonly provider: string
      readonly operation: Operation
      readonly confirmation?: Message
    }
export const workId = (member: Snapshot.Member) =>
  Identity.digest(json(["Run", member.ref, member.attempt, member.status]))
export const child = (name: string, m: Snapshot.Member) => ({
  chartName: name,
  instanceId: Identity.child(m),
})
export type StoredTask = Task & { readonly sender?: Migration.Release }
/** What each kind of duty holds. A parked recipient keeps only the
 * confirmation of a Publish and only the command of a discarded Send. */
const payloads = new Map<string, readonly Task["kind"][]>([
  ["Activity", ["Activity"]],
  ["Timer", ["Deliver"]],
  ["Retry", ["Deliver"]],
  ["Birth", ["Birth"]],
  ["Send", ["Send", "Discard"]],
  ["Stop", ["Cancel"]],
  ["Emit", ["Emit"]],
  ["ChildEmit", ["Deliver"]],
  ["ChildOutcome", ["Deliver"]],
  ["Wake", ["Wake"]],
  ["Expiry", ["Expiry"]],
  ["Release", ["Settlement"]],
  ["Publish", ["Settlement", "Deliver"]],
  ["Acknowledge", ["Settlement"]],
  ["Consume", ["Settlement"]],
  ["Expire", ["Settlement"]],
  ["Abandon", ["Abandon"]],
])
/** A store compares the number, so a settlement never runs without one. The
 * disposition picks the hook, so only a Release can have it. */
function settles(kind: string, operation: unknown) {
  if (!record(operation)) return false
  if (kind === "Release") return !("_tag" in operation) && typeof operation.disposition === "string"
  if ("disposition" in operation) return false
  const { _tag, order } = operation
  return _tag === kind && typeof order === "number" && Number.isSafeInteger(order) && order > 0
}
/** Refuse work this release does not know. A newer release may have stored it
 * before a rollback, and consuming it here would lose it. */
export function taskOf(
  job: Pick<Job, "id" | "seq" | "kind" | "payload_json">,
  reader: Target,
): Effect.Effect<StoredTask, Engine.CheckpointIncompatible> {
  return Effect.suspend(() => {
    const task = readRecord(job.payload_json)
    if (
      task &&
      payloads.get(job.kind)?.some((kind) => kind === task.kind) &&
      (!("target" in task) || record(task.target)) &&
      (task.kind !== "Settlement" || settles(job.kind, task.operation)) &&
      (task.kind !== "Abandon" || (record(task.operation) && record(task.operation.grant)))
    )
      return Effect.succeed(task as unknown as StoredTask)
    return Effect.fail(
      new Engine.CheckpointIncompatible({
        ...whoOf(reader),
        seq: job.seq,
        artifact: `Cannot read duty ${job.id} of kind ${JSON.stringify(job.kind)}.`,
        phase: "Read",
        evidence: [],
      }),
    )
  })
}
export function operation(
  registry: Reader,
  id: string,
  mode: "encode" | "decode",
  op: Operation,
): Effect.Effect<Operation, import("effect").Schema.SchemaError> {
  const { reg, source } = registry.provider(id)
  return Effect.gen(function* () {
    const key = yield* convert(reg, mode, source.spec.key, op.key)
    const profile = yield* convert(reg, mode, source.spec.profile, op.profile)
    if ("_tag" in op && op._tag === "Acknowledge") {
      const evidence = yield* convert(reg, mode, source.evidence, op.evidence)
      return { ...op, key, profile, evidence }
    }
    return { ...op, key, profile }
  })
}

export function retireDuties(db: Storage["db"], owner: Target, ids: readonly { readonly id: string }[]) {
  if (!ids.length) return Effect.void
  return db.sql`DELETE FROM ${db.table("duties")} WHERE chart_name=${owner.chartName}
    AND instance_id=${owner.instanceId} AND id IN (${db.rows(ids, { id: "text" })})`
}

/** The plan is encoded before any external effect. Secondary child emissions
 * use a disjoint action index even when the same emit also has a host binding. */
export function plan(
  store: Storage,
  domain: Domain,
  d: Decision,
  stimulus: Stimulus | undefined,
  birth: Births.Origin | undefined,
  sent: number,
  provenance: Engine.Provenance,
) {
  const { registry, act, owner } = domain
  return Effect.gen(function* () {
    const prepared = yield* preparePlan(
      store,
      registry,
      owner,
      domain.options.startId,
      act.reg,
      d,
      stimulus,
      birth,
      sent,
      provenance,
      (event) => Original.isIdle(act) || !!handler(act.handlers.emits, event),
    )
    yield* prepared.write()
    yield* store.duties.enqueue(prepared.rows)
    return prepared
  })
}

export function preparePlan(
  store: Storage,
  registry: Registry,
  owner: Target,
  startId: string | undefined,
  reg: Registration,
  d: Decision,
  stimulus: Stimulus | undefined,
  birth: Births.Origin | undefined,
  sent: number,
  provenance: Engine.Provenance,
  /** Whether this event may have a handler. */
  heard: (event: string) => boolean,
  previous?: Registration,
) {
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const rows: Enqueue[] = []
    const births: Birth[] = [],
      closed: Target[] = [],
      retire: { id: string }[] = []
    const manifest: Staging.Publication[] = []
    const closing: Snapshot.Member[] = []
    const publications: { provider_id: string; obligation_id: string; payload_json: string }[] = []
    const settlements: {
      provider_id: string
      obligation_id: string
      payload_json: string
      kind: string
    }[] = []
    const stopped: Snapshot.Member[] = []
    const throughStart = sent
    // Birth is immutable. Look up a renamed site only when sending upward. The
    // parent may not be on this release yet, so its own checkpoint says what it
    // subscribes to.
    const parentMount = yield* Effect.gen(function* () {
      if (
        !birth ||
        (d.snapshot._tag === "Running" && !d.plan.some((item) => item._tag === "Emit")) ||
        d.snapshot._tag === "Cancelled" ||
        stimulus?._tag === "Expire"
      )
        return
      const parent = defined(yield* store.head(Births.parent(birth)), "MissingParent")
      const alias = parse<WireFrame>(parent.head_json).aliases?.find(
        (a) => a.origin === birth.mount_id && a.ref === birth.generation,
      )
      const id = alias ? alias.destination : birth.mount_id
      return defined(
        parse<Migration.Manifest>(parent.lineage_json).mounts.find((m) => m.id === id),
        "UnknownMount",
      )
    })
    function upward() {
      const b = defined(birth, "MissingBirth")
      const key = parse<string | null>(b.member_key)
      return {
        target: Births.parent(b),
        member: key === null ? {} : { key },
        ref: b.generation,
        attempt: b.attempt,
      }
    }
    function add(
      index: number,
      task: Task,
      kind: string,
      destination: string,
      lane: string | null = null,
      deadline?: number,
      id?: string,
    ) {
      const commit = Protocol.commit(owner, d.meta.seq, index, startId)
      const row: Enqueue = {
        id: id ?? commit.id,
        chart_name: owner.chartName,
        instance_id: owner.instanceId,
        seq: d.meta.seq,
        action_index: index,
        kind,
        source: stimulus || previous ? "Step" : "Boot",
        destination,
        lane,
        payload_json: json(outgoingMessage(reg, kind, task)),
        next_deliver_at: deadline ?? null,
      }
      rows.push(row)
      return row
    }
    for (const [index, item] of d.plan.entries()) {
      switch (item._tag) {
        case "Stop": {
          const member = item.member
          stopped.push(member)
          const m = (previous ?? reg).program.mounts[member.mount]!
          if (m.site.kind === "Child" && member.status === "Running") {
            const target = child(m.tag, member)
            closed.push(target)
            // Closing the edge makes earlier sends stale. Stop must not
            // wait for a decoder that may never be deployed.
            add(index, { kind: "Cancel", target }, "Stop", target.instanceId)
          } else {
            // Migration retires the entire non-retained resume set at once.
            if (!previous) retire.push({ id: workId(member) })
            if (
              member.status === "Running" &&
              m.site.kind === "Activity" &&
              m.uses.some((use) => use.direction === "Output")
            )
              closing.push(member)
          }
          break
        }
        case "Start": {
          const member = item.member
          const m = reg.program.mounts[member.mount]!
          const coords = { ...coordinate(member), ...(member.key !== undefined && { key: member.key }) }
          if (member.status === "Retrying" || m.site.kind === "Timer") {
            const type = member.status === "Retrying" ? "Retry" : "Timer"
            const message = yield* packet(registry, reg, { ...coords, mount: m.index, _tag: type })
            add(
              index,
              { kind: "Deliver", message, target: owner },
              type,
              member.ref,
              null,
              defined(member.deadline, "MissingDeadline"),
              workId(member),
            )
          } else if (m.site.kind === "Activity" && member.status === "Running") {
            add(
              index,
              { kind: "Activity", mountId: m.id, ...coords, meta: d.meta },
              "Activity",
              member.ref,
              null,
              undefined,
              workId(member),
            )
          } else if (m.site.kind === "Child" && member.status === "Running") {
            const target = child(m.tag, member)
            const input = yield* convert(reg, "encode", inputSchema(m), member.input)
            const delegation = yield* bindings(reg, "encode", m.uses, member.bindings ?? {})
            births.push({
              parent_chart: owner.chartName,
              parent_instance: owner.instanceId,
              child_chart: target.chartName,
              child_instance: target.instanceId,
              // A child kept under another name can retry. Its reference still names the original site.
              mount_id: Delivery.site(member.ref),
              member_key: json(member.key ?? null),
              generation: member.ref,
              attempt: member.attempt,
              delegations_json: json(delegation),
              input_json: json(input),
              ancestors_json: json(d.snapshot.ancestry),
              depth: member.depth ?? 0,
              parent_seq: d.meta.seq,
            })
            add(index, { kind: "Birth", target }, "Birth", target.instanceId, "child/" + target.instanceId)
          }
          break
        }
        case "Send": {
          const m = reg.program.mounts[item.member.mount]!
          if (m.site.kind !== "Child") return reject("InvalidSend")
          const target = child(m.tag, item.member)
          const event = yield* convert(
            reg,
            "encode",
            eventOf(m.site.spec.accepts ?? [], item.address),
            item.event,
          )
          add(
            index,
            { kind: "Send", target, event, address: item.address },
            "Send",
            target.instanceId,
            "child/" + target.instanceId,
          )
          break
        }
        case "Emit": {
          const event =
            item.origin.phase === "activity" &&
            stimulus?._tag === "ActivityEmit" &&
            stimulus.wire !== undefined
              ? stimulus.wire
              : yield* convert(
                  reg,
                  "encode",
                  eventOf(reg.program.chart.published, item.address),
                  item.event,
                )
          if (heard(item.address))
            add(
              index,
              { kind: "Emit", address: item.address, event, origin: item.origin, provenance },
              "Emit",
              item.address,
              "emit/" + item.address,
            )
          if (parentMount?.subscriptions.includes(item.address)) {
            const up = upward()
            const h = header(up.member, {
              _tag: "ChildEmit",
              ref: up.ref,
              attempt: up.attempt,
              n: ++sent,
              address: item.address,
            })
            add(
              index + d.plan.length + 1,
              { kind: "Deliver", target: up.target, message: { header: h, event } },
              "ChildEmit",
              "parent",
              "parent",
            )
          }
          break
        }
        case "Wake": {
          const { target, refusal } = item
          add(index, { kind: "Wake", target, ...(refusal && { refusal }) }, "Wake", target.ref)
          break
        }
        case "Expiry": {
          const { provider, retention } = item
          const value = d.book[provider.id]?.retention[retention.keyId]
          if (!value) break
          const target = whoOf(provider)
          const key = yield* convert(
            registry.require(target.chartName, target),
            "encode",
            provider.resource.spec.key,
            value.key,
          )
          add(
            index,
            { kind: "Expiry", provider: provider.id, target, key, generation: value.generation },
            "Expiry",
            provider.id,
            null,
            defined(value.deadline, "MissingExpiry"),
            Expiry.id(provider.id, value.generation),
          )
          break
        }
        case "Release":
        case "Settle": {
          const id = item.provider.id
          const value =
            item._tag === "Release"
              ? { ...item.acquisition, disposition: item.disposition }
              : item.operation
          const encoded = yield* operation(registry, id, "encode", value)
          const kind = item._tag === "Release" ? "Release" : item.operation._tag
          let confirmation: Message | undefined
          if (item._tag === "Settle" && kind === "Publish") {
            if (stimulus?._tag !== "Publish") return reject("MissingPublication")
            const { provider, path, keyId } = item.operation
            confirmation = yield* packet(registry, reg, {
              ...stimulus,
              _tag: "Published",
              confirmation: { provider, path, keyId: defined(keyId, "MissingKey") },
            })
          }
          const row = add(
            index,
            { kind: "Settlement", provider: id, operation: encoded, ...(confirmation && { confirmation }) },
            kind,
            id,
          )
          const obligation = { provider_id: id, obligation_id: row.id, payload_json: row.payload_json }
          if (confirmation && stimulus?._tag === "Publish" && item._tag === "Settle") {
            manifest.push({ ...Staging.marker(stimulus, id, item.operation.path), obligation_id: row.id })
            publications.push(obligation)
          } else settlements.push({ ...obligation, kind })
          break
        }
      }
    }
    if (
      birth &&
      stimulus?._tag !== "Expire" &&
      d.snapshot._tag !== "Running" &&
      d.snapshot._tag !== "Cancelled"
    ) {
      const up = upward()
      const h = header(up.member, {
        _tag: "ChildOutcome",
        ref: up.ref,
        attempt: up.attempt,
        through: sent,
      })
      const outcome =
        d.snapshot._tag === "Done"
          ? Exit.succeed(d.snapshot.value)
          : d.snapshot.cause
            ? Exit.failCause(d.snapshot.cause)
            : Exit.die("ChildInterrupted")
      const exit = yield* convert(reg, "encode", chartExit(reg), outcome)
      // Subscribed emits share the parent lane and must precede the outcome.
      add(
        2 * d.plan.length + 1,
        { kind: "Deliver", target: up.target, message: { header: h, exit } },
        "ChildOutcome",
        "parent",
        "parent",
      )
    }
    const count = rows.length
    const owed = settlements.length
    const write = () =>
      Effect.gen(function* () {
        // A migration keeps this plan when its transaction is retried.
        rows.length = count
        settlements.length = owed
        const cleanup = yield* Staging.decide(db, registry, d.book, closing, manifest)
        for (const [i, { id, task }] of cleanup.entries()) {
          const provider_id = task.operation.provider
          const row = add(2 * d.plan.length + 2 + i, task, "Abandon", provider_id, null, undefined, id)
          settlements.push({
            provider_id,
            obligation_id: id,
            kind: "Abandon",
            payload_json: row.payload_json,
          })
        }
        yield* Births.create(db, births, closed)
        yield* retireDuties(db, owner, retire)
        const columns = { provider_id: "text", obligation_id: "text", payload_json: "text" } as const
        if (publications.length)
          yield* sql`INSERT INTO ${db.table("publication_obligations")}(provider_id,obligation_id,payload_json)
            ${db.rows(publications, columns)}`
        if (settlements.length)
          yield* sql`INSERT INTO ${db.table("provider_obligations")}(provider_id,obligation_id,payload_json,kind)
      ${db.rows(settlements, { ...columns, kind: "text" })}`
        // Storage inserts pre-encoded duties first. Only Abandon depends on
        // preparation markers observed after the stopped producer has unwound.
        if (previous) yield* store.duties.enqueue(rows.slice(count))
      })
    return { rows, stopped, closing, through: sent, emitted: sent - throughStart, write }
  })
}
