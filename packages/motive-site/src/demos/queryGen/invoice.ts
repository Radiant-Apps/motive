import { Query, Rules, Selection, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"

export const InvoiceInput = Schema.Struct({
  invoiceId: Schema.String,
  limit: Schema.Int,
  owner: Schema.String,
  subtotal: Schema.Int,
  lineCount: Schema.Int,
})
export const AddLine = Schema.TaggedStruct("AddLine", { amount: Schema.Int })
export const Hold = Schema.TaggedStruct("Hold", { reason: Schema.String })
export const Resume = Schema.TaggedStruct("Resume", {
  subtotal: Schema.Int,
  lineCount: Schema.Int,
})
export const Approve = Schema.TaggedStruct("Approve", {})

const rules = Rules.of<typeof Invoice>()

// Subquery: Strict = Invoice | Drafting, Optional = never, Event = never
export const remainingBudget = Query.gen(function* () {
  const { limit } = yield* Invoice
  const { subtotal } = yield* Drafting
  return limit - subtotal
})

// Reused as both a transition guard (.when) and a live selection
export const canApprove = Query.gen(function* () {
  const { lineCount } = yield* Drafting
  const remaining = yield* remainingBudget
  return lineCount > 0 && remaining >= 0
})

// Reused as both the Approved transition producer and a live preview selection
export const approvalRecord = Query.gen(function* () {
  const { invoiceId } = yield* Invoice
  const { owner } = yield* Reviewing
  const { subtotal, lineCount } = yield* Drafting
  const headroom = yield* remainingBudget
  return {
    invoiceId,
    owner,
    subtotal,
    summary: `${invoiceId} (${owner}): $${subtotal} across ${lineCount} lines ($${headroom} under limit)`,
  }
})

// Event + strict read: Strict = Drafting, Event = AddLine (valid in AddLine rules only)
export const nextDraftTotals = Query.gen(function* () {
  const { amount } = yield* Query.event(AddLine)
  const { subtotal, lineCount } = yield* Drafting
  return {
    subtotal: subtotal + amount,
    lineCount: lineCount + 1,
  }
})

// Branching with Query.option: Strict = Invoice | Reviewing, Optional = Blocked | Drafting
export const reviewStatus = Query.gen(function* () {
  const { invoiceId } = yield* Invoice
  const { owner } = yield* Reviewing
  const blocked = yield* Query.option(Blocked)
  if (Option.isSome(blocked)) {
    return `${invoiceId} · ${owner} · blocked (${blocked.value.reason})`
  }
  const draft = yield* Query.option(Drafting)
  return Option.match(draft, {
    onSome: ({ subtotal, lineCount }) => `${invoiceId} · ${owner} · $${subtotal} (${lineCount} lines)`,
    onNone: () => `${invoiceId} · ${owner}`,
  })
})

export const blockedReason = Query.gen(function* () {
  return (yield* Blocked).reason
})

export class Invoice extends State.Compound<Invoice>()("Invoice", {
  invoiceId: Schema.String,
  limit: Schema.Int,
}) {
  static states = States.make(() => [Reviewing, Approved])
}
export class Reviewing extends State.Compound<Reviewing>()("Reviewing", {
  owner: Schema.String,
}) {
  static states = States.make(() => [Drafting, Blocked])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting", {
  subtotal: Schema.Int,
  lineCount: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    on(AddLine).update(Drafting, nextDraftTotals),
    on(Hold, Blocked, ({ event }) => ({ reason: event.reason })),
    on(Approve, Approved, approvalRecord).when(canApprove),
  ])
}
export class Blocked extends State.Atomic<Blocked>()("Blocked", {
  reason: Schema.String,
}) {
  static rules = rules(this, ({ on }) => [
    on(Resume, Drafting, ({ event }) => ({ subtotal: event.subtotal, lineCount: event.lineCount })),
  ])
}
export class Approved extends State.Done<Approved>()(
  "Approved",
  Schema.Struct({
    invoiceId: Schema.String,
    owner: Schema.String,
    subtotal: Schema.Int,
    summary: Schema.String,
  }),
) {}

export const InvoiceChart = Statechart.make(Invoice, {
  accepts: [AddLine, Hold, Resume, Approve],
  input: InvoiceInput,
  init: ({ input }) => [
    new Invoice({ invoiceId: input.invoiceId, limit: input.limit }),
    new Reviewing({ owner: input.owner }),
    new Drafting({ subtotal: input.subtotal, lineCount: input.lineCount }),
  ],
})

