import { Cause, Effect, Equal } from "effect"
import { Migration } from "@radiantops/motive"
import {
  Engine,
  FieldCodec,
  Kernel,
  ResourceProtocol as Protocol,
  Snapshot,
  evidence,
  isRegistration,
  ruleDigest,
  type Decision,
  type Registration,
  type Stimulus,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import {
  Manifests,
  type Head,
  type MemberRow,
  type Removed,
  type Storage,
  type Target,
} from "@radiantops/motive-storage/internal"
import * as Book from "./Book.js"
import { afterCommit } from "./Confirm.js"
import { decodeFrame, encodeFrame, encodeMember, remember, type WireFrame } from "./Codec.js"
import {
  json,
  keyOf,
  parse,
  ProviderMountMismatch,
  reject,
  storageFailure,
  whoOf,
  type Registry,
  type Codecs,
  type Reader,
} from "./Runtime.js"
import { validate } from "./Fold.js"

export interface State {
  readonly row: Head
  readonly wire?: WireFrame
  readonly members: ReadonlyMap<string, MemberRow>
  readonly frame?: Snapshot.Frame
  readonly book: Protocol.LedgerTable
  readonly revision: number
  readonly images: Book.Images
}
/** The Entity owns a single committed roster. The head remains authoritative,
 * including across rollback, interrupted activation and shard takeover.
 * The provider ledger has an independent revision and is never cached here. */
export interface Resident {
  current?: { epoch: number; encoded: string; frame: Snapshot.Frame; members: Map<string, MemberRow> }
}
export const slot = (row: Removed) => JSON.stringify([row.mount_id, row.member_key])
export const lineage = (reg: Codecs) => Protocol.canonical(reg.manifest)

/** No migration reaches a machine that has ended or is about to. Read its
 * checkpoint with the release that saved it, if the host still has it. */
export function saved(
  registry: Registry,
  sources: readonly Registration[],
  chartName: string,
  row: Head,
): Registry
export function saved(
  registry: Reader,
  sources: readonly Registration[],
  chartName: string,
  row: Head,
): Reader
export function saved(registry: Reader, sources: readonly Registration[], chartName: string, row: Head) {
  if (!row.seq || row.lineage_json === lineage(registry.require(chartName))) return registry
  const source = sources.find((reg) => lineage(reg) === row.lineage_json)
  return source ? registry.with(source) : registry
}
// The provider can still be on its previous release when the child is
// checked, prepared and saved. Pin by the actual owner's manifest, not the
// child's release or the first registration that happens to have this name.
export function delegated(
  store: Storage,
  registry: Registry,
  releases: readonly Registration[],
  delegations: WireFrame["delegations"],
) {
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    if (!releases.length) return registry
    const ids = Object.values(delegations).map(({ provider }) => ({ id: provider }))
    if (!ids.length) return registry
    const sources = new Map<string, Registration>()
    const rows = yield* sql<{
      provider_id: string
      manifest_digest: string
    }>`SELECT p.provider_id,h.manifest_digest
      FROM ${db.table("provider_ledgers")} AS p JOIN ${db.table("heads")} AS h
        ON (h.chart_name,h.instance_id)=(p.chart_name,p.instance_id)
      WHERE p.provider_id IN (${db.rows(ids, { id: "text" })})`
    const byDigest = new Map(releases.map((source) => [Manifests.digest(lineage(source)), source]))
    for (const row of rows) {
      const saved = byDigest.get(row.manifest_digest)
      if (saved) sources.set(row.provider_id, saved)
    }
    return sources.size ? registry.historical(sources) : registry
  })
}

/** Only the runner supplies a release label. A declaration can read the same
 * chart from a labelled release, but the whole stored shape must still match. */
