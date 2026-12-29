import { Array as Arr, Cause, Effect, Equal, Exit, Schema, Scope } from "effect"
import { Migration } from "@radiantops/motive"
import {
  activation,
  compile,
  Delivery,
  Engine,
  evidence,
  Identity,
  ResourceProtocol as Protocol,
  type Mount,
  type Program,
  type Snapshot,
  type Registration,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import {
  ancestry,
  Births,
  coordinateColumns,
  coordinates,
  failure,
  Manifests,
  StatechartMigration as SM,
  transactionFailure,
  type Job,
  type Storage,
  type Target,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import * as Book from "./Book.js"
import * as Checkpoint from "./Checkpoint.js"
import { aliasesOf, convert, inputSchema, remember, useKey, type WireFrame } from "./Codec.js"
import { operation, preparePlan, retireDuties, taskOf, workId, type StoredTask } from "./Plan.js"
import { defined, handler, json, keyOf, parse, protect, reject, whoOf, type Registry } from "./Runtime.js"
import * as Staging from "./Staging.js"
import { Mailbox, type make } from "./Transport.js"

type Host = Effect.Success<ReturnType<typeof make>>
type Request = Migration.ChildRequest & { readonly epoch: string }

function incompatible<A, E>(read: SM.Read, body: Effect.Effect<A, E>) {
  const { target, head } = read
  return body.pipe(
    Effect.tapCause((cause) => Original.report(cause, Original.outcomes.unmigrated, whoOf(target))),
    Effect.catchCause((cause): Effect.Effect<never, Engine.Fault> => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
      for (const reason of cause.reasons)
        if (Cause.isFailReason(reason) && Engine.Fault.is(reason.error)) return Effect.fail(reason.error)
      return Effect.fail(
        transactionFailure(target, cause, "Read") ??
          new Engine.CheckpointIncompatible({
            ...target,
            seq: head.seq,
            artifact: "Plan",
            phase: "BeforeCommit",
            evidence: evidence(cause),
          }),
      )
    }),
  )
}

const refOf = Schema.decodeSync(Delivery.Ref)
const birthColumns =
  "b.child_chart,b.child_instance,b.parent_chart,b.parent_instance,b.mount_id,b.member_key,b.generation,b.attempt,b.ancestors_json"
type Edge = Omit<Births.Birth, "delegations_json" | "input_json" | "depth" | "parent_seq">
function identity(b: Edge): Migration.ChildBirth {
  const ref = b.generation
  const [, chartName, instanceId, mountId, key, revision, microstep, ordinal] = refOf(ref)
  const parent = Births.parent(b)
  const child = { chartName: b.child_chart, instanceId: b.child_instance }
  const chain = ancestry(b)
  if (
    parent.chartName !== chartName ||
    parent.instanceId !== instanceId ||
    b.mount_id !== mountId ||
    b.member_key !== json(key) ||
    !Equal.equals(chain.at(-1), parent) ||
    Identity.child({ ref, attempt: b.attempt }) !== child.instanceId
  )
    return reject("InvalidChildIdentity")
  return {
    parent,
    child,
    ref,
    attempt: b.attempt,
    origin: { mountId, ...(key !== null && { key }) },
    generation: { revision, microstep, ordinal },
    ancestry: [...chain, child],
  }
}

/** Cancellation can commit before the parent's CAS. Re-read the entire
 * incarnation on retry, and acknowledge only after every child is durable. */
function cancel(store: Storage, mailbox: Pick<Host, "request" | "quiesce">, request: Request) {
  const { child, birth, epoch, holders = [] } = request
  const { db } = store
  const { sql } = db
  return protect(
    child,
    Effect.gen(function* () {
      // The walk leaves out a machine whose parent has just left it. The `Stop` of that machine waits for this
      // migration, so start at each holder too.
      const rows = yield* sql<Edge>`WITH RECURSIVE subtree(chart_name,instance_id) AS (
      SELECT child_chart,child_instance FROM ${db.table("births")}
      WHERE (child_chart,child_instance) IN (${db.rows(coordinates([child, ...holders]), coordinateColumns)})
      UNION
      SELECT b.child_chart,b.child_instance FROM subtree AS t JOIN ${db.table("births")} AS b
        ON (b.parent_chart,b.parent_instance)=(t.chart_name,t.instance_id)
      JOIN ${db.table("ownership")} AS o ON (o.chart_name,o.instance_id)=(b.child_chart,b.child_instance)
        AND o.open=1
      LEFT JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(b.child_chart,b.child_instance)
      WHERE h.status IS NULL OR h.status IN ('running','unborn')
    ) SELECT ${sql.literal(birthColumns)} FROM subtree AS t JOIN ${db.table("births")} AS b
      ON (b.child_chart,b.child_instance)=(t.chart_name,t.instance_id)`
      const children = rows.map(identity).sort((a, b) => b.ancestry.length - a.ancestry.length)
      if (
        !Equal.equals(children.at(-1), birth) ||
        children.some((c) => !Equal.equals(c.ancestry.slice(0, birth.ancestry.length), birth.ancestry))
      )
        return yield* failure(child, "ChildMigrationAcknowledgementMismatch", birth.ref)
      if (holders.length) {
        const released = new Set(holders.map(keyOf))
        const line = children.flatMap((c) =>
          released.has(keyOf(c.child)) ? c.ancestry.slice(birth.ancestry.length - 1) : [],
        )
        const heads = yield* sql<Target & { status: string; incidentId: string | null }>`SELECT
          chart_name AS "chartName",instance_id AS "instanceId",status,incident_id AS "incidentId"
          FROM ${db.table("heads")}
          WHERE (chart_name,instance_id) IN (${db.rows(coordinates([child, ...line]), coordinateColumns)})`
        for (const { chartName, instanceId, incidentId } of heads)
          if (incidentId !== null)
            return yield* new Engine.InstanceParked({ chartName, instanceId, incidentId })
        const running = heads.filter((h) => h.status === "running" && released.has(keyOf(h)))
        if (running.length !== released.size)
          return yield* failure(birth.parent, "MigrationProviderChanged", birth.ref)
      }
      yield* Effect.forEach(
        children,
        (c) =>
          mailbox.request(c.child, {
            kind: "CancelChild",
            cleanupEpoch: epoch,
            ref: c.ref,
            attempt: c.attempt,
          }),
        { discard: true },
      )
      const result = yield* sql<{
        chart_name: string
        instance_id: string
        seq: number
      }>`SELECT chart_name,instance_id,seq FROM ${db.table("heads")}
      WHERE (chart_name,instance_id) IN (${db.rows(coordinates(children.map((c) => c.child)), coordinateColumns)})
        AND status='cancelled'`
      if (result.length !== children.length)
        return yield* failure(child, "ChildMigrationAcknowledgementMismatch", birth.ref)
      yield* Effect.forEach(
        result,
        (r) =>
          mailbox.quiesce({ chartName: r.chart_name, instanceId: r.instance_id }, epoch, r.seq, [], true),
        { discard: true },
      )
      return { status: "cancelled" as const, birth }
    }),
  )
}
export function cancelChild(request: Request) {
  return Effect.gen(function* () {
    return yield* cancel(yield* driverStorage, yield* Mailbox, request)
  })
}

// The provider can still be on its previous release when the child is
// checked, prepared and saved. Pin by the actual owner's manifest, not the
// child's release or the first registration that happens to have this name.
function providerSources(host: Host, read: SM.Read) {
  const { db } = read.store
  const { sql } = db
  return Effect.gen(function* () {
    const sources = new Map<string, Registration>()
    if (!host.sources.length) return sources
    const ids = Object.values(parse<WireFrame>(read.head.head_json).delegations).map(({ provider }) => ({
      id: provider,
    }))
    if (!ids.length) return sources
    const rows = yield* sql<{
      provider_id: string
      manifest_digest: string
    }>`SELECT p.provider_id,h.manifest_digest
      FROM ${db.table("provider_ledgers")} AS p JOIN ${db.table("heads")} AS h
        ON (h.chart_name,h.instance_id)=(p.chart_name,p.instance_id)
      WHERE p.provider_id IN (${db.rows(ids, { id: "text" })})`
    const releases = new Map(
      host.sources.map((source) => [Manifests.digest(Checkpoint.lineage(source)), source]),
    )
    for (const row of rows) {
      const saved = releases.get(row.manifest_digest)
      if (saved) sources.set(row.provider_id, saved)
    }
    return sources
  })
}

function registrations(host: Host, read: SM.Read) {
  const to = host.registry.require(read.to.name)
  if (to.program.chart !== read.to) return reject("MigrationDestinationNotRegistered")
  const from = original(host, read.from, to, read.head)
  return { from, to }
}
/** The old release with this chart. If several have it, take the one that saved
 * the machine. The new release may be among them. A machine that it has saved gets
 * another one, if there is one, so that no migration runs on it again. Without a
 * version it cannot be told from an old release with the same shape, so such a
 * machine counts as old. */
function original(
  host: Host,
  chart: SM.Read["from"],
  to: Registration,
  { lineage_json: saved }: Pick<SM.Read["head"], "lineage_json">,
): Registration {
  const sources = host.sources.filter((reg) => reg.program.chart === chart)
  const matches = (reg: Registration) => Checkpoint.lineage(reg) === saved
  const upgraded = !!to.manifest.lineage && matches(to)
  const source = sources.find((reg) => matches(reg) !== upgraded) ?? sources[0]
  const program = compile(chart)
  // Unversioned releases may share services. A versioned source must provide
  // its exact registration, including the release manifest checked by load.
  return source ?? (to.program.chart === chart ? to : { ...to, program, manifest: program.manifest })
}

type ResumeJob = Pick<
  Job,
  "id" | "seq" | "kind" | "source" | "destination" | "payload_json" | "next_deliver_at"
> & {
  publication: string | null
  provider: string | null
  run_id: string | null
  path_id: string | null
}
function resume(read: SM.Read, registry: Registry, old: Checkpoint.State, snapshot: Snapshot.Frame) {
  const { store, target } = read
  const { db } = store
  const { sql } = db
  const { chartName, instanceId } = target
  return Effect.gen(function* () {
    const jobs =
      yield* sql<ResumeJob>`SELECT d.id,d.seq,d.kind,d.source,d.destination,d.payload_json,d.next_deliver_at,o.payload_json AS publication,o.provider_id AS provider,p.run_id,p.path_id
      FROM ${db.table("duties")} AS d
      LEFT JOIN ${db.table("publication_obligations")} AS o ON o.provider_id=d.destination AND o.obligation_id=d.id
      LEFT JOIN ${db.table("preparations")} AS p ON p.obligation_id=d.id AND p.disposition='Committed'
      WHERE d.chart_name=${chartName} AND d.instance_id=${instanceId}
        AND d.kind IN ('Timer','Retry','Activity','Publish')`
    const byId = new Map(jobs.map((j) => [j.id, j]))
    const aliases = aliasesOf(snapshot)
    const publications: Migration.Publication[] = []
    const boundOutputs: Migration.BoundOutput[] = []
    const children: Target[] = []
    for (const job of jobs) {
      if (job.kind !== "Publish") continue
      const task = yield* taskOf(job, target)
      if (task.kind === "Deliver") {
        // The provider has settled. Only its confirmation waits in the queue.
        const header = yield* Schema.decodeEffect(Delivery.Header)(task.message.header)
        const { packet } = header
        if (packet._tag !== "Published") return reject("InvalidCommittedPublication")
        const { provider, path, keyId } = packet.confirmation
        const marker = Staging.marker(packet, provider, path)
        // An Activity that has ended ignores the confirmation.
        const member = Migration.resolve(snapshot, header, aliases)
        if (
          job.source !== "Held" ||
          job.publication !== null ||
          keyOf(task.target) !== keyOf(target) ||
          job.destination !== provider ||
          marker.run_id !== job.run_id ||
          marker.path_id !== job.path_id ||
          (member &&
            !member.publications?.some(
              (p) => p.provider === provider && p.keyId === keyId && Equal.equals(p.path, path),
            ))
        )
          return reject("InvalidCommittedPublication")
        publications.push({ id: job.id, provider, path })
        continue
      }
      if (
        task.kind !== "Settlement" ||
        !task.confirmation ||
        !("_tag" in task.operation) ||
        task.operation._tag !== "Publish" ||
        job.publication !== job.payload_json ||
        task.provider !== job.provider
      )
        return reject("InvalidCommittedPublication")
      const { provider, confirmation, operation: op } = task
      const { packet } = yield* Schema.decodeEffect(Delivery.Header)(confirmation.header)
      const marker = Staging.marker(packet, provider, op.path)
      if (
        packet._tag !== "Published" ||
        packet.confirmation.provider !== provider ||
        !Equal.equals(packet.confirmation.path, op.path) ||
        marker.run_id !== job.run_id ||
        marker.path_id !== job.path_id ||
        packet.confirmation.keyId !== op.keyId
      )
        return reject("InvalidCommittedPublication")
      yield* operation(registry, provider, "decode", op)
      publications.push({ id: job.id, provider, path: op.path })
    }
    const work = Object.values(snapshot.work).flatMap((c) => Object.values(c.rows))
    for (const member of work) {
      const m = snapshot.program.mounts[member.mount]!
      if (member.status === "Running" && m.site.kind === "Child")
        children.push({ chartName: m.tag, instanceId: Identity.child(member) })
      if ((member.status === "Running" || member.status === "Waiting") && m.site.kind === "Activity") {
        for (const use of m.uses) {
          const id = useKey(use)
          const binding = member.bindings?.[id]
          if (use.direction === "Output" && binding?.foreign)
            boundOutputs.push({
              status: member.status === "Waiting" ? "Requested" : "Authorized",
              ref: member.ref,
              attempt: member.attempt,
              use: id,
              binding,
            })
        }
      }
      if (member.status !== "Retrying" && (member.status !== "Running" || m.site.kind === "Child")) continue
      const job = defined(byId.get(workId(member)), "MissingResumeDuty")
      const task = yield* taskOf(job, target)
      if (member.status === "Retrying" || m.site.kind === "Timer") {
        // One that fired while the machine was busy with held deliveries has a
        // place behind them instead of a deadline.
        const due = job.source === "Held" ? null : member.deadline
        if (task.kind !== "Deliver" || keyOf(task.target) !== keyOf(target) || job.next_deliver_at !== due)
          return reject("InvalidResumeDeadline")
        const header = yield* Schema.decodeEffect(Delivery.Header)(task.message.header)
        if (
          header.packet._tag !== (member.status === "Retrying" ? "Retry" : "Timer") ||
          Migration.resolve(snapshot, header, aliases) !== member
        )
          return reject("InvalidResumeAddress")
      } else if (
        task.kind !== "Activity" ||
        task.mountId !== m.id ||
        task.key !== member.key ||
        task.ref !== member.ref ||
        task.attempt !== member.attempt
      )
        return reject("InvalidResumeActivity")
    }
    const wanted = new Map(
      [...children, ...Original.grantHolders(snapshot)].map(({ chartName, instanceId }) => {
        const who = { chartName, instanceId }
        return [keyOf(who), who]
      }),
    )
    const rows = wanted.size
      ? yield* sql<Edge & { started: number | null }>`SELECT ${sql.literal(birthColumns)},h.seq AS started
      FROM ${db.table("births")} AS b
      LEFT JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(b.child_chart,b.child_instance)
      WHERE (b.child_chart,b.child_instance) IN (${db.rows(coordinates([...wanted.values()]), coordinateColumns)})`
      : []
    const births = rows.map(identity)
    const unstarted = new Set(rows.flatMap((b) => (b.started ? [] : [b.child_instance])))
    const own = new Set(children.map(keyOf))
    if (
      births.length !== wanted.size ||
      births.some(
        (b) =>
          own.has(keyOf(b.child)) &&
          (keyOf(b.parent) !== keyOf(target) || !Equal.equals(b.ancestry.slice(0, -1), snapshot.ancestry)),
      )
    )
      return reject("MissingChildBirth")
    // Check the checkpoint against the durable path manifest before user code.
    Migration.source({ chart: read.from, snapshot, publications, births, boundOutputs })
    return { jobs, unstarted, publications, births, boundOutputs }
  })
}

interface Owed {
  readonly provider: string
  readonly hook: Registration["resources"][number]["hooks"][number]
}
/** Ended work can owe calls to a provider that nothing in the new chart uses,
 * so nothing else requires its handlers. Refuse here if they are missing. The
 * machine would park on the first of those calls. Every lease owes its release,
 * whichever machine holds it. */
function checkHandlers(
  read: SM.Read,
  to: Registration,
  ended: readonly Owed[],
  book: Protocol.LedgerTable,
) {
  const { target, head, store } = read
  const { db } = store
  const { sql } = db
  const { mounts, providers } = to.program
  const byId = new Map(providers.map((i) => [Protocol.providerId(target, mounts[i]!, book), mounts[i]!]))
  const ids = db.rows(
    Array.from(byId.keys(), (id) => ({ id })),
    { id: "text" },
  )
  return Effect.gen(function* () {
    if (!byId.size) return
    const saved = yield* sql<Owed>`SELECT provider_id AS provider,
        CASE kind WHEN 'Abandon' THEN 'abandon' WHEN 'Release' THEN 'releaseGrant' ELSE 'settle' END AS hook
        FROM ${db.table("provider_obligations")} WHERE provider_id IN (${ids}) AND kind<>'Retention'
      UNION SELECT provider_id,'settle' FROM ${db.table("publication_obligations")} WHERE provider_id IN (${ids})
      UNION SELECT provider_id,'releaseGrant' FROM ${db.table("provider_entries")} WHERE provider_id IN (${ids})`
    const unsure = [...saved, ...ended].flatMap(({ provider, hook }) => {
      const m = byId.get(provider)
      if (m?.site.kind !== "Provider") return []
      const { source } = m.site
      return to.resources.some((r) => r.source === source && r.hooks.includes(hook)) ? [] : [{ m, hook }]
    })
    if (!unsure.length) return
    // Only an activation knows which other handlers the host supplies.
    const { resources } = yield* Effect.acquireUseRelease(
      Scope.make(),
      (scope) =>
        Effect.catchDefect(activation(to, target, scope), (error) =>
          Effect.andThen(
            Original.report(Cause.die(error), Original.outcomes.refused, target),
            Effect.fail(Original.unmade(target.chartName, Cause.die(error))),
          ),
        ),
      (scope) => Scope.close(scope, Exit.void),
    )
    const lost = unsure.find(({ m, hook }) => !handler(resources[m.tag], hook))
    if (lost)
      return yield* new Engine.CheckpointIncompatible({
        ...target,
        seq: head.seq,
        phase: "BeforeCommit",
        artifact:
          `The provider ${JSON.stringify(lost.m.tag)} still owes work that the new chart cannot finish. ` +
          `Supply its ${lost.hook} handler with the new chart, or let the old release finish the work first.`,
        evidence: [],
      })
  })
}
const sourceOf = (m: Mount | undefined) => (m?.site.kind === "Provider" ? m.site.source : undefined)
/** What is saved for a provider outlives the chart that declared it. Refuse
 * here what the new chart could not finish or read. A provider that holds
 * nothing can still owe work, some of it from other machines. */
function checkProviders(
  read: SM.Read,
  registry: Registry,
  from: Program,
  to: Program,
  old?: Protocol.LedgerTable,
  next?: Protocol.LedgerTable,
) {
  const { target, head, store } = read
  const { db } = store
  const { sql } = db
  const mounts = (program: Program) =>
    new Map(program.providers.map((i) => [program.mounts[i]!.id, program.mounts[i]!]))
  const [before, after] = [mounts(from), mounts(to)]
  const refuse = (artifact: string) =>
    new Engine.CheckpointIncompatible({
      ...target,
      seq: head.seq,
      phase: "BeforeCommit",
      artifact,
      evidence: [],
    })
  return Effect.gen(function* () {
    const changed = [...before.values()]
      .map((m) => ({ id: Protocol.providerId(target, m, old), m }))
      .filter(({ m, id }) => {
        const destination =
          next?.[id]?.alias?.destination ?? (next?.[id] ? to.mounts[next[id].mount]!.id : m.id)
        // Preflight has no dispositions yet. A possible move must be checked
        // against the actual retained destination when the author has chosen it.
        if (!next && !after.has(m.id) && [...after.values()].some((candidate) => candidate.tag === m.tag))
          return false
        return destination !== m.id || sourceOf(m) !== sourceOf(after.get(destination))
      })
    const ids = db.rows(
      changed.map(({ id }) => ({ id })),
      { id: "text" },
    )
    const owed = changed.length
      ? yield* sql<{ provider_id: string; payload_json: string | null }>`SELECT provider_id,payload_json
          FROM ${db.table("provider_obligations")} WHERE provider_id IN (${ids}) AND kind<>'Retention'
        UNION ALL SELECT provider_id,payload_json FROM ${db.table("publication_obligations")} WHERE provider_id IN (${ids})
        UNION ALL SELECT provider_id,NULL FROM ${db.table("preparations")} WHERE provider_id IN (${ids}) AND disposition='Preparing'`
      : []
    const byProvider = Arr.groupBy(owed, (row) => row.provider_id)
    for (const { id, m } of changed)
      for (const { payload_json } of byProvider[id] ?? [])
        yield* Effect.gen(function* () {
          if (next && !next[id]) return reject("UnknownProviderWithOutstandingWork")
          const { reg, source } = registry.provider(id)
          if (payload_json === null) return
          const task = parse<StoredTask>(payload_json)
          if (task.kind === "Settlement") yield* operation(registry, id, "decode", task.operation)
          else if (task.kind === "Abandon")
            yield* convert(reg, "decode", source.spec.profile, task.operation.profile)
        }).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.fail(
                  Original.withOriginal(
                    refuse(
                      `The provider ${JSON.stringify(m.tag)} still owes work that the new chart cannot finish.`,
                    ),
                    cause,
                  ),
                ),
          ),
        )
    // An earlier chart may have removed a provider and left its row. Every later
    // read would include it. Attribute the first bad row to its own declaration.
    // A move back to the original address already has its own row. It must
    // be decoded with the source registration until this commit removes the alias.
    const added = new Map(
      [...after.values()]
        .filter((m) => !before.has(m.id))
        .map((m) => [Protocol.providerId(target, m), m.tag]),
    )
    let reading: string
    const existing = yield* Book.read(db, registry, [...added.keys()], false, (id, alias) => {
      if (
        alias &&
        before.has(alias.destination) &&
        (!old || old[id]?.alias?.destination === alias.destination)
      )
        return false
      reading = added.get(id)!
      return true
    }).pipe(
      Effect.catchTag("SchemaError", (error) =>
        Effect.fail(
          Original.withOriginal(
            refuse(`The new chart cannot read what is saved for its provider ${JSON.stringify(reading)}.`),
            error,
          ),
        ),
      ),
    )
    for (const p of Object.values(next ?? {})) {
      if (!p.alias || keyOf(p) !== keyOf(target)) continue
      const other = Protocol.providerId(target, { id: p.alias.destination })
      if (existing.images.has(other))
        return yield* refuse("The destination already has a saved provider ledger.")
    }
  })
}

