import { Schema } from "effect"

// The saved text of a machine's head or of one family member is a document. A document of at most `inlineBytes` stays
// in one piece. In a larger one, each value of `fieldBytes` or more is saved by itself under the digest of its text,
// so that a value which stays the same is never written again. A long value is cut into pieces, so that a change in one
// place leaves the others as they are. Readers only join them: where to cut can change in any release.
const inlineBytes = 1024
const fieldBytes = 512
const pieceLength = 16_384
const pieceCount = 16
const encoder = new TextEncoder()
/** SHA-256 of the UTF-8 text, in lowercase hex. */
type Digest = (text: string) => string
/** A member has the shape of the single work that a head holds inside itself. */
export type Document = "head" | "member"
type ObjectData = Record<string, unknown>
const record = (item: unknown): item is ObjectData =>
  item !== null && typeof item === "object" && !Array.isArray(item)

/** A UTF-16 unit of JSON takes one to three UTF-8 bytes, so only short text has to be encoded to know its size. */
function exceeds(text: string, bytes: number) {
  return text.length > bytes || (text.length * 3 > bytes && encoder.encode(text).length > bytes)
}

/** At most `pieceCount` pieces, because every head names all of them. */
function cut(text: string) {
  let length = pieceLength
  while (length * pieceCount < text.length) length *= 2
  const pieces: string[] = []
  for (let from = 0, to; from < text.length; from = to) {
    to = from + length
    // Half of a surrogate pair cannot be saved as UTF-8.
    if ((text.charCodeAt(to - 1) & 0xfc00) === 0xd800) to++
    pieces.push(text.slice(from, to))
  }
  return pieces
}

export interface Parts {
  readonly body: string
  /** Where each value belongs in the body. Null when the body is the whole document. */
  readonly index: string | null
  /** The text of each value, or of each piece of a long one, by its digest. */
  readonly fields: ReadonlyMap<string, string>
}
const none: ReadonlyMap<string, string> = new Map()

const workFields = [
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
type Slot = (obj: ObjectData, key: string, path: string[]) => void
// Walk the same eligible slots in both directions. Never follow a path from storage into an inherited property,
// a nested value or a field that the store itself reads.
function visit(document: Document, wire: unknown, slot: Slot) {
  if (!record(wire)) return
  function own(obj: ObjectData, keys: readonly string[], path: string[]) {
    for (const key of keys) if (Object.hasOwn(obj, key)) slot(obj, key, path)
  }
  if (document === "member") return own(wire, workFields, [])
  function states(data: unknown, path: string[]) {
    if (!record(data)) return
    for (const [name, state] of Object.entries(data)) {
      if (record(state)) own(state, Object.keys(state), [...path, name])
      else slot(data, name, path)
    }
  }
  states(wire.states, ["states"])
  if (record(wire.history))
    for (const [name, data] of Object.entries(wire.history)) states(data, ["history", name])
  if (record(wire.work))
    for (const [id, item] of Object.entries(wire.work))
      if (record(item) && record(item.single)) own(item.single, workFields, ["work", id, "single"])
  own(wire, ["result", "delegations"], [])
}

export function pack(encoded: string, digest: Digest, document: Document = "head"): Parts {
  const inline = { body: encoded, index: null, fields: none }
  if (!exceeds(encoded, inlineBytes)) return inline
  const wire: unknown = JSON.parse(encoded)
  const fields = new Map<string, string>()
  const index: [string[], ...string[]][] = []
  visit(document, wire, (obj, key, path) => {
    const text = JSON.stringify(obj[key])
    if (!exceeds(text, fieldBytes - 1)) return
    const ids = cut(text).map((piece) => {
      const id = digest(piece)
      fields.set(id, piece)
      return id
    })
    index.push([[...path, key], ...ids])
    obj[key] = null
  })
  return fields.size ? { body: JSON.stringify(wire), index: JSON.stringify(index), fields } : inline
}

/** The path of each value that an index names, and the digests of its pieces in order. */
export const readIndex = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.NonEmptyArray(
      Schema.TupleWithRest(Schema.Tuple([Schema.NonEmptyArray(Schema.String), Schema.String]), [
        Schema.String,
      ]),
    ),
  ),
)
/** Every digest that an index names, once. */
export const digests = (index: string | null) =>
  new Set(index === null ? [] : readIndex(index).flatMap(([, ...ids]) => ids))
/** Put a document back together. Throws unless every field that the index names is there, unchanged. A later release
 * may keep more fields than those. */
