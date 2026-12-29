/** Portable anatomy and read-only inspection for the Workbench. */
import { Guard } from "@radiantops/motive"
import {
  compile,
  Delivery,
  eventName,
  FieldCodec,
  Inspection as Evidence,
  ruleDigest,
  ResourceScheduling,
  type Snapshot,
  type Declaration,
  type Decision,
  type Engine,
  type Intent,
  type Mount,
  type Node,
  type Program,
  type ResourceProtocol,
  type Stimulus,
} from "@radiantops/motive/driver"
import { DateTime, Equal, Option, Predicate, Result, Schema, Struct } from "effect"
import { stateFactsInSemanticOrder } from "./ReadModelTraversal.js"
import { Seq as NonNegativeInt } from "./WorkbenchFact.js"

export { stateFactsInSemanticOrder }

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))
const Strings = Schema.Array(Schema.String)
const Owner = Schema.Struct({ chartName: Schema.String, instanceId: Schema.String })

export class ReadModelProjectionError extends Schema.TaggedError<
  ReadModelProjectionError,
  { readonly brand: unique symbol }
>()("ReadModelProjectionError", {
  reason: Schema.Literals([
    "InvalidDocument",
    "InvalidRecord",
    "InvalidWindow",
    "IdentityMismatch",
    "UnknownState",
    "UnknownTransition",
    "ChartMismatch",
    "UnknownMount",
  ]),
  detail: Schema.String,
  seq: Schema.optionalKey(NonNegativeInt),
}) {}

export type Projection<A> = Result.Result<A, ReadModelProjectionError>

// Schema decoding and the joins it protects share one error channel. Indices
// and paths are safe to report. A malformed row's data is never quoted.
function project<A>(read: () => A): Projection<A> {
  return Result.try({
    try: read,
    catch: (error) => {
      if (error instanceof ReadModelProjectionError) return error
      return new ReadModelProjectionError({
        reason: "InvalidRecord",
        detail: Schema.isSchemaError(error) ? error.message : "Unreadable projection evidence",
      })
    },
  })
}

function invalid(reason: ReadModelProjectionError["reason"], detail: string, seq?: number): never {
  throw new ReadModelProjectionError({
    reason,
    detail,
    ...(seq !== undefined && Schema.is(NonNegativeInt)(seq) && { seq }),
  })
}

// Anatomy --------------------------------------------------------------------

export class StepIdentity extends Schema.Class<StepIdentity, { readonly brand: unique symbol }>(
  "ReadModel/StepIdentity",
)({
  ...Owner.fields,
  seq: NonNegativeInt,
}) {}

export class StateIdentity extends Schema.Class<StateIdentity, { readonly brand: unique symbol }>(
  "ReadModel/StateIdentity",
)({
  path: Schema.String,
  id: Schema.String,
  /** Durable checkpoint identity. It can be independent of the authored path. */
  stableId: Schema.optionalKey(Schema.String),
}) {}

export class ActionFact extends Schema.Class<ActionFact, { readonly brand: unique symbol }>(
  "ReadModel/ActionFact",
)({
  kind: Schema.Literals([
    "Update",
    "Emit",
    "Raise",
    "RestartTimer",
    "CancelTimer",
    "RestartActivity",
    "CancelActivity",
    "Send",
    "AcknowledgeResource",
  ]),
  ref: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(Schema.String),
  target: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  resource: Schema.optionalKey(Schema.String),
}) {}

const GuardFields = {
  kind: Schema.Literals([
    "Predicate",
    "Active",
    "Inactive",
    "Done",
    "CompletionPattern",
    "CompletionTags",
    "And",
    "Or",
    "Not",
  ]),
  ref: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  pattern: Schema.Array(
    Schema.Struct({ region: Schema.optionalKey(Schema.String), outcome: Schema.String }),
  ),
  field: Schema.optionalKey(Schema.Literals(["value", "error"])),
  tags: Strings,
}
export interface GuardFactEncoded extends Schema.Struct.Encoded<typeof GuardFields> {
  readonly guards: readonly GuardFactEncoded[]
}
export class GuardFact extends Schema.Class<GuardFact, { readonly brand: unique symbol }>(
  "ReadModel/GuardFact",
)({
  ...GuardFields,
  guards: Schema.Array(Schema.suspend((): Schema.Codec<GuardFact, GuardFactEncoded> => GuardFact)),
}) {}

export const TransitionFamily = Schema.Literals([
  "Ordinary",
  "Timer",
  "InvokeDone",
  "InvokeError",
  "InvokeDefect",
  "InvokeMemberDone",
  "InvokeMemberError",
  "InvokeMemberDefect",
  "ChildDone",
  "ChildError",
  "ChildDefect",
  "ChildrenMemberDone",
  "ChildrenMemberError",
  "ChildrenMemberDefect",
  "StateDone",
  "StateError",
  "HistoryDefault",
  "Defect",
  "ChildEmit",
  "MemberAdded",
  "MemberRemoved",
  "Settled",
  "Empty",
])
export type TransitionFamily = typeof TransitionFamily.Type

export class TransitionIdentity extends Schema.Class<TransitionIdentity, { readonly brand: unique symbol }>(
  "ReadModel/TransitionIdentity",
)({
  sourcePath: Schema.String,
  family: TransitionFamily,
  documentPosition: NonNegativeInt,
  completionOccurrence: Schema.optionalKey(Schema.String),
  traceId: Schema.String,
}) {}

export class TransitionTarget extends Schema.Class<TransitionTarget, { readonly brand: unique symbol }>(
  "ReadModel/TransitionTarget",
)({
  path: Schema.String,
  documentOrder: NonNegativeInt,
  propsRef: Schema.optionalKey(Schema.String),
}) {}

const Selector = Schema.Struct({
  key: Schema.String,
  trigger: Schema.optionalKey(Schema.String),
  family: TransitionFamily,
  completionOccurrence: Schema.optionalKey(Schema.String),
})
type Selector = typeof Selector.Type

const Branch = Schema.Struct({
  kind: Schema.Literals(["External", "Internal"]),
  guard: Schema.optionalKey(GuardFact),
  targets: Schema.Array(TransitionTarget),
  actions: Schema.Array(ActionFact),
  escalates: Schema.Boolean,
  reentry: Schema.optionalKey(Schema.Boolean),
  supplies: Schema.optionalKey(Schema.Array(Schema.Struct({ state: Schema.String, ref: Schema.String }))),
  entries: Schema.optionalKey(Strings),
})
type Branch = typeof Branch.Type

const Movement = Schema.Literals(["Move", "Stay", "Escalate"])
/** What running one outcome does to the machine's states. An atomic state that
 * targets itself without reentering enters nothing, so it stays. A compound
 * one can enter its initial child again, which is a move. */
export type Movement = typeof Movement.Type
/** Classify one outcome. For a rule with `alternatives`, pass the branch, since
 * the targets of the whole rule cannot say what one branch does. */
export function movementOf(outcome: Pick<Branch, "escalates" | "entries" | "targets">): Movement {
  if (outcome.escalates) return "Escalate"
  return (outcome.entries ?? outcome.targets).length > 0 ? "Move" : "Stay"
}

/** A group of triggers and all branches of a match share one trace address.
 * A recorded branch number is an index into `alternatives`. */
export class TransitionFact extends Schema.Class<TransitionFact, { readonly brand: unique symbol }>(
  "ReadModel/TransitionFact",
)({
  identity: TransitionIdentity,
  trigger: Schema.optionalKey(Schema.String),
  selectors: Schema.optionalKey(Schema.Array(Selector)),
  alternatives: Schema.optionalKey(Schema.Array(Branch)),
  ...Branch.fields,
}) {}

export class TimerMountFact extends Schema.Class<TimerMountFact, { readonly brand: unique symbol }>(
  "ReadModel/TimerMountFact",
)({
  kind: Schema.Literals(["Single", "Each"]),
  timer: Schema.String,
  occurrence: Schema.String,
  inputRef: Schema.optionalKey(Schema.String),
  entriesRef: Schema.optionalKey(Schema.String),
}) {}

const RetryRefs = {
  retryRef: Schema.optionalKey(Schema.String),
  retryInputRef: Schema.optionalKey(Schema.String),
}
export class ActivitySiteFact extends Schema.Class<ActivitySiteFact, { readonly brand: unique symbol }>(
  "ReadModel/ActivitySiteFact",
)({
  kind: Schema.Literals(["Single", "Family", "Each"]),
  id: Schema.String,
  src: Schema.String,
  inputRef: Schema.optionalKey(Schema.String),
  ...RetryRefs,
  entriesRef: Schema.optionalKey(Schema.String),
}) {}

export class SingleChildSiteFact extends Schema.Class<
  SingleChildSiteFact,
  { readonly brand: unique symbol }
>("ReadModel/SingleChildSiteFact")({
  kind: Schema.tag("Single"),
  id: Schema.String,
  src: Schema.String,
  ...RetryRefs,
  entriesRef: Schema.optionalKey(Schema.String),
}) {}

export class FamilyChildSiteFact extends Schema.Class<
  FamilyChildSiteFact,
  { readonly brand: unique symbol }
>("ReadModel/FamilyChildSiteFact")({
  kind: Schema.tag("Family"),
  id: Schema.String,
  src: Schema.String,
  ...RetryRefs,
  entriesRef: Schema.String,
}) {}

export const ChildSiteFact = Schema.Union([SingleChildSiteFact, FamilyChildSiteFact])
export type ChildSiteFact = typeof ChildSiteFact.Type

const JsonSchemaDocument = Schema.Struct({
  dialect: Schema.Literal("draft-2020-12"),
  schema: Schema.Json,
  definitions: Schema.JsonObject,
})

export class StateContractsFact extends Schema.Class<StateContractsFact, { readonly brand: unique symbol }>(
  "ReadModel/StateContractsFact",
)({
  facet: JsonSchemaDocument,
  done: Schema.optionalKey(JsonSchemaDocument),
  error: Schema.optionalKey(JsonSchemaDocument),
}) {}

/** The information needed to translate numeric work signals and durable mount ids. */
const MountFact = Schema.Struct({
  index: NonNegativeInt,
  id: Schema.String,
  kind: Schema.Literals(["Activity", "Child", "Timer", "Provider"]),
  mode: Schema.Literals(["single", "batch", "each"]),
  statePath: Schema.String,
  name: Schema.String,
  src: Schema.String,
  subscriptions: Strings,
  resources: Schema.Array(
    Schema.Struct({
      resource: Schema.String,
      direction: Schema.Literals(["Input", "Output"]),
      slot: Schema.optionalKey(Schema.String),
    }),
  ),
  ...RetryRefs,
})
type MountFact = typeof MountFact.Type

export class StateAnatomy extends Schema.Class<StateAnatomy, { readonly brand: unique symbol }>(
  "ReadModel/StateAnatomy",
)({
  initialPaths: Strings,
  history: Schema.optionalKey(Schema.Literals(["Shallow", "Deep"])),
  contracts: Schema.optionalKey(StateContractsFact),
  entry: Schema.Array(ActionFact),
  exit: Schema.Array(ActionFact),
  transitions: Schema.Array(TransitionFact),
  timerMounts: Schema.Array(TimerMountFact),
  activitySites: Schema.Array(ActivitySiteFact),
  childSites: Schema.Array(ChildSiteFact),
  mounts: Schema.optionalKey(Schema.Array(MountFact)),
}) {}

const StateFields = {
  identity: StateIdentity,
  parentPath: Schema.optionalKey(Schema.String),
  documentOrder: NonNegativeInt,
  kind: Schema.Literals(["Atomic", "Compound", "Parallel", "Done", "Error", "History"]),
  containmentRole: Schema.Literals(["State", "Region"]),
  anatomy: StateAnatomy,
}
export interface StateFactEncoded extends Schema.Struct.Encoded<typeof StateFields> {
  readonly children: readonly StateFactEncoded[]
}
export class StateFact extends Schema.Class<StateFact, { readonly brand: unique symbol }>(
  "ReadModel/StateFact",
)({
  ...StateFields,
  children: Schema.Array(Schema.suspend((): Schema.Codec<StateFact, StateFactEncoded> => StateFact)),
}) {}

export class StatechartReadModel extends Schema.Class<
  StatechartReadModel,
  { readonly brand: unique symbol }
>("ReadModel/StatechartReadModel")({
  chartName: Schema.String,
  root: StateFact,
  semanticOrder: Strings,
  /** Missing on manually constructed diagrams. Missing authority exposes no commands. */
  accepts: Schema.optionalKey(Strings),
  /** Tells which saved steps ran under these rules. Missing on manually
   * constructed diagrams, which then cannot name the rules of any saved step. */
  rules: Schema.optionalKey(Schema.String),
}) {}

export const StatechartDocument = Schema.Struct({
  formatVersion: Schema.Literal(1),
  chartName: Schema.String,
  root: Schema.toEncoded(StateFact),
  semanticOrder: Strings,
  accepts: Strings,
  rules: Schema.optionalKey(Schema.String),
})
export type StatechartDocument = typeof StatechartDocument.Type

type Edge = Node["dispatch"][string][number]
type Action = Edge["actions"][number]

function required<A>(
  value: A | undefined,
  reason: ReadModelProjectionError["reason"],
  detail: string,
  seq?: number,
): A {
  return value ?? invalid(reason, detail, seq)
}

function pathOf(program: Program, index: number): string {
  return required(program.nodes[index], "UnknownState", String(index)).path
}

function occurrence(mount: Pick<MountFact, "statePath" | "name">): string {
  return mount.statePath === "" ? mount.name : `${mount.statePath}.${mount.name}`
}

function describeMount(program: Program, mount: Mount): MountFact {
  const { retry, retryInput } = mount.declaration
  return {
    index: mount.index,
    id: mount.id,
    kind: mount.site.kind,
    mode: mount.mode,
    name: mount.name,
    src: mount.tag,
    statePath: pathOf(program, mount.owner),
    subscriptions: mount.subscriptions,
    resources: mount.uses.map(({ source, direction, slot }) => ({
      resource: source.tag,
      direction,
      ...(slot !== undefined && { slot }),
    })),
    ...(retry && { retryRef: retry.name }),
    ...(retryInput !== undefined && { retryInputRef: mount.id + "/retry" }),
  }
}

function contracts(node: Node): StateContractsFact {
  const ref = node.ref
  if (!Schema.isSchema(ref)) return invalid("InvalidDocument", node.path)
  const describe = (schema: Schema.Constraint) =>
    Schema.decodeUnknownSync(JsonSchemaDocument)(Schema.toJsonSchemaDocument(schema))
  const facet = describe(ref)
  if (node.kind !== "Done" && node.kind !== "Error") return new StateContractsFact({ facet })
  const field = node.kind === "Done" ? "value" : "error"
  const result =
    Predicate.hasProperty(ref, "fields") && Predicate.hasProperty(ref.fields, field)
      ? ref.fields[field]
      : undefined
  if (!Schema.isSchema(result)) return invalid("InvalidDocument", node.path)
  return new StateContractsFact({
    facet,
    ...(node.kind === "Done" ? { done: describe(result) } : { error: describe(result) }),
  })
}

function guardTree(program: Program, scope: Edge["scope"], g: unknown, ref: string): GuardFact {
  const empty = { tags: [], pattern: [], guards: [] }
  if (!Guard.isGuard(g)) return new GuardFact({ kind: "Predicate", ref, ...empty })
  switch (g.operator) {
    case "present":
    case "done":
      return new GuardFact({
        kind: g.operator === "done" ? "Done" : g.expected ? "Active" : "Inactive",
        state: pathOf(program, scope.resolve(g.state)),
        ...empty,
      })
    case "not":
      return new GuardFact({
        ...empty,
        kind: "Not",
        guards: [guardTree(program, scope, g.clause, ref + "/not")],
      })
    case "and":
    case "or":
      return new GuardFact({
        ...empty,
        kind: g.operator === "and" ? "And" : "Or",
        guards: g.items.map((item, i) => guardTree(program, scope, item, ref + "/" + i)),
      })
  }
}

