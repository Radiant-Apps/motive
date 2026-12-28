import { expectTypeOf } from "expect-type"
import { StatechartEngine, Activity, Resource, Statechart } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
import {
  Progress,
  Appending,
  Submission,
  Transcript,
  Write,
  WriteInput,
  EditTree,
  WriteResult,
  WriteFailure,
  failure,
  Edit,
  DecodeRevision,
  EncodeRevision,
  Revision,
  bindings,
  SendChart,
} from "@radiantops/motive-proof-cases/Send"

Write.of(({ send, emit }) =>
  Effect.gen(function* () {
    const fields = { editId: "one" }
    const tick = send(Progress, fields)
    const notice = emit(Appending.make(fields))
    type Bad = StatechartEngine.MalformedEvent
    expectTypeOf<Effect.Error<typeof tick>>().toEqualTypeOf<Bad>()
    expectTypeOf<Effect.Error<typeof notice>>().toEqualTypeOf<Bad>()
    const discard = send(Progress.make(fields), { discard: true })
    expectTypeOf<Effect.Error<typeof discard>>().toEqualTypeOf<Bad>()
    const caught = tick.pipe(Effect.catchTag("MalformedEvent", (error) => Effect.succeed(error.address)))
    expectTypeOf<Effect.Error<typeof caught>>().toBeNever()
    yield* notice
    return yield* Effect.never
  }),
)
expectTypeOf<Layer.Services<typeof bindings>>().toEqualTypeOf<
  | DecodeRevision
  | EncodeRevision
  | StatechartEngine.StatechartEngine
  | Resource.Service<"Submission", Resource.Inputs | "settle">
  | Resource.Service<"Transcript", Resource.Outputs>
>()
expectTypeOf<Statechart.EventOf<typeof SendChart>["_tag"]>().toEqualTypeOf<"RetryNow" | "Submit">()
expectTypeOf<Statechart.EmitOf<typeof SendChart>["_tag"]>().toEqualTypeOf<"Appending">()
expectTypeOf<Activity.Failure<typeof Write.spec>>().toEqualTypeOf<typeof WriteFailure.Type>()
expectTypeOf<Statechart.Selected<typeof failure>["pending"]>().toEqualTypeOf<typeof Edit.Type>()
expectTypeOf<Statechart.Selected<typeof failure>["reason"]["_tag"]>().toEqualTypeOf<
  "AppendFailed" | "TimedOut"
>()
type Refused = Extract<Activity.Failure<typeof Write.spec>, { readonly _tag: "ResourceUnavailable" }>
expectTypeOf<Refused["path"]>().toEqualTypeOf<readonly (string | number)[]>()
expectTypeOf<Refused["reason"]>().toEqualTypeOf<
  "Busy" | "ExceedsCapacity" | "Expired" | "Unauthorized" | "Closed"
>()
expectTypeOf<Refused["resource"]>().toEqualTypeOf<"Submission">()
type Claim = Resource.ClaimOf<typeof Submission.source>
type Stored = { readonly key: string; readonly permits: number; readonly contention: "FailFast" }
type Text = { readonly text: string }
type Append = { readonly append: string; readonly base: number }
type Input = typeof WriteInput
type Producer = Resource.ProducerSchemaOf<Input>
type Durable = Resource.DurableSchemaOf<Input>
type Handler = Resource.HandlerSchemaOf<Input>
type Output = Resource.DurableSchemaOf<typeof WriteResult>
expectTypeOf<Producer["Type"]>().not.toBeAny()
expectTypeOf<Durable["Type"]>().not.toBeNever()
expectTypeOf<Handler["Type"]>().not.toBeAny()
expectTypeOf<Handler["Type"]>().not.toBeNever()
expectTypeOf<Producer["Type"]["text"]>().toEqualTypeOf<Claim>()
expectTypeOf<Durable["Type"]["text"]>().toEqualTypeOf<Stored>()
expectTypeOf<Handler["Type"]["text"]>().toEqualTypeOf<Text>()
expectTypeOf<Producer["Encoded"]["base"]>().toEqualTypeOf<string>()
expectTypeOf<Durable["Encoded"]["base"]>().toEqualTypeOf<string>()
expectTypeOf<Handler["Encoded"]["base"]>().toEqualTypeOf<string>()
expectTypeOf<Schema.Codec.DecodingServices<Producer>>().toEqualTypeOf<DecodeRevision>()
expectTypeOf<Schema.Codec.EncodingServices<Producer>>().toEqualTypeOf<EncodeRevision>()
expectTypeOf<Schema.Codec.DecodingServices<Durable>>().toEqualTypeOf<DecodeRevision>()
expectTypeOf<Schema.Codec.EncodingServices<Durable>>().toEqualTypeOf<EncodeRevision>()
expectTypeOf<Schema.Codec.DecodingServices<Handler>>().toEqualTypeOf<DecodeRevision>()
expectTypeOf<Schema.Codec.EncodingServices<Handler>>().toEqualTypeOf<EncodeRevision>()
expectTypeOf<Schema.Codec.DecodingServices<Output>>().toEqualTypeOf<DecodeRevision>()
expectTypeOf<Schema.Codec.EncodingServices<Output>>().toEqualTypeOf<EncodeRevision>()
expectTypeOf<Schema.Codec.Encoded<Output>>().toEqualTypeOf<{ readonly head: string }>()
expectTypeOf<Schema.Schema.Type<Output>>().toEqualTypeOf<{ readonly head: number }>()
expectTypeOf<Schema.Codec.DecodingServices<typeof Revision>>().not.toExtend<EncodeRevision>()
expectTypeOf<Activity.ActivityProducerInputOf<typeof Write>["text"]>().toEqualTypeOf<Claim>()
expectTypeOf<Activity.ActivityDurableInputOf<typeof Write>["text"]>().toEqualTypeOf<Stored>()
expectTypeOf<Activity.ActivityInputOf<typeof Write>["text"]>().toEqualTypeOf<Text>()
expectTypeOf<Activity.ActivitySuccessOf<typeof Write>["head"]>().toEqualTypeOf<Append>()
expectTypeOf<Activity.ActivityCompletionSuccessOf<typeof Write>["head"]>().toEqualTypeOf<number>()
expectTypeOf<Activity.Failure<typeof Write.spec>["_tag"]>().toEqualTypeOf<
  "Conflict" | "Unreadable" | "ResourceUnavailable" | "ResourcePublicationRefused"
