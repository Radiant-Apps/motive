import type { Action, Edge, Mount, Node, Program } from "./Compile.js"
import { useKey } from "./Compile.js"
import { isRelative, name } from "./Event.js"
import { isGuard } from "./Guard.js"
import { digest } from "./Identity.js"
import { isQuery } from "./Query.js"
import type { Slot } from "./Resource.js"
import { isRecord } from "./Types.js"

const digests = new WeakMap<Program, string>()

/** What each field adds to the digest, or a text that says why it adds nothing.
 * Every field must be listed, so a new one does not compile until it is decided. */
type Fields<A> = { readonly [K in keyof A]-?: string | ((value: A[K]) => unknown) }

function read<A extends object>(row: A, fields: Fields<A>): readonly unknown[] {
  const taken: unknown[] = []
  for (const key in fields) {
    // A pair is an array, and another library can add to the prototype of those.
    if (!Object.hasOwn(fields, key)) continue
    const field = fields[key]
    if (typeof field !== "string") taken.push(field(row[key]))
  }
  return taken
}
type Plain = string | number | boolean | undefined
/** Only for a plain value. An object has fields of its own to decide about. */
const same = (value: Plain | readonly Plain[]) => value
const present = (value: unknown) => value !== undefined
const computed = (value: unknown) => typeof value === "function" || isQuery(value)
/** For a list whose order means nothing, so that an author can change it. */
const unordered = (rows: readonly (Plain | readonly unknown[])[]) =>
  rows.map((row) => JSON.stringify(row)).sort()

const action = (a: Action) =>
  read(a, {
    scope: "its addresses have been resolved",
    kind: same,
    index: same,
    event: (event) => event && name(event),
    // Only a member of a family can be named here. All other input is computed.
    input: (input) => computed(input) || (isRecord(input) ? { ref: input.ref } : input),
  })
const actions = (list: readonly Action[]) => list.map(action)

const slot = (s: Slot) =>
  read(s, { kind: "only a slot is read here", name: same, source: (resource) => resource.tag })

/** The text of a function changes with every build, so only note that it is there. */
function guard(scope: Edge["scope"], value: unknown): unknown {
  if (!isGuard(value)) return "function"
  switch (value.operator) {
    case "present":
      return read(value, { operator: same, state: scope.resolve, expected: same })
    case "done":
      return read(value, { operator: same, state: scope.resolve })
    case "not":
      return read(value, { operator: same, clause: (clause) => guard(scope, clause) })
    case "and":
    case "or":
      return read(value, { operator: same, items: (items) => items.map((item) => guard(scope, item)) })
    default:
      return value satisfies never
  }
}

const edge = (e: Edge) =>
  read(e, {
    scope: "the guard records its resolved states",
    position: same,
    branch: same,
    triggers: unordered,
    domain: same,
    targets: unordered,
    entries: same,
    // Without a supplier, the state starts from its own defaults.
    supplies: (supplies) =>
      unordered(supplies.map((supply) => read(supply, [same, "a pair always has its producer"]))),
    reentry: same,
    labels: (labels) => labels && unordered(labels),
    required: unordered,
    guards: (guards) => guards.map((value) => guard(e.scope, value)),
    actions,
    source: "the edge is listed under its state",
    history: "it is the target of that kind",
    total: "it follows from the guards and alternatives",
  })

const state = (node: Node) =>
  read(node, {
    // The root has an empty path, so only its tag tells it from another root.
    tag: same,
    path: same,
    parent: same,
    kind: same,
    initials: same,
    fallback: (fallback) =>
      fallback &&
      read(fallback, {
        scope: "its addresses have been resolved",
        depth: same,
        target: same,
        producer: present,
        actions,
      }),
    actions: (own) => read(own, { entry: actions, exit: actions }),
    // An edge is stored under each of its triggers.
    dispatch: (dispatch) =>
      [...new Set(Object.values(dispatch).flat())]
        .sort((a, b) => a.position - b.position || (a.branch ?? 0) - (b.branch ?? 0))
        .map(edge),
    index: "it is the place in the list",
    ref: "it is the class, and its fields are a schema",
    id: "a stable ID is the state's name in saved data, not in its rules",
    last: "it follows from the parents",
    children: "they follow from the parents",
    ancestors: "they follow from the parents",
    bookmarks: "they follow from the parents and kinds",
    mounts: "each one names its owner",
    build: "it is made from the schema",
    patch: "it is made from the schema",
    resolve: "it is made by the compiler",
  })

