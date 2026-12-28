import { hash } from "node:crypto"
import { expect, it } from "vitest"
import * as FieldCodec from "../src/FieldCodec.js"
import { digest } from "../src/Identity.js"

const { readIndex } = FieldCodec
const pack = (encoded: string) => FieldCodec.pack(encoded, digest)
const unpack = (body: string, index: string, fields: Iterable<readonly [string, string]>) =>
  FieldCodec.unpack(body, index, fields, digest)

it("applies byte thresholds to the encoded frame and each field independently", () => {
  const frame = (size: number) =>
    JSON.stringify({
      states: { S: { data: "é".repeat(255), small: "a".repeat(509) } },
      padding: "x".repeat(size),
    })
  const boundary = 1024 - Buffer.byteLength(JSON.stringify({ states: { S: { data: "é".repeat(255) } } }))
  const near = (n: number) => JSON.stringify({ states: { S: { data: "é".repeat(255) } } }) + " ".repeat(n)
  expect(pack(near(boundary)).index).toBeNull()
  expect(pack(near(boundary + 1)).fields.size).toBe(1)
  expect(pack(frame(0)).fields.size).toBe(1)
  expect(
    pack(JSON.stringify({ states: { S: { a: "x".repeat(509), b: "x".repeat(509) } } })).index,
  ).toBeNull()
})

it("restores duplicate values, arrays and nulls without reserving property names or moving work identity", () => {
  const data = ["雪".repeat(1024), { nested: [null] }]
  const encoded = JSON.stringify({
    states: { ["__proto__"]: { constructor: data, ["__proto__"]: data, "": null } },
    history: { "a/b": { "x.y": { "[]": data } } },
    result: data,
    delegations: { path: data },
    work: { task: { token: data[0], single: { ref: data[0], input: data, exit: data } } },
  })
  const { body, fields, index } = pack(encoded)
  expect(fields.size).toBe(2)
  expect(readIndex(index!)).toHaveLength(7)
  expect(JSON.parse(body).work.task.single.ref).toBe(data[0])
  const rows = [...fields]
  expect(unpack(body, index!, rows)).toBe(encoded)
  expect(() => unpack(body, index!, rows.slice(1))).toThrow("Missing checkpoint field")
  expect(unpack(body, index!, [...rows, [digest("1"), "1"]])).toBe(encoded)
  expect(() => unpack(body, index!, [...rows, rows[0]!])).toThrow("Invalid checkpoint field")
})

it("rejects damaged data, missing slots, illegal paths and duplicate references to a slot", () => {
  const encoded = JSON.stringify({ states: { S: { data: "x".repeat(2048), n: 1 } }, status: null })
  const { body, fields, index } = pack(encoded)
  const rows = [...fields]
  const [entry] = readIndex(index!)
  for (const invalid of [
    [],
    [entry, entry],
    [[["status"], entry[1]]],
    [[["states", "S", "n"], entry[1]]],
    [[["states", "S", "__proto__"], entry[1]]],
    [[[1], entry[1]]],
    [[[], entry[1]]],
  ]) {
    expect(() => unpack(body, JSON.stringify(invalid), rows)).toThrow(/Invalid|Expected|Missing/)
  }
  expect(() => unpack(body, index!, [[rows[0]![0], "123"]])).toThrow("Invalid checkpoint field")
})

it("gives the same parts with the platform's hash as with the portable one", () => {
  const values = [
    "ascii ".repeat(200),
    "é".repeat(700),
    "雪\u{1f328}".repeat(400),
    "\ud800".repeat(300),
    '"\\\n'.repeat(300),
  ]
  for (const value of values) {
    const encoded = JSON.stringify({ states: { S: { value, n: 1 } } })
    const parts = pack(encoded)
    expect(FieldCodec.pack(encoded, (text) => hash("sha256", text))).toEqual(parts)
    expect(parts.fields.size).toBe(1)
    expect(unpack(parts.body, parts.index!, parts.fields)).toBe(encoded)
  }
})

it("moves the large values of a member and leaves what the store reads", () => {
  const large = "x".repeat(600)
  const member = {
    ref: large,
    attempt: 1,
    status: "Settled",
    key: large,
    input: large,
    exit: { value: large },
    delivery: { ref: large },
  }
  const encoded = JSON.stringify(member)
  const { body, index, fields } = FieldCodec.pack(encoded, digest, "member")
  expect(readIndex(index!).map(([path]) => path)).toEqual([["input"], ["exit"]])
  expect(JSON.parse(body)).toEqual({ ...member, input: null, exit: null })
  expect(FieldCodec.unpack(body, index!, fields, digest, "member")).toBe(encoded)
  // A member is not a head, so neither can be read as the other.
  expect(() => unpack(body, index!, fields)).toThrow("Invalid field path")
  expect(pack(encoded).index).toBeNull()
})

