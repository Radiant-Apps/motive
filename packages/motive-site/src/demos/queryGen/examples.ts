export const invoiceExample = `import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Option, Schema } from "effect"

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
    summary: \`\${invoiceId} (\${owner}): $\${subtotal} across \${lineCount} lines ($\${headroom} under limit)\`,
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
    return \`\${invoiceId} · \${owner} · blocked (\${blocked.value.reason})\`
  }
  const draft = yield* Query.option(Drafting)
  return Option.match(draft, {
    onSome: ({ subtotal, lineCount }) => \`\${invoiceId} · \${owner} · $\${subtotal} (\${lineCount} lines)\`,
    onNone: () => \`\${invoiceId} · \${owner}\`,
  })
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

export const selectCanApprove = InvoiceChart.at(Drafting).select(canApprove)
export const selectApprovalPreview = InvoiceChart.at(Drafting).select(approvalRecord)
export const selectReviewStatus = InvoiceChart.at(Reviewing).select(reviewStatus)
export const start = Simulator.make(InvoiceChart, {
  input: { invoiceId: "INV-204", limit: 1000, owner: "Maya", subtotal: 400, lineCount: 1 },
})`

export const siblingExample = `import { Query, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const blockedReason = Query.gen(function* () {
  return (yield* Blocked).reason
})

export class Invoice extends State.Compound<Invoice>()("Invoice") {
  static states = States.make(() => [Reviewing])
}
export class Reviewing extends State.Compound<Reviewing>()("Reviewing") {
  static states = States.make(() => [Drafting, Blocked])
}
export class Drafting extends State.Atomic<Drafting>()("Drafting") {}
export class Blocked extends State.Atomic<Blocked>()("Blocked", {
  reason: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Missing PO"))),
}) {}

export const InvoiceChart = Statechart.make(Invoice)
export const valid = InvoiceChart.at(Blocked).select(blockedReason)

// StrictReadMustBeProvablyActive<"Blocked", "perspective">
// export const illegal = InvoiceChart.at(Drafting).select(blockedReason)`
