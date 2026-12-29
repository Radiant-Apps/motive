import { Clock, Context, Effect, Fiber, Option, Predicate, Schema } from "effect"
import { Migration } from "@radiantops/motive"
import {
  Engine,
  Identity,
  type Decision,
  type Declaration as Chart,
  type Snapshot,
} from "@radiantops/motive/driver"
import { admitKey, TreeUpgrade } from "@radiantops/motive/internal"
import {
  IndexedDbStorageService,
  type HeadRow,
  type MigrationCommit,
  type MigrationFence as Fence,
  type MigrationReceiptRow as Receipt,
  type MigrationStore,
  type Target,
} from "./StorageContract.js"
import { birthIdentity, isTerminal, latest, tree, key, who } from "./BrowserMigrationTree.js"
export type { MigrationFence as Fence, MigrationReceiptRow as Receipt } from "./StorageContract.js"

const identity = { chartName: Schema.String, instanceId: Schema.String }
export class MigrationFenceActive extends Schema.TaggedError<
  MigrationFenceActive,
  { readonly brand: unique symbol }
>()("MigrationFenceActive", identity) {}
export class MissingAncestorFence extends Schema.TaggedError<
  MissingAncestorFence,
  { readonly brand: unique symbol }
>()("MissingAncestorFence", identity) {}
export class StaleMigrationEpoch extends Schema.TaggedError<
  StaleMigrationEpoch,
  { readonly brand: unique symbol }
>()("StaleMigrationEpoch", identity) {}
export class ChildMigrationAcknowledgementMismatch extends Schema.TaggedError<
  ChildMigrationAcknowledgementMismatch,
  { readonly brand: unique symbol }
>()("ChildMigrationAcknowledgementMismatch", identity) {}
export class MigrationParkedInstance extends Schema.TaggedError<
  MigrationParkedInstance,
  { readonly brand: unique symbol }
>()("MigrationParkedInstance", identity) {}
export class MigrationCycleDetected extends Schema.TaggedError<
  MigrationCycleDetected,
  { readonly brand: unique symbol }
>()("MigrationCycleDetected", identity) {}
export class MigrationSourceNotFound extends Schema.TaggedError<
  MigrationSourceNotFound,
  { readonly brand: unique symbol }
>()("MigrationSourceNotFound", identity) {}
export class MigrationDeclarationMismatch extends Schema.TaggedError<
  MigrationDeclarationMismatch,
  { readonly brand: unique symbol }
>()("MigrationDeclarationMismatch", identity) {}
export class ChildDeclarationMismatch extends Schema.TaggedError<
  ChildDeclarationMismatch,
  { readonly brand: unique symbol }
>()("ChildDeclarationMismatch", identity) {}
export class MigrationSourceChanged extends Schema.TaggedError<
  MigrationSourceChanged,
  { readonly brand: unique symbol }
>()("MigrationSourceChanged", identity) {}
export class MigrationChildNotActive extends Schema.TaggedError<
  MigrationChildNotActive,
  { readonly brand: unique symbol }
>()("MigrationChildNotActive", identity) {}
export type MigrationError =
  | MigrationFenceActive
  | MissingAncestorFence
  | StaleMigrationEpoch
  | ChildMigrationAcknowledgementMismatch
  | MigrationParkedInstance
  | MigrationCycleDetected
  | MigrationSourceNotFound
  | MigrationDeclarationMismatch
  | ChildDeclarationMismatch
  | MigrationSourceChanged
  | MigrationChildNotActive
  | Engine.StorageError
