import { Exit, Option } from "effect"
import type { Program, Scope } from "./Compile.js"
import * as State from "./State.js"
import type * as Query from "./Query.js"
import * as Snapshot from "./Snapshot.js"
import { fail, isRecord } from "./Types.js"
export interface Source extends Snapshot.Identity {
  readonly program: Program
  readonly data: Snapshot.Data
  readonly work: Snapshot.Work
  readonly ancestors: readonly Snapshot.Identity[]
  readonly depth: number
}
export function reader(s: Source, scope: Scope, event?: unknown, snapshot = false) {
  return (q: Query.Step): unknown => {
    const subject = q.subject
    if (q.kind === "event") return event ?? fail("QueryEventReadRequiresStepContext")
    if (q.kind === "depth") {
      if (!isRecord(subject) || !subject.recursive || subject.recursive !== s.program.chart.spec.recursive)
        return fail("ContractDepthRequiresRecursiveGroup")
      return s.depth
    }
    if (q.kind === "ancestry") {
      if (subject === "instanceId") return s.instanceId
      if (subject === "rootInstanceId") return s.ancestors[0]?.instanceId ?? s.instanceId
      if (subject === "ancestryDepth") return s.ancestors.length
      return Object.freeze([
        ...s.ancestors,
        Object.freeze({ chartName: s.chartName, instanceId: s.instanceId }),
      ])
    }
    if (q.kind === "each" || q.kind === "optionEach") {
      const i = scope.locate(subject)
      const c = s.work[i]
      if (q.kind === "optionEach") return c ? Option.some(Snapshot.readMembers(c)) : Option.none()
      return c
        ? Snapshot.readMembers(c)
        : fail("StrictEachReadRequiresMountedSite", s.program.mounts[i]!.name)
    }
    if (!State.isClass(subject)) return fail("InvalidQuerySubject", q.kind)
    const i = scope.resolve(subject)
    const n = s.program.nodes[i]!
    if (q.kind === "optional") return Option.fromUndefinedOr(s.data[i])
    if (q.kind === "done") {
      const e = Snapshot.terminal(s.program, s.data, i)
      return e !== undefined && Exit.isSuccess(e)
    }
    const get = (j: number) =>
      s.data[j] ??
      fail(
        snapshot ? "SnapshotStrictReadRequiresActiveState" : "StrictReadRequiresActiveState",
        s.program.nodes[j]!.path,
      )
    const state = get(i)
    if (q.kind === "substate") {
      if (n.kind !== "Compound") return fail("HierarchyReadRequiresExpectedStateKind")
      const index = n.children.find((c) => s.data[c] !== undefined)
      return index === undefined ? fail("ExpectedActiveChild", n.path) : get(index)
    }
    if (q.kind === "substates") {
      if (n.kind !== "Parallel") return fail("HierarchyReadRequiresExpectedStateKind")
      return Object.freeze(Object.fromEntries(n.children.map((c) => [s.program.nodes[c]!.tag, get(c)])))
    }
    return state
  }
}
export function snapshotArgs(chart: Program["chart"], frame: Snapshot.Frame, at: State.Ref = chart.root) {
  if (frame.program.chart !== chart) fail("SnapshotMustBelongToChart")
  const owner = frame.program.resolve(at)
  return reader(
    {
      program: frame.program,
      data: frame.data,
      work: frame.work,
      ancestors: frame.facets.ancestors,
      depth: frame.facets.depth,
      chartName: chart.name,
      instanceId: frame.instanceId,
    },
    {
      owner,
      resolve: frame.program.nodes[owner]!.resolve,
      locate: (site) => frame.program.locate(site, owner),
    },
    undefined,
    true,
  )
}
export function evaluateSnapshot<A>(
  query: Query.Of<A, unknown, unknown, unknown, unknown>,
  read: ReturnType<typeof reader>,
): A {
  return query.run(read)
}