export const selectRemainingBudget = InvoiceChart.at(Drafting).select(remainingBudget)
export const selectCanApprove = InvoiceChart.at(Drafting).select(canApprove)
export const selectApprovalRecord = InvoiceChart.at(Drafting).select(approvalRecord)
export const selectReviewStatusAtReviewing = InvoiceChart.at(Reviewing).select(reviewStatus)
export const selectReviewStatusAtDrafting = InvoiceChart.at(Drafting).select(reviewStatus)
export const selectReviewStatusAtBlocked = InvoiceChart.at(Blocked).select(reviewStatus)
export const selectBlockedReason = InvoiceChart.at(Blocked).select(blockedReason)

export const initialInput = {
  invoiceId: "INV-204",
  limit: 1000,
  owner: "Maya",
  subtotal: 400,
  lineCount: 1,
}
export const startInvoice = () => Effect.runSync(Simulator.make(InvoiceChart, { input: initialInput }))
export type Run = ReturnType<typeof startInvoice>
const events = {
  AddLine: AddLine.make({ amount: 350 }),
  Hold: Hold.make({ reason: "Missing PO" }),
  Resume: Resume.make({ subtotal: 450, lineCount: 2 }),
  Approve: Approve.make({}),
}
export function dispatchInvoice(run: Run, command: keyof typeof events) {
  const next = Result.getOrThrow(run.send(events[command]))
  const outcome = next.trace.at(-1)!.outcome
  return {
    run: next,
    lastOutcome: outcome === "Step" ? "Handled" : outcome === "Unhandled" ? "Refused" : outcome,
  } as const
}

export const anchors = ["Drafting", "Blocked", "Reviewing"] as const
export type Anchor = (typeof anchors)[number]
export const proofs = {
  Drafting: ["Invoice", "Reviewing", "Drafting"],
  Blocked: ["Invoice", "Reviewing", "Blocked"],
  Reviewing: ["Invoice", "Reviewing"],
}
export const queryIds = [
  "canApprove",
  "approvalRecord",
  "remainingBudget",
  "reviewStatus",
  "blockedReason",
  "nextDraftTotals",
] as const
export type QueryId = (typeof queryIds)[number]
interface QuerySpec {
  role: string
  strict: readonly string[]
  optional?: readonly string[]
  event?: string
  use?: string
  selections: Partial<Record<Anchor, Selection.Of<typeof InvoiceChart, unknown>>>
}
export const querySpecs: Record<QueryId, QuerySpec> = {
  canApprove: {
    role: "guard + selection",
    strict: ["Invoice", "Drafting"],
    use: "on(Approve, Approved, approvalRecord).when(canApprove)",
    selections: { Drafting: selectCanApprove },
  },
  approvalRecord: {
    role: "producer + selection",
    strict: ["Invoice", "Reviewing", "Drafting"],
    use: "on(Approve, Approved, approvalRecord)",
    selections: { Drafting: selectApprovalRecord },
  },
  remainingBudget: {
    role: "subquery",
    strict: ["Invoice", "Drafting"],
    use: "yield* remainingBudget",
    selections: { Drafting: selectRemainingBudget },
  },
  reviewStatus: {
    role: "Query.option branch",
    strict: ["Invoice", "Reviewing"],
    optional: ["Blocked", "Drafting"],
    selections: {
      Drafting: selectReviewStatusAtDrafting,
      Blocked: selectReviewStatusAtBlocked,
      Reviewing: selectReviewStatusAtReviewing,
    },
  },
  blockedReason: {
    role: "sibling read",
    strict: ["Blocked"],
    selections: { Blocked: selectBlockedReason },
  },
  nextDraftTotals: {
    role: "update + event",
    strict: ["Drafting"],
    event: "AddLine",
    use: "on(AddLine).update(Drafting, nextDraftTotals)",
    selections: {},
  },
}

// A missing selection represents a TypeScript error, never a runtime None.
export function evaluateQueryAtAnchor(snapshot: Run["snapshot"], id: QueryId, anchor: Anchor) {
  const spec = querySpecs[id]
  const selection = spec.selections[anchor]
  if (!selection) {
    const missing = spec.strict.find((state) => !proofs[anchor].includes(state))
    return {
      diagnostic: spec.event
        ? "QueryEventMustMatchTrigger"
        : `StrictReadMustBeProvablyActive<"${missing}", "perspective">`,
      missing,
    }
  }
  const value = Selection.option(selection, snapshot)
  const branch = Option.isNone(value)
    ? "Anchor inactive"
    : id === "reviewStatus"
      ? Option.isSome(snapshot.at(Blocked))
        ? "Blocked branch ran"
        : "Drafting branch ran"
      : undefined
  return { value, branch }
}