function conflict(target: Target, error: Engine.StorageError): MigrationError {
  switch (error.operation) {
    case "MigrationFenceActive":
      return new MigrationFenceActive(target)
    case "MissingAncestorFence":
      return new MissingAncestorFence(target)
    case "StaleMigrationEpoch":
      return new StaleMigrationEpoch(target)
    case "MigrationParkedInstance":
      return new MigrationParkedInstance(target)
    case "MigrationChildNotActive":
      return new MigrationChildNotActive(target)
    case "ChildMigrationAcknowledgementMismatch":
      return new ChildMigrationAcknowledgementMismatch(target)
    case "MigrationDeclarationMismatch":
      return new MigrationDeclarationMismatch(target)
    case "MigrationSourceNotFound":
      return new MigrationSourceNotFound(target)
    case "MigrationSourceChanged":
    case "StaleEpochOrSequence":
      return new MigrationSourceChanged(target)
    default:
      return error
  }
}
export function deriveEpoch(input: {
  readonly root: Target
  readonly sourceSeq: number
  readonly migrationId: string
}): string {
  return Identity.digest(
    JSON.stringify([
      "Migrate/v1",
      input.root.chartName,
      input.root.instanceId,
      input.sourceSeq,
      input.migrationId,
    ]),
  )
}

export function storage(store: DatabaseService) {
  return store.migration
    ? Effect.succeed(store.migration)
    : Effect.fail(new Engine.GenerationProtocolFailure({ reason: "MigrationStorageRequired" }))
}
const database = Effect.flatMap(IndexedDbStorageService, storage)
function resumeGeneration(db: MigrationStore) {
  return Effect.flatMap(Effect.serviceOption(BrowserMigrationParticipant), (generation) =>
    Option.isSome(generation) && generation.value.store.migration === db
      ? generation.value.wake
      : Effect.void,
  )
}
export function beginMigrationFence(request: Fence) {
  const { target, migrationId, epoch } = request
  return Effect.gen(function* () {
    // These names come from an operator's own code, so nothing has checked them.
    yield* admitKey(target, "MigrationId", migrationId)
    yield* admitKey(target, "MigrationEpoch", epoch)
    const db = yield* database
    yield* db
      .reserve([request], yield* Clock.currentTimeMillis)
      .pipe(Effect.mapError((e) => conflict(request.target, e)))
  })
}
export function closeMigrationFence({
  target,
  epoch,
}: {
  readonly target: Target
  readonly epoch: string
}) {
  return Effect.gen(function* () {
    const db = yield* database
    yield* db
      .close(target, epoch, yield* Clock.currentTimeMillis)
      .pipe(Effect.mapError((e) => conflict(target, e)))
    yield* resumeGeneration(db)
  })
}
export function abort({ epoch }: { readonly epoch: string }) {
  return Effect.gen(function* () {
    const db = yield* database
    return yield* db.abort(epoch, yield* Clock.currentTimeMillis).pipe(Effect.tap(resumeGeneration(db)))
  })
}
export function recoverOrphaned({ beforeMs }: { readonly beforeMs: number }) {
  return Effect.gen(function* () {
    const db = yield* database
    return yield* db
      .recover(beforeMs, yield* Clock.currentTimeMillis)
      .pipe(Effect.tap(resumeGeneration(db)))
  })
}
export function findMigrationReceipt({
  target,
  migrationId,
  sourceSeq,
}: {
  readonly target: Target
  readonly migrationId: string
  readonly sourceSeq?: number
}) {
  return Effect.gen(function* () {
    return (yield* (yield* database).current(target, migrationId, sourceSeq)).receipt
  })
}
export interface Read {
  readonly target: Target
  readonly from: Chart
  readonly to: Chart
  readonly head: HeadRow
  readonly epoch: string
  readonly migrationId: string
  readonly db: MigrationStore
}
export interface Plan extends Decision {
  readonly aliases: readonly Migration.RetainedAddress[]
  readonly retained: readonly Snapshot.Member[]
  readonly cancelled: readonly Migration.ChildBirth[]
}
export type ParticipantError = MigrationError | Engine.Fault | Schema.SchemaError
export function unsupportedMove({ target, head }: Pick<Read, "target" | "head">) {
  return new Engine.CheckpointIncompatible({
    ...target,
    seq: head.seq,
    phase: "BeforeCommit",
    artifact:
      "IndexedDB cannot move or rename a retained Resource provider. Keep its original state path and occurrence name.",
    evidence: [],
  })
}
export interface PreparedWrite {
  readonly write: MigrationCommit
  readonly stop: Effect.Effect<void, ParticipantError>
  readonly wake: Effect.Effect<void, ParticipantError>
}
export interface Decoded {
  readonly snapshot: Snapshot.Frame
  readonly source: Partial<Omit<Migration.Source<Chart>, "snapshot">>
  readonly options: Migration.PrepareOptions<ParticipantError>
  readonly prepare: (plan: Plan) => Effect.Effect<PreparedWrite, ParticipantError>
}
export type Cancellation = Migration.ChildRequest & { readonly epoch: string }
export interface Participant {
  readonly store: DatabaseService
  readonly wake: Effect.Effect<void>
  /** Runs for every machine of a tree before the first of them commits. */
  readonly check: (read: Read) => Effect.Effect<void, ParticipantError>
  readonly decode: (read: Read) => Effect.Effect<Decoded, ParticipantError>
  /** True if the destination release saved this checkpoint. False if it did
   * not. Undefined if only a migration receipt can tell. */
  readonly upgraded: (read: Pick<Read, "from" | "to" | "head">) => boolean | undefined
  readonly cancelChild: (
    request: Cancellation,
  ) => Effect.Effect<Migration.ChildAcknowledgement, ParticipantError>
}
export class BrowserMigrationParticipant extends Context.Service<
  BrowserMigrationParticipant,
  Participant