function matches(reg: Codecs, row: Head) {
  if (row.lineage_json === lineage(reg)) return true
  if (isRegistration(reg) || !row.lineage_json) return false
  try {
    const { lineage: release } = parse<Registration["manifest"]>(row.lineage_json)
    return !!release && Protocol.canonical(Migration.versioned(reg.manifest, release)) === row.lineage_json
  } catch {
    return false
  }
}
export function load(
  store: Storage,
  registry: Reader,
  reg: Codecs,
  owner: Target,
  row: Head,
  write: boolean,
  initial: Snapshot.Facets["delegations"] = {},
  resident?: Resident,
  complete = false,
): Effect.Effect<State, Engine.StorageError | Engine.CheckpointIncompatible> {
  // A different release is expected during a rollout. Do not expose either
  // manifest or diagnose the saved data as damaged.
  const mismatch = () =>
    Effect.fail(
      new Engine.CheckpointIncompatible({
        ...whoOf(owner),
        seq: row.seq,
        artifact: "ManifestMismatch",
        phase: write ? "BeforeCommit" : "Read",
        evidence: [],
      }),
    )
  if (row.seq && !matches(reg, row)) return mismatch()
  return Effect.gen(function* () {
    const wire = row.seq ? parse<WireFrame>(row.head_json) : undefined
    const { book, revision, images } = yield* Book.read(
      store.db,
      registry,
      Book.ids(owner, reg, wire?.delegations ?? initial, wire?.providers),
      write,
    )
    const cached = resident?.current
    if (
      wire &&
      cached &&
      cached.epoch === row.epoch &&
      cached.frame.seq === row.seq &&
      cached.encoded === row.head_json &&
      cached.frame.program === reg.program &&
      cached.frame.instanceId === owner.instanceId
    ) {
      const old = cached.frame
      const facets = Object.freeze({ ...old.facets, providers: Book.local(owner, book) })
      const frame = new Snapshot.Frame(
        reg.program,
        old.instanceId,
        old.seq,
        old.active,
        old.data,
        facets,
        old._tag,
        old.result,
      )
      return {
        row,
        wire,
        frame: remember(frame, wire.aliases),
        book,
        revision,
        images,
        members: cached.members,
      } satisfies State
    }
    const members = new Map<string, MemberRow>()
    if (!wire) return { row, book, revision, images, members } satisfies State
    if (complete || reg.program.mounts.some((m) => m.mode !== "single"))
      for (const m of yield* store.members(owner)) members.set(slot(m), m)
    const codecs = registry.providers(book)
    const frame = yield* decodeFrame(
      codecs,
      reg,
      owner.instanceId,
      row.seq,
      wire,
      members.values(),
      Book.local(owner, book),
    )
    yield* validate(codecs, reg, frame)
    registry.unreadable.delete(keyOf(owner))
    return { row, wire, frame, book, revision, images, members } satisfies State
  }).pipe(
    Effect.catchCause(
      (cause): Effect.Effect<never, Engine.StorageError | Engine.CheckpointIncompatible> => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(Cause.interrupt())
        if (cause.reasons.every((r) => Cause.isDieReason(r) && r.defect instanceof ProviderMountMismatch))
          return mismatch()
        const failed = storageFailure(owner, cause, write ? "BeforeCommit" : "Read")
        if (failed) return Effect.fail(failed)
        const error = new Engine.CheckpointIncompatible({
          ...whoOf(owner),
          seq: row.seq,
          artifact: "Head",
          phase: write ? "BeforeCommit" : "Read",
          evidence: evidence(cause),
        })
        return Effect.andThen(unreadable(registry, reg, owner, row, cause), Effect.fail(error))
      },
    ),
  )
}

/** Every read and every scan meets the same saved state, so log its error once.
 * A machine left on another release is expected during a rollout. */
function unreadable(registry: Reader, reg: Codecs, owner: Target, row: Head, cause: Cause.Cause<unknown>) {
  const key = keyOf(owner)
  const { unreadable: seen } = registry
  const known = seen.get(key)
  if (known?.reg === reg && known.seq === row.seq) return Effect.void
  seen.delete(key)
  seen.set(key, { reg, seq: row.seq })
  if (seen.size > 1000) seen.delete(seen.keys().next().value!)
  return Original.report(cause, Original.outcomes.unreadable, { ...whoOf(owner), seq: row.seq })
}

export interface Reverse {
  readonly fields: readonly FieldCodec.Difference[]
  /** Members that the step added. */
  readonly removed: readonly Removed[]
  /** Members that the step removed. */
  readonly replaced: readonly MemberRow[]
  readonly changed: readonly (Removed & { readonly fields: readonly FieldCodec.Difference[] })[]
}
export function rewind(wire: WireFrame, members: Map<string, MemberRow>, reverse: Reverse) {
  if (![reverse.fields, reverse.removed, reverse.replaced, reverse.changed].every(Array.isArray))
    return reject("InvalidHistory")
  for (const row of reverse.removed) if (!members.delete(slot(row))) return reject("InvalidHistoryMember")
  for (const row of reverse.replaced) members.set(slot(row), row)
  for (const { fields, ...key } of reverse.changed) {
    const row = members.get(slot(key))
    if (!row) return reject("InvalidHistoryMember")
    const member = parse(row.member_json)
    FieldCodec.revert(member, fields, "member")
    members.set(slot(key), { ...row, member_json: json(member) })
  }
  FieldCodec.revert(wire, reverse.fields)
}

// A migration can change every mount index. Match family rows by durable
// address, even when a key moves between two differently ordered programs.
function migrationDeltas(old: State, frame: Snapshot.Frame): Kernel.MemberDelta[] {
  const deltas: Kernel.MemberDelta[] = []
  const unseen = new Map(old.members)
  for (const cohort of Object.values(frame.work))
    for (const after of Object.values(cohort.rows)) {
      if (after.key === undefined) continue
      const mountId = frame.program.mounts[after.mount]!.id
      unseen.delete(slot({ mount_id: mountId, member_key: json(after.key) }))
      deltas.push({ mountId, key: after.key, before: undefined, after })
    }
  for (const row of unseen.values())
    deltas.push({
      mountId: row.mount_id,
      key: parse<string>(row.member_key),
      before: undefined,
      after: undefined,
    })
  return deltas
}