function edgeGuard(program: Program, edge: Edge, ref: string): GuardFact | undefined {
  const guards: GuardFact[] = []
  if (edge.labels)
    guards.push(
      new GuardFact({
        kind: "CompletionTags",
        ...(edge.triggers.some((key) => !key.startsWith("e:")) && {
          field: edge.triggers.some((key) => /:(?:Member)?Error:?$/.test(key)) ? "error" : "value",
        }),
        tags: edge.labels,
        pattern: [],
        guards: [],
      }),
    )
  if (edge.required.length)
    guards.push(
      new GuardFact({
        kind: "CompletionPattern",
        pattern: edge.required.map((index) => {
          const outcome = required(program.nodes[index], "UnknownState", String(index))
          const parent = program.nodes[outcome.parent]
          const regional = parent && program.nodes[parent.parent]?.kind === "Parallel"
          return { outcome: outcome.path, ...(regional && { region: parent.path }) }
        }),
        tags: [],
        guards: [],
      }),
    )
  guards.push(...edge.guards.map((g, i) => guardTree(program, edge.scope, g, `${ref}/guard/${i}`)))
  return guards.length > 1 ? new GuardFact({ kind: "And", guards, tags: [], pattern: [] }) : guards[0]
}

function actions(program: Program, values: readonly Action[], owner: string): readonly ActionFact[] {
  const result: ActionFact[] = []
  for (const [i, action] of values.entries()) {
    const ref = action.input === undefined ? {} : { ref: `${owner}/action/${i}` }
    if (action.kind === "escalate") continue // represented on the transition
    if (action.kind === "update") {
      result.push(new ActionFact({ kind: "Update", state: pathOf(program, action.index), ...ref }))
      continue
    }
    if (action.kind === "emit" || action.kind === "raise") {
      result.push(
        new ActionFact({
          kind: action.kind === "emit" ? "Emit" : "Raise",
          event: eventName(required(action.event, "InvalidDocument", owner)),
          ...ref,
        }),
      )
      continue
    }
    const mount = required(program.mounts[action.index], "UnknownMount", owner)
    const target = occurrence(describeMount(program, mount))
    switch (action.kind) {
      case "send":
        result.push(
          new ActionFact({
            kind: "Send",
            target,
            event: eventName(required(action.event, "InvalidDocument", owner)),
            ...ref,
          }),
        )
        break
      case "acknowledge":
        result.push(new ActionFact({ kind: "AcknowledgeResource", target, resource: mount.tag, ...ref }))
        break
      case "cancel":
      case "restart":
        result.push(
          new ActionFact({
            kind:
              mount.site.kind === "Timer"
                ? action.kind === "restart"
                  ? "RestartTimer"
                  : "CancelTimer"
                : action.kind === "restart"
                  ? "RestartActivity"
                  : "CancelActivity",
            ref: target,
            ...(ref.ref !== undefined && { key: ref.ref }),
          }),
        )
        break
      default:
        invalid("InvalidDocument", "Unknown action " + action.kind)
    }
  }
  return result
}

function signalFamily(channel: string, kind: MountFact["kind"]): TransitionFamily {
  switch (channel) {
    case "Done":
      return kind === "Timer" ? "Timer" : kind === "Child" ? "ChildDone" : "InvokeDone"
    case "Error":
      return kind === "Child" ? "ChildError" : "InvokeError"
    case "Defect":
      return kind === "Child" ? "ChildDefect" : "InvokeDefect"
    case "MemberDone":
      return kind === "Timer" ? "Timer" : kind === "Child" ? "ChildrenMemberDone" : "InvokeMemberDone"
    case "MemberError":
      return kind === "Child" ? "ChildrenMemberError" : "InvokeMemberError"
    case "MemberDefect":
      return kind === "Child" ? "ChildrenMemberDefect" : "InvokeMemberDefect"
    case "Emit":
      return "ChildEmit"
    case "MemberAdded":
    case "MemberRemoved":
    case "Empty":
    case "Settled":
      return channel
    default:
      return invalid("InvalidRecord", "Unknown work channel " + channel)
  }
}

function selector(key: string, order: readonly string[], mounts: readonly MountFact[]): Selector {
  if (key === "") return { key, family: "Ordinary" }
  if (key.startsWith("e:")) return { key, family: "Ordinary", trigger: key.slice(2) }
  const [, index, channel, ...tail] = key.split(":")
  const i = Number(index)
  if (!Number.isSafeInteger(i) || String(i) !== index || i < 0)
    return invalid("InvalidRecord", "Invalid selector")
  if (key.startsWith("s:") || key.startsWith("d:")) {
    const path = required(order[i], "UnknownState", index)
    const kind = key.startsWith("d:") ? "Defect" : channel
    if (kind !== "Done" && kind !== "Error" && kind !== "Defect") return invalid("InvalidRecord", key)
    return {
      key,
      trigger: `${kind.toLowerCase()}.state.${path}`,
      family: kind === "Defect" ? "Defect" : kind === "Done" ? "StateDone" : "StateError",
      completionOccurrence: path,
    }
  }
  if (!key.startsWith("w:") || !channel) return invalid("InvalidRecord", "Invalid selector")
  const mount = required(mounts[i], "UnknownMount", index)
  const site = occurrence(mount)
  const family = signalFamily(channel, mount.kind)
  const space =
    mount.kind === "Activity"
      ? "invoke"
      : mount.kind === "Timer"
        ? "timer"
        : mount.mode === "single"
          ? "child"
          : "children"
  const suffix = channel === "Emit" ? "." + tail.join(":") : ""
  return {
    key,
    family,
    completionOccurrence: site,
    trigger: `${channel.toLowerCase()}.${space}.${site}${suffix}`,
  }
}

function branch(program: Program, node: Node, edge: Edge, ref: string): Branch {
  const guard = edgeGuard(program, edge, ref)
  const supplies = edge.supplies.map(([index], i) => ({
    state: pathOf(program, index),
    ref: ref + "/supply/" + i,
  }))
  return {
    kind: edge.domain === node.index || edge.domain === -2 ? "Internal" : "External",
    reentry: edge.reentry,
    ...(guard && { guard }),
    supplies,
    entries: edge.entries.map((i) => pathOf(program, i)),
    targets: edge.targets.map((target, documentOrder) => {
      const path = pathOf(program, target)
      const propsRef = supplies.find((s) => s.state === path)?.ref
      return new TransitionTarget({ path, documentOrder, ...(propsRef !== undefined && { propsRef }) })
    }),
    actions: actions(program, edge.actions, ref),
    escalates: edge.actions.some((a) => a.kind === "escalate"),
  }
}

function transitions(
  program: Program,
  node: Node,
  order: readonly string[],
  mounts: readonly MountFact[],
): readonly TransitionFact[] {
  const sourcePath = node.path
  const fallback = node.fallback
  if (fallback) {
    const traceId = sourcePath + "#0"
    return [
      new TransitionFact({
        identity: new TransitionIdentity({
          sourcePath,
          documentPosition: 0,
          family: "HistoryDefault",
          traceId,
        }),
        kind: "External",
        escalates: false,
        targets: [
          new TransitionTarget({
            path: pathOf(program, fallback.target),
            documentOrder: 0,
            ...(fallback.producer !== undefined && { propsRef: traceId + "/supply/0" }),
          }),
        ],
        actions: actions(program, fallback.actions, traceId),
      }),
    ]
  }
  // The compiler installs the same edge under every trigger. Match arms are
  // distinct edges at the same position. Mounts and entry/exit rules consume
  // positions too, so numbering a flattened edge list would misjoin the trace.
  const byPosition = new Map<number, Edge[]>()
  for (const edge of new Set(Object.values(node.dispatch).flat())) {
    const arms = byPosition.get(edge.position)
    if (arms) arms.push(edge)
    else byPosition.set(edge.position, [edge])
  }
  return [...byPosition]
    .sort(([a], [b]) => a - b)
    .map(([documentPosition, edges]) => {
      const traceId = `${sourcePath}#${documentPosition}`
      const head = required(edges[0], "InvalidDocument", traceId)
      const selectors = head.triggers.map((key) => selector(key, order, mounts))
      const { trigger, family, completionOccurrence } = required(selectors[0], "InvalidDocument", traceId)
      const alternatives = edges.map((e, i) => branch(program, node, e, traceId + "/arm/" + i))
      const first = required(alternatives[0], "InvalidDocument", traceId)
      return new TransitionFact({
        identity: new TransitionIdentity({
          sourcePath,
          documentPosition,
          traceId,
          family,
          ...(completionOccurrence !== undefined && { completionOccurrence }),
        }),
        ...(trigger !== undefined && { trigger }),
        selectors,
        ...(alternatives.length === 1
          ? first
          : {
              alternatives,
              kind: alternatives.every((a) => a.kind === "Internal") ? "Internal" : "External",
              targets: alternatives
                .flatMap((arm) => arm.targets)
                .map(
                  (target, documentOrder) => new TransitionTarget(Struct.assign(target, { documentOrder })),
                ),
              actions: [],
              escalates: alternatives.every((a) => a.escalates),
            }),
      })
    })
}

function liveModel(chart: Declaration): StatechartReadModel {
  const program = compile(chart)
  const semanticOrder = program.nodes.map((n) => n.path)
  const mounts = program.mounts.map((m) => describeMount(program, m))
  function visit(index: number): StateFact {
    const node = required(program.nodes[index], "UnknownState", String(index))
    const parent = program.nodes[node.parent]
    const timerMounts: TimerMountFact[] = []
    const activitySites: ActivitySiteFact[] = []
    const childSites: ChildSiteFact[] = []
    const owned = node.mounts.map((i) => required(mounts[i], "UnknownMount", String(i)))
    for (const mount of owned) {
      const { src, retryRef, retryInputRef, mode } = mount
      const id = occurrence(mount)
      const input = program.mounts[mount.index]?.input
      const refs = {
        ...(retryRef !== undefined && { retryRef }),
        ...(retryInputRef !== undefined && { retryInputRef }),
      }
      const entriesRef = mount.id + "/entries"
      const producer =
        mode !== "single" ? { entriesRef } : input === undefined ? {} : { inputRef: mount.id + "/input" }
      if (mount.kind === "Timer")
        timerMounts.push(
          new TimerMountFact({
            kind: mode === "single" ? "Single" : "Each",
            timer: src,
            occurrence: id,
            ...producer,
          }),
        )
      if (mount.kind === "Activity")
        activitySites.push(
          new ActivitySiteFact({
            kind: mode === "single" ? "Single" : mode === "batch" ? "Family" : "Each",
            id,
            src,
            ...producer,
            ...refs,
          }),
        )
      if (mount.kind === "Child")
        childSites.push(
          mode === "single"
            ? new SingleChildSiteFact({ id, src, ...(input !== undefined && { entriesRef }), ...refs })
            : new FamilyChildSiteFact({ id, src, entriesRef, ...refs }),
        )
    }
    return new StateFact({
      identity: new StateIdentity({ id: node.tag, path: node.path, stableId: node.id }),
      ...(parent && { parentPath: parent.path }),
      kind: node.kind,
      documentOrder: node.index,
      containmentRole: parent?.kind === "Parallel" && !node.fallback ? "Region" : "State",
      anatomy: new StateAnatomy({
        initialPaths:
          node.kind === "Compound"
            ? (node.initials.length ? node.initials : node.children.slice(0, 1)).map((i) =>
                pathOf(program, i),
              )
            : [],
        ...(node.fallback ? { history: node.fallback.depth } : { contracts: contracts(node) }),
        entry: actions(program, node.actions.entry, node.id + "/entry"),
        exit: actions(program, node.actions.exit, node.id + "/exit"),
        transitions: transitions(program, node, semanticOrder, mounts),
        timerMounts,
        activitySites,
        childSites,
        mounts: owned,
      }),
      children: [...node.children, ...node.bookmarks].sort((a, b) => a - b).map(visit),
    })
  }
  return new StatechartReadModel({
    chartName: chart.name,
    root: visit(0),
    semanticOrder,
    accepts: chart.accepts.map(eventName),
    rules: ruleDigest(program),
  })
}

/** Capture a revision while the executable chart is still available. */
export function exportStatechart(chart: Declaration): StatechartDocument {
  const model = liveModel(chart)
  return {
    formatVersion: 1,
    chartName: model.chartName,
    root: Schema.encodeSync(StateFact)(model.root),
    semanticOrder: model.semanticOrder,
    accepts: model.accepts ?? [],
    ...(model.rules !== undefined && { rules: model.rules }),
  }
}

/** Read an untrusted revision without consulting a live chart or its registry. */
export function decodeStatechart(chartName: string, document: unknown): Projection<StatechartReadModel> {
  return project(() => {
    const decoded = Schema.decodeUnknownResult(StatechartDocument)(document)
    if (Result.isFailure(decoded)) return invalid("InvalidDocument", decoded.failure.message)
    const record = decoded.success
    if (record.chartName !== chartName) return invalid("IdentityMismatch", record.chartName)
    const model = Schema.decodeSync(StatechartReadModel)(record)
    indexOf(model)
    return model
  })
}

/** The two-argument form requires a typed, portable document from that revision. */
export function projectStatechart(chart: Declaration): StatechartReadModel
export function projectStatechart(chartName: string, document: StatechartDocument): StatechartReadModel
export function projectStatechart(
  chartOrName: Declaration | string,
  document?: StatechartDocument,
): StatechartReadModel {
  return typeof chartOrName === "string"
    ? Result.getOrThrow(decodeStatechart(chartOrName, document))
    : liveModel(chartOrName)
}

// Diary and inspector values -------------------------------------------------

export class TemporalFact extends Schema.Class<TemporalFact, { readonly brand: unique symbol }>(
  "ReadModel/TemporalFact",
)({
  count: PositiveInt,
  latestSeq: NonNegativeInt,
  /** Counts for each branch of a match, by branch number. */
  branches: Schema.optionalKey(Schema.Record(Schema.String, PositiveInt)),
}) {}
export class TemporalReadModel extends Schema.Class<TemporalReadModel, { readonly brand: unique symbol }>(
  "ReadModel/TemporalReadModel",
)({
  chartName: Schema.String,
  /** Empty when its only row did not name an instance. */
  instanceId: Schema.String,
  retainedStartSeq: NonNegativeInt,
  coherentHeadSeq: NonNegativeInt,
  states: Schema.Record(Schema.String, TemporalFact),
  transitions: Schema.Record(Schema.String, TemporalFact),
}) {}

const Generation = Schema.Struct({
  revision: PositiveInt,
  microstep: NonNegativeInt,
  ordinal: NonNegativeInt,
})
const SnapshotStatus = Schema.Literals([
  "Running",
  "Done",
  "Error",
  "Escalated",
  "Interrupted",
  "Cancelled",
])
const StorageStatus = Evidence.Status
const ActivityStatus = Schema.Literals(["Waiting", "Running", "Publishing", "Retrying", "Settled"])
const MemberFields = {
  ref: Schema.String,
  key: Schema.optionalKey(Schema.String),
  attempt: PositiveInt,
  status: ActivityStatus,
  deadline: Schema.optionalKey(Schema.Finite),
  exit: Schema.optionalKey(Schema.Json),
}
const WorkMember = Schema.StructWithRest(
  Schema.Struct({
    ...MemberFields,
    occurrence: Schema.String,
    statePath: Schema.String,
    position: Generation,
  }),
  [Schema.JsonObject],
)
type WorkMember = typeof WorkMember.Type

