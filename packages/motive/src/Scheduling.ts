import { Schema } from "effect"
import type { Path } from "./Projection.js"
import { fail, isRecord } from "./Types.js"

export interface Classes<C extends string = string> {
  readonly names: readonly C[]
  readonly schema: Schema.Codec<C>
  readonly rank: (name: string) => number
  readonly compare: (a: string, b: string) => number
  readonly isNoHigherThan: (a: string, b: string) => boolean
}
export const ServiceClass = {
  make<const L extends readonly [string, ...string[]]>(names: L): Classes<L[number]> {
    const ranks = new Map<string, number>()
    for (const n of names) {
      if (!n || ranks.has(n)) fail("DistinctServiceClassesRequired", n)
      ranks.set(n, ranks.size)
    }
    const rank = (n: string) => ranks.get(n) ?? fail("UnknownServiceClass", n)
    return Object.freeze({
      names: Object.freeze([...names]),
      schema: Schema.Literals(names),
      rank,
      compare: (a: string, b: string) => rank(a) - rank(b),
      isNoHigherThan: (a: string, b: string) => rank(a) >= rank(b),
    })
  },
}
export const Capacity = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export type Discipline<C extends string = string> =
  | { readonly _tag: "fifo" }
  | { readonly _tag: "strictPriority" }
  | { readonly _tag: "boundedPriority"; readonly maximumOvertakes: number }
  | { readonly _tag: "weightedFair"; readonly weights: Readonly<Record<C, number>> }

export const Discipline = {
  fifo: Object.freeze({ _tag: "fifo" } as const),
  strictPriority: Object.freeze({ _tag: "strictPriority" } as const),
  boundedPriority(options: { readonly maximumOvertakes: number }) {
    return Object.freeze({
      _tag: "boundedPriority" as const,
      maximumOvertakes: Capacity.make(options.maximumOvertakes),
    })
  },
  /** Earliest exact virtual finish first. Ties go to the earlier request. */
  weightedFair<const C extends string>({ weights }: { readonly weights: Readonly<Record<C, number>> }) {
    for (const n of Object.values<number>(weights))
      if (!Number.isSafeInteger(n) || n < 1) fail("PositiveWeightRequired")
    return Object.freeze({ _tag: "weightedFair" as const, weights: Object.freeze({ ...weights }) })
  },
}
export type Rational = readonly [numerator: bigint, denominator: bigint]
export function compare(a: Rational, b: Rational) {
  const d = a[0] * b[1] - b[0] * a[1]
  return d < 0n ? -1 : d === 0n ? 0 : 1
}
function divisor(a: bigint, b: bigint) {
  while (b !== 0n) [a, b] = [b, a % b]
  return a
}
function reduced(p: bigint, q: bigint): Rational {
  const d = divisor(p, q)
  return Object.freeze([p / d, q / d])
}
export interface Request {
  readonly id: string
  readonly owner: string
  /** Where the claim is in the input of its owner. */
  readonly path: Path
  readonly key: unknown
  readonly keyId: string
  readonly permits: number
  readonly contention: "Wait" | "FailFast"
  readonly serviceClass?: string
}
export interface Coordinate extends Request {
  readonly status: "Waiting" | "Granted"
  readonly order: number
  readonly overtakes: number
  /** Assigned once at admission, including while the request is waiting. */
  readonly finish?: Rational
}
export interface Ledger {
  readonly entries: readonly Coordinate[]
  readonly next: number
  readonly capacity: number
  readonly exclusive: boolean
  readonly policy: Discipline
  readonly classes: readonly string[]
}

function plus([a, b]: Rational, [c, d]: Rational): Rational {
  return reduced(a * d + b * c, b * d)
}
function cost(request: Request, weights: Readonly<Record<string, number>>): Rational {
  return [BigInt(request.permits), BigInt(weights[request.serviceClass!]!)]
}
function finish(
  entries: readonly Coordinate[],
  request: Request,
  weights: Readonly<Record<string, number>>,
) {
  let earliest: Rational | undefined
  let latest: Rational | undefined
  for (const e of entries) {
    const at = e.finish!
    if (!earliest || compare(at, earliest) < 0) earliest = at
    if (e.serviceClass === request.serviceClass && (!latest || compare(at, latest) > 0)) latest = at
  }
  // A live same-class finish is always at least the minimum across all live requests.
  return plus(latest ?? earliest ?? [0n, 1n], cost(request, weights))
}

function valid(value: unknown, minimum = 1n): value is Rational {
  if (!Array.isArray(value) || value.length !== 2) return false
  const [p, q] = value
  return typeof p === "bigint" && typeof q === "bigint" && p >= minimum && q > 0n && divisor(p, q) === 1n
}
export function writeFinish([p, q]: Rational): readonly [string, string] {
  return [String(p), String(q)]
}
export function readFinish(saved: unknown): Rational {
  return readFraction(saved, 1n)
}
function readFraction(saved: unknown, minimum: bigint): Rational {
  if (
    Array.isArray(saved) &&
    saved.length === 2 &&
    saved.every((n) => typeof n === "string" && /^(0|[1-9][0-9]*)$/.test(n))
  ) {
    const pair = [BigInt(saved[0]), BigInt(saved[1])]
    if (valid(pair, minimum)) return Object.freeze(pair)
  }
  return fail("InvalidSchedulingCoordinate")
}

