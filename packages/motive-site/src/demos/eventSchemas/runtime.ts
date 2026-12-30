import { Namespace, Simulator, Statechart, StatechartEngine, type SnapshotOf } from "@radiantops/motive"
import { Effect, Exit, Layer, Option, Result, Schema, Scope } from "effect"
import { Approve, Finance, Legal } from "./approvals.js"
import { FinanceCleared, GateChart, LegalCleared } from "./gate.js"
import { AuthorizePayout, Invoice, InvoiceChart, InReview, Scheduled, SubmitForReview } from "./invoice.js"

const payout = {
  _tag: "AuthorizePayout",
  requestId: "req-42",
  amountCents: 125000,
  memo: "  Q4 cloud hosting  ",
  releaseAt: "2026-05-01T14:00:00Z",
}
export const presets = [
  { id: "payout", label: "Authorize payout", raw: payout },
  {
    id: "submit",
    label: "Submit for review",
    raw: { _tag: "SubmitForReview", submittedBy: "  maya@acme.co  " },
  },
  { id: "missing", label: "Missing _tag", raw: { submittedBy: "maya@acme.co" } },
  { id: "unknown", label: "Unknown tag", raw: { _tag: "ForcePay" } },
  {
    id: "bad",
    label: "Bad payout",
    raw: { ...payout, amountCents: -50, memo: "   ", releaseAt: "next-tuesday" },
  },
  { id: "private", label: "Spoof RecordAudit", raw: { _tag: "RecordAudit", reason: "manual-override" } },
] as const

export function parse(text: string) {
  return Result.try((): unknown => JSON.parse(text))
}

function memory<A, E>(start: Effect.Effect<A, E, StatechartEngine.StatechartEngine | Scope.Scope>) {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(StatechartEngine.layerMemory, scope))
  const close = () => Effect.runSync(Scope.close(scope, Exit.void))
  try {
    return {
      ...Effect.runSync(start.pipe(Effect.provide(context), Effect.provideService(Scope.Scope, scope))),
      close,
    }
  } catch (error) {
    close()
    throw error
  }
}

function invoiceState(snapshot: SnapshotOf<typeof InvoiceChart>) {
  return {
    state: snapshot.configuration.at(-1)!,
    seq: snapshot.seq,
    auditCount: Option.getOrThrow(snapshot.at(Invoice)).auditCount,
    review: Option.getOrUndefined(snapshot.at(InReview)),
    scheduled: Option.getOrUndefined(snapshot.at(Scheduled)),
    accepts: snapshot.program.manifest.accepts,
  }
}
const decode = Schema.decodeUnknownEffect(Schema.Union([SubmitForReview, AuthorizePayout]))

export function openInvoice() {
  const { engine, client, close } = memory(
    Effect.gen(function* () {
      yield* InvoiceChart.register()
      const client = (yield* InvoiceChart.client)(Statechart.id("invoice-42"))
      yield* client.start()
      return { engine: yield* StatechartEngine.StatechartEngine, client }
    }),
  )
  const read = () => invoiceState(Effect.runSync(client.snapshot))
  function send(text: string, options?: StatechartEngine.SendOptions) {
    const before = read()
    const parsed = parse(text)
    // Invalid JSON stays visible as text. The engine rejects that string at the envelope gate.
    const raw = Result.isSuccess(parsed) ? parsed.success : text
    const result = Effect.runSync(Effect.result(engine.send(InvoiceChart.name, client.id, raw, options)))
    const error = Result.isFailure(result) ? result.failure : undefined
    const ack = Result.isSuccess(result) ? result.success : undefined
    const stop =
      error?._tag === "MalformedEvent"
        ? error.address === undefined
          ? 1
          : 3
        : error?._tag === "EventTagMustBelongToChartAlphabet"
          ? 2
          : 4
    const replay = ack && "key" in ack
    const outcome = error?._tag ?? ack!.outcome
    const stages = [1, 2, 3, 4].map((n) =>
      n > stop ? "Skipped" : n < stop ? "Pass" : error ? "Fail" : replay ? "Receipt" : outcome,
    )
    // Only inspect values that made it through the engine's own decoder.
    const decoded =
      ack || error?._tag === "Conflict" || error?._tag === "KeyTooLong"
        ? Effect.runSync(decode(raw))
        : undefined
    return { before, after: read(), outcome, stages, decoded, raw, error, replay }
  }
  return { read, send, close }
}

export type Admission = ReturnType<ReturnType<typeof openInvoice>["send"]>

export const routes = [
  { id: "finance", label: "Approve Finance", tag: "Finance/Approve", reviewer: "  ada  " },
  { id: "legal", label: "Approve Compliance/Legal", tag: "Compliance/Legal/Approve", reviewer: "  sam  " },
  { id: "bare", label: "Send bare Approve", tag: "Approve", reviewer: "ada" },
] as const
type Route = (typeof routes)[number]
export type Mode = "wire" | "simulator"

function regions(snapshot: SnapshotOf<typeof GateChart>) {
  return {
    finance: Option.getOrUndefined(snapshot.at(FinanceCleared)),
    legal: Option.getOrUndefined(snapshot.at(LegalCleared)),
    accepts: snapshot.program.manifest.accepts,
    seq: snapshot.seq,
  }
}

export function openGate() {
  const { engine, client, close } = memory(
    Effect.gen(function* () {
      yield* GateChart.register()
      const client = (yield* GateChart.client)(Statechart.id("invoice-42"))
      yield* client.start()
      return { engine: yield* StatechartEngine.StatechartEngine, client }
    }),
  )
  let sim = Effect.runSync(Simulator.make(GateChart))
  const read = (mode: Mode) => regions(mode === "wire" ? Effect.runSync(client.snapshot) : sim.snapshot)
  function send(mode: Mode, route: Route) {
    const raw = { _tag: route.tag, reviewer: route.reviewer }
    let outcome: string
    let prepared: string | undefined
    if (mode === "wire") {
      const reply = Effect.runSync(Effect.result(engine.send(GateChart.name, client.id, raw)))
      outcome = Result.isFailure(reply) ? reply.failure._tag : reply.success.outcome
    } else {
      const value = Approve.make({ reviewer: route.reviewer.trim() })
      const command =
        route.id === "bare"
          ? value
          : route.id === "finance"
            ? Namespace.prepare(Finance.Approve, value)
            : Namespace.prepare(Legal.Approve, value)
      if (Namespace.isPrepared(command)) prepared = command.address.prefix + command.value._tag
      const reply = sim.send(command)
      if (Result.isFailure(reply)) outcome = reply.failure._tag
      else {
        sim = reply.success
        outcome = sim.trace.at(-1)!.outcome
      }
    }
    const state = read(mode)
    const inside =
      outcome === "Handled" || outcome === "Step"
        ? route.id === "finance"
          ? state.finance
          : state.legal
        : undefined
    return { mode, raw, prepared, outcome, inside, state }
  }
  return { read, send, close }
}
export type Routing = ReturnType<ReturnType<typeof openGate>["send"]>