it("keeps the same values of a member apart as every release before", () => {
  // Saved rows name these. A member that has one of them apart cannot be read once its name is gone from the list.
  const names = [
    "input",
    "retryInput",
    "exit",
    "retryJournal",
    "publicationRetry",
    "refusal",
    "claims",
    "bindings",
    "publications",
  ]
  const member = Object.fromEntries(names.map((name) => [name, name + "x".repeat(600)]))
  const { index } = FieldCodec.pack(JSON.stringify(member), digest, "member")
  expect(readIndex(index!)).toEqual(names.map((name) => [[name], digest(JSON.stringify(member[name]))]))
})

it("reverts to exactly the previous document from only the values that changed", () => {
  const unchanged = "large ".repeat(500)
  const pairs: readonly (readonly [unknown, unknown])[] = [
    [
      { input: unchanged, attempt: 1 },
      { input: unchanged, attempt: 2, exit: [1] },
    ],
    [
      { input: unchanged, exit: { a: [1, { b: null }] }, n: null },
      { input: unchanged, exit: { a: [1, { b: 2 }, 3] } },
    ],
    [
      { input: unchanged, list: [1, 2, 3] },
      { input: unchanged, list: [4] },
    ],
    [
      { input: unchanged, list: [] },
      { input: unchanged, list: {} },
    ],
    [JSON.parse('{"__proto__":{"length":1},"length":2}'), JSON.parse('{"length":{"__proto__":3}}')],
  ]
  for (const [before, after] of pairs)
    for (const [previous, current] of [
      [before, after],
      [after, before],
    ]) {
      const changes = FieldCodec.differences(previous, current)
      const text = JSON.stringify(changes)
      expect(text).not.toContain("large")
      const working: unknown = structuredClone(current)
      FieldCodec.revert(working, JSON.parse(text), "member")
      expect(working).toEqual(previous)
    }
  expect(FieldCodec.differences(pairs[0]![0], structuredClone(pairs[0]![0]))).toEqual([])
})

it("refuses a difference that cannot belong to the document", () => {
  const revert =
    (path: string[], value: object = { value: 1 }, document?: FieldCodec.Document) =>
    () =>
      FieldCodec.revert({ version: 1, list: [1] }, [{ path, ...value }], document)
  for (const invalid of [
    revert([]),
    revert(["missing", "child"]),
    revert(["version", "child"]),
    revert(["__proto__", "polluted"]),
    revert(["list", "length"], { value: 2 }),
    revert(["list", "2"]),
    revert(["list", "01"]),
    revert(["unknown"]),
    revert(["result"], {}),
    revert(["version"], { digest: "of a later release" }),
  ])
    expect(invalid).toThrow("InvalidHistory")
  revert(["result"])()
  revert(["unknown"], { value: 1 }, "member")()
})

it("writes only the pieces of a long value that an edit touches", () => {
  const document = (text: string) => JSON.stringify({ states: { S: { text, n: 1 } } })
  // The pairs put half of a character at every possible cut.
  for (const long of ["a" + "\u{1f328}".repeat(20_000), "\u{1f328}".repeat(20_000), "x".repeat(300_000)]) {
    const before = pack(document(long))
    const after = pack(document(long + "more"))
    expect(unpack(after.body, after.index!, after.fields)).toBe(document(long + "more"))
    for (const piece of after.fields.values()) expect(piece).not.toMatch(/\p{Surrogate}/u)
    expect(FieldCodec.digests(after.index).size).toBeLessThanOrEqual(17)
    const written = [...after.fields].filter(([id]) => !before.fields.has(id))
    expect(written.length).toBe(1)
  }
})

it("keeps only the place where a long text changed for its history", () => {
  const long = Array.from({ length: 5000 }, (_, i) => i).join("\u{1f328}")
  for (const [previous, current] of [
    [long, long + " and more"],
    [long, "more " + long],
    [long, long.slice(0, 900) + "\u{1f329}" + long.slice(902)],
    [long, long.slice(0, 5000) + long.slice(5400)],
    ["a".repeat(2000), "a".repeat(2001)],
  ] as const)
    for (const [a, b] of [
      [previous, current],
      [current, previous],
    ] as const) {
      const changes = JSON.stringify(FieldCodec.differences({ a }, { a: b }))
      expect(changes.length).toBeLessThan(500)
      const wire = { a: b }
      FieldCodec.revert(wire, JSON.parse(changes), "member")
      expect(wire.a).toBe(a)
    }
  const [whole] = FieldCodec.differences({ a: long }, { a: "other" })
  expect(whole).toEqual({ path: ["a"], value: long })
  expect(() => FieldCodec.revert({ a: "short" }, [{ path: ["a"], edit: [3, 9, "x"] }], "member")).toThrow(
    "InvalidHistoryEdit",
  )
})