// Keep the entire JSON document, including result, cause and host additions.
export const CanonicalSnapshotSchema = Schema.StructWithRest(
  Schema.Struct({
    seq: NonNegativeInt,
    _tag: SnapshotStatus,
    configuration: Strings,
    facets: Schema.JsonObject,
    timers: Schema.Array(WorkMember),
    activities: Schema.Array(WorkMember),
    children: Schema.Array(WorkMember),
    history: Strings,
  }),
  [Schema.JsonObject],
)
export type CanonicalSnapshot = typeof CanonicalSnapshotSchema.Type
const TimelineEvent = Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [Schema.JsonObject])
type TimelineEvent = typeof TimelineEvent.Type
/** The rule that ran, and which branch of its match. */
const ExecutedTransition = Schema.Struct({
  traceId: Schema.String,
  branch: Schema.optionalKey(NonNegativeInt),
})
export type ExecutedTransition = typeof ExecutedTransition.Type
export class MicrostepFact extends Schema.Class<MicrostepFact, { readonly brand: unique symbol }>(
  "ReadModel/MicrostepFact",
)({
  position: NonNegativeInt,
  event: Schema.optionalKey(Schema.String),
  transitions: Schema.Array(ExecutedTransition),
  exitedPaths: Schema.Array(Schema.String),
  enteredPaths: Schema.Array(Schema.String),
}) {}
export class EventFact extends Schema.Class<EventFact, { readonly brand: unique symbol }>(
  "ReadModel/EventFact",
)({
  event: TimelineEvent,
  /** Set if the event holds a value that is not JSON. `event` is then only its
   * name. The memory engine keeps such a value when an Activity sends it. */
  dataOmitted: Schema.optionalKey(Schema.Literal(true)),
  messageId: Schema.String,
  receivedAt: Schema.DateTimeUtcFromString,
}) {}
export class EffectOriginFact extends Schema.Class<EffectOriginFact, { readonly brand: unique symbol }>(
  "ReadModel/EffectOriginFact",
)({
  ancestry: Schema.Array(Owner),
  microstep: NonNegativeInt,
  phase: Schema.Literals(["Exit", "Transition", "Entry", "Activity", "History"]),
  source: Schema.Struct({
    statePath: Schema.String,
    occurrence: Schema.optionalKey(Schema.String),
    key: Schema.optionalKey(Schema.String),
  }),
  subject: Schema.optionalKey(
    Schema.Struct({ ref: Schema.String, attempt: PositiveInt, epoch: PositiveInt, delivery: PositiveInt }),
  ),
  ordinal: Schema.optionalKey(PositiveInt),
}) {}
export class EffectFact extends Schema.Class<EffectFact, { readonly brand: unique symbol }>(
  "ReadModel/EffectFact",
)({
  kind: Schema.Literals(["Emit", "Send"]),
  ref: Schema.String,
  origin: Schema.optionalKey(EffectOriginFact),
  hasPayload: Schema.Boolean,
}) {}

// Protocol operations are projected field by field. A live provider also
// carries executable definitions, profile, and other owners' private work.
const Path = Schema.Array(Schema.Union([Schema.String, NonNegativeInt]))
const Grant = Schema.Struct({ id: Schema.String, arming: Schema.String, attempt: PositiveInt })
const Requester = Schema.Struct({
  ...Owner.fields,
  ref: Schema.String,
  attempt: PositiveInt,
  mount: NonNegativeInt,
  key: Schema.optionalKey(Schema.String),
})
const Request = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  key: Schema.Json,
  keyId: Schema.String,
  permits: PositiveInt,
  contention: Schema.Literals(["Wait", "FailFast"]),
  serviceClass: Schema.optionalKey(Schema.String),
})
const Coordinate = Schema.Struct({
  ...Request.fields,
  status: Schema.Literals(["Waiting", "Granted"]),
  order: NonNegativeInt,
  overtakes: NonNegativeInt,
  finish: Schema.optionalKey(Schema.Tuple([Schema.BigIntFromString, Schema.BigIntFromString])),
})
const Discipline = Schema.TaggedUnion({
  fifo: {},
  strictPriority: {},
  boundedPriority: { maximumOvertakes: NonNegativeInt },
  weightedFair: { weights: Schema.Record(Schema.String, PositiveInt) },
})
const Claim = Schema.Struct({
  ...Request.fields,
  provider: Schema.String,
  path: Path,
  aliases: Schema.optionalKey(Schema.Array(Path)),
  grant: Grant,
})
const Prepared = Schema.Struct({
  key: Schema.Json,
  provider: Schema.String,
  path: Path,
  keyId: Schema.optionalKey(Schema.String),
})
const Authority = Schema.Struct({ provider: Schema.String, owner: Schema.String, attempt: PositiveInt })
const Refusal = Schema.Literals(["Closed", "ExceedsCapacity", "Unauthorized", "Busy", "Expired"])
const Reply = Schema.Struct({ target: Requester, refusal: Schema.optionalKey(Refusal) })
const Disposition = Schema.Literals(["Succeeded", "Failed", "Interrupted", "Cancelled", "Superseded"])

export class ResourceDispositionFact extends Schema.Class<
  ResourceDispositionFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceDispositionFact")({
  kind: Schema.tag("ResourceDisposition"),
  resource: Schema.String,
  key: Schema.Json,
  path: Path,
  provider: Schema.String,
  owner: Schema.String,
  disposition: Schema.Literals(["Consume", "Publish", "Acknowledge", "Expire"]),
  grant: Grant,
  evidence: Schema.optionalKey(Schema.Json),
}) {}
export class ResourceGrantReleaseFact extends Schema.Class<
  ResourceGrantReleaseFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceGrantReleaseFact")({
  kind: Schema.tag("ResourceGrantRelease"),
  resource: Schema.String,
  key: Schema.Json,
  path: Path,
  provider: Schema.String,
  owner: Schema.String,
  grant: Grant,
  reason: Disposition,
}) {}
export class ResourceAcquireFact extends Schema.Class<
  ResourceAcquireFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceAcquireFact")({
  kind: Schema.tag("ResourceAcquire"),
  request: Claim,
}) {}
export class ResourcePreparedFact extends Schema.Class<
  ResourcePreparedFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourcePreparedFact")({
  kind: Schema.tag("ResourcePrepared"),
  prepared: Prepared,
}) {}
export class ResourceAbandonFact extends Schema.Class<
  ResourceAbandonFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceAbandonFact")({
  kind: Schema.tag("ResourceAbandon"),
  scope: Authority,
  delegation: Schema.optionalKey(Schema.String),
}) {}
export class ResourcePublicationDecisionFact extends Schema.Class<
  ResourcePublicationDecisionFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourcePublicationDecisionFact")({
  kind: Schema.tag("ResourcePublicationDecision"),
  decision: Schema.Struct({
    ...Prepared.fields,
    status: Schema.Literals(["Publishing", "Published", "Refused"]),
  }),
}) {}
export class ResourceDecisionFact extends Schema.Class<
  ResourceDecisionFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceDecisionFact")({
  kind: Schema.tag("ResourceDecision"),
  decision: Schema.Union([Reply, Schema.Struct({ provider: Schema.String, coordinate: Coordinate })]),
}) {}
export class ResourceAuthorityRequestFact extends Schema.Class<
  ResourceAuthorityRequestFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceAuthorityRequestFact")({
  kind: Schema.tag("ResourceAuthorityRequest"),
  request: Authority,
}) {}
export class ResourceAuthorityReplyFact extends Schema.Class<
  ResourceAuthorityReplyFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceAuthorityReplyFact")({
  kind: Schema.tag("ResourceAuthorityReply"),
  reply: Reply,
}) {}
export class ResourceAuthorityCleanupFact extends Schema.Class<
  ResourceAuthorityCleanupFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceAuthorityCleanupFact")({
  kind: Schema.tag("ResourceAuthorityCleanup"),
  scope: Authority,
  authorization: PositiveInt,
}) {}
export class ResourceExpiryFact extends Schema.Class<ResourceExpiryFact, { readonly brand: unique symbol }>(
  "ReadModel/ResourceExpiryFact",
)({
  kind: Schema.tag("ResourceExpiry"),
  provider: Schema.String,
  key: Schema.Json,
  keyId: Schema.String,
  generation: Schema.String,
  detached: Schema.Boolean,
  deadline: Schema.optionalKey(Schema.Finite),
}) {}
export const PlanFact = Schema.Union([
  EffectFact,
  ResourceDispositionFact,
  ResourceGrantReleaseFact,
  ResourceAcquireFact,
  ResourcePreparedFact,
  ResourceAbandonFact,
  ResourcePublicationDecisionFact,
  ResourceDecisionFact,
  ResourceAuthorityRequestFact,
  ResourceAuthorityReplyFact,
  ResourceAuthorityCleanupFact,
  ResourceExpiryFact,
])
export type PlanFact = typeof PlanFact.Type

const Retried = { statePath: Schema.String, invokeId: Schema.String }
const RetriedMember = { ...Retried, key: Schema.String }
const RetryIdentity = Schema.TaggedUnion({
  Activity: Retried,
  ActivityMember: RetriedMember,
  Child: Retried,
  ChildMember: RetriedMember,
})
export class RetryFact extends Schema.Class<RetryFact, { readonly brand: unique symbol }>(
  "ReadModel/RetryFact",
)({
  identity: RetryIdentity,
  armingPosition: PositiveInt,
  attempt: PositiveInt,
  schedulePosition: PositiveInt,
  verdict: Schema.Literals(["retrying", "exhausted"]),
}) {}
export class TimerArmedFact extends Schema.Class<TimerArmedFact, { readonly brand: unique symbol }>(
  "ReadModel/TimerArmedFact",
)({
  key: Schema.String,
  statePath: Schema.String,
  timer: Schema.String,
  memberKey: Schema.optionalKey(Schema.String),
  generation: Schema.optionalKey(Generation),
  ref: Schema.optionalKey(Schema.String),
  position: NonNegativeInt,
}) {}
export class ActivityStartedFact extends Schema.Class<
  ActivityStartedFact,
  { readonly brand: unique symbol }
>("ReadModel/ActivityStartedFact")({
  key: Schema.String,
  statePath: Schema.String,
  invokeId: Schema.String,
  /** The name of the Activity's definition. A saved step holds only `invokeId`,
   * so this is missing if the step ran under other rules than this chart's. */
  src: Schema.optionalKey(Schema.String),
  position: NonNegativeInt,
  attempt: Schema.optionalKey(NonNegativeInt),
}) {}
export class ScheduleFact extends Schema.Class<ScheduleFact, { readonly brand: unique symbol }>(
  "ReadModel/ScheduleFact",
)({
  armed: Schema.Array(TimerArmedFact),
  canceledTimerKeys: Schema.Array(Schema.String),
  started: Schema.Array(ActivityStartedFact),
  stoppedActivityKeys: Schema.Array(Schema.String),
}) {}
export class FamilyFact extends Schema.Class<FamilyFact, { readonly brand: unique symbol }>(
  "ReadModel/FamilyFact",
)({
  armedKeys: Schema.Array(Schema.String),
  canceledKeys: Schema.Array(Schema.String),
}) {}
export class SelectedMacrostep extends Schema.Class<SelectedMacrostep, { readonly brand: unique symbol }>(
  "ReadModel/SelectedMacrostep",
)({
  identity: StepIdentity,
  occurredAt: Schema.DateTimeUtcFromString,
  event: EventFact,
  snapshot: CanonicalSnapshotSchema,
  configuration: Schema.Array(Schema.String),
  /** Whether the saved step is consistent with this chart. False when they
   * contradict each other, or when the step does not say which branch of a
   * `match` ran. Its microsteps then name no transitions and no actions. True
   * does not prove that this chart made the step. Two versions can leave the
   * same evidence, and a step saved without a trace contradicts nothing. */
  matchesChart: Schema.Boolean,
  microsteps: Schema.Array(MicrostepFact),
  effects: Schema.Array(PlanFact),
  retry: Schema.OptionFromNullOr(RetryFact),
  schedule: ScheduleFact,
  families: FamilyFact,
}) {}
export class CandidateFact extends Schema.Class<CandidateFact, { readonly brand: unique symbol }>(
  "ReadModel/CandidateFact",
)({
  identity: TransitionIdentity,
  sourcePath: Schema.String,
  branch: Schema.optionalKey(NonNegativeInt),
  movement: Movement,
  guard: Schema.optionalKey(GuardFact),
  targets: Schema.Array(TransitionTarget),
  selected: Schema.Boolean,
}) {}
export const StepCause = Schema.Union([
  Schema.TaggedStruct("External", { tag: Schema.String }),
  Schema.TaggedStruct("Timer", { timerId: Schema.NonEmptyString }),
  Schema.TaggedStruct("InvokeDone", { invokeId: Schema.String }),
  Schema.TaggedStruct("InvokeError", { invokeId: Schema.String }),
  Schema.TaggedStruct("Completion", { statePath: Schema.String }),
  /** `source` is a label to show, not an identifier. It names the work that
   * failed, or the state machine if something else made it fail. */
  Schema.TaggedStruct("Defect", { source: Schema.String }),
  Schema.TaggedStruct("MemberResult", {
    site: Schema.String,
    key: Schema.optionalKey(Schema.String),
    result: Schema.String,
  }),
  Schema.TaggedStruct("ChildResult", { site: Schema.String, result: Schema.String }),
  Schema.TaggedStruct("Interrupt", { cancelled: Schema.Boolean }),
  Schema.TaggedStruct("Migration", { migrationId: Schema.optionalKey(Schema.String) }),
  /** `event` is the engine's name for what happened, such as `Publish` or
   * `Expire`. `site` is the work that waited for the Resource or published to
   * it, not the place of the Resource. It is missing if the step does not say. */
  Schema.TaggedStruct("Resource", { event: Schema.String, site: Schema.optionalKey(Schema.String) }),
  /** The engine made this step. `event` is the engine's name for what happened.
   * `site` is the work it happened to, and is missing if the step does not say.
   * The end of a whole batch is one of these too, because it says nothing about
   * how a member ended. */
  Schema.TaggedStruct("Engine", { event: Schema.String, site: Schema.optionalKey(Schema.String) }),
  /** The engine made this step, or a command of the same name. The saved step
   * has no trace that tells which. */
  Schema.TaggedStruct("Uncertain", { tag: Schema.String }),
])
export type StepCause = typeof StepCause.Type
const RegionSummary = Schema.Struct({
  region: Schema.String,
  sourceLeaf: Schema.String,
  targetLeaf: Schema.String,
})
export const StepOutcome = Schema.Union([
  Schema.TaggedStruct("Moved", {
    sourceLeaf: Schema.String,
    targetLeaf: Schema.String,
  }),
  Schema.TaggedStruct("MovedMultiRegion", {
    regionSummaries: Schema.Array(RegionSummary),
    regionCount: PositiveInt,
  }),
  Schema.TaggedStruct("Stayed", {
    /** Sources of the rules that ran, in trace order, when known. */
    sources: Schema.optionalKey(Strings),
    stateLeaf: Schema.OptionFromNullOr(Schema.String),
  }),
])
export type StepOutcome = typeof StepOutcome.Type
export class MacrostepPosition extends Schema.Class<MacrostepPosition, { readonly brand: unique symbol }>(
  "ReadModel/MacrostepPosition",
)({
  identity: StepIdentity,
  oneBasedPosition: PositiveInt,
  setSize: PositiveInt,
  isSelected: Schema.Boolean,
  isLiveHead: Schema.Boolean,
  eventTag: Schema.String,
  cause: StepCause,
  outcome: StepOutcome,
  occurredAt: Schema.DateTimeUtcFromString,
}) {}
export class StateInspectorView extends Schema.Class<StateInspectorView, { readonly brand: unique symbol }>(
  "ReadModel/StateInspectorView",
)({
  snapshotStatus: Schema.Literals(["Running", "Done", "Error", "Escalated", "Interrupted", "Cancelled"]),
  coherentHeadStorageStatus: Schema.optionalKey(StorageStatus),
  configuration: Schema.Array(Schema.String),
  data: Schema.Json,
  facets: Schema.Record(Schema.String, Schema.Json),
  history: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  historyFacets: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Json)),
  childFamilies: Schema.Record(
    Schema.String,
    Schema.Record(
      Schema.String,
      Schema.Struct({
        generation: Generation,
        ref: Schema.String,
        exit: Schema.OptionFromNullOr(Schema.Json),
      }),
    ),
  ),
  timers: Schema.Record(Schema.String, NonNegativeInt),
  activities: Schema.Record(Schema.String, NonNegativeInt),
}) {}
interface ConfigurationEncoded {
  readonly state: StateFactEncoded
  readonly children: readonly ConfigurationEncoded[]
}
export class ConfigurationFact extends Schema.Class<ConfigurationFact, { readonly brand: unique symbol }>(
  "ReadModel/ConfigurationFact",
)({
  state: StateFact,
  children: Schema.Array(
    Schema.suspend((): Schema.Codec<ConfigurationFact, ConfigurationEncoded> => ConfigurationFact),
  ),
}) {}
export class DataFact extends Schema.Class<DataFact, { readonly brand: unique symbol }>(
  "ReadModel/DataFact",
)({
  ownerPath: Schema.String,
  value: Schema.Json,
}) {}
export class ArmedTimerFact extends Schema.Class<ArmedTimerFact, { readonly brand: unique symbol }>(
  "ReadModel/ArmedTimerFact",
)({
  timer: TimerArmedFact,
  armingRowRetained: Schema.Boolean,
  remainingMillis: Schema.OptionFromNullOr(Schema.Finite),
}) {}
export class ActivityFact extends Schema.Class<ActivityFact, { readonly brand: unique symbol }>(
  "ReadModel/ActivityFact",
)({
  key: Schema.String,
  statePath: Schema.String,
  invokeId: Schema.String,
  /** Missing for the same reason as in `ActivityStartedFact`. */
  src: Schema.optionalKey(Schema.String),
  position: NonNegativeInt,
  attempt: Schema.OptionFromNullOr(NonNegativeInt),
  status: ActivityStatus,
  scheduling: Schema.OptionFromNullOr(Coordinate),
}) {}
export class ResourceAdmissionFact extends Schema.Class<
  ResourceAdmissionFact,
  { readonly brand: unique symbol }