/** Report an error of our own statements like the rest of storage does. */
function ownSql(target: Target, body: NonNullable<SM.PreparedWrite["writeSidecars"]>) {
  return Effect.catchTag(body, "SqlError", (error) =>
    Effect.fail(transactionFailure(target, Cause.fail(error))!),
  )
}

function prepare(
  host: Host,
  registry: Registry,
  read: SM.Read,
  from: Registration,
  to: Registration,
  old: Checkpoint.State,
  jobs: readonly ResumeJob[],
  unstarted: ReadonlySet<string>,
  birth: Births.Origin | undefined,
  plan: SM.Plan,
) {
  const { target, store, epoch, head } = read
  const { db } = store
  const { sql } = db
  const { chartName, instanceId } = target
  return incompatible(
    read,
    Effect.gen(function* () {
      yield* checkProviders(read, registry, from.program, to.program, old.book, plan.book)
      remember(plan.snapshot, plan.aliases)
      const checkpoint = yield* Checkpoint.prepare(store, registry, to, old, plan, undefined, true)
      const provenance = { _tag: "ExternalAdmission" as const, admissionId: plan.meta.messageId }
      // A terminal child has already issued its outcome. Migrating the old
      // checkpoint while its parent waits for retry cannot issue another.
      const liveBirth = head.status === "running" ? birth : undefined
      const outbox = yield* preparePlan(
        store,
        registry,
        target,
        head.start_id,
        to,
        plan,
        undefined,
        liveBirth,
        head.through,
        provenance,
        () => false,
        from,
      )
      // A cancelled Activity can be preparing an output until it is stopped.
      const ended = outbox.closing.flatMap((member) =>
        from.program.mounts[member.mount]!.uses.filter((use) => use.direction === "Output").map(
          (use): Owed => ({ provider: member.bindings![useKey(use)]!.provider, hook: "abandon" }),
        ),
      )
      if (
        ended.length ||
        Object.values(plan.snapshot.facets.providers).some((p) => p.alias || old.book[p.id]?.alias)
      )
        yield* checkHandlers(read, to, ended, plan.book)
      const retained = new Map(plan.retained.map((m) => [workId(m), m]))
      const retire: { id: string }[] = []
      const move: { id: string; payload_json: string }[] = []
      const stopping: string[] = []
      let nextRetained: { at: number; id: string } | undefined
      for (const job of jobs) {
        if (job.kind === "Publish") continue
        const member = retained.get(job.id)
        if (!member) {
          // Perform can already be in the mailbox and still be claiming this
          // row. Serialize with it on the owner even if we read it as pending.
          if (job.kind === "Activity") stopping.push(job.destination)
          retire.push({ id: job.id })
          continue
        }
        const task = yield* taskOf(job, target)
        if (task.kind === "Activity") {
          const mountId = to.program.mounts[member.mount]!.id
          if (task.mountId !== mountId) move.push({ id: job.id, payload_json: json({ ...task, mountId }) })
        } else if (job.next_deliver_at !== null && (!nextRetained || job.next_deliver_at < nextRetained.at))
          nextRetained = { at: job.next_deliver_at, id: job.id }
      }
      // A child starts with the input in its birth. None starts before this step
      // is saved, because the tree is reserved. So this step starts it, and without
      // release versions a repeated upgrade can tell that it is not an old child.
      const inputs: Pick<Births.Birth, "child_chart" | "child_instance" | "input_json">[] = []
      for (const member of plan.retained) {
        const id = Identity.child(member)
        if (!unstarted.has(id)) continue
        const m = to.program.mounts[member.mount]!
        const input = yield* convert(to, "encode", inputSchema(m), member.input)
        inputs.push({ child_chart: m.tag, child_instance: id, input_json: json(input) })
      }
      const gated = outbox.rows.some((row) => row.kind === "Release")
      const duties = outbox.rows.map((row) => {
        if (!gated || !["Release", "Wake", "Activity"].includes(row.kind)) return row
        return { ...row, lane: "migration/" + epoch }
      })
      let nextFresh: number | undefined
      for (const row of duties)
        if (row.next_deliver_at !== null && (nextFresh === undefined || row.next_deliver_at < nextFresh))
          nextFresh = row.next_deliver_at
      const providerIds = Object.keys({ ...old.book, ...plan.book })
      const writeSidecars = Effect.gen(function* () {
        if (providerIds.length) {
          // Other roots sharing a provider need not be fenced. Never overwrite
          // grants that changed while migration code was running. `lockProviders`
          // has locked these rows.
          const versions = yield* sql<{
            provider_id: string
            revision: unknown
          }>`SELECT provider_id,revision
          FROM ${db.table("provider_ledgers")} WHERE provider_id IN (${db.rows(
            providerIds.map((id) => ({ id })),
            { id: "text" },
          )})`
          if (
            versions.length !== old.images.size ||
            versions.some((v) => old.images.get(v.provider_id)?.revision !== db.integer(v.revision))
          )
            return yield* failure(target, "MigrationProviderChanged", head.seq)
        }
        // An Abandon leaves the revision as it was. Whoever saves one holds the
        // provider's lock, so a second look finds what the first one missed.
        yield* checkProviders(read, registry, from.program, to.program, old.book, plan.book).pipe(
          Effect.catchTag("CheckpointIncompatible", () =>
            Effect.fail(failure(target, "MigrationProviderChanged", head.seq)),
          ),
        )
        yield* retireDuties(db, target, retire)
        for (const row of move)
          yield* store.duties.checkPayload({ ...row, chart_name: chartName, instance_id: instanceId })
        for (const row of inputs)
          yield* Births.checkInput(db, { ...row, parent_chart: chartName, parent_instance: instanceId })
        if (move.length)
          yield* sql`UPDATE ${db.table("duties")} AS d SET payload_json=b.payload_json
          FROM (${db.rows(move, { id: "text", payload_json: "text" })}) AS b
          WHERE d.chart_name=${chartName} AND d.instance_id=${instanceId} AND d.id=b.id`
        if (inputs.length)
          yield* sql`UPDATE ${db.table("births")} AS b SET input_json=i.input_json,parent_seq=${plan.meta.seq}
          FROM (${db.rows(inputs, { child_chart: "text", child_instance: "text", input_json: "text" })}) AS i
          WHERE (b.child_chart,b.child_instance)=(i.child_chart,i.child_instance)`
        yield* outbox.write()
        yield* Book.save(db, registry, old.book, plan.book, old.images)
        // Save the wake-ups while the migration still owns the head. A purge
        // can then remove them, and another turn cannot delay their commit.
        yield* host.enqueue(target)
        if (nextFresh !== undefined) yield* host.enqueue(target, { at: nextFresh, batch: plan.meta.seq })
        if (nextRetained) yield* host.enqueue(target, nextRetained)
      }).pipe(
        Effect.catchTag("SchemaError", (e) =>
          Effect.fail(Original.withOriginal(failure(target, "MigrationSidecars", e), e)),
        ),
      )
      const stop = stopping.length ? host.quiesce(target, epoch, head.seq, stopping) : Effect.void
      return {
        ...checkpoint,
        duties,
        // `checkProviders` also looks at the ones that only the new chart has.
        lockProviders: ownSql(target, Book.lock(db, [...providerIds, ...Book.ids(target, to, {})])),
        writeSidecars: ownSql(target, writeSidecars),
        through: outbox.through,
        provenance: json(provenance),
        stop,
        wake: host.notify(target),
      }
    }),
  )
}

