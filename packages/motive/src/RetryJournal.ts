import { Cause, Equal, Exit, Schema } from "effect"
import type { Mount } from "./Compile.js"
import type { Member, RetryJournal } from "./Snapshot.js"
import { fail } from "./Types.js"

/** The decoded failures are stored under the mount's durable error codec.
 * Evaluation times are inputs to the schedule. Its output deadline is a
 * committed decision, including when the implementation later changes. */
export function validate(
  m: Mount,
  j: RetryJournal,
  count: number,
  prior?: RetryJournal,
  publication?: Exit.Exit<unknown, unknown>,
): RetryJournal {
  const schema = m.site.kind === "Child" ? Schema.make<Schema.Top>(m.site.spec.error.ast) : m.failure
  const reject = () => fail("InvalidRetryJournal", m.name)
  if (
    !schema ||
    !m.declaration.retry ||
    !j ||
    j.policy !== m.declaration.retry.name ||
    j.version !== (m.declaration.retry.spec.version ?? "1") ||
    !Number.isFinite(j.deadline) ||
    !Array.isArray(j.evaluations) ||
    j.evaluations.length !== count ||
    !count ||
    !Equal.equals(j.firstFailure, j.evaluations[0]?.error)
  )
    return reject()
  const valid = Schema.is(schema)
  let last = -Infinity
  for (const [i, row] of j.evaluations.entries()) {
    if (!Number.isFinite(row.at) || row.at < last || !valid(row.error)) return reject()
    if (prior && i < count - 1 && !Equal.equals(prior.evaluations[i], row)) return reject()
    last = row.at
  }
  if (j.deadline < last) return reject()
  if (publication) {
    // Publication.verify already checked the Exit against this mount. Only
    // this attempt's new row belongs to its first modeled failure.
    if (Exit.isSuccess(publication) || Cause.hasDies(publication.cause)) return reject()
    const first = publication.cause.reasons.find(Cause.isFailReason)
    if (!first || !Schema.toEquivalence(schema)(first.error, j.evaluations[count - 1]!.error))
      return reject()
  }
  return j
}
export function append(
  m: Mount,
  member: Member,
  j: RetryJournal,
  publication?: Exit.Exit<unknown, unknown>,
) {
  if (member.attempt > 1 && !member.retryJournal) return fail("MissingRetryJournal", m.name)
  validate(m, j, member.attempt, member.retryJournal, publication)
  return Object.freeze({
    ...j,
    evaluations: Object.freeze(j.evaluations.map((row) => Object.freeze({ ...row }))),
  })
}