/** Earlier ledgers stored only relative class totals. Preserve their pending
 * dispatch order: the next start in each class is the saved total, followed
 * by the cost of each predecessor. Shift by one to keep finishes positive.
 * Holders have already been charged. The old format cannot recover their
 * historical finish times, so anchor them at the start of the live interval. */
export function restore(ledger: Ledger, legacyTotals?: unknown): Ledger {
  const { classes, policy, entries } = ledger
  if (legacyTotals !== undefined) {
    if (
      policy._tag !== "weightedFair" ||
      !isRecord(legacyTotals) ||
      Object.keys(legacyTotals).length !== classes.length ||
      classes.some((c) => !Object.hasOwn(legacyTotals, c)) ||
      entries.some((e) => e.finish !== undefined)
    )
      return fail("InvalidClassTotals")
    const starts = new Map(classes.map((c) => [c, plus([1n, 1n], readFraction(legacyTotals[c], 0n))]))
    ledger = {
      ...ledger,
      entries: Object.freeze(
        entries.map((e) => {
          const name = e.serviceClass!
          const at = starts.get(name) ?? fail("InvalidSchedulingCoordinate", e.id)
          if (e.status === "Waiting") starts.set(name, plus(at, cost(e, policy.weights)))
          return Object.freeze({ ...e, finish: e.status === "Waiting" ? at : reduced(1n, 1n) })
        }),
      ),
    }
  }
  validate(ledger)
  return Object.freeze(ledger)
}

export function empty(
  capacity = Infinity,
  exclusive = false,
  policy: Discipline = Discipline.fifo,
  classes: readonly string[] = [],
): Ledger {
  if (capacity !== Infinity) Capacity.make(capacity)
  if (
    policy._tag === "weightedFair" &&
    (classes.length !== Object.keys(policy.weights).length ||
      classes.some((c) => !Object.hasOwn(policy.weights, c)))
  )
    fail("ResourceWeightsMustCoverClasses")
  return Object.freeze({
    entries: Object.freeze([]),
    next: 1,
    capacity,
    exclusive,
    policy,
    classes,
  })
}
function priority(ledger: Ledger, a: Coordinate, b: Coordinate) {
  const p = ledger.policy
  if (p._tag === "weightedFair") return compare(a.finish!, b.finish!) || a.order - b.order
  if (p._tag === "fifo") return a.order - b.order
  return (
    ledger.classes.indexOf(a.serviceClass!) - ledger.classes.indexOf(b.serviceClass!) || a.order - b.order
  )
}
/** One immutable queue per provider occurrence. Every claimant uses the same grant set.
 * Granted requests stay ordered by when they were granted, which vacant relies on. */
export function reconcile(before: Ledger, capacity = before.capacity): Ledger {
  const ledger = before
  const entries = ledger.entries.slice()
  const policy = ledger.policy
  let next = ledger.next
  let used = 0
  const held = new Set<string>()
  for (const e of entries)
    if (e.status === "Granted") {
      used += e.permits
      held.add(e.keyId)
    }
  while (used < capacity) {
    let head: Coordinate | undefined
    for (const e of entries) {
      if (e.status === "Granted") continue
      if (!head || priority(ledger, e, head) < 0) head = e
      // A saturated waiter is a fence. Even when blocked, no younger request may pass it.
      if (policy._tag === "boundedPriority" && e.overtakes >= policy.maximumOvertakes) break
    }
    if (!head || used + head.permits > capacity || (ledger.exclusive && held.has(head.keyId))) break
    used += head.permits
    held.add(head.keyId)
    const { order } = head
    const overtaken = entries.some((e) => e.status === "Granted" && e.order > order)
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!
      if (e === head) {
        if (overtaken) {
          entries.splice(i, 1)
          entries.push(Object.freeze({ ...e, status: "Granted", order: next++ }))
        } else entries[i] = Object.freeze({ ...e, status: "Granted" })
        break
      }
      if (policy._tag === "boundedPriority" && e.status === "Waiting")
        entries[i] = Object.freeze({ ...e, overtakes: e.overtakes + 1 })
    }
  }
  return capacity === before.capacity && entries.every((e, i) => before.entries[i] === e)
    ? before
    : Object.freeze({ ...ledger, next, capacity, entries: Object.freeze(entries) })
}
/** Whether a granted request can start beside the cleanup that released grants
 * still owe. A release frees its permits when it commits, so that waiting
 * machines are granted at once, but the old handler may still be running. Of
 * two handlers, the one granted later always counts the other here. */