>("ReadModel/ResourceAdmissionFact")({
  request: Coordinate,
  group: Schema.String,
  status: Coordinate.fields.status,
  discipline: Discipline,
  queuePosition: Schema.OptionFromNullOr(PositiveInt),
  queueDepth: NonNegativeInt,
  orderingReason: Schema.Literals([
    "RequestOrder",
    "ServiceClass",
    "ServiceClassWithinBound",
    "OvertakeBound",
    "VirtualFinish",
  ]),
}) {}
export class ChildFamilyFact extends Schema.Class<ChildFamilyFact, { readonly brand: unique symbol }>(
  "ReadModel/ChildFamilyFact",
)({
  site: Schema.String,
  key: Schema.String,
  generation: Generation,
  ref: Schema.String,
  exit: Schema.OptionFromNullOr(Schema.Json),
}) {}
export class AcceptedEventFact extends Schema.Class<AcceptedEventFact, { readonly brand: unique symbol }>(
  "ReadModel/AcceptedEventFact",
)({
  tag: Schema.String,
  candidates: Schema.Array(
    Schema.Struct({
      identity: TransitionIdentity,
      sourcePath: Schema.String,
      guard: Schema.optionalKey(GuardFact),
      targets: Schema.Array(TransitionTarget),
    }),
  ),
}) {}
export class NowView extends Schema.Class<NowView, { readonly brand: unique symbol }>("ReadModel/NowView")({
  snapshot: CanonicalSnapshotSchema,
  coherentHeadStorageStatus: Schema.optionalKey(StorageStatus),
  configuration: Schema.Array(ConfigurationFact),
  data: Schema.Array(DataFact),
  timers: Schema.Array(ArmedTimerFact),
  activities: Schema.Array(ActivityFact),
  resourceAdmissions: Schema.Array(ResourceAdmissionFact),
  childFamilies: Schema.Array(ChildFamilyFact),
  mountedFamilies: Schema.Array(
    Schema.Struct({
      site: Schema.String,
      kind: MountFact.fields.kind,
      keys: Strings,
    }),
  ),
  acceptedEvents: Schema.Array(AcceptedEventFact),
  suppressedEmptyLabels: Schema.Array(Schema.String),
}) {}
export class StateActionsFact extends Schema.Class<StateActionsFact, { readonly brand: unique symbol }>(
  "ReadModel/StateActionsFact",
)({
  state: StateFact,
  actions: Schema.Array(ActionFact),
}) {}
export class TransitionActionsFact extends Schema.Class<
  TransitionActionsFact,
  { readonly brand: unique symbol }
>("ReadModel/TransitionActionsFact")({
  transition: TransitionFact,
  branch: Schema.optionalKey(NonNegativeInt),
  movement: Movement,
  targets: Schema.Array(TransitionTarget),
  actions: Schema.Array(ActionFact),
}) {}
export class StepMicrostepFact extends Schema.Class<StepMicrostepFact, { readonly brand: unique symbol }>(
  "ReadModel/StepMicrostepFact",
)({
  position: NonNegativeInt,
  event: Schema.optionalKey(Schema.String),
  exited: Schema.Array(StateActionsFact),
  transitions: Schema.Array(TransitionActionsFact),
  entered: Schema.Array(StateActionsFact),
  effects: Schema.Array(EffectFact),
}) {}
export class DataChangeFact extends Schema.Class<DataChangeFact, { readonly brand: unique symbol }>(
  "ReadModel/DataChangeFact",
)({
  name: Schema.String,
  kind: Schema.Literals(["Added", "Removed", "Changed"]),
  before: Schema.optionalKey(Schema.Json),
  after: Schema.optionalKey(Schema.Json),
}) {}
export class StepResultFact extends Schema.Class<StepResultFact, { readonly brand: unique symbol }>(
  "ReadModel/StepResultFact",
)({
  enteredNames: Schema.Array(Schema.String),
  exitedNames: Schema.Array(Schema.String),
  dataChanges: Schema.Array(DataChangeFact),
  predecessorAvailable: Schema.Boolean,
  occurredAt: Schema.DateTimeUtcFromString,
}) {}
export class StepView extends Schema.Class<StepView, { readonly brand: unique symbol }>(
  "ReadModel/StepView",
)({
  cause: EventFact,
  causeKind: StepCause,
  candidates: Schema.Array(CandidateFact),
  microsteps: Schema.Array(StepMicrostepFact),
  schedule: ScheduleFact,
  families: FamilyFact,
  result: StepResultFact,
  retry: Schema.OptionFromNullOr(RetryFact),
}) {}
export class JsonInspectorView extends Schema.Class<JsonInspectorView, { readonly brand: unique symbol }>(
  "ReadModel/JsonInspectorView",
)({ value: Schema.Json }) {}
export class DiffEntry extends Schema.Class<DiffEntry, { readonly brand: unique symbol }>(
  "ReadModel/DiffEntry",
)({
  path: Schema.Array(Schema.String),
  kind: Schema.Literals(["Added", "Removed", "Changed"]),
  before: Schema.optionalKey(Schema.Json),
  after: Schema.optionalKey(Schema.Json),
}) {}
export class StateConfigurationDiff extends Schema.Class<
  StateConfigurationDiff,
  { readonly brand: unique symbol }
>("ReadModel/StateConfigurationDiff")({
  enteredPaths: Schema.Array(Schema.String),
  exitedPaths: Schema.Array(Schema.String),
}) {}
export class DiffInspectorView extends Schema.Class<DiffInspectorView, { readonly brand: unique symbol }>(
  "ReadModel/DiffInspectorView",
)({
  predecessorAvailable: Schema.Boolean,
  stateConfiguration: StateConfigurationDiff,
  entries: Schema.Array(DiffEntry),
}) {}
export class InspectorViews extends Schema.Class<InspectorViews, { readonly brand: unique symbol }>(
  "ReadModel/InspectorViews",
)({
  identity: StepIdentity,
  now: NowView,
  step: StepView,
  json: JsonInspectorView,
}) {}

export interface Inspection {
  readonly selected: SelectedMacrostep
  readonly views: InspectorViews
}

// Evidence carried beside a timeline row. A committed sender can be the
// parent, so provenance.owner must never substitute for the inspected target.
export interface InspectStepRow extends Engine.Row {
  readonly chartName?: string
  readonly instanceId?: string
  readonly meta?: Decision["meta"]
  readonly plan?: Decision["plan"]
  readonly family?: Decision["family"]
  readonly retry?: RetryFact
  readonly ancestors?: readonly Snapshot.Identity[]
  readonly resourcePlans?: readonly PlanFact[]
  readonly schedule?: ScheduleFact
  readonly originalEvent?: unknown
}

type Head = Pick<Evidence.Head, "chartName" | "instanceId" | "seq" | "status" | "head">
type Step = Evidence.Step
type MemberRow = Evidence.Member

export type InspectHeadRow =
  | (Head & {
      readonly members?: readonly MemberRow[]
      readonly providers?: readonly ResourceProtocol.Provider[]
    })
  | (Snapshot.Identity & {
      readonly seq: number
      readonly status?: Evidence.Status
      readonly snapshot: Engine.Row["snapshot"]
      readonly providers?: readonly ResourceProtocol.Provider[]
    })

/** Attach addressing from the timeline request, preserving non-enumerable seq.
 * A row that has no `rules` gets the digest of the chart that made the decision.
 * One whose `rules` are null was saved without a digest, and keeps the null.
 * If your own driver made the row, it must follow the notes in `Engine.Row`.
 * Otherwise the inspector can show the wrong cause. */
export function inspectStepRow(
  target: Snapshot.Identity,
  row: Engine.Row,
  decision?: Decision,
): InspectStepRow {
  return {
    ...row,
    ...target,
    seq: row.seq,
    ...(decision && {
      rules: row.rules === undefined ? ruleDigest(decision.snapshot.program) : row.rules,
      meta: decision.meta,
      plan: decision.plan,
      family: decision.family,
      ancestors: decision.snapshot.facets.ancestors,
    }),
  }
}

interface Geometry {
  readonly model: StatechartReadModel
  readonly states: ReadonlyMap<string, StateFact>
  readonly facetLabels: ReadonlyMap<string, string>
  readonly edges: ReadonlyMap<string, TransitionFact>
  readonly mounts: readonly MountFact[]
  readonly byId: ReadonlyMap<string, MountFact>
  /** The names that a saved command of this chart can have. Each has a rule, or
   * the chart does not compile. A client's is saved with the name of its
   * component, and one that an Activity sends without it. */
  readonly commands: ReadonlySet<string>
}

// A model never changes. One render reads the same one for every visible row.
const geometries = new WeakMap<StatechartReadModel, Geometry>()
function indexOf(model: StatechartReadModel): Geometry {
  let geometry = geometries.get(model)
  if (!geometry) geometries.set(model, (geometry = indexModel(model)))
  return geometry
}

function indexModel(model: StatechartReadModel): Geometry {
  const states = new Map<string, StateFact>()
  const edges = new Map<string, TransitionFact>()
  const mounts: MountFact[] = []
  const byId = new Map<string, MountFact>()
  const visit = (state: StateFact, parent?: string) => {
    const path = state.identity.path
    if (
      states.has(path) ||
      parent !== state.parentPath ||
      model.semanticOrder[state.documentOrder] !== path ||
      (parent === undefined ? path !== "" : path !== (parent ? parent + "." : "") + state.identity.id)
    ) {
      invalid("InvalidDocument", "Incoherent state " + path)
    }
    states.set(path, state)
    for (const edge of state.anatomy.transitions) {
      const { sourcePath, documentPosition, traceId } = edge.identity
      if (sourcePath !== path || traceId !== path + "#" + documentPosition || edges.has(traceId))
        invalid("InvalidDocument", traceId)
      edges.set(traceId, edge)
    }
    for (const mount of state.anatomy.mounts ?? []) {
      if (mount.statePath !== path || byId.has(mount.id) || mounts[mount.index])
        invalid("InvalidDocument", mount.id)
      mounts[mount.index] = mount
      byId.set(mount.id, mount)
    }
    for (const child of state.children) visit(child, path)
  }
  visit(model.root)
  if (states.size !== model.semanticOrder.length || byId.size !== mounts.length)
    invalid("InvalidDocument", "Invalid document order")
  const commands = new Set<string>()
  const sends = mounts.some((mount) => mount.kind === "Activity")
  for (const edge of edges.values()) {
    for (const { path } of edge.targets) if (!states.has(path)) invalid("UnknownState", path)
    for (const term of edge.selectors ?? []) {
      if (!Equal.equals(selector(term.key, model.semanticOrder, mounts), term))
        invalid("InvalidDocument", edge.identity.traceId)
      if (!term.key.startsWith("e:")) continue
      const name = term.key.slice(2)
      commands.add(name)
      if (sends) commands.add(name.slice(name.lastIndexOf("/") + 1))
    }
  }
  return { model, states, edges, mounts, byId, commands, facetLabels: facetLabels(model.semanticOrder) }
}

export function findElement(
  model: StatechartReadModel,
  pathOrTraceId: string,
): Option.Option<StateFact | TransitionFact> {
  for (const state of stateFactsInSemanticOrder(model)) {
    if (state.identity.path === pathOrTraceId) return Option.some(state)
    const edge = state.anatomy.transitions.find((t) => t.identity.traceId === pathOrTraceId)
    if (edge) return Option.some(edge)
  }
  return Option.none()
}

export function timerOccurrenceFromKey(key: string): string | undefined {
  const parts = key.split("/")
  const [, , site, position] = parts
  return parts.length === 4 &&
    parts[0] === "timer" &&
    site &&
    position &&
    /^(0|[1-9][0-9]*)$/.test(position) &&
    Number.isSafeInteger(Number(position))
    ? site
    : undefined
}

const Admission = Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, NonNegativeInt]))
// Rows do not change either, and a host passes the same ones for every frame.
const identities = new WeakMap<InspectStepRow, StepIdentity>()
function identityOf(row: InspectStepRow, model: StatechartReadModel): StepIdentity {
  const known = identities.get(row)
  if (known?.chartName === model.chartName) return known
  const { seq, meta, provenance } = row
  if (seq !== row.snapshot.seq || (meta && seq !== meta.seq)) invalid("InvalidRecord", "Step sequence", seq)
  const result =
    provenance._tag === "ExternalAdmission"
      ? Schema.decodeOption(Admission)(provenance.admissionId)
      : Option.none()
  const memory = Option.isSome(result) && result.value[2] === seq ? result.value : undefined
  const chartName = row.chartName ?? memory?.[0] ?? model.chartName
  // Opaque admission ids carry no target. Anonymous rows can be drawn in
  // isolation but cannot establish predecessor, arming or head coherence.
  const instanceId = row.instanceId ?? meta?.instanceId ?? memory?.[1] ?? ""
  if (
    chartName !== model.chartName ||
    (meta && meta.instanceId !== instanceId) ||
    (memory && (chartName !== memory[0] || instanceId !== memory[1]))
  )
    invalid("IdentityMismatch", "Step target", seq)
  const identity = new StepIdentity({ chartName, instanceId, seq })
  identities.set(row, identity)
  return identity
}

