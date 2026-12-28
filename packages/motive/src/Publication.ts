import { Cause, Exit, Schema } from "effect"
import { useKey, type Mount } from "./Compile.js"
import type { Member } from "./Snapshot.js"
import type { Plan, Path } from "./Projection.js"
import { keyId, type Confirmation, type Options, type Output } from "./ResourceProtocol.js"
import { fail } from "./Types.js"

export type Entry = Output & Confirmation

export function address(o: Pick<Output, "provider" | "path">) {
  return JSON.stringify([o.provider, o.path])
}

export function pathFor(path: Path, reason?: number): Path {
  return Object.freeze(reason === undefined ? [...path] : ["cause", reason, ...path])
}

/** A driver may present evidence but may never choose which material a
 * successful acknowledgement releases to the chart. Walk the decoded Exit,
 * including each Fail in its original position, before trusting a manifest. */
export function manifest(
  m: Mount,
  member: Member,
  exit: Exit.Exit<unknown, unknown>,
  options: Options,
): readonly Entry[] {
  if (!Exit.isExit(exit)) return fail("InvalidWorkOutcome", m.name)
  const entries: Entry[] = []
  function collect(plan: Plan | undefined, value: unknown, reason?: number) {
    if (!plan?.uses.length) return
    plan.map(value, "durable", "durable", (marker, path, key) => {
      const use =
        m.uses.find((u) => u.direction === "Output" && u.source === marker.resource) ??
        fail("BoundOutputAuthorityConflict", m.name)
      const provider =
        member.bindings?.[useKey(use)]?.provider ?? fail("BoundOutputAuthorityConflict", m.name)
      entries.push(
        Object.freeze({
          provider,
          path: pathFor(path, reason),
          key,
          keyId: keyId(options, marker.resource, key, provider),
        }),
      )
      return key
    })
  }
  if (m.site.kind === "Provider") return fail("InvalidWorkOutcome", m.name)
  const schema = (s: Schema.Constraint) => Schema.make<Schema.Top>(s.ast)
  if (Exit.isSuccess(exit)) {
    const success =
      m.site.kind === "Child" ? schema(m.site.spec.output) : (m.successPlan?.durable ?? Schema.Void)
    if (!Schema.is(success)(exit.value)) return fail("InvalidWorkOutcome", m.name)
    collect(m.successPlan, exit.value)
  } else {
    if (!Cause.isCause(exit.cause) || !exit.cause.reasons.length) return fail("InvalidWorkCause", m.name)
    const failure = m.site.kind === "Child" ? schema(m.site.spec.error) : (m.failure ?? Schema.Never)
    const defect = Cause.hasDies(exit.cause)
    for (const [index, r] of exit.cause.reasons.entries()) {
      if (!Cause.isFailReason(r)) continue
      if (!Schema.is(failure)(r.error)) return fail("InvalidWorkFailure", m.name)
      if (m.errorPlan?.uses.length && Schema.is(m.errorPlan.durable)(r.error)) {
        if (defect) return fail("DefectCannotCarryOutputs", m.name)
        collect(m.errorPlan, r.error, index)
      }
    }
  }
  return Object.freeze(entries)
}

export function verify(
  m: Mount,
  member: Member,
  exit: Exit.Exit<unknown, unknown>,
  supplied: readonly Output[],
  options: Options,
) {
  const expected = manifest(m, member, exit, options)
  const reject = () => fail("BoundOutputAuthorityConflict", m.name)
  if (!expected.length || !Array.isArray(supplied) || supplied.length !== expected.length) return reject()
  const byPath = new Map(expected.map((e) => [address(e), e]))
  if (byPath.size !== expected.length) return reject()
  for (const row of supplied) {
    const id = address(row),
      e = byPath.get(id)
    if (!e || (row.keyId !== undefined && e.keyId !== row.keyId)) return reject()
    if (!Object.is(e.key, row.key)) {
      const use = m.uses.find(
        (u) => u.direction === "Output" && member.bindings?.[useKey(u)]?.provider === e.provider,
      )
      if (!use || keyId(options, use.source, row.key, e.provider) !== e.keyId) return reject()
    }
    byPath.delete(id)
  }
  return expected
}
