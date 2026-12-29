import { Activity, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { ViewRpc } from "@radiantops/motive-rpc"
import { Effect, Option, PrimaryKey, Schema } from "effect"
import { Rpc, type RpcClient, type RpcClientError, RpcGroup } from "effect/rpc"
import * as Send from "../../motive/fixtures/Send.js"

export const SubmittedEdit = Schema.Struct({
  edit: Send.Edit,
  text: Schema.String,
  contentDigest: Send.Submit.fields.contentDigest,
}).check(
  Schema.makeFilter(
    ({ edit, text, contentDigest }) =>
      edit.submission === "t/" + edit.editId && Identity.digest(text) === contentDigest,
  ),
)
export type SubmittedEdit = typeof SubmittedEdit.Type

export function submitted(editId: string, text: string): SubmittedEdit {
  return SubmittedEdit.make({ ...Send.staged({ editId, submission: "t/" + editId }, text), text })
}
function sameEdit(a: SubmittedEdit, b: SubmittedEdit) {
  return (
    a.edit.editId === b.edit.editId &&
    a.edit.submission === b.edit.submission &&
    a.contentDigest === b.contentDigest
  )
}

export const EditDraft = Schema.TaggedStruct("EditDraft", { draft: SubmittedEdit })
export class SendDraft
  extends Schema.TaggedClass<SendDraft, { readonly brand: unique symbol }>()("SendDraft", SubmittedEdit)
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.edit.editId
  }
}
// Keep this send entirely in the SharedWorker. A duplicate decision would
// append a second item even if a remote server deduplicated its delivery.
export class LocalDraft extends State.Atomic<LocalDraft>()("LocalDraft", {
  draft: Schema.Option(SubmittedEdit),
  sent: Schema.Array(SubmittedEdit),
}) {
  static rules = Rules.of<typeof LocalDraft>()(this, ({ on }) => [
    on(EditDraft).update(LocalDraft, ({ event }) => ({ draft: Option.some(event.draft) })),
    on(SendDraft).update(LocalDraft, ({ state, event: { edit, text, contentDigest } }) => ({
      draft: Option.none(),
      sent: [...state.sent, { edit, text, contentDigest }],
    })),
  ])
}
export const LocalChart = Statechart.make(LocalDraft, {
  input: SubmittedEdit,
  init: ({ input }) => [new LocalDraft({ draft: Option.some(input), sent: [] })],
  accepts: [EditDraft, SendDraft],
})

export const RetryDelivery = Schema.TaggedStruct("RetryDelivery", {})
const RetiredReceipt = Schema.Struct({ editId: Schema.String, positionSeq: Schema.Int })
const command = { address: Schema.String, key: Schema.String }
const DeliveryFailure = Schema.Union([
  Schema.TaggedStruct("ReplyLost", { cause: Schema.String }),
  Schema.TaggedStruct("BlockedOnServer", { cause: Schema.String }),
  Schema.TaggedStruct("Conflict", command),
  Schema.TaggedStruct("ReceiptExpired", command),
])
export const Deliver = Activity.make("Deliver", {
  input: SubmittedEdit,
  success: Schema.Struct({ positionSeq: Schema.Int }),
  error: DeliveryFailure,
})