function sameOwner(a: Snapshot.Identity, b: Snapshot.Identity): boolean {
  return a.instanceId !== "" && a.chartName === b.chartName && a.instanceId === b.instanceId
}

function snapshotOf(input: Engine.Row["snapshot"], geometry: Geometry): CanonicalSnapshot {
  // Diary.encode includes undefined optional fields in native member rows.
  // Strip only these fields. Other values must already inhabit the JSON wire.
  function work(values: unknown) {
    if (!Array.isArray(values)) return invalid("InvalidRecord", "Expected work members")
    return values.map((value: unknown) => {
      if (!Predicate.isReadonlyObject(value)) return invalid("InvalidRecord", "Malformed work member")
      return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined))
    })
  }
  const snapshot = Schema.decodeUnknownSync(CanonicalSnapshotSchema)({
    ...input,
    seq: input.seq,
    activities: work(input.activities),
    children: work(input.children),
    timers: work(input.timers),
  })
  const seen = new Set<string>()
  for (const path of snapshot.configuration) {
    const state = required(geometry.states.get(path), "UnknownState", path, snapshot.seq)
    if (
      seen.has(path) ||
      state.kind === "History" ||
      (state.parentPath !== undefined && !seen.has(state.parentPath))
    ) {
      invalid("InvalidRecord", "Incoherent configuration at " + path, snapshot.seq)
    }
    seen.add(path)
  }
  return snapshot
}

function stateAt(g: Geometry, index: number, seq: number): string {
  return required(g.model.semanticOrder[index], "UnknownState", String(index), seq)
}

function acceptsTrigger(edge: TransitionFact, key: string, g: Geometry): boolean {
  return (
    edge.selectors?.some((s) => {
      if (s.key === key) return true
      if (s.family !== "Defect" || !key.startsWith("w:")) return false
      const [, i, channel] = key.split(":")
      const owner = g.mounts[Number(i)]?.statePath
      const scope = s.completionOccurrence
      return (
        (channel === "Defect" || channel === "MemberDefect") &&
        scope !== undefined &&
        owner !== undefined &&
        (scope === "" || owner === scope || owner.startsWith(scope + "."))
      )
    }) ?? false
  )
}

/** What a recorded winner did. Undefined if this chart has no such outcome. */
function branchOf(edge: TransitionFact, branch: number | undefined): Branch | undefined {
  if (edge.alternatives) return branch === undefined ? undefined : edge.alternatives[branch]
  return branch === undefined ? edge : undefined
}

/** The rule and outcome of a winner that `traceFacts` has already checked. */
function ranAt(g: Geometry, traceId: string, branch: number | undefined, seq: number) {
  const edge = required(g.edges.get(traceId), "UnknownTransition", traceId, seq)
  return { edge, outcome: required(branchOf(edge, branch), "UnknownTransition", traceId, seq) }
}

/** Whether the tag of the saved event rules out the recorded branch. A `.tag`
 * names the event without its namespace. One with a `field` reads a work result
 * instead, which the trace does not hold. */
function contradictsTag({ alternatives }: TransitionFact, branch: number | undefined, event?: string) {
  if (!alternatives || branch === undefined || event === undefined) return false
  const tag = event.slice(event.lastIndexOf("/") + 1)
  const allows = (guard: GuardFact | undefined) =>
    guard?.kind === "CompletionTags" && !guard.field ? guard.tags.includes(tag) : undefined
  const { guard } = alternatives[branch] ?? {}
  if ([guard, ...(guard?.kind === "And" ? guard.guards : [])].some((g) => allows(g) === false)) return true
  // An earlier `.tag` without another guard always takes its event.
  return alternatives.slice(0, branch).some((earlier) => allows(earlier.guard))
}

/** Winners are numbers, and editing a chart can give a number to another rule
 * or branch. Together, the ones that ran must enter exactly these states. */
function explains(step: MicrostepFact, row: InspectStepRow, i: number, g: Geometry): boolean {
  const trigger = row.trace[i]!.trigger
  const escalated = row.snapshot._tag === "Escalated" && row.trace[i + 1]?.trigger === "terminal"
  const ran: Branch[] = []
  for (const { traceId, branch } of step.transitions) {
    const edge = g.edges.get(traceId)
    const outcome = edge && acceptsTrigger(edge, trigger, g) ? branchOf(edge, branch) : undefined
    if (!edge || !outcome || contradictsTag(edge, branch, step.event)) return false
    ran.push(outcome)
  }
  if (!ran.length) return true
  // Escalation ends the machine at once, before any other winner runs.
  if (ran.some((b) => b.escalates))
    return (
      escalated && !step.exitedPaths.length && !step.enteredPaths.length && ran.every((b) => b.escalates)
    )
  // A failure of work that only met rules that stay cannot escalate. A step
  // that moved is left undecided, since a state that it entered can hold a
  // child that is refused. So is any failure after the first microstep.
  if (
    escalated &&
    i === 0 &&
    /^w:[0-9]+:(Member)?(Error|Defect):$/.test(trigger) &&
    !step.exitedPaths.length &&
    !step.enteredPaths.length
  )
    return false
  // A bookmark can restore any states below its parent. The rest are fixed.
  const restored = ran.flatMap(({ targets }) =>
    targets.flatMap(({ path }) => {
      const target = g.states.get(path)
      return target?.kind === "History" ? [target.parentPath ?? ""] : []
    }),
  )
  const fixed = (paths: readonly string[]) =>
    new Set(paths.filter((path) => !restored.some((parent) => isDescendantPath(path, parent))))
  const expected = fixed(ran.flatMap(({ entries }) => entries ?? []))
  const entered = fixed(step.enteredPaths)
  return (
    expected.size === entered.size &&
    [...expected].every((path) => entered.has(path)) &&
    restored.every((parent) => step.enteredPaths.some((path) => isDescendantPath(path, parent)))
  )
}

/** States are numbered too, but the configuration is stored by name. Replay
 * the recorded movement and check that it ends there. */
function leadsTo(configuration: readonly string[], row: InspectStepRow, steps: readonly MicrostepFact[]) {
  const active = priorMembership(configuration, steps)
  for (const [i, step] of steps.entries()) {
    // A machine that ends runs every exit and keeps its last configuration.
    if (row.trace[i]?.trigger === "terminal") continue
    if (step.transitions.some(({ traceId }) => !active.has(traceId.slice(0, traceId.lastIndexOf("#")))))
      return false
    for (const path of step.exitedPaths) if (!active.delete(path)) return false
    for (const path of step.enteredPaths) {
      if (active.has(path)) return false
      active.add(path)
    }
  }
  return active.size === configuration.length && configuration.every((path) => active.has(path))
}

/** A trace and a delivery refer to work by number and by ID, and only this chart
 * can name them if the step ran under the same rules. That is not known of a
 * step without a digest, or if the chart has none. */
const sameRules = (row: InspectStepRow, g: Geometry) =>
  row.rules !== undefined && row.rules === g.model.rules

function traceFacts(row: InspectStepRow, g: Geometry) {
  const same = sameRules(row, g)
  const microsteps = row.trace.map(({ index, trigger, exits, winners, entries }) => {
    const numbered = trigger !== "boot" && trigger !== "terminal" && trigger !== "reconcile"
    // The name of a command is in the trace. All else is a number of this chart.
    const event =
      trigger.startsWith("e:") || (numbered && same)
        ? selector(trigger, g.model.semanticOrder, g.mounts).trigger
        : undefined
    return new MicrostepFact({
      position: index,
      ...(event !== undefined && { event }),
      transitions: winners.map(({ source, position, branch }) => ({
        traceId: stateAt(g, source, row.seq) + "#" + position,
        ...(branch !== undefined && { branch }),
      })),
      exitedPaths: exits.map((i) => stateAt(g, i, row.seq)),
      enteredPaths: entries.map((i) => stateAt(g, i, row.seq)),
    })
  })
  const { configuration } = row.snapshot
  if (!leadsTo(Schema.decodeUnknownSync(Strings)(configuration), row, microsteps))
    invalid("ChartMismatch", "The saved states do not fit this chart", row.seq)
  const matchesChart = same && microsteps.every((step, i) => explains(step, row, i, g))
  return {
    matchesChart,
    microsteps: matchesChart
      ? microsteps
      : microsteps.map((step) => new MicrostepFact(Struct.assign(step, { transitions: [] }))),
  }
}

/** The row saved just before this one names the states that this one started
 * from. Without it, a renumbered source state cannot be told from the real one. */
function follows(previous: InspectStepRow, row: InspectStepRow, steps: readonly MicrostepFact[]) {
  // A step without a trace, such as a migration, does not say where it started.
  if (!steps.length) return
  const before = Schema.decodeUnknownSync(Strings)(previous.snapshot.configuration)
  const start = priorMembership(Schema.decodeUnknownSync(Strings)(row.snapshot.configuration), steps)
  if (start.size !== before.length || before.some((path) => !start.has(path)))
    invalid("ChartMismatch", "The step does not start from the states saved before it", row.seq)
}
/** Whether a row is the one saved just before another in the same machine. */
function precedes(previous: InspectStepRow, row: InspectStepRow, g: Geometry) {
  const owner = identityOf(row, g.model)
  return (
    previous.seq === row.seq - 1 &&
    (previous.chartName === undefined || previous.chartName === owner.chartName) &&
    (previous.instanceId === undefined || previous.instanceId === owner.instanceId) &&
    sameOwner(identityOf(previous, g.model), owner)
  )
}

type SavedEvent = Pick<EventFact, "event" | "dataOmitted">
const isTimelineEvent = Schema.is(TimelineEvent)
function eventOf(row: InspectStepRow): SavedEvent {
  const event = row.originalEvent ?? row.event
  if (isTimelineEvent(event)) return { event }
  // Without a name there is nothing to show.
  const { _tag } = Schema.decodeUnknownSync(Schema.Struct({ _tag: Schema.String }))(event)
  return { event: { _tag }, dataOmitted: true }
}

function priorMembership(configuration: readonly string[], steps: readonly MicrostepFact[]): Set<string> {
  const prior = new Set(configuration)
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = required(steps[i], "InvalidRecord", "Missing microstep")
    for (const path of step.enteredPaths) prior.delete(path)
    for (const path of step.exitedPaths) prior.add(path)
  }
  return prior
}

function candidates(
  g: Geometry,
  row: InspectStepRow,
  snapshot: CanonicalSnapshot,
  steps: readonly MicrostepFact[],
): readonly CandidateFact[] {
  // Without a trace neither the prior states nor the selected arms are known.
  const trigger = row.trace[0]?.trigger
  if (trigger === undefined) return []
  const active = priorMembership(snapshot.configuration, steps)
  const taken = steps[0]?.transitions ?? []
  const facts: CandidateFact[] = []
  for (const state of g.states.values()) {
    if (!active.has(state.identity.path)) continue
    for (const edge of state.anatomy.transitions) {
      if (!acceptsTrigger(edge, trigger, g)) continue
      const { identity, alternatives } = edge
      for (const [i, outcome] of (alternatives ?? [edge]).entries()) {
        const { guard, targets } = outcome
        const branch = alternatives ? i : undefined
        facts.push(
          new CandidateFact({
            identity,
            sourcePath: identity.sourcePath,
            ...(branch !== undefined && { branch }),
            movement: movementOf(outcome),
            ...(guard && { guard }),
            targets,
            selected: taken.some((t) => t.traceId === identity.traceId && t.branch === branch),
          }),
        )
      }
    }
  }
  return facts
}

export function projectStepCandidates(
  row: InspectStepRow,
  model: StatechartReadModel,
): Projection<readonly CandidateFact[]> {
  return project(() => {
    const g = indexOf(model)
    identityOf(row, model)
    const { matchesChart, microsteps } = traceFacts(row, g)
    if (!matchesChart)
      invalid("ChartMismatch", "The saved step and this chart do not identify the rules that ran", row.seq)
    return candidates(g, row, snapshotOf(row.snapshot, g), microsteps)
  })
}

// Potential handlers are not permissions or guard verdicts. Require *both* a
// public address and an ordinary event selector on a currently active owner.
function publicTag(tag: string): boolean {
  return !/^(?:motive|done|error|defect|retrying|exhausted|member(?:added|removed|done|error|defect)|empty|settled|emit)\./i.test(
    tag,
  )
}

export function projectAcceptedEvents(
  model: StatechartReadModel,
  configuration: readonly string[],
): readonly AcceptedEventFact[] {
  const active = new Set(configuration)
  const exposed = new Set(model.accepts?.filter(publicTag))
  const groups = new Map<string, Array<AcceptedEventFact["candidates"][number]>>()
  for (const state of stateFactsInSemanticOrder(model)) {
    if (!active.has(state.identity.path)) continue
    for (const edge of state.anatomy.transitions) {
      for (const term of edge.selectors ?? []) {
        const tag = term.trigger
        if (!tag || !term.key.startsWith("e:") || !exposed.has(tag)) continue
        const entries = groups.get(tag) ?? []
        entries.push({
          identity: edge.identity,
          sourcePath: state.identity.path,
          ...(edge.guard && { guard: edge.guard }),
          targets: edge.targets,
        })
        groups.set(tag, entries)
      }
    }
  }
  return Array.from(groups, ([tag, items]) => new AcceptedEventFact({ tag, candidates: items }))
}

export function projectAcceptedEventTags(
  chart: Declaration,
  configuration: readonly string[],
): readonly string[] {
  const exposed = new Set(chart.accepts.map(eventName).filter(publicTag))
  const active = new Set(configuration)
  const tags = new Set<string>()
  for (const node of compile(chart).nodes) {
    if (!active.has(node.path)) continue
    for (const key of Object.keys(node.dispatch)) {
      if (key.startsWith("e:") && exposed.has(key.slice(2))) tags.add(key.slice(2))
    }
  }
  return [...tags]
}

// The inspection service returns an ascending suffix of Steps. Each undo
// restores the previous state of the head and its separate member table.
const StoredMember = Schema.Struct({ ...Generation.fields, ...MemberFields })
const Frame = Schema.Struct({
  version: Schema.Literal(1),
  status: SnapshotStatus,
  states: Schema.JsonObject,
  history: Schema.JsonObject,
  ancestors: Schema.Array(Owner),
  result: Schema.optionalKey(Schema.Json),
  work: Schema.Record(
    Schema.String,
    Schema.Struct({ token: Schema.String, single: Schema.optionalKey(StoredMember) }),
  ),
})
const slotOf = (row: typeof Evidence.Slot.Type) => JSON.stringify([row.mountId, row.memberKey])