>()("@radiantops/motive-browser/MigrationParticipant") {}
export const cancelChild = (request: Cancellation) =>
  Effect.flatMap(BrowserMigrationParticipant, (owner) => owner.cancelChild(request))

export interface Callbacks<E = never, R = never> {
  readonly resolveTimer?: (
    request: Migration.TimerRequest,
  ) => Effect.Effect<import("effect").DateTime.Utc, E, R>
  readonly cancelChild?: (
    request: Migration.ChildRequest & { readonly epoch: string },
  ) => Effect.Effect<Migration.ChildAcknowledgement, E, R>
}
interface Position {
  readonly migrationId: string
  readonly sourceSeq: number
  readonly seq: number
  readonly epoch: string
}
export interface Migrated extends Position {
  readonly _tag: "Migrated"
}
export interface AlreadyMigrated extends Position {
  readonly _tag: "AlreadyMigrated"
}
export type Result = Migrated | AlreadyMigrated
interface Execution {
  readonly participant: Participant
  readonly target: Target
  readonly head: HeadRow
  readonly epoch: string
  readonly db: MigrationStore
}
function already(receipt: Receipt): AlreadyMigrated {
  const { epoch, migrationId, seq, sourceSeq } = receipt
  return { _tag: "AlreadyMigrated", epoch, migrationId, seq, sourceSeq }
}
function publish<F extends Chart, T extends Chart, S extends Schema.Constraint, Services, E, R>(
  declaration: Migration.Declaration<F, T, S, Services>,
  { target, head, db, participant, epoch }: Execution,
  callbacks: Callbacks<E, R>,
  reservation?: { closed: boolean },
): Effect.Effect<Migrated, ParticipantError | S["Type"] | E, Services | R> {
  return Effect.gen(function* () {
    const { migrationId, from, to } = declaration
    const decoded = yield* participant.decode({ target, head, epoch, migrationId, from, to, db })
    if (
      decoded.snapshot.seq !== head.seq ||
      decoded.snapshot.instanceId !== target.instanceId ||
      decoded.snapshot.program.chart !== from
    )
      return yield* new MigrationSourceChanged(target)
    const input = Migration.source({ ...decoded.source, chart: from, snapshot: decoded.snapshot })
    const options: Migration.PrepareOptions<E | ParticipantError, R> = {
      ...decoded.options,
      allowProviderMoves: false,
      ownerEpoch: head.epoch,
      startId: head.startId,
      ...(callbacks.resolveTimer && { resolveTimer: callbacks.resolveTimer }),
      ...(callbacks.cancelChild && {
        cancelChild: (request) => callbacks.cancelChild!({ ...request, epoch }),
      }),
    }
    const decision = yield* Migration.prepare(declaration, input, options).pipe(
      Effect.catchDefect((error) =>
        Predicate.isTagged(error, "MigrationResourceProviderMoveUnsupported")
          ? Effect.fail(unsupportedMove({ target, head }))
          : Effect.die(error),
      ),
    )
    const { write, stop, wake } = yield* decoded.prepare(decision)
    // Never return to the caller between tearing down a live producer and
    // publishing the checkpoint that retires its exact delivery.
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        yield* stop
        yield* db.commitMigration(write).pipe(Effect.mapError((e) => conflict(target, e)))
        // The commit closed our reservation. Another tree can reuse its epoch before wake finishes.
        if (reservation) reservation.closed = true
        yield* wake
      }),
    )
    return { _tag: "Migrated", migrationId, sourceSeq: head.seq, seq: head.seq + 1, epoch }
  })
}
export interface Child<out E, out R> {
  readonly name: string
  readonly migrationId: string
  readonly valid: boolean
  /** Refuses what the whole tree must not start with. */
  readonly check: (execution: Execution) => Effect.Effect<void, ParticipantError>
  readonly publish: <A, B>(
    execution: Execution,
    callbacks: Callbacks<A, B>,
  ) => Effect.Effect<Migrated, ParticipantError | E | A, R | B>
}
const selected = new WeakMap<object, Pick<Read, "from" | "to">>()
export function child<F extends Chart, T extends Chart, S extends Schema.Constraint, R>(
  declaration: Migration.Declaration<F, T, S, R>,
): Child<S["Type"], R> {
  const selection: Child<S["Type"], R> = {
    name: declaration.from.name,
    migrationId: declaration.migrationId,
    valid: Migration.isDeclaration(declaration) && declaration.from.name === declaration.to.name,
    check: ({ participant, ...execution }) => {
      const { migrationId, from, to } = declaration
      const read = { ...execution, migrationId, from, to }
      // Decoding changes nothing. It finds what cannot be read, or not with this source, before another machine
      // has changed.
      return Effect.andThen(participant.check(read), Effect.asVoid(participant.decode(read)))
    },
    publish: (execution, callbacks) => publish(declaration, execution, callbacks),
  }
  selected.set(selection, declaration)
  return Object.freeze(selection)
}
export interface Candidate extends Target {
  readonly parent: Target
  readonly mountId: string
  readonly key?: string
  readonly ref: string
  readonly attempt: number
  readonly generation: Snapshot.Generation
  readonly seq: number
  readonly status: "Running"
}
export const noChildren = (_candidate: Candidate): Option.Option<Child<never, never>> => Option.none()