const work = (program: Program, mount: Mount) =>
  read(mount, {
    scope: "the bindings record the chosen providers",
    owner: same,
    // The definition of the work. Three of its parts have fields of their own below.
    site: (site) => site.kind,
    name: same,
    mode: same,
    tag: same,
    input: (input) => mount.site.kind !== "Provider" && present(input),
    options: (options) =>
      read(options, {
        capacity: computed,
        profile: "it is a setting of the Resource",
        exclusive: "it is a setting of the Resource",
        discipline: "it is a setting of the Resource",
      }),
    declaration: (declaration) =>
      read(declaration, {
        slots: (slots) => unordered(slots.map(slot)),
        bindings: (bindings) =>
          unordered(
            bindings.map((binding) =>
              read(binding, [
                slot,
                // Two pools can have the same name, so take the number of the chosen one.
                (source) => (source.kind === "Slot" ? slot(source) : pool(program, mount, binding[0])),
              ]),
            ),
          ),
        attenuation: (limits) =>
          unordered(
            limits.map((limit) =>
              read(limit, {
                // Without a slot, a limit holds for its Resource, whichever pool names it.
                ref: (ref) => (ref.kind === "Slot" ? slot(ref) : ref.source.tag),
                value: computed,
              }),
            ),
          ),
        retry: (retry) => retry?.name,
        retryInput: present,
        // A component puts its name before the relative events of its Activities.
        // A state of the same name does not, and both have the same path.
        prefix: (prefix) => (hasRelativeEvents(mount.site) ? prefix : undefined),
        unit: "it is the site of the mount",
      }),
    index: "it is the place in the list",
    id: "it holds the stable ID of the state",
    sends: "they are the definition's events with the prefix",
    emits: "they are the definition's events with the prefix",
    inputPlan: "it is made from the schema",
    successPlan: "it is made from the schema",
    errorPlan: "it is made from the schema",
    failure: "it is made from the schema",
    uses: "they follow from the schemas, the slots and the child's own chart",
    subscriptions: "they follow from the triggers",
  })
const hasRelativeEvents = (site: Mount["site"]) =>
  site.kind === "Activity" && [...(site.spec.sends ?? []), ...(site.spec.emits ?? [])].some(isRelative)
function pool(program: Program, { index, uses }: Mount, { name: chosen }: Slot) {
  const use = uses.find((u) => u.slot === chosen)
  return use && program.bindings[index]![useKey(use)]
}

const rules = (program: Program) =>
  read(program, {
    nodes: (nodes) => nodes.map(state),
    mounts: (mounts) => mounts.map((mount) => work(program, mount)),
    init: present,
    chart: "each step names its chart",
    manifest: "it repeats these and adds schemas, stable IDs, versions, and accepted and emitted events",
    requirements: "they follow from what the work uses and binds",
    providers: "they follow from the work",
    families: "they follow from the work",
    initial: "it follows from the initial states of each state",
    resolve: "it is made by the compiler",
    locate: "it is made by the compiler",
    bindings: "a chosen one is read with its slot, and the others follow from the schemas",
    hasAlways: "it follows from the triggers",
    events: "they say what a caller may send, not what a rule does",
  })

/** A short digest of a chart's states, work and rules, in the order that
 * numbers them. A trace holds only those numbers, so each saved step keeps this
 * to tell a reader whether its own copy of the chart gives them the same
 * meaning. Changing what goes in here, or the order of the fields above, makes
 * every older step unreadable by rule, so do it only with a new meaning for the
 * numbers.
 *
 * It holds the rules as an author writes them, by name, and for each function
 * only that it is there. It leaves out what can change while the rules stay the
 * same: the text of functions, schemas and the Resources in them, stable IDs,
 * the settings of a Resource and the version of a retry. */
export function ruleDigest(program: Program): string {
  const known = digests.get(program)
  if (known !== undefined) return known
  const value = digest(JSON.stringify(rules(program))).slice(0, 16)
  digests.set(program, value)
  return value
}