function storageSnapshot(g: Geometry, seq: number, wire: Schema.JsonObject, members: Iterable<MemberRow>) {
  const frame = Schema.decodeUnknownSync(Frame)(wire)
  const facets: Array<readonly [string, Schema.Json]> = []
  for (const state of g.states.values()) {
    const id = state.identity.stableId ?? state.identity.path
    const value = frame.states[id]
    if (Object.hasOwn(frame.states, id) && value !== undefined) facets.push([state.identity.path, value])
  }
  if (Object.keys(frame.states).length !== facets.length)
    invalid("UnknownState", "Checkpoint state id", seq)
  const byKind: { Activity: WorkMember[]; Timer: WorkMember[]; Child: WorkMember[] } = {
    Activity: [],
    Timer: [],
    Child: [],
  }
  function add(id: string, stored: typeof StoredMember.Type, key?: string) {
    const mount = required(g.byId.get(id), "UnknownMount", id, seq)
    const { revision, microstep, ordinal, ...fields } = stored
    if (
      mount.kind === "Provider" ||
      !Object.hasOwn(frame.work, id) ||
      (key === undefined) !== (mount.mode === "single") ||
      fields.key !== key ||
      revision > seq
    ) {
      return invalid("InvalidRecord", "Incoherent member at " + id, seq)
    }
    byKind[mount.kind].push({
      ...fields,
      statePath: mount.statePath,
      occurrence: mount.name,
      position: { revision, microstep, ordinal },
    })
  }
  for (const [id, cohort] of Object.entries(frame.work)) {
    required(g.byId.get(id), "UnknownMount", id, seq)
    if (cohort.single) add(id, cohort.single)
  }
  for (const member of members) {
    add(member.mountId, Schema.decodeUnknownSync(StoredMember)(member.member), member.memberKey)
  }
  const snapshot = snapshotOf(
    {
      _tag: frame.status,
      seq,
      facets: Object.fromEntries(facets),
      configuration: facets.map(([path]) => path),
      history: Object.keys(frame.history),
      activities: byKind.Activity,
      timers: byKind.Timer,
      children: byKind.Child,
      ...(frame.result !== undefined && frame.status === "Done" && { value: frame.result }),
      ...(frame.result !== undefined &&
        (frame.status === "Error" || frame.status === "Escalated") && { cause: frame.result }),
    },
    g,
  )
  return { snapshot, ancestors: frame.ancestors }
}

function rewind(wire: Schema.JsonObject, members: Map<string, MemberRow>, step: Step) {
  const reverse = Schema.decodeUnknownSync(Evidence.Undo, { onExcessProperty: "error" })(step.undo)
  for (const slot of reverse.removed) {
    if (!members.delete(slotOf(slot))) invalid("InvalidRecord", "Missing member to rewind", step.seq)
  }
  for (const member of reverse.replaced) members.set(slotOf(member), member)
  try {
    for (const { fields, ...slot } of reverse.changed) {
      const row = required(members.get(slotOf(slot)), "InvalidRecord", "Missing member to rewind", step.seq)
      const member = structuredClone(row.member)
      FieldCodec.revert(member, fields, "member")
      members.set(slotOf(slot), { ...row, member })
    }
    FieldCodec.revert(wire, reverse.fields)
  } catch {
    invalid("InvalidRecord", "Invalid undo", step.seq)
  }
}

/** Supply the rows from StatechartInspect for the same target and observation.
 * A suffix must extend through the head. Cross-revision reads use each revision's
 * geometry, just like projecting an Engine.Row directly. */
export function inspectSteps(input: {
  readonly head: Head
  readonly members: readonly MemberRow[]
  readonly steps: readonly Step[]
  readonly model: StatechartReadModel
}): Projection<readonly InspectStepRow[]> {
  return project(() => {
    const { head, steps, model } = input
    const g = indexOf(model)
    if (head.chartName !== model.chartName) invalid("IdentityMismatch", "Head target", head.seq)
    const members = new Map(input.members.map((row) => [slotOf(row), row]))
    if (members.size !== input.members.length)
      invalid("InvalidRecord", "Duplicate checkpoint member", head.seq)
    const wire = structuredClone(head.head)
    const rows: InspectStepRow[] = []
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = required(steps[i], "InvalidWindow", "Missing retained row")
      if (step.seq !== head.seq - rows.length)
        invalid("InvalidWindow", "Non-contiguous inspection", step.seq)
      if (!sameOwner(step, head)) invalid("IdentityMismatch", "Step target", step.seq)
      rows.push({
        chartName: head.chartName,
        instanceId: head.instanceId,
        seq: step.seq,
        occurredAt: DateTime.toEpochMillis(step.occurredAt),
        event: Schema.decodeSync(Schema.JsonObject)(step.event),
        provenance: Schema.decodeSync(Evidence.Provenance)(step.provenance),
        trace: Schema.decodeSync(Evidence.Trace)(step.trace),
        rules: step.rules ?? null,
        ...storageSnapshot(g, step.seq, structuredClone(wire), members.values()),
      })
      if (i > 0) rewind(wire, members, step)
    }
    return rows.reverse()
  })
}

function mountedAt(g: Geometry, kind: MountFact["kind"], member: WorkMember): MountFact {
  return required(
    g.mounts.find(
      (m) => m.kind === kind && m.statePath === member.statePath && m.name === member.occurrence,
    ),
    "UnknownMount",
    member.occurrence,
  )
}
function generationOf(member: Snapshot.Member) {
  const { revision, microstep, ordinal } = member
  return { revision, microstep, ordinal }
}
/** The place of saved work. A step holds its path and name, so they can be shown
 * even if this chart no longer has the work. Only the chart knows its definition. */
function placeOf(row: InspectStepRow, g: Geometry, kind: MountFact["kind"], member: WorkMember): Place {
  return sameRules(row, g) ? mountedAt(g, kind, member) : savedAt(member)
}
const savedAt = ({ statePath, occurrence: name }: WorkMember) => ({ statePath, name })
interface Activation {
  readonly ref: string
  readonly key?: string
  readonly attempt: number
  readonly position: Snapshot.Generation
}
type Place = Pick<MountFact, "statePath" | "name"> & Partial<Pick<MountFact, "src">>
function timerFact(mount: Place, member: Activation): TimerArmedFact {
  const position = member.position.revision
  return new TimerArmedFact({
    key: member.key === undefined ? ["timer", mount.statePath, mount.name, position].join("/") : member.ref,
    statePath: mount.statePath,
    timer: mount.name,
    position,
    ...(member.key !== undefined && { memberKey: member.key }),
    generation: member.position,
    ref: member.ref,
  })
}
function activityFact(mount: Place, member: Activation): ActivityStartedFact {
  return new ActivityStartedFact({
    key: member.ref,
    statePath: mount.statePath,
    invokeId: mount.name,
    ...(mount.src !== undefined && { src: mount.src }),
    position: member.position.revision,
    attempt: member.attempt,
  })
}
function scheduleOf(row: InspectStepRow, g: Geometry, snapshot: CanonicalSnapshot): ScheduleFact {
  if (row.schedule) return row.schedule
  const armed: TimerArmedFact[] = []
  const started: ActivityStartedFact[] = []
  const canceledTimerKeys: string[] = []
  const stoppedActivityKeys: string[] = []
  if (row.plan && sameRules(row, g)) {
    for (const intent of row.plan) {
      if (intent._tag !== "Start" && intent._tag !== "Stop") continue
      const m = intent.member
      const mount = required(g.mounts[m.mount], "UnknownMount", String(m.mount), row.seq)
      const activation = { ...m, position: generationOf(m) }
      if (mount.kind === "Timer") {
        const fact = timerFact(mount, activation)
        if (intent._tag === "Start") armed.push(fact)
        else canceledTimerKeys.push(fact.key)
      } else if (mount.kind === "Activity") {
        if (intent._tag === "Start") started.push(activityFact(mount, activation))
        else stoppedActivityKeys.push(m.ref)
      }
    }
  } else {
    for (const member of snapshot.timers) {
      if (member.position.revision === row.seq && member.status === "Running")
        armed.push(timerFact(placeOf(row, g, "Timer", member), member))
    }
    for (const member of snapshot.activities) {
      if (member.position.revision === row.seq && member.status === "Running")
        started.push(activityFact(placeOf(row, g, "Activity", member), member))
    }
  }
  return new ScheduleFact({ armed, canceledTimerKeys, started, stoppedActivityKeys })
}

const workOf = (snapshot: CanonicalSnapshot) => [
  ...snapshot.activities,
  ...snapshot.children,
  ...snapshot.timers,
]
function familyOf(row: InspectStepRow, snapshot: CanonicalSnapshot): FamilyFact {
  if (!row.family)
    return new FamilyFact({
      armedKeys: workOf(snapshot).flatMap((m) =>
        m.key !== undefined && m.position.revision === row.seq ? [m.key] : [],
      ),
      canceledKeys: [],
    })
  const armedKeys: string[] = [],
    canceledKeys: string[] = []
  for (const change of row.family) {
    if (change._tag === "Added" || change._tag === "Restarted") armedKeys.push(change.key)
    if (change._tag === "Removed" || change._tag === "Restarted") canceledKeys.push(change.key)
  }
  return new FamilyFact({ armedKeys, canceledKeys })
}

function retryOf(
  row: InspectStepRow,
  g: Geometry,
  saved: SavedEvent,
  snapshot: CanonicalSnapshot,
): Option.Option<RetryFact> {
  if (row.retry) return Option.some(row.retry)
  if (!sameRules(row, g)) return Option.none()
  const cause = causeOf(row, g, saved, snapshot)
  const child = cause._tag === "Engine" && cause.event === "ChildRetry"
  const waiting = child || (cause._tag === "Engine" && cause.event === "WaitRetry")
  const trigger = row.trace[0]?.trigger
  const failed = trigger?.match(/^w:(\d+):(?:Member)?Error:/)
  if (!waiting && !failed) return Option.none()
  const stopped =
    row.plan?.flatMap((i) =>
      i._tag === "Stop" &&
      i.member.status === "Running" &&
      (!failed || i.member.mount === Number(failed[1]))
        ? [i.member]
        : [],
    ) ?? []
  // Without a delivery, two that wait for a retry cannot be told apart.
  const ref = isDelivery(saved.event) ? saved.event.packet.ref : undefined
  const retrying = (child ? snapshot.children : snapshot.activities).filter(
    (m) => m.status === "Retrying" && (ref === undefined || m.ref === ref),
  )
  const prior = stopped.length === 1 ? stopped[0] : undefined
  const current = waiting && retrying.length === 1 ? retrying[0] : undefined
  const m = prior ?? current
  if (!m) return Option.none()
  const mount = prior
    ? g.mounts[prior.mount]
    : current
      ? mountedAt(g, child ? "Child" : "Activity", current)
      : undefined
  if (!mount?.retryRef) return Option.none()
  const position = prior?.revision ?? current?.position.revision
  const kind = mount.kind === "Child" ? "Child" : "Activity"
  const base = { statePath: mount.statePath, invokeId: mount.name }
  return Option.some(
    new RetryFact({
      identity:
        m.key === undefined ? { _tag: kind, ...base } : { _tag: `${kind}Member`, key: m.key, ...base },
      armingPosition: required(position, "InvalidRecord", "Missing retry position", row.seq),
      attempt: m.attempt,
      schedulePosition: m.attempt,
      verdict: waiting ? "retrying" : "exhausted",
    }),
  )
}

function sendOrigin(
  intent: Extract<Intent, { _tag: "Send" }>,
  g: Geometry,
  steps: readonly MicrostepFact[],
  ancestry: readonly Snapshot.Identity[],
  seq: number,
): EffectOriginFact | undefined {
  const mount = required(g.mounts[intent.member.mount], "UnknownMount", String(intent.member.mount), seq)
  const found: EffectOriginFact[] = []
  for (const step of steps) {
    const add = (phase: EffectOriginFact["phase"], path: string, actions: readonly ActionFact[]) => {
      if (
        actions.some(
          (a) => a.kind === "Send" && a.target === occurrence(mount) && a.event === intent.address,
        )
      ) {
        found.push(
          new EffectOriginFact({ ancestry, microstep: step.position, phase, source: { statePath: path } }),
        )
      }
    }
    for (const path of step.exitedPaths)
      add("Exit", path, required(g.states.get(path), "UnknownState", path, seq).anatomy.exit)
    for (const { traceId, branch } of step.transitions) {
      const { edge, outcome } = ranAt(g, traceId, branch, seq)
      add("Transition", edge.identity.sourcePath, outcome.actions)
    }
    for (const path of step.enteredPaths)
      add("Entry", path, required(g.states.get(path), "UnknownState", path, seq).anatomy.entry)
  }
  return found.length === 1 ? found[0] : undefined
}

const phases: Record<Extract<Intent, { _tag: "Emit" }>["origin"]["phase"], EffectOriginFact["phase"]> = {
  exit: "Exit",
  entry: "Entry",
  transition: "Transition",
  history: "History",
  activity: "Activity",
}
/** Sends need matching rules. Emits retain the origin recorded at commit. */
function effectsOf(
  row: InspectStepRow,
  g: Geometry,
  steps: readonly MicrostepFact[] | undefined,
  identity: StepIdentity,
): readonly PlanFact[] {
  const effects: PlanFact[] = []
  const ancestry = [
    ...(row.ancestors ?? []),
    { chartName: identity.chartName, instanceId: identity.instanceId },
  ]
  for (const intent of row.plan ?? []) {
    switch (intent._tag) {
      case "Emit":
      case "Send": {
        const origin =
          intent._tag === "Send"
            ? steps && sendOrigin(intent, g, steps, ancestry, row.seq)
            : "ancestry" in intent.origin
              ? new EffectOriginFact({
                  ancestry: intent.origin.ancestry,
                  microstep: intent.origin.microstep,
                  phase: phases[intent.origin.phase],
                  ...(intent.origin.phase === "activity"
                    ? {
                        source: intent.origin.address,
                        subject: intent.origin.subject,
                        ordinal: intent.origin.ordinal,
                      }
                    : { source: { statePath: intent.origin.statePath } }),
                })
              : undefined
        effects.push(
          new EffectFact({
            kind: intent._tag,
            ref: intent.address,
            ...(origin && { origin }),
            hasPayload:
              Predicate.isObject(intent.event) &&
              Object.keys(intent.event).some((field) => field !== "_tag"),
          }),
        )
        break
      }
      case "Start": {
        for (const claim of intent.member.claims ?? []) {
          effects.push(new ResourceAcquireFact({ request: Schema.decodeUnknownSync(Claim)(claim) }))
        }
        for (const output of intent.member.publications ?? []) {
          effects.push(new ResourcePreparedFact({ prepared: Schema.decodeUnknownSync(Prepared)(output) }))
        }
        for (const { provider } of Object.values(intent.member.bindings ?? {})) {
          effects.push(
            new ResourceAuthorityRequestFact({
              request: { provider, owner: intent.member.ref, attempt: intent.member.attempt },
            }),
          )
        }
        break
      }
      case "Stop":
        break
      case "Release": {
        const { key, path, provider, owner, grant } = intent.acquisition
        effects.push(
          new ResourceGrantReleaseFact({
            resource: intent.provider.resource.tag,
            key: Schema.decodeUnknownSync(Schema.Json)(key),
            path,
            provider,
            owner,
            grant,
            reason: intent.disposition,
          }),
        )
        break
      }
      case "Settle": {
        const { key, path, provider, owner, grant, evidence, _tag } = intent.operation
        effects.push(
          new ResourceDispositionFact({
            resource: intent.provider.resource.tag,
            key: Schema.decodeUnknownSync(Schema.Json)(key),
            path,
            provider,
            owner,
            grant,
            disposition: _tag,
            ...(evidence !== undefined && { evidence: Schema.decodeUnknownSync(Schema.Json)(evidence) }),
          }),
        )
        break
      }
      case "Expiry":
        effects.push(
          Schema.decodeUnknownSync(ResourceExpiryFact)({
            kind: "ResourceExpiry",
            provider: intent.provider.id,
            ...intent.retention,
          }),
        )
        break
      case "Wake":
        effects.push(
          Schema.decodeSync(ResourceDecisionFact)({
            kind: "ResourceDecision",
            decision: { target: intent.target, ...(intent.refusal && { refusal: intent.refusal }) },
          }),
        )
        break
    }
  }
  for (const fact of row.resourcePlans ?? [])
    effects.push(Schema.decodeSync(PlanFact)(Schema.encodeSync(PlanFact)(fact)))
  return effects
}