/** An upgrade reserves its machines, and each stands still until it is saved. The log
 * has no other entry for that, so it gets one if the upgrade takes long. */
function noticeSlow(root: Target, migrationId: string, migrationEpoch: string) {
  const notice = Effect.logWarning(
    "An upgrade is still running after 30 seconds. A machine takes no other step while it is reserved.",
  ).pipe(
    Effect.annotateLogs({ ...root, migrationId, migrationEpoch }),
    Effect.ignoreCause,
    Effect.delay("30 seconds"),
  )
  return <A, E, R>(upgrade: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.forkChild(notice), (waiting) =>
      Effect.ensuring(upgrade, Fiber.interrupt(waiting)),
    )
}

export interface Migrate<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  E,
  R,
> extends Callbacks<E, R> {
  readonly declaration: Migration.Declaration<F, T, S, Services>
  readonly instanceId: string
  readonly migrationEpoch?: string
}
export function migrate<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  E = never,
  R = never,
>(
  request: Migrate<F, T, S, Services, E, R>,
): Effect.Effect<Result, ParticipantError | S["Type"] | E, BrowserMigrationParticipant | Services | R> {
  return Effect.gen(function* () {
    const { declaration, instanceId, migrationEpoch } = request
    const { migrationId } = declaration
    const target = { chartName: declaration.from.name, instanceId }
    if (!Migration.isDeclaration(declaration) || declaration.to.name !== target.chartName)
      return yield* new MigrationDeclarationMismatch(target)
    const participant = yield* BrowserMigrationParticipant
    const db = yield* storage(participant.store)
    const { head, receipt } = yield* db.current(target, migrationId)
    if (!head?.seq) return yield* new MigrationSourceNotFound(target)
    if (receipt && receipt.seq === head.seq) {
      if (migrationEpoch !== undefined && migrationEpoch !== receipt.epoch)
        return yield* new ChildMigrationAcknowledgementMismatch(target)
      return already(receipt)
    }
    const sourceSeq = head.seq
    const epoch = migrationEpoch ?? deriveEpoch({ root: target, sourceSeq, migrationId })
    const reservation = { closed: false }
    return yield* Effect.acquireUseRelease(
      db
        .reserve(
          [{ target, epoch, migrationId, sourceSeq }],
          yield* Clock.currentTimeMillis,
          migrationEpoch !== undefined,
          [head],
        )
        .pipe(Effect.mapError((e) => conflict(target, e))),
      () => publish(declaration, { db, target, head, epoch, participant }, request, reservation),
      (opened, exit) =>
        opened && exit._tag === "Failure"
          ? release(participant, target, epoch, (now) =>
              reservation.closed ? Effect.void : db.close(target, epoch, now),
            )
          : Effect.void,
    ).pipe(noticeSlow(target, migrationId, epoch))
  })
}