const rules = Rules.of<typeof Composer>()
export class Composer extends State.Compound<Composer>()("Composer", {
  draft: Schema.Option(SubmittedEdit).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
  queue: Schema.Array(SubmittedEdit).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  retired: Schema.Array(RetiredReceipt).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Idle, Delivering, RetryBlocked])
  static rules = rules(this, ({ on }) => [
    on(EditDraft).update(Composer, ({ event }) => ({ draft: Option.some(event.draft) })),
    on(SendDraft)
      .when(({ state, event }) => Option.exists(state.draft, (draft) => sameEdit(draft, event)))
      .update(Composer, ({ target, event: { edit, text, contentDigest } }) => ({
        queue: [...target.queue, { edit, text, contentDigest }],
      })),
  ])
}
export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ always }) => [
    always(
      Delivering,
      Query.gen(function* () {
        const [pending] = (yield* Composer).queue
        if (!pending) throw new Error("Delivery needs a queued edit")
        return { pending }
      }),
    ).when(
      Query.gen(function* () {
        return (yield* Composer).queue.length > 0
      }),
    ),
  ])
}
export class Delivering extends State.Atomic<Delivering>()("Delivering", { pending: SubmittedEdit }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Deliver, ({ state }) => state.pending),
    on(Deliver.Done, Idle).update(Composer, ({ state: { pending }, event, target }) => ({
      queue: target.queue.filter((item) => item.edit.editId !== pending.edit.editId),
      retired: [...target.retired, { editId: pending.edit.editId, positionSeq: event.value.positionSeq }],
      draft: Option.filter(target.draft, (draft) => !sameEdit(draft, pending)),
    })),
    on(Deliver.Error, RetryBlocked, ({ state, event }) => ({
      pending: state.pending,
      reason: event.error,
    })),
  ])
}
export class RetryBlocked extends State.Atomic<RetryBlocked>()("RetryBlocked", {
  pending: SubmittedEdit,
  reason: DeliveryFailure,
}) {
  static rules = rules(this, ({ on }) => [
    on(RetryDelivery, Delivering, ({ state }) => ({ pending: state.pending })),
  ])
}
export const BrowserSendChart = Statechart.make(Composer, {
  accepts: [EditDraft, SendDraft, RetryDelivery],
})
export const retryOffer = BrowserSendChart.at(RetryBlocked).select(
  Query.gen(function* () {
    const { pending, reason } = yield* RetryBlocked
    const { queue, draft, retired } = yield* Composer
    return { pending, reason, queue, draft, retired }
  }),
)

// Private text travels to the stager. Only a key and a digest cross the chart boundary.
export const StagingRpc = RpcGroup.make(Rpc.make("Stage", { payload: SubmittedEdit, success: Schema.Void }))
const head = Send.SendChart.select(
  Query.gen(function* () {
    return (yield* Send.Send).head
  }),
)
const pending = Send.SendChart.at(Send.Sending).select(
  Query.gen(function* () {
    return (yield* Send.Sending).pending
  }),
)
export const SendViewRpc = ViewRpc.make(
  View.make(Send.SendChart)
    .withView("head", head, { schema: Schema.Int, error: Schema.Never })
    .withView("pending", pending, { schema: Send.Edit, error: Schema.Never })
    .withView("failure", Send.failure, {
      schema: Schema.Struct({
        queue: Schema.Array(Send.Edit),
        pending: Send.Edit,
        reason: Send.Blocked.fields.reason,
      }),
      error: Schema.Never,
    })
    .withSend(Send.Submit)
    .withSend(Send.RetryNow),
)
export const SendRpcGroup = SendViewRpc.group.merge(StagingRpc)
export type SendRpcClient = RpcClient.FromGroup<typeof SendRpcGroup, RpcClientError.RpcClientError>

export function browserRegistration(rpc: SendRpcClient) {
  const thread = SendViewRpc.client(rpc, "thread")
  return BrowserSendChart.toLayer({
    activities: {
      Deliver: ({ input }) =>
        Effect.gen(function* () {
          yield* rpc.Stage(input)
          const { position } = yield* thread.send.Submit({
            edit: input.edit,
            contentDigest: input.contentDigest,
          })
          return { positionSeq: position.seq }
        }).pipe(
          Effect.mapError((error): typeof DeliveryFailure.Type => {
            switch (error._tag) {
              case "RpcClientError":
                return { _tag: "ReplyLost", cause: error.reason._tag }
              case "Conflict":
              case "ReceiptExpired":
                return { _tag: error._tag, address: error.address, key: error.key }
              default:
                return { _tag: "BlockedOnServer", cause: error._tag }
            }
          }),
        ),
    },
  })
}