export function prepare(
  store: Storage,
  registry: Registry,
  reg: Registration,
  old: State,
  d: Decision,
  stimulus: Stimulus | undefined,
  migration: boolean,
) {
  return Effect.gen(function* () {
    const s = d.snapshot
    const who = whoOf(s)
    if (!migration && old.wire?.aliases?.length) {
      const refs = new Set(Object.values(s.work).flatMap((c) => Object.values(c.rows).map((m) => m.ref)))
      remember(
        s,
        old.wire.aliases.filter((a) => refs.has(a.ref)),
      )
    }
    yield* validate(registry, reg, s)
    const providers = Book.versions(old.images, old.book, d.book)
    const wire =
      stimulus?._tag === "Expire" && old.wire
        ? { ...old.wire, providers }
        : yield* encodeFrame(registry, reg, s, providers)
    const deltas = migration
      ? migrationDeltas(old, s)
      : old.frame && stimulus
        ? Kernel.memberDeltas(d, old.frame, stimulus)
        : Kernel.memberDeltas(d)
    const oldestActivitySeq = s.activities.reduce(
      (first, member) => (member.status === "Settled" ? first : Math.min(first, member.revision)),
      Infinity,
    )
    const retention = store.db.retention || store.db.redeliveryWindowMs || oldestActivitySeq !== Infinity
    const put: MemberRow[] = [],
      remove: Removed[] = [],
      replaced: MemberRow[] = [],
      removed: Removed[] = [],
      changed: Reverse["changed"][number][] = []
    for (const delta of deltas) {
      const key = { mount_id: delta.mountId, member_key: json(delta.key) }
      const before = old.members.get(slot(key))
      if (!before) removed.push(key)
      if (!delta.after) {
        remove.push(key)
        if (before) replaced.push(before)
        continue
      }
      const member_json = json(yield* encodeMember(registry, reg, delta.after))
      put.push({ ...key, member_json })
      if (before && retention)
        changed.push({
          ...key,
          fields: FieldCodec.differences(parse(before.member_json), parse(member_json)),
        })
    }
    const encoded = json(wire)
    // A native decision may be valid even when its codec loses the selected
    // result. Check the actual stored bytes before advancing the head. Defects
    // use their own deliberately lossy public representation.
    if (migration || s._tag === "Done" || s._tag === "Error" || s._tag === "Escalated") {
      const restored = yield* decodeFrame(
        registry,
        reg,
        s.instanceId,
        s.seq,
        parse<WireFrame>(encoded),
        put,
        Book.local(who, d.book),
      )
      yield* validate(registry, reg, restored)
      if (
        !Equal.equals(s.value, restored.value) ||
        !Equal.equals(
          s.cause?.reasons.filter(Cause.isFailReason).map((r) => r.error),
          restored.cause?.reasons.filter(Cause.isFailReason).map((r) => r.error),
        )
      )
        return reject("InvalidTerminalResult")
    }
    const fields = retention && old.wire ? FieldCodec.differences(old.wire, parse(encoded)) : []
    const undo: Reverse = { fields, removed: old.wire ? removed : [], replaced, changed }
    return {
      encoded,
      put,
      remove,
      undo: json(undo),
      ...(oldestActivitySeq !== Infinity && { oldestActivitySeq }),
      providerRevisions: providers,
    }
  })
}

export function write(
  store: Storage,
  registry: Registry,
  reg: Registration,
  old: State,
  epoch: number,
  d: Decision,
  stimulus: Stimulus | undefined,
  event: unknown,
  provenance: Engine.Provenance,
  through: number,
  birthDigest?: string,
  resident?: Resident,
  cleanupEpoch?: string,
  owner: Target = whoOf(d.snapshot),
) {
  return Effect.gen(function* () {
    const s = d.snapshot
    const { encoded, put, remove, undo, ...history } = yield* prepare(
      store,
      registry,
      reg,
      old,
      d,
      stimulus,
      false,
    )
    yield* store.commit(owner, {
      ...history,
      epoch,
      startId: old.row.start_id,
      ...(cleanupEpoch !== undefined && { cleanupEpoch }),
      previous: old.row.seq,
      status: s._tag.toLowerCase(),
      encoded,
      ...(!old.row.seq && { lineage: lineage(reg) }),
      ...(birthDigest !== undefined && { birthDigest }),
      through,
      put,
      remove,
      step: {
        seq: s.seq,
        occurred_at: d.meta.receivedAt,
        event_json: json(event),
        provenance_json: json(provenance),
        trace_json: json(d.trace ?? []),
        undo_json: undo,
        rules: ruleDigest(reg.program),
      },
    })
    const retired = yield* Book.save(store.db, registry, old.book, d.book, old.images)
    if (resident && reg.program.mounts.some((m) => m.mode !== "single")) {
      yield* afterCommit(
        store.db,
        Effect.sync(() => {
          const members =
            resident.current?.members === old.members ? resident.current.members : new Map(old.members)
          for (const row of remove) members.delete(slot(row))
          for (const row of put) members.set(slot(row), row)
          resident.current = { epoch, encoded, frame: s, members }
        }),
      )
    }
    return retired
  })
}