/** The step of the parent that started this attempt. A retry keeps the first
 * attempt's address, so only its own first step tells, if that is still saved. */
function startedAt(store: DatabaseService, { child, attempt, generation }: Migration.ChildBirth) {
  return attempt === 1
    ? Effect.succeed(generation.revision)
    : Effect.map(store.stepsRange(child, 1, 1, 1), ([step]) =>
        Option.getOrUndefined(Option.map(provenance(step?.provenanceJson), ({ seq }) => seq)),
      )
}
const provenance = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ seq: Schema.Int })))

/** Neither cleanup nor a broken logger should replace the migration failure. */
function release(
  participant: Participant,
  root: Target,
  epoch: string,
  close: (now: number) => Effect.Effect<unknown, Engine.StorageError>,
) {
  const report = (message: string) =>
    Effect.catchCause((cause) => Effect.logError(message, cause).pipe(Effect.ignoreCause))
  return Effect.flatMap(Clock.currentTimeMillis, close).pipe(
    report(
      `Could not confirm that the migration reservation was closed. The next worker clears outstanding reservations if it can write to the store. Once the store is writable and no migration is using this epoch, call BrowserMigration.abort({ epoch: ${JSON.stringify(epoch)} }) if the reservation remains.`,
    ),
    Effect.andThen(Effect.suspend(() => participant.wake)),
    report("Could not wake the worker after a failed migration."),
    Effect.annotateLogs({ ...root, migrationEpoch: epoch }),
  )
}

export interface TreeResult {
  /** AlreadyMigrated has no receipt behind it, and its sourceSeq equals its
   * seq, if the root was born on the new release or has run since. */
  readonly root: Result
  readonly epoch: string
  readonly committed: readonly (Migrated & Target)[]
}
export interface TreeRequest<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  CE,
  CR,
  E,
  R,
> extends Callbacks<E, R> {
  readonly declaration: Migration.Declaration<F, T, S, Services>
  readonly rootId: string
  readonly child: (candidate: Candidate) => Option.Option<Child<CE, CR>>
}
type Selection = Option.Option<Child<unknown, unknown>>
type Rejections<C> = C extends Option.Some<Child<infer E, unknown>> ? E : never
type Requirements<C> = C extends Option.Some<Child<unknown, infer R>> ? R : never
/** Infer the union returned by the selector before projecting its channels.
 * Inferring one Child<E, R> directly can discard a sibling's rejection. */
export function migrateTree<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  C extends Selection,
  E = never,
  R = never,
>(
  request: Omit<TreeRequest<F, T, S, Services, never, never, E, R>, "child"> & {
    readonly child: (candidate: Candidate) => C
  },
): Effect.Effect<
  TreeResult,
  ParticipantError | S["Type"] | Rejections<C> | E,
  BrowserMigrationParticipant | Services | Requirements<C> | R