export function vacant(
  ledger: Pick<Ledger, "capacity" | "exclusive"> & {
    readonly entries: readonly Pick<Coordinate, "id" | "keyId" | "order" | "permits" | "status">[]
  },
  id: string,
  owed: readonly Pick<Coordinate, "keyId" | "permits">[],
) {
  if (!owed.length) return true
  const own = ledger.entries.find((e) => e.id === id)
  if (!own || (ledger.exclusive && owed.some((o) => o.keyId === own.keyId))) return false
  let used = 0
  for (const e of ledger.entries) if (e.status === "Granted" && e.order <= own.order) used += e.permits
  for (const o of owed) used += o.permits
  return used <= ledger.capacity
}
export interface Admission {
  readonly ledger: Ledger
  readonly status: "Waiting" | "Granted" | "Busy" | "ExceedsCapacity"
}
export function acquire(ledger: Ledger, request: Request): Admission {
  if (!Number.isSafeInteger(request.permits) || request.permits < 1) fail("PositivePermitsRequired")
  if (
    ledger.classes.length
      ? !ledger.classes.includes(request.serviceClass ?? "")
      : request.serviceClass !== undefined
  )
    fail("ResourceServiceClassRequired")
  const old = ledger.entries.find((e) => e.id === request.id)
  if (old) {
    if (
      old.owner !== request.owner ||
      old.keyId !== request.keyId ||
      old.permits !== request.permits ||
      old.serviceClass !== request.serviceClass ||
      old.contention !== request.contention
    )
      fail("ResourceGrantConflict", request.id)
    return { ledger, status: old.status }
  }
  if (ledger.capacity > 0 && request.permits > ledger.capacity) return { ledger, status: "ExceedsCapacity" }
  const row: Coordinate = Object.freeze({
    ...request,
    ...(ledger.policy._tag === "weightedFair" && {
      finish: finish(ledger.entries, request, ledger.policy.weights),
    }),
    order: ledger.next,
    overtakes: 0,
    status: "Waiting",
  })
  const next = reconcile(
    Object.freeze({ ...ledger, next: ledger.next + 1, entries: Object.freeze([...ledger.entries, row]) }),
  )
  const { status } = next.entries.find((e) => e.id === request.id)!
  if (status === "Waiting" && request.contention === "FailFast") return { ledger, status: "Busy" }
  return { ledger: next, status }
}
export function release(ledger: Ledger, id: string): Ledger {
  if (!ledger.entries.some((e) => e.id === id)) return ledger
  return reconcile(
    Object.freeze({ ...ledger, entries: Object.freeze(ledger.entries.filter((e) => e.id !== id)) }),
  )
}

/** Validate a restored ledger without replaying admission. A capacity decrease
 * preserves existing holders, so used > capacity alone is not corruption. */
export function validate(ledger: Ledger) {
  const { entries, policy, classes, capacity } = ledger
  if (!Object.hasOwn(Discipline, policy._tag)) fail("ResourceSchedulingPolicyUnknown", policy._tag)
  if (
    !Number.isSafeInteger(ledger.next) ||
    ledger.next < 1 ||
    (capacity !== Infinity && (!Number.isSafeInteger(capacity) || capacity < 0))
  )
    fail("InvalidResourceLedger")
  if (
    policy._tag === "weightedFair" &&
    (Object.keys(policy.weights).length !== classes.length ||
      classes.some(
        (c) =>
          !Object.hasOwn(policy.weights, c) ||
          !Number.isSafeInteger(policy.weights[c]) ||
          policy.weights[c]! < 1,
      ))
  )
    fail("ResourceSchedulingPolicyConflict")
  if (
    policy._tag === "boundedPriority" &&
    (!Number.isSafeInteger(policy.maximumOvertakes) || policy.maximumOvertakes < 0)
  )
    fail("ResourceSchedulingPolicyConflict")
  const ids = new Set<string>(),
    held = new Set<string>()
  let prior = 0
  for (const row of entries) {
    if (ids.has(row.id)) fail("ResourceGrantConflict", row.id)
    ids.add(row.id)
    if (
      !Number.isSafeInteger(row.order) ||
      row.order <= prior ||
      row.order >= ledger.next ||
      !Number.isSafeInteger(row.permits) ||
      row.permits < 1 ||
      (row.status !== "Waiting" && row.status !== "Granted") ||
      (row.status === "Waiting" && row.contention !== "Wait")
    )
      fail("InvalidResourceLedger", row.id)
    prior = row.order
    if (ledger.exclusive && row.status === "Granted") {
      if (held.has(row.keyId)) fail("ResourceGrantConflict", row.id)
      held.add(row.keyId)
    }
    if (
      (classes.length ? !classes.includes(row.serviceClass ?? "") : row.serviceClass !== undefined) ||
      (policy._tag === "weightedFair" ? !valid(row.finish) : row.finish !== undefined) ||
      !Number.isSafeInteger(row.overtakes) ||
      row.overtakes < 0 ||
      row.overtakes > (policy._tag === "boundedPriority" ? policy.maximumOvertakes : 0)
    )
      fail("InvalidSchedulingCoordinate", row.id)
  }
}
