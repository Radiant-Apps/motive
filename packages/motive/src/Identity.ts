import { Schema } from "effect"
import { Hex } from "effect/encoding"
import { sha256 } from "@noble/hashes/sha2.js"
import type { Member } from "./Snapshot.js"
import { fail } from "./Types.js"
const encoder = new TextEncoder()
export function valid(value: string, limit: number): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.includes("\0") &&
    value.charCodeAt(0) !== 0xfeff &&
    !/[\ud800-\udfff]/u.test(value) &&
    encoder.encode(value).length <= limit &&
    // An index can hold this text as JSON. There is room for a text of quotes,
    // which take two bytes, but a control character takes up to six.
    encoder.encode(JSON.stringify(value)).length - 2 <= 2 * limit
  )
}
export const RootInstanceId = Schema.String.check(
  Schema.makeFilter((s) => (valid(s, 255) && !s.startsWith("child-")) || "InvalidStatechartIdentity"),
).pipe(Schema.brand("RootInstanceId"))
export type RootInstanceId = typeof RootInstanceId.Type
export type InstanceId = RootInstanceId | `child-${string}`
export function id<const S extends string>(value: S): RootInstanceId & S {
  if (!valid(value, 255) || value.startsWith("child-")) return fail("InvalidStatechartIdentity")
  return value as RootInstanceId & S
}
/** Synchronous, versioned UTF-8 tuples give browsers and runners the same address. */
export function digest(text: string) {
  return Hex.encode(sha256(encoder.encode(text)))
}
/** 120 random bits in 20 characters. */
export function random() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(15))))
}
/** Joins parts into one text that JSON never has to escape. Identities are saved inside each other and inside JSON, and
 * each level would double the escapes of the one below it. Half of a surrogate pair is escaped too, because no database
 * keeps it: SQLite saves another character, and PostgreSQL refuses it. */
export function join(...parts: readonly string[]) {
  const escape = (part: string) =>
    // With the flag "u", a whole pair is one character and does not match.
    // eslint-disable-next-line no-control-regex -- JSON escapes these too.
    part.replace(/[\u0000-\u001f"%/\\\ud800-\udfff]/gu, (c) => {
      const code = c.charCodeAt(0)
      return code >= 0xd800 ? "%u" + code.toString(16) : "%" + code.toString(16).padStart(2, "0")
    })
  return parts.map(escape).join("/")
}
export function child(member: Pick<Member, "ref" | "attempt">): `child-${string}` {
  return `child-${digest(JSON.stringify(["Child/v1", member.ref, member.attempt]))}`
}