>
export function migrateTree<
  F extends Chart,
  T extends Chart,
  S extends Schema.Constraint,
  Services,
  CE = never,
  CR = never,
  E = never,
  R = never,
>(
  request: TreeRequest<F, T, S, Services, CE, CR, E, R>,
): Effect.Effect<
  TreeResult,
  ParticipantError | S["Type"] | CE | E,
  BrowserMigrationParticipant | Services | CR | R
> {
  return Effect.gen(function* () {
    const { declaration, rootId } = request
    const { migrationId } = declaration
    const root = { chartName: declaration.from.name, instanceId: rootId }
    const selection = child(declaration)
    if (!selection.valid) return yield* new MigrationDeclarationMismatch(root)
    const participant = yield* BrowserMigrationParticipant
    const db = yield* storage(participant.store)
    const image = yield* db.family(root)
    const { heads, edges, children, entries } = tree(image)
    const initial = heads.get(key(root))
    if (!initial?.seq) return yield* new MigrationSourceNotFound(root)
    const last = latest(image.receipts)
    const prior = image.receipts.find(
      (r) => key(r) === key(root) && r.migrationId === migrationId && r.seq === initial.seq,
    )
    const epoch = prior?.epoch ?? deriveEpoch({ root, sourceSeq: initial.seq, migrationId })
    const acks = latest(image.receipts.filter((r) => r.epoch === epoch))
    const fenced = new Set(image.fences.map(key))
    type Unit = {
      target: Target
      head: HeadRow
      selection: Child<S["Type"] | CE, Services | CR>
      upgraded: boolean
    }
    // Migrate below selected machines only. Settled marks a machine created
    // after this attempt upgraded the one above it. Unsure marks one that may
    // not be, because the step that would tell is no longer saved.
    type Visit =
      | {
          head: HeadRow
          selection?: Unit["selection"]
          execute: boolean
          settled: boolean
          unsure: boolean
        }
      | { done: Unit }
    const stack: Visit[] = [{ head: initial, selection, execute: true, settled: false, unsure: false }]
    const seen = new Set<string>()
    const visited: HeadRow[] = []
    const fences: Fence[] = []
    const order: Unit[] = []
    // Traverse declined branches for faults.
    while (stack.length) {
      const visit = stack.pop()!
      if ("done" in visit) {
        order.push(visit.done)
        continue
      }
      const { head, selection: choice, unsure } = visit
      const target = who(head)
      const id = key(head)
      if (seen.has(id)) return yield* new MigrationCycleDetected(target)
      seen.add(id)
      visited.push(head)
      if (choice && (!selected.has(choice) || !choice.valid || choice.name !== target.chartName))
        return yield* new ChildDeclarationMismatch(target)
      const execute = visit.execute && !!choice
      let { settled } = visit
      const ack = acks.get(id)
      if (choice && (execute || ack)) {
        const saved = participant.upgraded({ ...selected.get(choice)!, head })
        const verdict = TreeUpgrade.judge({
          migrationId: choice.migrationId,
          seq: head.seq,
          saved,
          execute,
          settled,
          receipt: ack,
          last: last.get(id),
        })
        if (!verdict || (saved === undefined && unsure))
          return yield* new ChildMigrationAcknowledgementMismatch(target)
        if (execute) {
          if (fenced.has(id)) return yield* new MigrationFenceActive(target)
          // Reserve an upgraded machine too. One below it may still be old.
          fences.push({ root, target, epoch, sourceSeq: head.seq, migrationId: choice.migrationId })
          stack.push({ done: { head, target, selection: choice, upgraded: verdict.upgraded } })
          settled = verdict.settled
        }
      }
      const listed = entries(head)
      if (!listed) return yield* new ChildMigrationAcknowledgementMismatch(target)
      const next: Visit[] = []
      for (const row of children[id] ?? []) {
        const addr = key(row)
        if (seen.has(addr)) return yield* new MigrationCycleDetected(who(row))
        const edge = edges.get(addr)
        const member = listed.get(row.generation)
        if (
          !edge ||
          edge.parentChartName !== target.chartName ||
          edge.parentInstanceId !== target.instanceId
        )
          return yield* new ChildMigrationAcknowledgementMismatch(who(row))
        if (!edge.open && (member?.status !== "Retrying" || member.attempt !== row.attempt)) continue
        if (member?.status === "Settled") continue
        const birth = birthIdentity(row)
        if (
          !birth ||
          !member ||
          member.attempt !== row.attempt ||
          (member.status !== "Running" && member.status !== "Retrying")
        )
          return yield* new ChildMigrationAcknowledgementMismatch(who(row))
        const descendant = heads.get(addr)
        // It has not started. It will, with the new release.
        if (!descendant?.seq) continue
        // Its parent has yet to hear of the end, or to start the next attempt.
        // Neither needs a machine that has ended to be upgraded.
        if (isTerminal(descendant.status)) {
          next.push({ head: descendant, execute: false, settled, unsure })
          continue
        }
        const chosen = request.child({
          ...birth.child,
          parent: target,
          mountId: row.siteId,
          ...(row.memberKey !== null && { key: row.memberKey }),
          ref: birth.ref,
          attempt: birth.attempt,
          generation: birth.generation,
          status: "Running",
          seq: descendant.seq,
        })
        if (Option.isNone(chosen)) {
          next.push({ head: descendant, execute: false, settled, unsure })
          continue
        }
        const { migrationId } = chosen.value
        const started = settled && ack ? yield* startedAt(participant.store, birth) : 0
        const old =
          started !== undefined && TreeUpgrade.leftOut(ack, { started, migrationId, last: last.get(addr) })
        next.push({
          head: descendant,
          execute,
          settled: settled && !old,
          unsure: unsure || started === undefined,
          selection: chosen.value,
        })
      }
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]!)
    }
    if (root.instanceId.startsWith("child-") || edges.has(key(root)))
      return yield* new MissingAncestorFence(root)
    const keep = ({ target, head: { seq }, selection: { migrationId } }: Unit) => ({
      ...target,
      _tag: "AlreadyMigrated" as const,
      migrationId,
      sourceSeq: seq,
      seq,
      epoch,
    })
    const top = order.at(-1)
    if (top && order.every((unit) => unit.upgraded))
      return { root: prior ? already(prior) : keep(top), epoch, committed: [] }
    for (const head of visited)
      if (head.status === "parked" || head.incidentId !== null)
        return yield* new MigrationParkedInstance(who(head))
    const reservation = { closed: false }
    return yield* Effect.acquireUseRelease(
      db
        .reserve(fences, yield* Clock.currentTimeMillis, false, visited)
        .pipe(Effect.mapError((e) => conflict(root, e))),
      () =>
        Effect.gen(function* () {
          const committed: (Migrated & Target)[] = []
          let result: Result | undefined
          for (const { target, head, selection, upgraded } of order)
            if (!upgraded) yield* selection.check({ participant, db, head, target, epoch })
          for (const unit of order) {
            const { target, head, selection } = unit
            if (unit.upgraded) {
              result = keep(unit)
              yield* Effect.uninterruptible(
                Effect.gen(function* () {
                  yield* db
                    .close(target, epoch, yield* Clock.currentTimeMillis)
                    .pipe(Effect.mapError((e) => conflict(target, e)))
                  if (unit === top) reservation.closed = true
                }),
              )
              yield* participant.wake
              continue
            }
            const execution = { participant, db, head, target, epoch }
            const current =
              unit === top
                ? yield* publish(declaration, execution, request, reservation)
                : yield* selection.publish(execution, request)
            committed.push({ ...target, ...current })
            result = current
          }
          if (!result) return yield* new MigrationSourceChanged(root)
          return { root: prior ? already(prior) : result, epoch, committed }
        }),
      (opened, exit) =>
        opened && exit._tag === "Failure"
          ? release(participant, root, epoch, (now) =>
              reservation.closed ? Effect.void : db.abort(epoch, now),
            )
          : Effect.void,
    ).pipe(noticeSlow(root, migrationId, epoch))
  })
}

type DatabaseService = typeof import("./StorageContract.js").IndexedDbStorageService.Service
