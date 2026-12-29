import { Cause, Effect, Option, Stream } from "effect"
import {
  Engine,
  evidence,
  ResourceProtocol as Protocol,
  Snapshot,
  projectView,
  isView,
  type Registration,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import {
  pageSize,
  transactionFailure,
  failure,
  Steps,
  type MemberRow,
  type Storage,
  type Target,
  type Step,
} from "@radiantops/motive-storage/internal"
import * as Book from "./Book.js"
import { validate } from "./Fold.js"
import { load, rewind, saved, type Reverse, type State } from "./Checkpoint.js"
import { decodeFrame, type WireFrame } from "./Codec.js"
import {
  checkAwait,
  defined,
  operation,
  parse,
  position,
  protect,
  valid,
  type Codecs,
  type Reader,
} from "./Runtime.js"
import { headOf, type Seen, type Watch } from "./Watch.js"

function snapshot(reg: Codecs, seq: number, frame: WireFrame, members: Iterable<MemberRow>) {
  const facets: Record<string, unknown> = Object.create(null)
  for (const n of reg.program.nodes)
    if (Object.hasOwn(frame.states, n.id)) facets[n.path] = frame.states[n.id]
  const byKind = { Activity: [] as object[], Timer: [] as object[], Child: [] as object[] }
  function add(id: string, stored: unknown) {
    const m = reg.program.mounts.find((m) => m.id === id)
    if (m && m.site.kind !== "Provider" && stored && typeof stored === "object") {
      const { ref, key, attempt, status, deadline, revision, microstep, ordinal } =
        stored as Snapshot.Member
      byKind[m.site.kind].push({
        occurrence: m.name,
        statePath: reg.program.nodes[m.owner]!.path,
        ref,
        key,
        attempt,
        status,
        deadline,
        position: { revision, microstep, ordinal },
      })
    }
  }
  for (const [id, c] of Object.entries(frame.work)) add(id, c.single)
  for (const row of members) add(row.mount_id, parse(row.member_json))
  return Object.freeze({
    _tag: frame.status,
    seq,
    facets,
    configuration: Object.keys(facets),
    history: Object.keys(frame.history),
    children: byKind.Child,
    activities: byKind.Activity,
    timers: byKind.Timer,
    ...(frame.status === "Done" && { value: frame.result }),
    ...((frame.status === "Error" || frame.status === "Escalated") && { cause: frame.result }),
  })
}
function gap(owner: Target, expected: number, observed: number) {
  return new Engine.ChangesHistoryGap({
    ...owner,
    expected: Number.isSafeInteger(expected) ? expected : 0,
    observed,
  })
}
type Phase = "Read" | "Reply"
interface Historical {
  readonly snapshot: Snapshot.Frame
  readonly book: Protocol.LedgerTable
}
function incompatible(who: Target, seq: number, phase: Phase, cause: Cause.Cause<unknown>) {
  return Original.withOriginal(
    new Engine.CheckpointIncompatible({
      ...who,
      seq,
      phase,
      artifact: "History",
      evidence: evidence(cause),
    }),
    cause,
  )
}
function history<A, E>(who: Target, seq: number | (() => number), phase: Phase, body: Effect.Effect<A, E>) {
  return Effect.catchCause(body, (cause): Effect.Effect<never, Engine.Fault> => {
    if (Cause.hasInterruptsOnly(cause))
      return Effect.failCause(Cause.fromReasons(cause.reasons.filter(Cause.isInterruptReason)))
    for (const reason of cause.reasons)
      if (
        Cause.isFailReason(reason) &&
        (reason.error instanceof Engine.ChangesHistoryGap || reason.error instanceof Engine.StorageError)
      )
        return Effect.fail(reason.error)
    return Effect.fail(
      transactionFailure(who, cause, "Read") ??
        incompatible(who, typeof seq === "number" ? seq : seq(), phase, cause),
    )
  })
}
function restore(
  registry: Reader,
  reg: Codecs,
  who: Target,
  seq: number,
  wire: WireFrame,
  members: Iterable<MemberRow>,
  book: Protocol.LedgerTable,
) {
  return Effect.gen(function* () {
    const codecs = registry.providers(book)
    const frame = yield* decodeFrame(codecs, reg, who.instanceId, seq, wire, members, Book.local(who, book))
    yield* validate(codecs, reg, frame)
    return { snapshot: frame, book }
  })
}
function walk<A>(
  store: Storage,
  registry: Reader,
  reg: Codecs,
  who: Target,
  state: State,
  from: number,
  to: number,
  phase: Phase,
  select: (frame: Historical, step: Step, w: WireFrame, rows: Iterable<MemberRow>) => A,
  /** `select` does not look at the step itself. */
  undoOnly = false,
) {
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const wire = parse<WireFrame>(state.row.head_json)
    const members = new Map(state.members)
    const readBooks = Book.reader(db, registry, state.images, state.book)
    const result: A[] = []
    const names = ["seq", "occurred_at", "undo_json"]
    if (!undoOnly) names.push("event_json", "provenance_json", "trace_json", "rules")
    const columns = sql.literal(names.map((name) => Steps.column(db, name, undoOnly)).join(","))
    let at = state.row.seq
    while (at >= from) {
      const rows =
        yield* sql<Steps.Row>`SELECT ${columns} FROM ${db.table("steps")} WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId}
        AND seq BETWEEN ${from} AND ${at} ORDER BY seq DESC LIMIT 128`
      if (!rows.length) return yield* gap(who, at, state.row.seq)
      const page: { step: Step; image: WireFrame; roster: MemberRow[] }[] = []
      const complete = yield* Steps.page(db, who, rows, state.row.start_id)
      for (const [index, saved] of rows.entries()) {
        if (saved.seq !== at) return yield* gap(who, at, saved.seq)
        const row = complete[index]
        if (!row) return yield* gap(who, at, state.row.seq)
        // Rewind mutates the working copy. Neither a returned encoded facet nor
        // a decoder holding an input object may observe a subsequent rewind.
        if (at <= to) page.push({ step: row, image: structuredClone(wire), roster: [...members.values()] })
        --at
        if (at >= from)
          yield* history(
            who,
            at,
            phase,
            Effect.sync(() => rewind(wire, members, parse<Reverse>(row.undo_json))),
          )
      }
      if (!page.length) continue
      // A single provider query may span a migration. Attribute validation
      // and decoding failures to the step whose ledger was being restored.
      let reading = page[0]!.step.seq
      const books = yield* history(
        who,
        () => reading,
        phase,
        readBooks(
          page.map(({ step, image }) => ({ seq: step.seq, providers: image.providers })),
          (seq) => {
            reading = seq
          },
        ),
      )
      if (!books) return yield* gap(who, from, state.row.seq)
      for (const [i, { step, image, roster }] of page.entries())
        result.push(
          yield* history(
            who,
            step.seq,
            phase,
            Effect.gen(function* () {
              const restored = yield* restore(registry, reg, who, step.seq, image, roster, books[i]!)
              return select(restored, step, image, roster)
            }),
          ),
        )
    }
    return result.reverse()
  }).pipe(
    // Compatible releases can still replay earlier steps. Only a committed
    // migration *after* the unreadable step establishes a new starting point.
    Effect.catchTag("CheckpointIncompatible", (error) =>
      Effect.gen(function* () {
        if (phase === "Reply" || error.artifact !== "History") return yield* error
        const [boundary] = yield* sql<{ target_seq: number }>`
          SELECT target_seq FROM ${db.table("migration_receipts")}
          WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId}
            AND target_seq>${error.seq} AND target_seq<=${state.row.seq}
          ORDER BY target_seq DESC LIMIT 1`
        if (!boundary) return yield* error
        if (undoOnly)
          return yield* Original.withOriginal(gap(who, from, boundary.target_seq), Cause.fail(error))
        return yield* Original.withOriginal(
          new Engine.CheckpointIncompatible({
            ...who,
            phase,
            seq: error.seq,
            artifact: "HistoryBeforeMigration",
            evidence: error.evidence,
          }),
          Cause.fail(error),
        )
      }),
    ),
  )
}
function at(
  store: Storage,
  registry: Reader,
  reg: Codecs,
  who: Target,
  state: State,
  seq: number,
  exact: boolean,
) {
  const mismatch = () => gap(who, seq, state.row.seq)
  return Effect.gen(function* () {
    const frame = defined(state.frame, "Unborn")
    if (frame.seq === seq) {
      if (!exact) return { snapshot: frame, book: state.book }
      // With zero retention an exact current reply still has a complete head.
      return yield* history(
        who,
        seq,
        "Reply",
        Effect.gen(function* () {
          const wire = defined(state.wire, "MissingHead")
          const books = yield* Book.reader(
            store.db,
            registry,
            state.images,
            state.book,
          )([{ seq, providers: wire.providers }])
          if (!books) return yield* mismatch()
          return yield* restore(registry, reg, who, seq, wire, state.members.values(), books[0]!)
        }),
      )
    }
    const rows = yield* walk(
      store,
      registry,
      reg,
      who,
      state,
      seq,
      seq,
      exact ? "Reply" : "Read",
      (frame) => frame,
      true,
    )
    if (!rows[0]) return yield* mismatch()
    return rows[0]
  })
}
/** How far a viewer has come. */
interface Place {
  readonly seq?: number | undefined
  readonly revision?: number
  readonly seen?: Seen | undefined
}
/** What to read next. */
interface Wanted extends Place {
  readonly exact?: number
  readonly resume?: boolean
  /** What a viewer shows that waits for the next change. */
  readonly follow?: "steps" | "ledger"
  readonly sources?: readonly Registration[] | undefined
}
export function makeReads(store: Storage, registry: Reader, watch: Watch) {
  const readOnce = (who: Target, { seq: after, exact, resume = true, follow, sources = [] }: Wanted) =>
    protect(
      who,
      store.db.transaction(
        Effect.gen(function* () {
          valid(who)
          registry.require(who.chartName)
          const row = yield* store.head(who, "read")
          if (!row?.seq) return yield* new Engine.InstanceNotStarted(who)
          const charts = saved(registry, sources, who.chartName, row)
          const reg = charts.require(who.chartName)
          const seen: Seen = { who, head: headOf(row) }
          if (row.incident_id !== null && exact === undefined)
            return yield* new Engine.InstanceParked({ ...who, incidentId: row.incident_id })
          if (who.instanceId.startsWith("child-") && row.status === "running" && exact === undefined) {
            const { db } = store
            const { sql } = db
            const [edge] = yield* sql<{
              open: number
            }>`SELECT open FROM ${db.table("ownership")} WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId}`
            if (edge?.open === 0) return { seen }
          }
          if (after !== undefined) {
            if (!Number.isSafeInteger(after) || after < 1 || after > row.seq)
              return yield* gap(who, after, row.seq)
            if (resume) {
              const [match] = yield* store.inspect.steps({ ...who, fromSeq: after, limit: 1 })
              if (match?.seq !== after) return yield* gap(who, after, match?.seq ?? row.seq)
            }
          }
          const state = yield* load(store, charts, reg, who, row, false)
          const seq = exact ?? (after === undefined ? row.seq : Math.min(row.seq, after + 1))
          const { snapshot, book } = yield* at(store, charts, reg, who, state, seq, exact !== undefined)
          // There can be later steps that this read did not return.
          const pools =
            follow && snapshot.seq === row.seq
              ? yield* watch.pools(
                  Book.ids(who, reg, snapshot.facets.delegations, state.wire?.providers),
                  state.images,
                )
              : undefined
          return {
            seen,
            record: {
              snapshot,
              book,
              revision: state.revision,
              providers: Object.values(snapshot.facets.providers),
              seen: pools && { ...seen, pools, ledger: follow === "ledger" },
            },
          }
        }),
      ),
      "Read",
    )
  /** Read on. If everything up to now is `seen`, wait for a change first. */
  const current = (operation: string, who: Target, wanted: Wanted = {}) =>
    Effect.gen(function* () {
      yield* checkAwait(store.db, who, operation)
      if (wanted.seen) yield* watch.changed(wanted.seen)
      while (true) {
        const { seen, record } = yield* readOnce(who, wanted)
        if (record) return record
        // Parent closure fences sends immediately. Wait outside the read
        // transaction until the child has committed its own cancellation.
        yield* watch.changed(seen)
      }
    })
  const changes: Engine.Driver["changes"] = (chartName, instanceId, options) => {
    const who = { chartName, instanceId }
    return Stream.unfold<Place, Engine.Change, Engine.ChangesError, never>(
      { seq: options?.after?.seq },
      ({ seq: after, seen }) =>
        operation(Engine.ChangesError)(
          Effect.gen(function* () {
            while (true) {
              const resume = after === options?.after?.seq
              const read = yield* current("Changes", who, { seen, seq: after, resume, follow: "steps" })
              const { snapshot } = read
              seen = read.seen
              if (after !== snapshot.seq)
                return [
                  { cursor: { seq: snapshot.seq }, snapshot },
                  { seq: snapshot.seq, seen },
                ] as const
              if (snapshot._tag !== "Running") return
            }
          }),
        ),
    ).pipe(Stream.takeUntil((c) => c.snapshot._tag !== "Running"))
  }
  const project = ({ snapshot, revision, providers }: Engine.Ledger) =>
    Object.freeze({ snapshot, revision, providers: Object.freeze(providers) })
  const observeLedger: Engine.Driver["observeLedger"] = (chartName, instanceId) => {
    const who = { chartName, instanceId }
    return Stream.unfold<Place, Engine.Ledger, Engine.SnapshotError, never>({}, ({ seq, revision, seen }) =>
      operation(Engine.SnapshotError)(
        Effect.gen(function* () {
          while (true) {
            const ledger = yield* current("ObserveLedger", who, { seen, follow: "ledger" })
            const { snapshot } = ledger
            seen = ledger.seen
            if (seq !== snapshot.seq || revision !== ledger.revision)
              return [project(ledger), { seq: snapshot.seq, revision: ledger.revision, seen }] as const
          }
        }),
      ),
    ).pipe(
      Stream.takeUntil(
        (ledger) =>
          ledger.snapshot._tag !== "Running" &&
          ledger.providers.every((p) => !p.ledger.entries.length && !Object.keys(p.retention).length),
      ),
    )
  }
  const views =
    (unary: boolean): Engine.Driver["observeView"] =>
    (surface, instanceId, view, options) => {
      const who = { chartName: surface.chart.name, instanceId }
      const floor = options?.after
      return Stream.unfold<Place, { result: Engine.ViewResult; end: boolean }, Engine.ViewError, never>(
        {},
        ({ seq: prior, seen }) =>
          operation(Engine.ViewError)(
            Effect.gen(function* () {
              const mismatch = () =>
                new Engine.PositionMismatch({
                  ...who,
                  ...(floor && Number.isSafeInteger(floor.seq) && { floor: floor.seq }),
                })
              if (
                floor &&
                (floor.chart !== who.chartName ||
                  floor.instance !== instanceId ||
                  !Number.isSafeInteger(floor.seq) ||
                  floor.seq < 1)
              )
                return yield* mismatch()
              if (!isView(surface)) return yield* new Engine.UnknownView({ ...who, view })
              const eligible = Effect.gen(function* () {
                while (true) {
                  const read = yield* current("ObserveView", who, {
                    seen,
                    seq: prior,
                    resume: false,
                    follow: "steps",
                  })
                  const { snapshot } = read
                  seen = read.seen
                  const end = snapshot._tag !== "Running"
                  if (!floor || snapshot.seq >= floor.seq) {
                    if (prior !== snapshot.seq) return { snapshot, end, seen }
                    if (end) return
                  } else if (end) return yield* mismatch()
                }
              })
              const frame = yield* unary && floor
                ? Effect.timeoutOrElse(eligible, {
                    duration: watch.readAfterTimeoutMillis,
                    orElse: () => Effect.fail(mismatch()),
                  })
                : eligible
              if (!frame) return
              const { snapshot, end } = frame
              const value = yield* projectView(surface, view, snapshot).pipe(
                Effect.provideContext(registry.require(who.chartName).context),
              )
              return [
                { result: { position: position(who, snapshot.seq), value }, end },
                { seq: snapshot.seq, seen: frame.seen },
              ] as const
            }),
          ),
      ).pipe(
        Stream.takeUntil((row) => row.end),
        Stream.map((row) => row.result),
        Stream.changesWith((a, b) => Protocol.same(a.value, b.value)),
      )
    }
  const timeline: Engine.Driver["timeline"] = (chartName, instanceId, options) => {
    const who = { chartName, instanceId }
    return operation(Engine.TimelineError)(
      protect(
        who,
        Effect.andThen(
          checkAwait(store.db, who, "Timeline"),
          store.db.transaction(
            Effect.gen(function* () {
              valid(who)
              const reg = registry.require(chartName)
              const row = yield* store.head(who, "read")
              const size = pageSize(options?.limit)
              const empty = { entries: [] }
              if (!row?.seq) return empty
              const [start] = yield* store.inspect.steps({ ...who, limit: 1 })
              if (!start) return empty
              const from = Math.max(start.seq, options?.fromSeq ?? 1)
              if (from > row.seq) return empty
              const state = yield* load(store, registry, reg, who, row, false)
              const entries = yield* walk(
                store,
                registry,
                reg,
                who,
                state,
                from,
                from + size - 1,
                "Read",
                (_, step, w, members): Engine.Row =>
                  Object.freeze({
                    seq: step.seq,
                    occurredAt: step.occurred_at,
                    event: parse(step.event_json),
                    provenance: parse<Engine.Provenance>(step.provenance_json),
                    trace: parse<Engine.Row["trace"]>(step.trace_json),
                    rules: step.rules ?? null,
                    snapshot: snapshot(reg, step.seq, w, members),
                  }),
              ).pipe(
                Effect.catchTag("ChangesHistoryGap", (e) =>
                  Effect.fail(incompatible(who, e.expected, "Read", Cause.fail(e))),
                ),
              )
              return {
                entries,
                ...(entries.length === size && { next: entries.at(-1)!.seq + 1 }),
              }
            }),
          ),
        ),
        "Read",
      ),
    )
  }
  const committed = (who: Target, seq: number, sources?: readonly Registration[]) =>
    current("Reply", who, { exact: seq, sources }).pipe(
      Effect.catchTags({
        ChangesHistoryGap: (e) => Effect.fail(failure(who, "ReplyHistoryPruned", e, "AfterCommit")),
        CheckpointIncompatible: (e) =>
          Effect.fail(
            Original.withOriginal(
              new Engine.CheckpointIncompatible({
                ...who,
                seq,
                artifact: e.artifact,
                phase: "Reply",
                evidence: e.evidence,
              }),
              Cause.fail(e),
            ),
          ),
        StorageError: (e) =>
          Effect.fail(
            Original.withOriginal(
              new Engine.StorageError({
                ...who,
                operation: e.operation,
                phase: "AfterCommit",
                evidence: e.evidence,
              }),
              Cause.fail(e),
            ),
          ),
      }),
    )
  return {
    committed,
    changes,
    observeView: views(false),
    observeLedger,
    timeline,
    snapshot: (chartName: string, instanceId: string) =>
      operation(Engine.SnapshotError)(
        Effect.map(current("Snapshot", { chartName, instanceId }), (r) => r.snapshot),
      ),
    resourceLedger: (chartName: string, instanceId: string) =>
      operation(Engine.SnapshotError)(
        Effect.map(current("ResourceLedger", { chartName, instanceId }), project),
      ),
    awaitTerminal: (chartName: string, instanceId: string) =>
      operation(Engine.ChangesError)(
        Effect.gen(function* () {
          let seen: Seen | undefined
          while (true) {
            const read = yield* current("Terminal", { chartName, instanceId }, { seen, follow: "steps" })
            if (read.snapshot._tag !== "Running") return read.snapshot
            seen = read.seen
          }
        }),
      ),
    readView: (...args: Parameters<Engine.Driver["readView"]>) =>
      views(true)(...args).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
  }
}
