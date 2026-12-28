import type { Node, Program } from "./Compile.js"
import * as Guard from "./Guard.js"
import { fail } from "./Types.js"

interface Constraints {
  readonly active: readonly number[]
  readonly inactive?: readonly number[]
  readonly done?: readonly number[]
  readonly failed?: readonly number[]
  readonly unfinished?: readonly number[]
}

const open = 1,
  success = 2,
  failure = 4
/** Decide existence in the tree, without enumerating a Cartesian product of
 * regions or executing user code. The three bits are possible outcomes when
 * this node is selected. In particular a final grandchild is not a final child. */
export function possible(nodes: readonly Node[], constraints: Constraints) {
  const must = new Set<number>([0])
  const absent = new Set(constraints.inactive)
  const done = new Set(constraints.done)
  const failed = new Set(constraints.failed)
  const unfinished = new Set(constraints.unfinished)
  for (const id of [...constraints.active, ...done, ...failed])
    for (const ancestor of nodes[id]!.ancestors) must.add(ancestor)
  const states = new Uint8Array(nodes.length)
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]!
    if (absent.has(i) || node.kind === "History") {
      if (must.has(i)) return false
      continue
    }
    let outcomes = 0
    switch (node.kind) {
      case "Done":
        outcomes = success
        break
      case "Error":
        outcomes = failure
        break
      case "Atomic":
        outcomes = open
        break
      case "Compound": {
        const required = node.children.filter((c) => must.has(c))
        if (required.length > 1) return false
        for (const c of required.length ? required : node.children) {
          const child = nodes[c]!
          if (states[c])
            outcomes |= child.kind === "Done" ? success : child.kind === "Error" ? failure : open
        }
        break
      }
      case "Parallel": {
        if (node.children.every((c) => states[c])) {
          if (node.children.some((c) => states[c]! & open)) outcomes |= open
          if (node.children.every((c) => states[c]! & (success | failure))) outcomes |= success
        }
        break
      }
    }
    if (done.has(i)) outcomes &= success
    if (failed.has(i)) outcomes &= failure
    if (unfinished.has(i)) outcomes &= ~success
    if (!outcomes && must.has(i)) return false
    states[i] = outcomes
  }
  return states[0] !== 0
}

interface Test {
  readonly clause: Guard.Clause
  readonly invert: boolean
}
/** Expand only the alternatives that matter for a perspective. A predicate is
 * opaque and can decline. It can never justify a strict read on its own. */
export function perspective(program: Program, guard: Guard.Structural) {
  function inspect(g: Guard.Clause): boolean {
    if (!Guard.isGuard(g)) {
      if (typeof g?.run !== "function") return fail("StructuralGuardRequired")
      return false
    }
    if ("items" in g) {
      const proved = g.items.map(inspect)
      if (proved.length < 2) return fail("GuardNeedsTwoClauses")
      return g.operator === "or" ? proved.every(Boolean) : proved.some(Boolean)
    }
    if (g.operator === "not") {
      inspect(g.clause)
      return false
    }
    const n = program.nodes[program.resolve(g.state)]!
    if (n.kind === "History") return fail("HistoryCannotBeActive", n.path)
    return g.operator === "done" || g.expected
  }
  if (!inspect(guard)) return fail("GuardMustProveActiveState")
  function visit(pending: readonly Test[], facts: Constraints): boolean {
    if (!pending.length) return possible(program.nodes, facts)
    const [{ clause: g, invert }, ...rest] = pending as readonly [Test, ...Test[]]
    if (!Guard.isGuard(g)) return visit(rest, facts)
    if ("items" in g) {
      const tests = g.items.map((clause) => ({ clause, invert }))
      return (g.operator === "or") !== invert
        ? tests.some((test) => visit([test, ...rest], facts))
        : visit([...tests, ...rest], facts)
    }
    if (g.operator === "not") return visit([{ clause: g.clause, invert: !invert }, ...rest], facts)
    const field =
      g.operator === "done"
        ? invert
          ? "unfinished"
          : "done"
        : g.expected !== invert
          ? "active"
          : "inactive"
    const next = { ...facts, [field]: [...(facts[field] ?? []), program.resolve(g.state)] }
    return visit(rest, next)
  }
  if (!visit([{ clause: guard, invert: false }], { active: [] }))
    fail("ImpossiblePerspective", "chart.when(guard) describes an impossible chart configuration")
}
