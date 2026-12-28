import { Effect } from "effect"
import { KeyTooLong, StepDefect } from "./Errors.js"
import { withOriginal } from "./Original.js"
import type { Identity } from "./Snapshot.js"
import { Violation, fail, isRecord } from "./Types.js"

/** The most bytes, as JSON, of a text that a chart fixes and of a key that is
 * worked out at run time. PostgreSQL refuses an index row of more than 2,704
 * bytes, and one row can hold a chart name, an instance ID, a place in the
 * chart and a key. `index-width.test.ts` adds up the widest row of every index. */
const limits = { place: 700, key: 1_100 }
const encoder = new TextEncoder()

/** The bytes of a text that is too long. */
function excess(json: string, limit: number) {
  // Most texts are short, and one UTF-16 unit takes at most three bytes.
  if (json.length * 3 <= limit) return
  const bytes = encoder.encode(json).length
  return bytes > limit ? bytes : undefined
}
/** Check a text that the chart fixes. It is source code, so `name` can say what it is. */
export function checkPlace(name: string, text: string): void {
  const bytes = excess(JSON.stringify(text), limits.place)
  if (bytes) fail("KeyTooLong", `${name}: ${bytes} bytes as JSON, limit ${limits.place}`)
}

type Refusal = Pick<KeyTooLong, "kind" | "site" | "bytes" | "limit">
function measure(kind: KeyTooLong["kind"], json: string, site?: string): Refusal | undefined {
  const limit = kind === "MigrationId" || kind === "MigrationEpoch" ? limits.place : limits.key
  const bytes = excess(json, limit)
  return bytes ? { kind, ...(site !== undefined && { site }), bytes, limit } : undefined
}
const refusals = new WeakMap<object, Refusal>()
/** Refuse a key that a decision or an Activity works out. The key itself can be
 * private, so no message shows it. */
function check(kind: KeyTooLong["kind"], json: string, site: string): void {
  const refusal = measure(kind, json, site)
  if (!refusal) return
  const { bytes, limit } = refusal
  const error = new Violation(
    "KeyTooLong",
    `${kind} ${site}: ${bytes} bytes as JSON, limit ${limit}`,
    refusal,
  )
  refusals.set(error, refusal)
  throw error
}
export function checkFamilyKey(key: string, family: string): void {
  // Each step reads every key of a family. One UTF-16 unit takes at most six
  // bytes as JSON, so most keys need no closer look.
  if (key.length * 6 + 2 > limits.key) check("FamilyKey", JSON.stringify(key), family)
}
/** The ID of a Resource key, given as canonical JSON of its encoded form. */
export function resourceKeyId(resource: string, json: string): string {
  check("ResourceKey", json, resource)
  return "$" + json
}
/** The error of an engine for what `check` threw. Looking it up does not read
 * the value, because an application's error can throw when it is read. */
export function keyRefusal({ chartName, instanceId }: Identity, thrown: unknown): KeyTooLong | undefined {
  const refusal = isRecord(thrown) ? refusals.get(thrown) : undefined
  return refusal && withOriginal(new KeyTooLong({ chartName, instanceId, ...refusal }), thrown)
}
/** Check a key that a caller gives to an engine. */
export function admitKey(
  { chartName, instanceId }: Identity,
  kind: "MessageId" | "RequestId" | "MigrationId" | "MigrationEpoch",
  key: string | null | undefined,
  site?: string,
): Effect.Effect<void, KeyTooLong> {
  const refusal = typeof key === "string" ? measure(kind, JSON.stringify(key), site) : undefined
  return refusal ? Effect.fail(new KeyTooLong({ chartName, instanceId, ...refusal })) : Effect.void
}
const incident = "incident-"
/** The ID of a new incident of a parked machine. */
export const newIncidentId = () => incident + crypto.randomUUID()
/** The most bytes that parking a machine and resolving its incident add to what
 * is saved of it: the ID of the incident, and as JSON the ID of the request. */
export const incidentBytes = incident.length + 36 + limits.key

/** Check the ID of an operator's request. An engine makes one when it is left
 * out, so an empty one is a mistake. */
export function admitRequest(
  target: Identity,
  requestId: string | undefined,
): Effect.Effect<void, KeyTooLong | StepDefect> {
  if (requestId === undefined) return Effect.void
  if (typeof requestId === "string" && requestId !== "") return admitKey(target, "RequestId", requestId)
  const { chartName, instanceId } = target
  return Effect.fail(
    new StepDefect({ chartName, instanceId, phase: "Decision", law: "RequestIdRequired", evidence: [] }),
  )
}