export function participant(host: Host): SM.Participant {
  return {
    upgraded: ({ from, to, head }) => {
      const current = host.registry.charts.get(to.name)
      if (current?.program.chart !== to) return undefined
      return Original.TreeUpgrade.savedBy(
        head.lineage_json,
        original(host, from, current, head).manifest,
        current.manifest,
      )
    },
    check: (read) =>
      incompatible(read, checkProviders(read, host.registry, compile(read.from), compile(read.to))),
    decode: (read) =>
      incompatible(
        read,
        Effect.gen(function* () {
          const { store, target, head } = read
          if (store !== host.store) return reject("MigrationStorageMismatch")
          const { from, to } = registrations(host, read)
          const destination = host.registry.historical(yield* providerSources(host, read))
          const registry = destination.with(from)
          const old = yield* Checkpoint.load(
            store,
            registry,
            from,
            target,
            head,
            false,
            {},
            undefined,
            true,
          )
          // Before the plan, which can cancel children that hold a lease.
          yield* checkHandlers(read, to, [], old.book)
          const snapshot = defined(old.frame, "MissingMigrationSource")
          const birth = yield* Births.lookup(store.db, target)
          const { jobs, unstarted, ...obligations } = yield* resume(
            read,
            registry.providers(old.book),
            old,
            snapshot,
          )
          return {
            snapshot,
            source: { manifest: from.manifest, ...obligations },
            options: {
              book: old.book,
              aliases: aliasesOf(snapshot),
              manifest: to.manifest,
              beginOnArm: true,
              cancelChild: (request) => cancel(store, host, { ...request, epoch: read.epoch }),
            },
            prepare: (plan) =>
              prepare(
                host,
                destination.providers(plan.book),
                read,
                from,
                to,
                old,
                jobs,
                unstarted,
                birth,
                plan,
              ),
          } satisfies SM.Decoded
        }),
      ),
  }
}
