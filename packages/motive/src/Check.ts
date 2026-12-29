import { domain } from "./MatchDomain.js"
import { possible } from "./Configuration.js"
import * as Guard from "./Guard.js"
import { familyReadsOf } from "./Query.js"
import * as State from "./State.js"
import * as Component from "./Component.js"
import * as Resource from "./Resource.js"
import * as Occurrence from "./Occurrence.js"
import { model } from "./Declaration.js"
import { name as eventName } from "./Event.js"
import type { RecordEdge } from "./Rules.js"
import {
  compile,
  inside,
  entryPath,
  guaranteed,
  ruleName,
  useKey,
  workKey,
  stateKey,
  eventKey,
} from "./Compile.js"
import type { Action, Chart, Edge, Node, Program, Scope } from "./Compile.js"
import { Violation, isRecord } from "./Types.js"

export interface Issue {
  readonly _tag: string
  readonly path: string
  readonly detail: string
}
function required(n: Node) {
  return Object.values(State.definition(n.ref).struct.fields).some(
    (s) => !s.ast.context?.isOptional && !s.ast.context?.constructorDefault,
  )
}
export interface Options {
  /** Report private listeners without a raise or mounted Activity send. */
  readonly unsourcedListeners?: boolean
  /** Report a trigger already handled unconditionally by an earlier rule on the same state. */
  readonly shadowedHandlers?: boolean
  /** Report unguarded `always` rules that target their own state. */
  readonly unconditionalSelfLoops?: boolean
}
/** Inspect declarations without evaluating guards or producers.
 * @deprecated `Statechart.make` validates the graph during construction. Use
 * `analyzeChart` from `@radiantops/motive-lint/graph` for optional diagnostics.
 * Retained for 0.1.x callers. */
