import { describe, expect, it } from "vitest"
import { Effect, Schema, SchemaTransformation } from "effect"
import { Activity, Resource } from "@radiantops/motive"
import { plan } from "../src/Projection.js"
import { DecodeRevision, EncodeRevision, Submission, Transcript, WriteInput } from "../fixtures/Send.js"

const Text = Resource.make("Text", { key: Schema.NonEmptyString, resource: Schema.String })
const File = Resource.make("File", {
  key: Schema.FiniteFromString,
  resource: Schema.String,
  material: Schema.Struct({ path: Schema.NonEmptyString }),
})
class Request extends Schema.Class<Request, { readonly brand: unique symbol }>("Request")({
  text: Text.Input,
  limit: Schema.FiniteFromString.pipe(Schema.withConstructorDefault(Effect.succeed(10))),
  label: Schema.NonEmptyString,
}) {
  render() {
    return this.label + this.text.slice(0, this.limit)
  }
}
class Reply extends Schema.Class<Reply, { readonly brand: unique symbol }>("Reply")({ file: File.Output }) {
  next() {
    return this.file + 1
  }
}
describe("Resource projection", () => {
  it("rejects ambiguous Resource unions before any Activity runs", () => {
    const Draft = Resource.make("Draft", { key: Schema.String, resource: Schema.String })
    const input = Schema.Union([Text.Input, Draft.Input])
    expect(() => Activity.make("Read", { input, success: Schema.Void })).toThrow(
      /AmbiguousResourceUnion.*1 and 2/,
    )
    for (const success of [
      Schema.Union([Schema.String, Draft.Output]),
      Schema.Union([Draft.Output, Schema.String]),
    ])
      expect(() => Activity.make("Write", { success })).toThrow(/AmbiguousResourceUnion/)
    const success = Schema.Union([Text.Output, Draft.Output])
    expect(() => Activity.make("Write", { success })).toThrow(/AmbiguousResourceUnion/)
    // The decoded keys differ, but a numeric key also travels as a string.
    expect(() =>
      Activity.make("ReadFile", {
        input: Schema.Union([Text.Input, File.Input]),
        success: Schema.Void,
      }),
    ).toThrow(/AmbiguousResourceUnion/)
    const hidden = Schema.Union([Schema.Struct({ text: Draft.Input }), Schema.Struct({ text: Text.Input })])
    expect(() => Activity.make("ReadBoth", { input: Schema.Array(hidden), success: Schema.Void })).toThrow(
      /AmbiguousResourceUnion/,
    )
  })

  it("distinguishes Resource keys on the durable JSON wire", () => {
    const Count = Resource.make("Count", { key: Schema.BigInt, resource: Schema.String })
    const Plain = Resource.make("Plain", { key: Schema.String, resource: Schema.String })
    expect(() =>
      Activity.make("Read", {
        input: Schema.Union([Plain.Input, Count.Input]),
        success: Schema.Void,
      }),
    ).toThrow(/AmbiguousResourceUnion/)
    const input = Schema.Union([
      Schema.TaggedStruct("Plain", { ref: Plain.Input }),
      Schema.TaggedStruct("Count", { ref: Count.Input }),
    ])
    Activity.make("Read", { input, success: Schema.Void })
    const codec = Schema.toCodecJson(Resource.DurableSchemaOf(input))
    const projection = plan(input, "Input")
    for (const value of [
      { _tag: "Plain", ref: Plain.acquire("7") },
      { _tag: "Count", ref: Count.acquire(7n) },
    ]) {
      const stored = projection.map(value, "producer", "durable", ({ contention }) => ({
        key: value.ref.key,
        permits: 1,
        contention,
      }))
      const wire = Schema.encodeUnknownSync(codec)(stored)
      expect(wire).toMatchObject({ ref: { key: "7" } })
      const restored = Schema.decodeSync(codec)(wire)
      expect(restored).toEqual(stored)
      expect(projection.map(restored, "durable", "handler", ({ resource }) => resource.tag)).toEqual({
        _tag: value._tag,
        ref: value._tag,
      })
    }
  })

  it("preserves tags and distinct keys or contention when choosing the Resource after recovery", () => {
    const Draft = Resource.make("Draft", { key: Schema.String, resource: Schema.String })
    const Numbered = Resource.make("Numbered", { key: Schema.Finite, resource: Schema.String })
    const input = Schema.Struct({
      byKey: Schema.Union([Text.Input, Numbered.Input]),
      byContention: Schema.Union([Text.Input, Draft.Input.pipe(Resource.wait)]),
      tagged: Schema.Union([
        Schema.TaggedStruct("Old", { text: Text.Input }),
        Schema.TaggedStruct("New", { text: Draft.Input }),
      ]),
    })
    Activity.make("Read", { input, success: Schema.Void })
    const p = plan(input, "Input")
    const stored = p.map(
      {
        byKey: Numbered.acquire(2),
        byContention: Draft.acquire("a"),
        tagged: { _tag: "New", text: Draft.acquire("b") },
      },
      "producer",
      "durable",
      ({ contention }, path) => ({ permits: 1, contention, key: path[0] === "byKey" ? 2 : "a" }),
    )
    const decoded = Schema.decodeSync(Resource.DurableSchemaOf(input))(
      Schema.encodeUnknownSync(Resource.DurableSchemaOf(input))(stored),
    )
    expect(p.map(decoded, "durable", "handler", ({ resource }) => resource.tag)).toEqual({
      byKey: "Numbered",
      byContention: "Draft",
      tagged: { _tag: "New", text: "Draft" },
    })
  })
  it("preserves class prototypes on the two decoded boundaries, defaults, checks and encoded fields", () => {
    const p = plan(Request, "Input")
    const producer = Resource.ProducerSchemaOf(Request)
    const original = producer.make({ text: Text.acquire("secret"), label: "title" })
    expect(original.limit).toBe(10)
    expect(() => producer.make({ text: Text.acquire("secret"), label: "" })).toThrow(
      "Schema validation failed",
    )
    const stored = p.map(original, "producer", "durable", () => ({
      key: "secret",
      permits: 1,
      contention: "FailFast",
    }))
    expect(Schema.encodeUnknownSync(Resource.DurableSchemaOf(Request))(stored)).toEqual({
      text: { key: "secret", permits: 1, contention: "FailFast" },
      label: "title",
      limit: "10",
    })
    const handler = p.map(stored, "durable", "handler", () => "value")
    expect(handler).toBeInstanceOf(Request)
    expect(handler instanceof Request && handler.render()).toBe("titlevalue")
    const out = plan(Reply, "Output")
    const result = out.map({ file: { path: "/a" } }, "handler", "durable", () => 7)
    expect(result).toBeInstanceOf(Reply)
    expect(result instanceof Reply && result.next()).toBe(8)
    expect(Schema.encodeUnknownSync(Resource.DurableSchemaOf(Reply))(result)).toEqual({ file: "7" })
    expect(Schema.decodeSync(Resource.DurableSchemaOf(Reply))({ file: "7" }).next()).toBe(8)
  })
  it("retains distinct decode and encode services in all three views", async () => {
    const stored = Resource.DurableSchemaOf(WriteInput)
    const encoded = { text: { key: "t/1", permits: 1, contention: "FailFast" }, base: "v7", editId: "A" }
    const value = await Effect.runPromise(
      Schema.decodeUnknownEffect(stored)(encoded).pipe(
        Effect.provideService(DecodeRevision, (s) => Number(s.slice(1))),
      ),
    )
    expect(value.base).toBe(7)
    expect(
      await Effect.runPromise(
        Schema.encodeEffect(stored)(value).pipe(Effect.provideService(EncodeRevision, (n) => "v" + n)),
      ),
    ).toEqual(encoded)
    expect(plan(WriteInput).uses[0]?.resource).toBe(Submission.source)
    expect(plan(Transcript.Output).uses[0]?.direction).toBe("Output")
  })
  it("maps tuple rest, records, optional fields, arrays and recursive alternatives with their exact paths", () => {
    const tree = Resource.recursive((self) =>
      Schema.Struct({ text: Text.Input, children: Schema.Array(self) }),
    )
    const view = Resource.ProducerSchemaOf(tree)
    const initial = view.make({
      text: Text.acquire("x"),
      children: [{ text: Text.acquire("y"), children: [] }],
    })
    expect(initial.children[0]!.text.key).toBe("y")
    expect(() =>
      Schema.decodeUnknownSync(view)({
        text: Text.acquire("x"),
        children: [{ text: "y", children: [] }],
      }),
    ).toThrow(/ResourceClaim|Expected/)
    expect("fields" in Resource.ProducerSchemaOf(Schema.Struct({ text: Text.Input }))).toBe(false)
    const shape = Schema.Struct({
      more: Schema.TupleWithRest(Schema.Tuple([Text.Input]), [Text.Input, Schema.Boolean]),
      values: Schema.Record(Schema.String, Schema.Array(Text.Input.pipe(Resource.wait))),
      optional: Schema.optionalKey(Text.Input),
      branch: Schema.Union([Schema.TaggedStruct("Leaf", { tree }), Schema.TaggedStruct("Absent", {})], {
        mode: "oneOf",
      }),
    })
    const p = plan(shape, "Input")
    const claim = Text.acquire("x")
    const input = p.producer.make({
      more: [claim, claim, true],
      values: { a: [claim] },
      branch: { _tag: "Leaf", tree: { text: claim, children: [{ text: claim, children: [] }] } },
    })
    const paths: string[] = []
    const mapped = p.map(input, "producer", "durable", (m, path) => {
      paths.push(path.join("/"))
      return { key: "x", permits: 1, contention: m.contention }
    })
    expect(paths).toEqual([
      "branch/tree/children/0/text",
      "branch/tree/text",
      "more/0",
      "more/1",
      "values/a/0",
    ])
    expect(mapped).toMatchObject({ values: { a: [{ contention: "Wait" }] } })
    const exclusive = Schema.Union(
      [Schema.Struct({ text: Text.Input }), Schema.Struct({ text: Schema.Unknown })],
      { mode: "oneOf" },
    )
    expect(() => Resource.ProducerSchemaOf(exclusive).make({ text: claim })).toThrow(
      "Schema validation failed",
    )
  })
  it("rejects hidden transforms, cross-field checks, constructor defaults on Inputs and reversed placements", () => {
    const input = Schema.Struct({ text: Text.Input })
    expect(() => plan(input, "Output")).toThrow(/ResourceMarkerWrongDirection/)
    expect(() =>
      plan(Schema.Struct({ text: Text.Input.pipe(Schema.withConstructorDefault(Effect.succeed("oops"))) })),
    ).toThrow(/ResourceConstructorDefault/)
    expect(() => plan(input.pipe(Schema.decodeTo(input, SchemaTransformation.passthrough())))).toThrow(
      /OpaqueSchemaTransform/,
    )
    expect(() => plan(input.check(Schema.makeFilter(() => true)))).toThrow(/SchemaCheckCrosses/)
  })
})