>()

const TwoInputs = Schema.Struct({ first: Submission.Input, second: Submission.Input })
const double = Activity.make("Double", { input: TwoInputs, success: Schema.Void })
expectTypeOf<Activity.ActivityInputOf<typeof double>>().toEqualTypeOf<{
  readonly first: Text
  readonly second: Text
}>()
const Nested = Schema.Struct({
  fields: Schema.Record(Schema.String, Submission.Input),
  rest: Schema.TupleWithRest(Schema.Tuple([Submission.Input]), [Submission.Input]),
  rows: Schema.Array(Submission.Input).pipe(Schema.mutable),
  optional: Schema.optionalKey(Submission.Input),
  branch: Schema.Union([
    Schema.TaggedStruct("Use", { claim: Submission.Input }),
    Schema.TaggedStruct("Skip", {}),
  ]),
  later: Schema.suspend(() => Submission.Input),
})
type Deep = Resource.ProducerSchemaOf<typeof Nested>["Type"]
expectTypeOf<Deep["fields"]>().toEqualTypeOf<Readonly<Record<string, Claim>>>()
expectTypeOf<Deep["rest"]>().toEqualTypeOf<readonly [Claim, ...Claim[]]>()
expectTypeOf<Deep["rows"]>().toEqualTypeOf<Claim[]>()
expectTypeOf<Deep["optional"]>().toEqualTypeOf<Claim | undefined>()
expectTypeOf<Extract<Deep["branch"], { _tag: "Use" }>["claim"]>().toEqualTypeOf<Claim>()
expectTypeOf<Deep["later"]>().toEqualTypeOf<Claim>()
class ReadRequest extends Schema.Class<ReadRequest, { readonly brand: unique symbol }>("ReadRequest")({
  body: Submission.Input,
}) {
  summary() {
    return this.body.text.length
  }
}
class Appended extends Schema.Class<Appended, { readonly brand: unique symbol }>("Appended")({
  result: Transcript.Output,
}) {}
expectTypeOf<Resource.HandlerSchemaOf<typeof ReadRequest>["Type"]>().toEqualTypeOf<ReadRequest>()
expectTypeOf<Resource.ProducerSchemaOf<typeof ReadRequest>["Type"]["body"]>().toEqualTypeOf<Claim>()
expectTypeOf<Resource.HandlerSchemaOf<typeof Appended>["Type"]["result"]>().toEqualTypeOf<Append>()
expectTypeOf<Resource.DurableSchemaOf<typeof Appended>["Type"]>().toEqualTypeOf<Appended>()

type TreeProducer = Resource.ProducerSchemaOf<typeof EditTree>
type TreeHandler = Resource.HandlerSchemaOf<typeof EditTree>
type TreeDurable = Resource.DurableSchemaOf<typeof EditTree>
type Descendant<T extends { readonly children: readonly unknown[] }> = T["children"][number]
expectTypeOf<Descendant<Descendant<TreeProducer["Type"]>>["text"]>().toEqualTypeOf<Claim>()
expectTypeOf<Descendant<TreeHandler["Type"]>["text"]>().toEqualTypeOf<Text>()
expectTypeOf<Descendant<TreeDurable["Type"]>["text"]>().toEqualTypeOf<Stored>()
expectTypeOf<Descendant<TreeDurable["Encoded"]>["revision"]>().toEqualTypeOf<string>()
expectTypeOf<Descendant<TreeProducer["~type.make.in"]>["text"]>().toEqualTypeOf<Claim>()
expectTypeOf<TreeProducer["DecodingServices"]>().toEqualTypeOf<DecodeRevision>()
expectTypeOf<TreeProducer["EncodingServices"]>().toEqualTypeOf<EncodeRevision>()
expectTypeOf<TreeHandler["DecodingServices"]>().toEqualTypeOf<DecodeRevision>()
expectTypeOf<TreeDurable["EncodingServices"]>().toEqualTypeOf<EncodeRevision>()
expectTypeOf<"fields" extends keyof (Producer | Handler | Durable) ? true : false>().toEqualTypeOf<false>()
const child = { text: Submission.acquire("t/1"), revision: 1, children: [] }
export const node = Resource.ProducerSchemaOf(EditTree).make({ ...child, children: [child] })
expectTypeOf(node.children[0]!.count).toEqualTypeOf<number>()

import { worker, parent, nested, batch } from "@radiantops/motive-proof-cases/Failures"
type Escalating = typeof worker | typeof parent | typeof nested | typeof batch
type EscalationServices<T> = T extends Escalating
  ? [
      T["boundaryError"]["DecodingServices"],
      T["result"]["DecodingServices"],
      T["boundaryError"]["EncodingServices"],
      T["result"]["EncodingServices"],
    ]
  : never
expectTypeOf<EscalationServices<Escalating>>().toEqualTypeOf<
  [DecodeRevision, DecodeRevision, EncodeRevision, EncodeRevision]
>()