export function unpack(
  body: string,
  index: string,
  fields: Iterable<readonly [digest: string, text: string]>,
  digest: Digest,
  document: Document = "head",
): string {
  const values = new Map<string, string>()
  for (const [id, text] of fields) {
    if (digest(text) !== id || values.has(id)) throw new Error("Invalid checkpoint field")
    values.set(id, text)
  }
  const entries = readIndex(index)
  const slots = new Map(entries.map(([path, ...ids]) => [JSON.stringify(path), ids]))
  if (slots.size !== entries.length) throw new Error("Invalid field index")
  const wire: unknown = JSON.parse(body)
  visit(document, wire, (obj, key, path) => {
    if (obj[key] !== null) return
    const address = JSON.stringify([...path, key])
    const ids = slots.get(address)
    if (ids === undefined) return
    const pieces = ids.map((id) => values.get(id))
    if (pieces.includes(undefined) || pieces[0] === "null") throw new Error("Missing checkpoint field")
    obj[key] = JSON.parse(pieces.join(""))
    slots.delete(address)
  })
  if (slots.size) throw new Error("Invalid field path")
  return JSON.stringify(wire)
}

export interface Difference {
  readonly path: readonly string[]
  /** The previous value. It is absent when there was none. */
  readonly value?: unknown
  /** Instead of the whole previous text: what it had where the current one has the `length` characters from `at`. */
  readonly edit?: Edit
}
type Edit = readonly [at: number, length: number, previous: string]
/** The one place where a long text changed, unless most of it did. */
function edit(before: string, after: string): Edit | undefined {
  if (before.length < fieldBytes) return
  const most = Math.min(before.length, after.length)
  let at = 0
  while (at < most && before.charCodeAt(at) === after.charCodeAt(at)) at++
  let end = 0
  while (
    end < most - at &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  )
    end++
  const previous = before.slice(at, before.length - end)
  return previous.length * 2 < before.length ? [at, after.length - end - at, previous] : undefined
}
const container = (item: unknown): item is ObjectData => item !== null && typeof item === "object"

/** What `revert` needs to turn the current document into the previous one: only the values that changed. */
export function differences(previous: unknown, current: unknown): readonly Difference[] {
  const found: Difference[] = []
  function compare(before: unknown, after: unknown, path: readonly string[]) {
    if (Object.is(before, after)) return
    const part = typeof before === "string" && typeof after === "string" && edit(before, after)
    if (part) {
      found.push({ path, edit: part })
      return
    }
    if (!container(before) || !container(after) || Array.isArray(before) !== Array.isArray(after)) {
      found.push({ path, value: before })
      return
    }
    for (const key of Object.keys(before))
      compare(before[key], Object.hasOwn(after, key) ? after[key] : undefined, [...path, key])
    for (const key of Object.keys(after))
      if (!Object.hasOwn(before, key)) found.push({ path: [...path, key] })
    if (Array.isArray(before) && Array.isArray(after) && before.length !== after.length)
      found.push({ path: [...path, "length"], value: before.length })
  }
  compare(previous, current, [])
  return found
}

/** Change a decoded document back in place. Throws when a difference cannot belong to it. */
export function revert(wire: unknown, changes: readonly Difference[], document: Document = "head") {
  for (const change of changes) {
    const { path, value, edit, ...unknown } = change
    // A later release may describe a change in another way. Without this it would look like a value that was not there.
    if (Object.keys(unknown).length) throw new Error("InvalidHistoryChange")
    const key = path.at(-1)
    let node = wire
    for (const part of path.slice(0, -1)) {
      if (!container(node) || !Object.hasOwn(node, part)) throw new Error("InvalidHistory")
      node = node[part]
    }
    if (!container(node) || key === undefined) throw new Error("InvalidHistory")
    // A head always has the same fields, apart from these two.
    if (
      document === "head" &&
      path.length === 1 &&
      key !== "result" &&
      key !== "aliases" &&
      !Object.hasOwn(node, key)
    )
      throw new Error("InvalidHistoryField")
    if (Array.isArray(node)) {
      if (key === "length") {
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > node.length)
          throw new Error("InvalidHistoryLength")
        node.length = value
        continue
      }
      if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) > node.length)
        throw new Error("InvalidHistoryIndex")
    }
    if (edit !== undefined) {
      const text: unknown = Object.hasOwn(node, key) ? node[key] : undefined
      const [at, length, previous] = edit
      if (typeof text !== "string" || at < 0 || length < 0 || at + length > text.length)
        throw new Error("InvalidHistoryEdit")
      node[key] = text.slice(0, at) + previous + text.slice(at + length)
    } else if (Object.hasOwn(change, "value"))
      Object.defineProperty(node, key, {
        enumerable: true,
        writable: true,
        configurable: true,
        // An older delta may patch a descendant of this replacement.
        value: container(value) ? structuredClone(value) : value,
      })
    else if (!Object.hasOwn(node, key) || !Reflect.deleteProperty(node, key))
      throw new Error("InvalidHistoryDelete")
  }
}