function selection(row: InspectStepRow, g: Geometry): SelectedMacrostep {
  const identity = identityOf(row, g.model)
  const saved = eventOf(row)
  const snapshot = snapshotOf(row.snapshot, g)
  const { matchesChart, microsteps } = traceFacts(row, g)
  const p = row.provenance
  const messageId =
    row.meta?.messageId ??
    (p._tag === "ExternalAdmission"
      ? p.admissionId
      : JSON.stringify([p.owner.chartName, p.owner.instanceId, p.seq, p.actionIndex]))
  return new SelectedMacrostep({
    identity,
    occurredAt: DateTime.makeUnsafe(row.occurredAt),
    event: new EventFact({
      ...saved,
      messageId,
      receivedAt: DateTime.makeUnsafe(row.meta?.receivedAt ?? row.occurredAt),
    }),
    snapshot,
    configuration: snapshot.configuration,
    matchesChart,
    microsteps,
    effects: effectsOf(row, g, matchesChart ? microsteps : undefined, identity),
    retry: retryOf(row, g, saved, snapshot),
    schedule: scheduleOf(row, g, snapshot),
    families: familyOf(row, snapshot),
  })
}

/** Whose step a row is. This needs no trace or state, so it also answers for
 * a step the model cannot read. */
export function projectStepIdentity(
  row: InspectStepRow,
  model: StatechartReadModel,
): Projection<StepIdentity> {
  return project(() => identityOf(row, model))
}

export function projectSelectedMacrostep(
  row: InspectStepRow,
  model: StatechartReadModel,
): Projection<SelectedMacrostep> {
  return project(() => selection(row, indexOf(model)))
}

// Diary sentences ------------------------------------------------------------

type Shown = "Engine" | "Interrupt" | "Defect" | "Resource"
type Condition = (mount: MountFact) => boolean
const isTimer: Condition = (mount) => mount.kind === "Timer"
const isActivity: Condition = (mount) => mount.kind === "Activity"
const isChild: Condition = (mount) => mount.kind === "Child"
const isProvider: Condition = (mount) => mount.kind === "Provider"
const retries: Condition = (mount) => mount.retryRef !== undefined
/** The engine's own events, by the names it saves them under. The conditions say
 * which work an event is about. Under the same rules, a chart without such work
 * never had the event. So a condition may only ask what `ruleDigest` covers. It
 * leaves out schemas, and with them which Activity uses a Resource.
 * A new stimulus does not compile until it is listed. */
const engineEvents: ReadonlyMap<string, readonly [Shown, ...Condition[]]> = new Map(
  Object.entries({
    Interrupt: ["Interrupt"],
    Cancel: ["Interrupt"],
    Escalate: ["Defect"],
    Event: ["Engine"],
    Timer: ["Engine", isTimer],
    Retry: ["Engine", retries],
    Outcome: ["Engine", isActivity],
    WaitRetry: ["Engine", isActivity, retries],
    ActivityEmit: ["Engine", isActivity],
    Progress: ["Engine", isActivity],
    ChildOutcome: ["Engine", isChild],
    ChildRetry: ["Engine", isChild, retries],
    ChildEmit: ["Engine", isChild],
    Ready: ["Resource", isActivity],
    Publish: ["Resource", isActivity],
    Published: ["Resource", isActivity],
    Expire: ["Resource", isProvider],
  } satisfies Record<Stimulus["_tag"], readonly [Shown, ...Condition[]]>),
)
/** The engine saves its events as a bare name. Cluster adds the delivery.
 * `Engine.Row` asks the same of every other driver. */
const isDelivery = Schema.is(Delivery.Header)
const isBare = (event: TimelineEvent) => Object.keys(event).length === 1

/** What the saved step shows about its cause, and no more. A command can have
 * the name and the fields of an event of the engine, so neither says who sent it. */
function causeOf(
  row: InspectStepRow,
  g: Geometry,
  { event, dataOmitted }: SavedEvent,
  snapshot: CanonicalSnapshot,
): StepCause {
  const tag = event._tag
  const trigger = row.trace[0]?.trigger
  if (trigger?.startsWith("e:")) return { _tag: "External", tag: trigger.slice(2) }
  const same = sameRules(row, g)
  const command = !same || g.commands.has(tag)
  const { migrationId, sourceSeq, epoch } = event
  if (
    tag === "Migrate" &&
    typeof migrationId === "string" &&
    typeof epoch === "string" &&
    sourceSeq === row.seq - 1
  )
    return command ? { _tag: "Uncertain", tag } : { _tag: "Migration", migrationId }
  const [shown, ...conditions] = engineEvents.get(tag) ?? []
  if (shown === "Interrupt") {
    // The engine's own always end the machine this way, and no command does.
    const ended = row.snapshot._tag === (tag === "Cancel" ? "Cancelled" : "Interrupted")
    return ended ? { _tag: "Interrupt", cancelled: tag === "Cancel" } : { _tag: "External", tag }
  }
  // The trace of a command starts with its name, and that of a new machine with "boot".
  if (trigger === undefined || trigger === "boot") {
    if (!shown) return { _tag: "External", tag }
    if (command) {
      const possible =
        !dataOmitted &&
        (isBare(event) || isDelivery(event)) &&
        (!same || !conditions.length || g.mounts.some((mount) => conditions.every((is) => is(mount))))
      return { _tag: possible ? "Uncertain" : "External", tag }
    }
  }
  // From here on it is the engine's. A trace holds numbers, and only the same
  // rules give them names. A delivery holds the ID of its work, which no rules
  // vouch for. But if the work is still in the snapshot, its name is there too.
  const [kind, index, channel] = same ? (trigger ?? "").split(":") : []
  const mount = kind === "w" ? g.mounts[Number(index)] : undefined
  const ref = isDelivery(event) ? event.packet.ref : undefined
  const saved = ref === undefined ? undefined : workOf(snapshot).find((member) => member.ref === ref)
  const place = mount ?? (saved && savedAt(saved))
  const site = place && occurrence(place)
  const at = site !== undefined && { site }
  if (shown === "Resource") return { _tag: "Resource", event: tag, ...at }
  if (shown === "Defect") return { _tag: "Defect", source: g.model.chartName }
  if (kind === "s") return { _tag: "Completion", statePath: stateAt(g, Number(index), row.seq) }
  if (kind !== "w" || !channel || !mount || site === undefined) return { _tag: "Engine", event: tag, ...at }
  if (channel === "Defect" || channel === "MemberDefect") return { _tag: "Defect", source: site }
  if (channel.startsWith("Member")) {
    const key = typeof event.key === "string" && { key: event.key }
    return { _tag: "MemberResult", site, ...key, result: channel.slice("Member".length) }
  }
  // Such a signal is about the whole family. `Done` of a batch means that every
  // member has ended, also if the last one failed.
  if (mount.mode !== "single" && channel !== "Emit") return { _tag: "Engine", event: tag, site }
  if (mount.kind === "Timer") return { _tag: "Timer", timerId: site }
  if (mount.kind === "Child") return { _tag: "ChildResult", site, result: channel }
  return { _tag: channel === "Error" ? "InvokeError" : "InvokeDone", invokeId: site }
}

const pathDepth = (path: string): number => (path === "" ? 0 : path.split(".").length)
const uniquePaths = (paths: ReadonlyArray<string>): ReadonlyArray<string> => {
  const seen = new Set<string>()
  return paths.filter((path) => {
    if (seen.has(path)) return false
    seen.add(path)
    return true
  })
}
const isDescendantPath = (candidate: string, ancestor: string): boolean =>
  ancestor === "" ? candidate !== "" : candidate.startsWith(`${ancestor}.`)
const leafPaths = (paths: ReadonlyArray<string>): ReadonlyArray<string> =>
  paths.filter((path) => !paths.some((candidate) => isDescendantPath(candidate, path)))
const leafMost = (
  paths: ReadonlyArray<string>,
  semanticOrder: ReadonlyArray<string>,
): string | undefined => {
  let selected: string | undefined
  for (const path of paths) {
    if (
      selected === undefined ||
      pathDepth(path) > pathDepth(selected) ||
      (pathDepth(path) === pathDepth(selected) &&
        semanticOrder.indexOf(path) < semanticOrder.indexOf(selected))
    )
      selected = path
  }
  return selected
}
const shallowest = (paths: ReadonlyArray<string>): string | undefined => {
  let selected: string | undefined
  for (const path of paths) {
    if (selected === undefined || pathDepth(path) < pathDepth(selected)) selected = path
  }
  return selected
}
const regionPaths = (model: StatechartReadModel): ReadonlyArray<string> => {
  const paths: Array<string> = []
  const visit = (state: StateFact): void => {
    if (state.containmentRole === "Region") paths.push(state.identity.path)
    state.children.forEach(visit)
  }
  visit(model.root)
  return paths
}
const owningRegion = (path: string, regions: ReadonlyArray<string>): string | undefined =>
  regions.find((region) => path === region || isDescendantPath(path, region))
const leafInRegion = (
  paths: ReadonlyArray<string>,
  region: string,
  semanticOrder: ReadonlyArray<string>,
): string | undefined =>
  leafMost(
    paths.filter((path) => path === region || isDescendantPath(path, region)),
    semanticOrder,
  )

function outcomeOf(
  snapshot: CanonicalSnapshot,
  steps: readonly MicrostepFact[],
  model: StatechartReadModel,
): StepOutcome {
  const semanticOrder = model.semanticOrder
  const exited = uniquePaths(steps.flatMap((step) => step.exitedPaths))
  const entered = uniquePaths(steps.flatMap((step) => step.enteredPaths))
  const exitedLeaves = leafPaths(exited)
  const enteredLeaves = leafPaths(entered)
  if (exited.length === 0 && entered.length === 0) {
    // Only verified winners survive traceFacts. A targetless rule can live
    // on a region itself, or run alongside winners in several regions.
    const { edges } = indexOf(model)
    const sources = uniquePaths(
      steps.flatMap((step) =>
        step.transitions.map(({ traceId }) => edges.get(traceId)!.identity.sourcePath),
      ),
    )
    const leaves = leafPaths(snapshot.configuration).filter(
      (path) =>
        !sources.length || sources.some((source) => source === path || isDescendantPath(path, source)),
    )
    return {
      _tag: "Stayed",
      ...(sources.length && { sources }),
      stateLeaf: leaves.length === 1 ? Option.some(leaves[0]!) : Option.none(),
    }
  }
  const regions = regionPaths(model)
  const affectedRegions = regions.filter((region) =>
    [...exitedLeaves, ...enteredLeaves].some((path) => owningRegion(path, regions) === region),
  )
  if (affectedRegions.length > 1) {
    const sourceFallback = leafMost(exitedLeaves, semanticOrder) ?? shallowest(entered) ?? ""
    const targetFallback =
      leafMost(enteredLeaves, semanticOrder) ??
      leafMost(snapshot.configuration, semanticOrder) ??
      sourceFallback
    return {
      _tag: "MovedMultiRegion",
      regionSummaries: affectedRegions.map((region) => ({
        region,
        sourceLeaf: leafInRegion(exitedLeaves, region, semanticOrder) ?? sourceFallback,
        targetLeaf: leafInRegion(enteredLeaves, region, semanticOrder) ?? targetFallback,
      })),
      regionCount: affectedRegions.length,
    }
  }
  const sourceLeaf = leafMost(exitedLeaves, semanticOrder) ?? shallowest(entered) ?? ""
  return {
    _tag: "Moved",
    sourceLeaf,
    targetLeaf:
      leafMost(enteredLeaves, semanticOrder) ??
      leafMost(snapshot.configuration, semanticOrder) ??
      sourceLeaf,
  }
}

interface Bounds {
  readonly retainedStartSeq: number
  readonly coherentHeadSeq: number
}
function windowSize(bounds: Bounds): number {
  const { retainedStartSeq: start, coherentHeadSeq: end } = bounds
  const size = end - start + 1
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    !Number.isSafeInteger(size)
  ) {
    invalid("InvalidWindow", "Invalid retained bounds")
  }
  return size
}

export function projectMacrostepPosition(
  input: Bounds & {
    readonly row: InspectStepRow
    /** The row with the previous `seq` in the same instance. Any other row is
     * ignored. A step that did not start from its states fails. */
    readonly predecessor?: InspectStepRow | undefined
    readonly model: StatechartReadModel
    readonly selectedSeq: number
  },
): Projection<MacrostepPosition> {
  return project(() => {
    const { row, predecessor, model, selectedSeq } = input
    const setSize = windowSize(input)
    if (
      row.seq < input.retainedStartSeq ||
      row.seq > input.coherentHeadSeq ||
      !Number.isSafeInteger(selectedSeq) ||
      selectedSeq < input.retainedStartSeq ||
      selectedSeq > input.coherentHeadSeq
    ) {
      invalid("InvalidWindow", "Position outside retained window", row.seq)
    }
    const g = indexOf(model)
    const saved = eventOf(row)
    const { microsteps } = traceFacts(row, g)
    if (predecessor && precedes(predecessor, row, g)) follows(predecessor, row, microsteps)
    const snapshot = snapshotOf(row.snapshot, g)
    return new MacrostepPosition({
      identity: identityOf(row, model),
      oneBasedPosition: row.seq - input.retainedStartSeq + 1,
      setSize,
      isSelected: row.seq === selectedSeq,
      isLiveHead: row.seq === input.coherentHeadSeq,
      eventTag: saved.event._tag,
      cause: causeOf(row, g, saved, snapshot),
      outcome: outcomeOf(snapshot, microsteps, model),
      occurredAt: DateTime.makeUnsafe(row.occurredAt),
    })
  })
}

export function projectTemporalIndex(
  input: Bounds & {
    readonly chartName?: string
    readonly model: StatechartReadModel
    readonly rows: readonly InspectStepRow[]
  },
): Projection<TemporalReadModel> {
  return project(() => {
    const { model, rows, coherentHeadSeq, retainedStartSeq } = input
    if (input.chartName !== undefined && input.chartName !== model.chartName)
      invalid("IdentityMismatch", "Temporal chart")
    if (rows.length !== windowSize(input)) invalid("InvalidWindow", "Incomplete retained window")
    const g = indexOf(model)
    const states = new Map<string, TemporalFact>(),
      transitions = new Map<string, TemporalFact>()
    let owner: StepIdentity | undefined
    const visit = (fact: TemporalFact | undefined, seq: number) => ({
      count: (fact?.count ?? 0) + 1,
      latestSeq: seq,
    })
    for (const [i, row] of rows.entries()) {
      if (row.seq !== retainedStartSeq + i) invalid("InvalidWindow", "Out-of-order row", row.seq)
      const id = identityOf(row, model)
      if (owner && !sameOwner(owner, id)) invalid("IdentityMismatch", "Temporal instance", row.seq)
      owner = id
      // A step that does not match the chart names no transitions to count.
      const { microsteps } = traceFacts(row, g)
      const previous = rows[i - 1]
      if (previous) follows(previous, row, microsteps)
      for (const path of new Set(microsteps.flatMap((step) => step.enteredPaths)))
        states.set(path, new TemporalFact(visit(states.get(path), row.seq)))
      const ran = new Map<string, Set<number>>()
      for (const { traceId, branch } of microsteps.flatMap((step) => step.transitions)) {
        const branches = ran.get(traceId) ?? new Set()
        if (branch !== undefined) branches.add(branch)
        ran.set(traceId, branches)
      }
      for (const [traceId, taken] of ran) {
        const fact = transitions.get(traceId)
        const branches = { ...fact?.branches }
        for (const branch of taken) branches[branch] = (branches[branch] ?? 0) + 1
        transitions.set(
          traceId,
          new TemporalFact({ ...visit(fact, row.seq), ...(taken.size > 0 && { branches }) }),
        )
      }
    }
    return new TemporalReadModel({
      chartName: model.chartName,
      instanceId: owner?.instanceId ?? "",
      retainedStartSeq,
      coherentHeadSeq,
      states: Object.fromEntries(states),
      transitions: Object.fromEntries(transitions),
    })
  })
}

