import { Cause, Context, Effect, Layer, Scope } from "effect"
import { SqlClient } from "effect/sql"
import { Statechart } from "@radiantops/motive"
import {
  Engine,
  PrimaryKeyAssertionTypeId,
  evidence,
  isRegistration,
  type Declaration,
  type Decision,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import { StatechartInspect, StatechartStorage, type Failure, type Target } from "@radiantops/motive-storage"
import { StatechartMigration } from "@radiantops/motive-storage/internal"
import { participant } from "./Migration.js"
export * as ClusterMigration from "./public/Migration.js"
import { outside } from "./Confirm.js"
import * as Reply from "./Reply.js"
import { admitted } from "./Packets.js"
import { makeOps } from "./Ops.js"
import { makeReads } from "./Reads.js"
import {
  checkAwait,
  defined,
  json,
  operation,
  parse,
  position,
  protect,
  record,
  reject,
  valid,
} from "./Runtime.js"
import { Mailbox, Readiness, make, type Options } from "./Transport.js"
import * as TimelySqlMessageStorage from "./public/Timely.js"

export { Readiness as RecoveryReadiness, TimelySqlMessageStorage, type Options, type Mailbox }

function wire(value: unknown): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value
  if (Array.isArray(value)) return value.map(wire)
  if (!record(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    return reject("EncodedDataRequired")
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, wire(v)]))
}
function build(options: Options) {
  return Effect.gen(function* () {
    const host = yield* make(options)
    const { store, registry, clients, sender, watch, request, submit } = host
    const { committed, ...reads } = makeReads(store, clients, watch)
    const declare = (chart: Declaration) =>
      operation(Engine.DeclareError)(
        Effect.gen(function* () {
          if (!Statechart.isStatechart(chart))
            return yield* new Engine.InvalidRegistrable({ chartName: "", reason: "UnrecognizedChart" })
          const caller = outside(store.db)(yield* Effect.context<never>()).pipe(Context.omit(Scope.Scope))
          const conflict = clients.declare(chart, Context.makeUnsafe<object>(caller.mapUnsafe))
          if (conflict) return yield* conflict
        }),
      )
    const register = (reg: unknown) =>
      operation(Engine.RegisterError)(
        Effect.gen(function* () {
          if (!isRegistration(reg)) {
            if (Statechart.isStatechart(reg))
              return yield* new Engine.InvalidRegistrable({
                chartName: reg.name,
                reason: "MissingBindings",
              })
            return yield* new Engine.InvalidRegistrable({
              chartName: "",
              reason: "UnrecognizedRegistration",
            })
          }
          const conflict = clients.register(reg)
          if (conflict) return yield* conflict
          yield* host.register(reg)
        }),
      )
    function send(
      name: string,
      id: string,
      event: unknown,
      opts: Engine.DiscardSendOptions,
    ): Effect.Effect<void, Engine.SendError>
    function send(
      name: string,
      id: string,
      event: unknown,
      opts?: Engine.SendOptions,
    ): Effect.Effect<Engine.SendAck, Engine.SendError>
    function send(
      chartName: string,
      instanceId: string,
      event: unknown,
      opts?: Engine.SendOptions | Engine.DiscardSendOptions,
    ): Effect.Effect<void | Engine.SendAck, Engine.SendError> {
      const who = { chartName, instanceId }
      return operation(Engine.SendError)(
        protect(
          who,
          Effect.gen(function* () {
            const raw = yield* Effect.try({
              // As the machine gets it, which is without undefined fields.
              try: (): unknown => parse(json(wire(event))),
              catch: () => new Engine.MalformedEvent(who),
            })
            const carried = record(event) ? event[Engine.EventPrimaryKeyTypeId] : undefined
            if (carried !== undefined && typeof carried !== "string")
              return yield* new Engine.MalformedEvent(who)
            const address = record(raw) ? String(raw._tag) : ""
            if (opts?.messageId !== undefined && carried !== undefined && opts.messageId !== carried)
              return yield* Original.keyMismatch(who, address)
            const given = opts?.messageId ?? carried
            // Check it here, because the request to the runner saves it.
            yield* Original.admitKey(who, "MessageId", given, address)
            const assertion = record(event) ? event[PrimaryKeyAssertionTypeId] : undefined
            if (assertion !== undefined && assertion !== null && typeof assertion !== "string")
              return yield* new Engine.MalformedEvent(who)
            valid(who)
            sender.require(chartName)
            // Its `PrimaryKey` is the key of an event, also if the caller gave none. Put
            // it in the request, because only then can the caller name it afterwards. A
            // null assertion says that the event has none. `accept` does this for an
            // event that nobody waits for.
            const findKey = !opts?.discard && given === undefined && assertion !== null
            // Refuse a wait that is not allowed before the app's decoder runs.
            if (findKey) yield* checkAwait(store.db, who, "Send", true)
            const key = findKey
              ? ((yield* admitted(sender.open(who), who, raw, given, assertion)).derived ?? undefined)
              : given
            const command = {
              kind: "Send" as const,
              raw,
              ...(key !== undefined && { key }),
              ...(assertion !== undefined && { expectedKey: assertion }),
            }
            if (opts?.discard) {
              yield* submit(who, { ...command, discard: true })
              return
            }
            const { answer, decision } = yield* submit(who, command)
            if (answer.type === "Conflict")
              return yield* new Engine.Conflict({ ...who, address, key: key! })
            if (answer.type === "Expired")
              return yield* new Engine.ReceiptExpired({ ...who, address, key: key! })
            if (answer.type === "Receipt") return answer.receipt
            if (answer.type === "NotStarted" || answer.type === "Refused") return { outcome: answer.type }
            if (answer.type !== "Step") return reject("InvalidSendReply")
            let result: Decision
            // The step ran on this runner, which gave its caller the whole decision.
            if (!answer.plan) result = defined(decision, "MissingDecision")
            else {
              // It ran on another runner. A decision that is here too was undone.
              const { snapshot, book } = yield* committed(who, answer.meta.seq)
              const reg = clients.require(chartName)
              const plan = yield* Effect.forEach(answer.plan, (item) =>
                Reply.decode(clients.providers(book), reg, book, item),
              ).pipe(
                Effect.mapError((e) =>
                  Original.withOriginal(
                    new Engine.CheckpointIncompatible({
                      ...who,
                      seq: answer.meta.seq,
                      artifact: "Plan",
                      phase: "Reply",
                      evidence: evidence(Cause.fail(e)),
                    }),
                    Cause.fail(e),
                  ),
                ),
              )
              result = {
                meta: answer.meta,
                committed: answer.committed,
                outcome: answer.outcome,
                microsteps: answer.microsteps,
                trace: answer.trace,
                family: answer.family,
                snapshot,
                book,
                plan: Object.freeze(plan),
              }
            }
            return {
              outcome: "Handled" as const,
              position: position(who, answer.meta.seq),
              meta: answer.meta,
              result,
            }
          }),
        ),
      )
    }
    const start = (chartName: string, instanceId: string, input?: Engine.StartInput) => {
      const who = { chartName, instanceId }
      return operation(Engine.StartError)(
        protect(
          who,
          Effect.gen(function* () {
            valid(who, true)
            const checked =
              input === undefined
                ? undefined
                : yield* Effect.try({
                    try: () => ({ _tag: input._tag, input: wire(input.input) }),
                    catch: () => new Engine.MalformedInput(who),
                  })
            const { answer } = yield* submit(who, { kind: "Start", ...(checked && { input: checked }) })
            if (answer.type !== "Started" && answer.type !== "AlreadyStarted")
              return reject("InvalidStartReply")
            return { outcome: answer.type, position: position(who, answer.seq) }
          }),
        ),
      )
    }
    const interrupt = (chartName: string, instanceId: string) => {
      const who: Target = { chartName, instanceId }
      return operation(Engine.InterruptError)(
        protect(
          who,
          Effect.gen(function* () {
            valid(who, true)
            const { answer, decision } = yield* submit(who, { kind: "Interrupt" })
            if (answer.type !== "Interrupted") return reject("InvalidInterruptReply")
            if (decision) return decision.snapshot
            // It has ended, so the release that saved it is the one to read it.
            return (yield* committed(who, answer.seq, host.sources)).snapshot
          }),
        ),
      )
    }
    const wake = (target: Target, deliver: Effect.Effect<boolean, Failure> = Effect.succeed(true)) =>
      operation(Engine.ResolveError)(
        protect(
          target,
          Effect.suspend(() => {
            valid(target)
            registry.require(target.chartName)
            return Effect.flatMap(deliver, (ready) => (ready ? host.enqueue(target) : Effect.void))
          }),
        ),
      )
    const driver: Engine.Driver = { ...reads, declare, register, start, send, interrupt }
    return Context.make(Engine.StatechartEngine, driver).pipe(
      Context.add(Engine.StatechartOps, makeOps(store, request, wake)),
      Context.add(StatechartMigration.MigrationParticipant, participant(host)),
      Context.add(Readiness, { awaitReady: host.recover }),
      Context.add(Mailbox, {
        request,
        quiesce: host.quiesce,
        wake,
      }),
    )
  })
}

export const layerWith = (options: Options = {}) => Layer.effectContext(build(options))
export const layerSingle = (options: Options = {}) =>
  layerWith(options).pipe(Layer.provideMerge(TimelySqlMessageStorage.layerWith(options)))
export const layerMemory = (options: Options = {}) => {
  // Naming only SqlClient keeps the SQLite driver, a dependency of storage, out of the declarations.
  const storage: Layer.Layer<StatechartStorage | StatechartInspect | SqlClient.SqlClient, Failure> =
    StatechartStorage.layerMemory()
  return layerSingle(options).pipe(Layer.provideMerge(storage))
}
export const ClusterStatechartEngine = { layer: layerWith(), layerWith, layerSingle, layerMemory }