export function issues(chart: Chart, options: Options = {}): readonly Issue[] {
  const out: Issue[] = []
  function issue(law: string, n: Pick<Node, "path">, detail = "") {
    out.push(Object.freeze({ _tag: law, path: n.path, detail }))
  }
  // Compilation refuses these declarations before it can return a Program.
  // Collect all affected sites, including those introduced by an extension.
  function providers(rows: readonly RecordEdge[], path: string) {
    for (const row of rows) {
      if (row.phase === "extension") providers(row.branches, path)
      const site = row.mounted?.unit
      if (site?.kind !== "Provider") continue
      const options = isRecord(row.producer) ? row.producer : {}
      if (site.source.classification) {
        if (options.discipline === undefined)
          issue("ResourceProviderDisciplineRequired", { path }, site.name)
      } else if ("discipline" in options)
        issue("UnclassifiedProviderCannotTakeDiscipline", { path }, site.name)
    }
  }
  for (const [ref, rows] of model(chart).rules) providers(rows, chart.paths.get(ref)!)
  if (out.length) return Object.freeze(out)
  const program = compile(chart)
  const { nodes, mounts, initial, init, requirements, bindings } = program
  const sources = options.unsourcedListeners ? new Set(chart.accepts.map(eventName)) : undefined
  const listeners = new Set<string>()
  for (const n of nodes) for (const key of Object.keys(n.dispatch)) listeners.add(key)
  if (!init)
    for (const id of initial) if (required(nodes[id]!)) issue("InitiallyEnteredStatesNeedSeeds", nodes[id]!)
  const canSettle = new Set<number>()
  const producers = new Map<string, { owner: number; required: boolean }>()
  const add = (key: string, owner: number, required: boolean) => producers.set(key, { owner, required })
  for (let j = nodes.length - 1; j >= 0; j--) {
    const n = nodes[j]!
    if (
      (n.kind === "Compound" && n.children.some((c) => ["Done", "Error"].includes(nodes[c]!.kind))) ||
      (n.kind === "Parallel" && n.children.every((c) => canSettle.has(c)))
    )
      canSettle.add(j)
  }
  for (const n of nodes) {
    const parent = nodes[n.parent]
    const structural = parent?.kind === "Parallel" && canSettle.has(n.parent)
    if (parent && canSettle.has(n.index)) {
      if (n.kind === "Parallel" || n.children.some((c) => nodes[c]!.kind === "Done"))
        add(stateKey(n.index, "Done"), n.index, !structural)
      if (n.children.some((c) => nodes[c]!.kind === "Error"))
        add(stateKey(n.index, "Error"), n.index, !structural)
    }
    if (n.fallback) {
      const h = n.fallback
      familyReads(h.producer, h.scope)
      for (const step of h.actions) {
        action(step, parent!)
        if (step.kind === "update" && !inside(nodes, n.parent, step.index))
          issue("HistoryUpdateRequiresAncestor", n, nodes[step.index]!.path)
      }
      for (const i of entryPath(nodes, n.parent, [h.target]))
        if (required(nodes[i]!) && (i !== h.target || h.producer === undefined))
          issue("HistoryFallbackNeedsProducer", n, nodes[i]!.path)
      if (h.depth === "Shallow")
        for (const c of parent!.children) {
          for (const i of entryPath(nodes, c, [c]))
            if (required(nodes[i]!)) issue("ShallowHistoryRequiresDefault", n, nodes[i]!.path)
        }
    }
  }
  const mounted = new Map<object, ReturnType<typeof Component.usesOfWork>[]>()
  const definitions = new Map<string, object>()
  for (const m of mounts) {
    const n = nodes[m.owner]!,
      s = m.site
    familyReads(m.input, m.scope)
    familyReads(m.options.capacity, m.scope)
    familyReads(m.declaration.retryInput, m.scope)
    for (const a of m.declaration.attenuation) familyReads(a.value, m.scope)
    const use = Component.usesOfWork(n.ref, s)
    const uses = mounted.get(s) ?? []
    if (uses.some((other) => Component.sameUses(other, use))) issue("OccurrenceMountsAtMostOnce", n, m.name)
    mounted.set(s, [...uses, use])
    if (s.kind === "Provider") {
      if (!Resource.isSite(s)) issue("ResourceSiteRequired", n, m.name)
      const discipline = m.options.discipline
      if (
        discipline !== undefined &&
        (!isRecord(discipline) ||
          !["fifo", "strictPriority", "boundedPriority", "weightedFair"].includes(discipline._tag) ||
          (discipline._tag === "boundedPriority" &&
            (!Number.isSafeInteger(discipline.maximumOvertakes) || discipline.maximumOvertakes < 0)))
      )
        issue("InvalidResourceDiscipline", n, m.name)
      if (discipline?._tag === "weightedFair") {
        const classes = s.source.classification?.names ?? []
        if (
          !isRecord(discipline.weights) ||
          Object.keys(discipline.weights).length !== classes.length ||
          classes.some(
            (k) =>
              !Object.hasOwn(discipline.weights, k) ||
              !Number.isSafeInteger(discipline.weights[k]) ||
              discipline.weights[k]! < 1,
          )
        )
          issue("ResourceWeightsMustCoverClasses", n, m.name)
      }
      if (
        typeof m.options.capacity === "number" &&
        (!Number.isSafeInteger(m.options.capacity) || m.options.capacity < 0)
      )
        issue("InvalidCapacity", n, m.name)
      continue
    }
    const def = Occurrence.origin(s)
    for (const name of m.sends ?? []) {
      sources?.add(name)
      if (!listeners.has(eventKey(name))) issue("ActivitySendNeedsListener", n, name)
    }
    if (s.kind !== "Child") {
      const name = s.kind + "." + m.tag
      if (definitions.has(name) && definitions.get(name) !== def) issue("ConflictingDefinition", n, name)
      definitions.set(name, def)
    }
    if (m.declaration.retry) {
      const key = "Retry." + m.declaration.retry.name
      if (definitions.has(key) && definitions.get(key) !== m.declaration.retry)
        issue("ConflictingDefinition", n, key)
      definitions.set(key, m.declaration.retry)
    }
    if (m.mode !== "single" && m.input === undefined) issue("FamilyNeedsMembership", n, m.name)
    if (m.mode === "single" && !s.spec.input && m.input !== undefined)
      issue("InputlessMountCannotTakeProducer", n, m.name)
    const single = m.mode === "single",
      batch = m.mode === "batch"
    const succeeds =
      s.kind === "Timer" || (s.kind === "Activity" ? s.spec.success : s.spec.output).ast._tag !== "Never"
    const fails =
      s.kind !== "Timer" &&
      ((s.spec.error !== undefined && s.spec.error.ast._tag !== "Never") ||
        (s.kind === "Activity" && m.uses.length > 0))
    add(workKey(m.index, single ? "Done" : "MemberDone"), m.owner, single && succeeds)
    if (s.kind !== "Timer") {
      add(workKey(m.index, single ? "Error" : "MemberError"), m.owner, !batch && fails)
      add(workKey(m.index, single ? "Defect" : "MemberDefect"), m.owner, false)
    }
    if (batch) add(workKey(m.index, "Done"), m.owner, true)
    if (m.mode === "each")
      for (const k of ["MemberAdded", "MemberRemoved", "Settled", "Empty"])
        add(workKey(m.index, k), m.owner, false)
    for (const name of m.subscriptions) add(workKey(m.index, "Emit", name), m.owner, false)
    const slots = new Set<string>()
    for (const slot of m.declaration.slots) {
      if (slots.has(slot.name) || !m.uses.some((u) => u.source === slot.source && u.slot === slot.name))
        issue("InvalidResourceSlot", n, slot.name)
      slots.add(slot.name)
    }
    if (s.kind === "Child") {
      for (const [slot, source] of m.declaration.bindings) {
        if (
          !Resource.isSlot(slot) ||
          !(Resource.isSlot(source) || Resource.isSite(source)) ||
          slots.has(slot.name) ||
          source.source !== slot.source ||
          !s.spec.slots?.some((x) => x.slot === slot)
        )
          issue("InvalidChildSlotBinding", n, slot.name)
        slots.add(slot.name)
        if (
          source.kind === "Provider" &&
          !m.uses.some((u) => u.slot === slot.name && bindings[m.index]![useKey(u)] !== undefined)
        )
          issue("BoundProviderMustBeActive", n, slot.name)
      }
      for (const d of s.spec.slots ?? [])
        if (!slots.has(d.slot.name)) issue("ChildResourceSlotMustBeBound", n, d.slot.name)
      for (const a of m.declaration.attenuation)
        if (
          !a.ref.source.scope ||
          !m.uses.some(
            (u) =>
              u.source === a.ref.source &&
              u.direction === "Input" &&
              (a.ref.kind !== "Slot" || u.slot === a.ref.name),
          )
        )
          issue("ResourceCannotBeAttenuated", n, a.ref.name)
      for (const u of m.uses) {
        const scopes = m.declaration.attenuation.filter(
          (a) => a.ref.source === u.source && (a.ref.kind !== "Slot" || a.ref.name === u.slot),
        )
        if (u.source.scope && u.direction === "Input" && scopes.length !== 1)
          issue("ChildInputMustBeAttenuated", n, u.source.tag)
        if (u.direction === "Output" && scopes.length) issue("ResourceCannotBeAttenuated", n, u.source.tag)
      }
    }
  }
  type Proof = (owner: number) => boolean
  function familyReads(value: unknown, scope: Scope, proof?: Proof) {
    const n = nodes[scope.owner]!
    for (const read of familyReadsOf(value)) {
      const m = mounts[scope.locate(read.subject)]!
      if (read.kind === "each" && !guaranteed(nodes, n.index, m.owner) && !proof?.(m.owner))
        issue("StrictReadMustBeProvablyActive", n, m.name)
    }
  }
  // Short-circuiting AND proves earlier clauses to later ones. In OR, only
  // proofs established independently by every alternative survive.
  function guard(g: unknown, scope: Scope, prior: Proof = () => false): Proof {
    const n = nodes[scope.owner]!
    if (!Guard.isGuard(g)) {
      if (isRecord(g) && "operator" in g) issue("StructuralGuardRequired", n)
      familyReads(g, scope, prior)
      return prior
    }
    if ("items" in g) {
      if (g.operator === "or") {
        const proofs = g.items.map((item) => guard(item, scope, prior))
        return (owner) => proofs.every((proof) => proof(owner))
      }
      for (const item of g.items) prior = guard(item, scope, prior)
      return prior
    }
    if (g.operator === "not") {
      guard(g.clause, scope, prior)
      return prior
    }
    const index = scope.resolve(g.state)
    if (g.operator === "present" && guaranteed(nodes, n.index, index))
      issue(g.expected ? "ActiveGuardIsVacuous" : "InactiveGuardIsImpossible", n, nodes[index]!.path)
    if (g.operator === "done" && !producers.has(stateKey(index, "Done")) && index !== 0)
      issue("StateCannotComplete", n, nodes[index]!.path)
    if (g.operator === "present" && !g.expected) return prior
    return (owner) => prior(owner) || guaranteed(nodes, index, owner)
  }
  function action(a: Action, n: Node, e?: Edge, proof?: Proof) {
    familyReads(a.input, a.scope, proof)
    if (a.kind === "raise" && a.event) {
      const name = eventName(a.event)
      sources?.add(name)
      if (!listeners.has(eventKey(name))) issue("RaisedEventNeedsListener", n, name)
    } else if (a.kind === "update") {
      const i = a.index
      if (!guaranteed(nodes, n.index, i)) issue("UpdateTargetMustBeActive", n, nodes[i]!.path)
      if (e && e.domain !== -2 && e.domain !== i && inside(nodes, i, e.domain))
        issue("UpdateTargetMustRemainActive", n, nodes[i]!.path)
    } else if (a.kind === "escalate") {
      if (
        !e ||
        e.targets.length ||
        e.supplies.length ||
        e.reentry ||
        e.actions.length !== 1 ||
        e.triggers.some(
          (k) => !k.startsWith("d:") && !/^s:\d+:Error$|^w:\d+:(Member)?(Error|Defect):$/.test(k),
        )
      )
        issue("EscalationRequiresCause", n)
    } else if (
      a.kind === "restart" ||
      a.kind === "cancel" ||
      a.kind === "send" ||
      a.kind === "acknowledge"
    ) {
      const m = mounts[a.index]!
      if (!inside(nodes, n.index, m.owner)) issue("ActionRequiresAncestorMount", n, m.name)
      if (a.kind === "acknowledge" && (m.site.kind !== "Provider" || !m.site.source.evidence))
        issue("EraseOnAcknowledgedRequired", n, m.name)
      if (
        (a.kind === "restart" || a.kind === "cancel") &&
        m.site.kind !== "Timer" &&
        !(m.site.kind === "Activity" && m.mode === "each")
      )
        issue("UnsupportedControl", n, m.name)
    }
  }
  // A completion is possible only in configurations that can produce it.
  // For a Compound this rules out all its non-terminal alternatives.
  function witness(
    key: string,
    owner: number,
    also: readonly number[] = [],
    inactive: readonly number[] = [],
  ) {
    return possible(nodes, {
      active: [owner, ...also],
      inactive,
      ...(key.startsWith("s:") ? (key.endsWith(":Done") ? { done: [owner] } : { failed: [owner] }) : {}),
    })
  }
  function canReach(key: string, owner: number, n: Node) {
    // Dispatch climbs from *each* live leaf. A peer with no nearer listener
    // can still select the ancestor, even if the producer handles its own event.
    for (let j = n.index; j <= n.last; j++) {
      const leaf = nodes[j]!
      if (leaf.children.length || leaf.kind === "History") continue
      if (
        leaf.ancestors.some(
          (i) =>
            i !== n.index && inside(nodes, i, n.index) && nodes[i]!.dispatch[key]?.some((e) => e.total),
        )
      )
        continue
      if (witness(key, owner, [j])) return true
    }
    return false
  }
  const covered = new Map<string, number[]>()
  for (const n of nodes) {
    const seen = new Set<Edge>()
    const choices = new Map<number, Edge[]>()
    for (const a of [...n.actions.entry, ...n.actions.exit]) action(a, n)
    for (const [key, edges] of Object.entries(n.dispatch)) {
      if (key.startsWith("w:") || key.startsWith("s:")) {
        const producer = producers.get(key)
        if (!producer) issue("ListenerNeedsProducer", n, ruleName(program, key))
        else if (!witness(key, producer.owner, [n.index]))
          issue("ListenerCannotBeActive", n, ruleName(program, key))
        else {
          if (edges.some((e) => e.total)) covered.set(key, [...(covered.get(key) ?? []), n.index])
          if (!canReach(key, producer.owner, n)) issue("ListenerAlwaysPreempted", n, ruleName(program, key))
        }
      }
      if (key.startsWith("d:")) {
        const scope = Number(key.slice(2))
        if (
          !inside(nodes, scope, n.index) ||
          !mounts.some(
            (m) => (m.site.kind === "Child" || m.site.kind === "Activity") && inside(nodes, m.owner, scope),
          )
        )
          issue("DefectScopeNeedsProducer", n, ruleName(program, key))
      }
      if (
        (key.startsWith("d:") || /^w:\d+:(Member)?Defect:$/.test(key)) &&
        new Set(edges.map((e) => e.position)).size > 1
      )
        issue("DuplicateDefectListener", n, ruleName(program, key))
      if (options.shadowedHandlers) {
        // A match compiles to several arms at the same rule position.
        const first = edges.find((edge) => edge.total)
        if (first)
          for (const edge of edges)
            if (edge.position > first.position && !edge.branch)
              issue(
                "ShadowedHandler",
                n,
                `${ruleName(program, key)} in rule ${edge.position + 1} is already handled by rule ${first.position + 1}`,
              )
      }
      for (const edge of edges) {
        if (seen.has(edge)) continue
        seen.add(edge)
        const same = choices.get(edge.position) ?? []
        same.push(edge)
        choices.set(edge.position, same)
        if (!key && !edge.targets.length && !edge.guards.length) issue("AlwaysNeedsTargetOrGuard", n)
        if (
          options.unconditionalSelfLoops &&
          !key &&
          edge.total &&
          edge.branch === undefined &&
          edge.targets.length === 1 &&
          edge.targets[0] === n.index
        )
          issue(
            "UnconditionalSelfLoop",
            n,
            `always targets ${n.path || chart.name}. Add a guard or wait for an event.`,
          )
        const proof = edge.guards.length ? guard(edge.guards[0], edge.scope) : undefined
        for (const a of edge.actions) action(a, n, edge, proof)
        const provided = new Set<number>()
        for (const [i, input] of edge.supplies) {
          familyReads(input, edge.scope, proof)
          if (provided.has(i)) issue("DuplicateEntryProducer", n, nodes[i]!.path)
          if (!edge.entries.includes(i)) issue("TransitionPropsTargetMustBeEntered", n, nodes[i]!.path)
          provided.add(i)
        }
        const fallback = nodes[edge.history]?.fallback
        for (const i of edge.entries)
          if (
            !provided.has(i) &&
            required(nodes[i]!) &&
            !(fallback?.target === i && fallback.producer !== undefined)
          )
            issue("TargetOfFieldedStateNeedsProducer", n, nodes[i]!.path)
      }
    }
    for (const alternatives of choices.values()) {
      const tagged = alternatives.some((a) => a.labels)
      if (alternatives.length === 1 && !tagged) continue
      const fallback = alternatives.find((a) => !a.labels && !a.guards.length && !a.required.length)
      // The first fallback must also be the last arm, ruling out a second fallback.
      if (fallback ? fallback !== alternatives.at(-1) : !tagged) issue("BranchesMustBeTotal", n)
      if (!tagged) continue
      const first = alternatives[0]!
      const tags = domain(nodes, mounts, first.triggers)
      if (!tags) {
        if (!fallback)
          issue("MatchMustBeExhaustive", n, "decoded payload needs a required literal _tag on every case")
        continue
      }
      for (const arm of alternatives)
        for (const tag of arm.labels ?? []) if (!tags.delete(tag)) issue("UnknownMatchTag", n, tag)
      if (!fallback && tags.size) issue("MatchMustBeExhaustive", n, [...tags].join(", "))
    }
  }
  for (const [key, p] of producers)
    if (p.required && witness(key, p.owner, [], covered.get(key)))
      issue(
        key.startsWith("s:") ? "StateCompletionNeedsHandler" : "WorkOutcomeNeedsHandler",
        nodes[p.owner]!,
        ruleName(program, key),
      )
  for (const requirement of requirements)
    if (requirement.reason === "Ambiguous")
      issue(
        "AmbiguousResourceProvider",
        nodes[mounts[requirement.mount]!.owner]!,
        requirement.candidatePaths.join(", "),
      )
  if (sources)
    for (const n of nodes)
      for (const key of Object.keys(n.dispatch))
        if (key.startsWith("e:") && !sources.has(key.slice(2)))
          issue("ListenerMustHaveSource", n, key.slice(2))
  return Object.freeze(out)
}
/** Return the compiled program or throw a Violation with all findings.
 * @deprecated `Statechart.make` already validates the graph. Use `@radiantops/motive-lint`
 * for optional diagnostics or `compile` from `@radiantops/motive/driver` for the program.
 * Retained for 0.1.x callers. */
export function check(chart: Chart, options?: Options): Program {
  const errors = issues(chart, options)
  if (errors.length)
    throw new Violation(
      errors[0]!._tag,
      errors.map((i) => i.path + " " + i._tag + " " + i.detail).join(", "),
      errors,
    )
  return compile(chart)
}