// Now ------------------------------------------------------------------------

interface HeadEvidence {
  readonly snapshot: CanonicalSnapshot
  readonly status?: typeof StorageStatus.Type
  readonly providers: readonly ResourceProtocol.Provider[]
}
function coherent(
  head: InspectHeadRow | undefined,
  selected: SelectedMacrostep,
  g: Geometry,
): HeadEvidence | undefined {
  if (!head || head.seq < selected.identity.seq) return
  if (!sameOwner(head, selected.identity)) return
  const read = project(() =>
    "head" in head
      ? storageSnapshot(g, head.seq, structuredClone(head.head), head.members ?? []).snapshot
      : snapshotOf(head.snapshot, g),
  )
  if (Result.isFailure(read)) {
    // A later head this model cannot read only adds deadlines and queues.
    if (head.seq > selected.identity.seq) return
    throw read.failure
  }
  const snapshot = read.success
  if (snapshot.seq !== head.seq) invalid("InvalidRecord", "Mismatched head revision", head.seq)
  return {
    snapshot,
    ...(head.status !== undefined && { status: Schema.decodeSync(StorageStatus)(head.status) }),
    providers: head.providers?.filter((p) => sameOwner(selected.identity, p)) ?? [],
  }
}

function matchesTimer(member: WorkMember, timer: TimerArmedFact): boolean {
  return (
    member.occurrence === timer.timer &&
    member.statePath === timer.statePath &&
    member.key === timer.memberKey &&
    member.ref === timer.ref &&
    member.status === "Running" &&
    Equal.equals(member.position, timer.generation)
  )
}

/** Evidence from another row. An older one can name a state this model no
 * longer has. It is then missing, and the selected step can still be shown. */
function earlier(row: InspectStepRow, selected: SelectedMacrostep, g: Geometry) {
  if (!sameOwner(identityOf(row, g.model), selected.identity)) return
  return Option.getOrUndefined(Result.getSuccess(project(() => snapshotOf(row.snapshot, g))))
}

function projectTimers(
  { selected: source, armingRows, referenceTime }: InspectionInput,
  selected: SelectedMacrostep,
  g: Geometry,
  head: HeadEvidence | undefined,
): readonly ArmedTimerFact[] {
  return selected.snapshot.timers
    .filter((m) => m.status === "Running")
    .map((member) => {
      const timer = timerFact(placeOf(source, g, "Timer", member), member)
      const row = armingRows.find(({ seq }) => seq === timer.position && seq <= selected.identity.seq)
      const arming = row && earlier(row, selected, g)
      const deadline = head?.snapshot.timers.find((m) => matchesTimer(m, timer))?.deadline
      return new ArmedTimerFact({
        timer,
        armingRowRetained: arming?.timers.some((m) => matchesTimer(m, timer)) ?? false,
        remainingMillis:
          deadline === undefined
            ? Option.none()
            : Option.some(Math.max(0, deadline - DateTime.toEpochMillis(referenceTime))),
      })
    })
}

// Simulate queue order without granting, resizing or mutating a provider.
// In bounded priority the first saturated waiter fences younger requests.
function queuePositions(ledger: ResourceProtocol.Ledger): ReadonlyMap<string, number> {
  const waiting = ledger.entries.filter((e) => e.status === "Waiting").map((e) => ({ ...e }))
  const positions = new Map<string, number>()
  const policy = ledger.policy
  const finish = (e: ResourceProtocol.Coordinate) =>
    required(e.finish, "InvalidRecord", "Missing virtual finish")
  function priority(a: ResourceProtocol.Coordinate, b: ResourceProtocol.Coordinate) {
    if (policy._tag === "fifo") return a.order - b.order
    if (policy._tag === "weightedFair")
      return ResourceScheduling.compare(finish(a), finish(b)) || a.order - b.order
    const rank = (e: ResourceProtocol.Coordinate) =>
      ledger.classes.indexOf(required(e.serviceClass, "InvalidRecord", "Missing service class"))
    return rank(a) - rank(b) || a.order - b.order
  }
  while (waiting.length) {
    let chosen = required(waiting[0], "InvalidRecord", "Missing request")
    for (const entry of waiting) {
      if (priority(entry, chosen) < 0) chosen = entry
      if (policy._tag === "boundedPriority" && entry.overtakes >= policy.maximumOvertakes) break
    }
    positions.set(chosen.id, positions.size + 1)
    if (policy._tag === "boundedPriority") {
      for (const entry of waiting) {
        if (entry === chosen) break
        entry.overtakes++
      }
    }
    waiting.splice(waiting.indexOf(chosen), 1)
  }
  return positions
}
function admissions(head: HeadEvidence | undefined): readonly ResourceAdmissionFact[] {
  const facts: ResourceAdmissionFact[] = []
  for (const { id, ledger } of head?.providers ?? []) {
    const positions = queuePositions(ledger)
    const policy = ledger.policy
    for (const entry of ledger.entries) {
      const orderingReason =
        policy._tag === "fifo"
          ? "RequestOrder"
          : policy._tag === "weightedFair"
            ? "VirtualFinish"
            : policy._tag === "strictPriority"
              ? "ServiceClass"
              : entry.overtakes >= policy.maximumOvertakes
                ? "OvertakeBound"
                : "ServiceClassWithinBound"
      facts.push(
        new ResourceAdmissionFact({
          request: { ...entry, key: Schema.decodeUnknownSync(Schema.Json)(entry.key) },
          group: id,
          status: entry.status,
          discipline: policy,
          queuePosition: Option.fromUndefinedOr(positions.get(entry.id)),
          queueDepth: positions.size,
          orderingReason,
        }),
      )
    }
  }
  return facts
}

function configuration(root: StateFact, active: ReadonlySet<string>): readonly ConfigurationFact[] {
  if (!active.has(root.identity.path)) return []
  return [
    new ConfigurationFact({
      state: root,
      children: root.children.flatMap((child) => configuration(child, active)),
    }),
  ]
}

export interface InspectionInput {
  readonly model: StatechartReadModel
  readonly selected: InspectStepRow
  readonly predecessor?: InspectStepRow | undefined
  readonly coherentHead?: InspectHeadRow | undefined
  readonly armingRows: readonly InspectStepRow[]
  readonly referenceTime: DateTime.Utc
}

/** The families that were open at this step. A saved member proves its family.
 * An empty one is known only from the chart, so only under the same rules. */
function familiesIn(row: InspectStepRow, snapshot: CanonicalSnapshot, g: Geometry) {
  const families: { site: string; kind: MountFact["kind"]; keys: string[] }[] = []
  // While a machine runs, each active state has all of its families, also the
  // empty ones. A machine that has ended has none.
  for (const mount of snapshot._tag === "Running" && sameRules(row, g) ? g.mounts : []) {
    if (mount.mode === "single" || mount.kind === "Provider") continue
    if (snapshot.configuration.includes(mount.statePath))
      families.push({ site: occurrence(mount), kind: mount.kind, keys: [] })
  }
  const members = { Activity: snapshot.activities, Timer: snapshot.timers, Child: snapshot.children }
  for (const kind of ["Activity", "Timer", "Child"] as const)
    for (const member of members[kind]) {
      if (member.key === undefined) continue
      const site = occurrence(savedAt(member))
      const family = families.find((f) => f.kind === kind && f.site === site)
      if (family) family.keys.push(member.key)
      else families.push({ site, kind, keys: [member.key] })
    }
  return families
}

function nowView(input: InspectionInput, selected: SelectedMacrostep, g: Geometry): NowView {
  const head = coherent(input.coherentHead, selected, g)
  const snapshot = selected.snapshot
  const active = new Set(snapshot.configuration)
  const resourceAdmissions = admissions(head)
  const timers = projectTimers(input, selected, g, head)
  const activities = snapshot.activities
    .filter((m) => m.status !== "Settled")
    .map((m) => {
      const fact = activityFact(placeOf(input.selected, g, "Activity", m), m)
      const scheduling =
        head?.snapshot.seq === snapshot.seq
          ? resourceAdmissions.find((r) => r.request.owner === m.ref)?.request
          : undefined
      return new ActivityFact({
        key: fact.key,
        statePath: fact.statePath,
        invokeId: fact.invokeId,
        ...(fact.src !== undefined && { src: fact.src }),
        position: fact.position,
        attempt: Option.some(m.attempt),
        status: m.status,
        scheduling: Option.fromUndefinedOr(scheduling),
      })
    })
  const childFamilies = snapshot.children.flatMap((m) =>
    m.key === undefined
      ? []
      : [
          new ChildFamilyFact({
            site: occurrence(placeOf(input.selected, g, "Child", m)),
            key: m.key,
            generation: m.position,
            ref: m.ref,
            exit: Option.fromUndefinedOr(m.exit),
          }),
        ],
  )
  const mountedFamilies = familiesIn(input.selected, snapshot, g)
  const data: DataFact[] = []
  for (const ownerPath of g.model.semanticOrder) {
    const value = snapshot.facets[ownerPath]
    if (value !== undefined && Object.hasOwn(snapshot.facets, ownerPath))
      data.push(new DataFact({ ownerPath, value }))
  }
  const acceptedEvents =
    snapshot._tag === "Running" ? projectAcceptedEvents(g.model, snapshot.configuration) : []
  return new NowView({
    snapshot,
    ...(head?.status !== undefined && { coherentHeadStorageStatus: head.status }),
    configuration: configuration(g.model.root, active),
    data,
    timers,
    activities,
    resourceAdmissions,
    childFamilies,
    mountedFamilies,
    acceptedEvents,
    suppressedEmptyLabels: [
      ...(!data.length ? ["Data declaration: None", "Data value: Unavailable"] : []),
      ...(!timers.length && !activities.length && !childFamilies.length && !mountedFamilies.length
        ? ["No armed timers, activities, invokes, or child families."]
        : []),
      ...(!acceptedEvents.length ? ["No accepted author events."] : []),
    ],
  })
}

// Step -----------------------------------------------------------------------

// Scope labels to the chart so a placement keeps its name even when only one copy changes.
function facetLabels(paths: readonly string[]) {
  const counts = new Map<string, number>()
  const candidates = paths.map((path) => {
    const segments = path.split(".")
    const suffixes = segments.map((_, i) => segments.slice(-i - 1).join("."))
    for (const suffix of suffixes) counts.set(suffix, (counts.get(suffix) ?? 0) + 1)
    return { path, suffixes }
  })
  const labels = new Map<string, string>()
  for (const { path, suffixes } of candidates)
    labels.set(path, suffixes.find((suffix) => counts.get(suffix) === 1) ?? path)
  return labels
}

function facetChanges(
  before: Schema.JsonObject,
  after: Schema.JsonObject,
  labels: ReadonlyMap<string, string>,
): readonly DataChangeFact[] {
  const changes: DataChangeFact[] = []
  function diff(a: Schema.Json | undefined, b: Schema.Json | undefined, path: readonly string[]) {
    if (Equal.equals(a, b)) return
    const records = Predicate.isReadonlyObject(a) && Predicate.isReadonlyObject(b)
    if (
      records ||
      (a === undefined && Predicate.isReadonlyObject(b)) ||
      (b === undefined && Predicate.isReadonlyObject(a))
    ) {
      const entries = (value: Schema.Json | undefined) =>
        new Map<string, Schema.Json>(
          value !== null && typeof value === "object" ? Object.entries<Schema.Json>(value) : [],
        )
      const first = entries(a)
      const last = entries(b)
      const keys = new Set([...first.keys(), ...last.keys()])
      if (keys.size) {
        for (const key of [...keys].sort()) diff(first.get(key), last.get(key), [...path, key])
        return
      }
      if (records) return
    }
    const [owner, ...fields] = path
    if (owner === undefined || fields.length === 0 || fields[0] === "_tag") return
    const name = (owner === "" ? fields : [labels.get(owner) ?? owner, ...fields]).join(".")
    changes.push(
      new DataChangeFact({
        name,
        kind: a === undefined ? "Added" : b === undefined ? "Removed" : "Changed",
        ...(a !== undefined && { before: a }),
        ...(b !== undefined && { after: b }),
      }),
    )
  }
  diff(before, after, [])
  return changes
}

function stepView(
  row: InspectStepRow,
  previous: InspectStepRow | undefined,
  selected: SelectedMacrostep,
  g: Geometry,
): StepView {
  const predecessor = previous && precedes(previous, row, g) ? earlier(previous, selected, g) : undefined
  if (previous && predecessor) follows(previous, row, selected.microsteps)
  const stateOf = (path: string) => required(g.states.get(path), "UnknownState", path, row.seq)
  const actions = (path: string, phase: "exit" | "entry") => {
    const state = stateOf(path)
    return new StateActionsFact({ state, actions: selected.matchesChart ? state.anatomy[phase] : [] })
  }
  const microsteps = selected.microsteps.map((step, i) => {
    const terminal = row.trace[i]?.trigger === "terminal"
    return new StepMicrostepFact({
      position: step.position,
      ...(step.event !== undefined && { event: step.event }),
      exited: step.exitedPaths.map((path) => actions(path, "exit")),
      transitions: step.transitions.map(({ traceId, branch }) => {
        const { edge, outcome } = ranAt(g, traceId, branch, row.seq)
        return new TransitionActionsFact({
          transition: edge,
          ...(branch !== undefined && { branch }),
          movement: movementOf(outcome),
          targets: outcome.targets,
          actions: outcome.actions,
        })
      }),
      entered: step.enteredPaths.map((path) => actions(path, "entry")),
      effects: selected.effects.filter(
        (effect): effect is EffectFact =>
          (effect.kind === "Emit" || effect.kind === "Send") &&
          effect.origin?.microstep === step.position &&
          (terminal
            ? effect.origin.phase === "Exit"
            : row.trace[i + 1]?.trigger !== "terminal" ||
              effect.origin.phase !== "Exit" ||
              step.exitedPaths.includes(effect.origin.source.statePath)),
      ),
    })
  })
  const names = (paths: readonly string[]) => uniquePaths(paths).map((path) => stateOf(path).identity.id)
  const event = selected.event
  return new StepView({
    cause: event,
    causeKind: causeOf(row, g, event, selected.snapshot),
    candidates: selected.matchesChart ? candidates(g, row, selected.snapshot, selected.microsteps) : [],
    microsteps,
    schedule: selected.schedule,
    families: selected.families,
    retry: selected.retry,
    result: new StepResultFact({
      enteredNames: names(selected.microsteps.flatMap((s) => s.enteredPaths)),
      exitedNames: names(selected.microsteps.flatMap((s) => s.exitedPaths)),
      dataChanges: predecessor
        ? facetChanges(predecessor.facets, selected.snapshot.facets, g.facetLabels)
        : [],
      predecessorAvailable: predecessor !== undefined,
      occurredAt: selected.occurredAt,
    }),
  })
}

/** Project one coherent observation. No engine, registry or wall clock is read. */
export function projectInspection(input: InspectionInput): Projection<Inspection> {
  return project(() => {
    const g = indexOf(input.model)
    const selected = selection(input.selected, g)
    return {
      selected,
      views: new InspectorViews({
        identity: selected.identity,
        now: nowView(input, selected, g),
        step: stepView(input.selected, input.predecessor, selected, g),
        json: new JsonInspectorView({ value: selected.snapshot }),
      }),
    }
  })
}
