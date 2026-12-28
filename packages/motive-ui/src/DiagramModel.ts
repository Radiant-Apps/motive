/** Renderer-neutral diagram identity, selection, and Workbench view models. */
import type { InspectorMode } from "./Command.js"
import { semanticIdValue } from "./DiagramIdentity.js"
import * as Layout from "./Layout.js"
import type * as ReadModel from "./ReadModel.js"
import * as Schema from "effect/Schema"
import * as Result from "effect/Result"

/** Availability of a coherent retained Workbench read. */
export type WorkbenchAvailability = "Ready" | "Reconnecting" | "CatchingUp" | "OwnerDeposed"

/** Renderer-neutral facts presented by the coherent statechart Workbench. */
export interface WorkbenchViewModel {
  readonly model: ReadModel.StatechartReadModel
  readonly temporal: ReadModel.TemporalReadModel
  readonly paintMode: "Model" | "Observed"
  readonly selected: ReadModel.SelectedMacrostep
  readonly generation: Layout.LayoutGeneration
  readonly geometry?: Layout.LayoutResult
  readonly focusedId?: Layout.SemanticId
  readonly anatomyId?: Layout.SemanticId

  readonly macrostepRows: ReadonlyArray<ReadModel.MacrostepPosition>
  readonly retainedStartSeq: number
  readonly coherentHeadSeq: number
  readonly pendingSeq?: number

  readonly inspectorViews: ReadModel.InspectorViews
  readonly inspectorMode: InspectorMode
  readonly coherentHeadStorageStatus?: NonNullable<ReadModel.NowView["coherentHeadStorageStatus"]>
  readonly availability: WorkbenchAvailability
  readonly selectionMode: "LIVE" | "PINNED"
  readonly timelineMode: "FOLLOWING" | "PINNED" | "PLAYING" | "SCRUBBING"
  readonly inspectorWidthPercent: number
}

/** A duplicate would make one semantic spelling name two different facts. */
export class SemanticIndexConflict extends Schema.TaggedError<
  SemanticIndexConflict,
  { readonly brand: unique symbol }
>()("SemanticIndexConflict", {
  kind: Schema.Literals(["StatePath", "TransitionTrace", "SemanticId", "SemanticOrder"]),
  identity: Schema.String,
}) {}

/** A transition target resolved to its canonical projected state. */
export interface ResolvedTransitionTarget {
  readonly _tag: "ResolvedTransitionTarget"
  readonly transitionTraceId: string
  readonly targetPath: string
  readonly target: ReadModel.StateFact
  readonly targetId: Layout.SemanticId
  readonly documentOrder: number
}

/** A transition target retained when its projected state is unavailable. */
export interface UnresolvedTransitionTarget {
  readonly _tag: "UnresolvedTransitionTarget"
  readonly transitionTraceId: string
  readonly targetPath: string
  readonly documentOrder: number
}

/** A transition target indexed with either resolved or unresolved evidence. */
export type IndexedTransitionTarget = ResolvedTransitionTarget | UnresolvedTransitionTarget

/** One authored transition joined to its owner and indexed targets. */
export interface IndexedTransition {
  readonly id: Layout.SemanticId
  readonly owner: ReadModel.StateFact
  readonly transition: ReadModel.TransitionFact
  readonly targets: ReadonlyArray<IndexedTransitionTarget>
}

/** The complete semantic identity index for one projected chart. */
export interface SemanticIndex {
  readonly chartName: string
  readonly statesByPath: ReadonlyMap<string, ReadModel.StateFact>
  readonly statesBySemanticId: ReadonlyMap<string, ReadModel.StateFact>
  readonly statesInDocumentOrder: ReadonlyArray<ReadModel.StateFact>
  readonly transitionsByTraceId: ReadonlyMap<string, IndexedTransition>
  readonly transitionsBySemanticId: ReadonlyMap<string, IndexedTransition>
  readonly transitionsInDocumentOrder: ReadonlyArray<IndexedTransition>
}

/** A selected macrostep from a different chart name than the semantic index. */
export class DiagramIdentityMismatch extends Schema.TaggedError<
  DiagramIdentityMismatch,
  { readonly brand: unique symbol }
>()("DiagramIdentityMismatch", {
  expectedChartName: Schema.String,
  actualChartName: Schema.String,
}) {}

/** An executed transition trace absent from the semantic index. */
export interface UnresolvedTransitionTrace {
  readonly _tag: "UnresolvedTransitionTrace"
  readonly traceId: string
  readonly microstepPosition: number
}

/** An active, entered, or exited state path absent from the semantic index. */
export interface UnresolvedStateSignal {
  readonly _tag: "UnresolvedStateSignal"
  readonly signal: "Active" | "Entered" | "Exited"
  readonly path: string
  readonly microstepPosition?: number
}

/** A focused semantic identifier absent from the semantic index. */
export interface UnresolvedFocus {
  readonly _tag: "UnresolvedFocus"
  readonly semanticId: string
}

/** Evidence retained when selected facts do not resolve through the semantic index. */
export type UnresolvedDiagramEvidence = UnresolvedTransitionTrace | UnresolvedStateSignal | UnresolvedFocus

/** A transition that ran, and which branch of its match. A repeated rule can
 * run more than one branch in a step, so an identifier can appear twice. */
export interface ExecutedTransition {
  readonly id: Layout.SemanticId
  readonly branch?: number
}

/** Selected semantic identifiers and evidence that could not be resolved. */
export interface SelectedDiagramSignals {
  readonly active: ReadonlyArray<Layout.SemanticId>
  readonly entered: ReadonlyArray<Layout.SemanticId>
  readonly exited: ReadonlyArray<Layout.SemanticId>
  readonly executed: ReadonlyArray<ExecutedTransition>
  readonly focused?: Layout.SemanticId
  /** The machine has ended, so no transition can still run. */
  readonly ended?: boolean
  readonly unresolved: ReadonlyArray<UnresolvedDiagramEvidence>
}

/** Derive the canonical semantic identifier for a state or authored transition. */
export const semanticId = (value: ReadModel.StateFact | ReadModel.TransitionFact): Layout.SemanticId =>
  new Layout.SemanticId({
    value: semanticIdValue(value),
  })

/** Build the one complete semantic authority for one projected chart. */
export const buildSemanticIndex = (
  model: ReadModel.StatechartReadModel,
): Result.Result<SemanticIndex, SemanticIndexConflict> => {
  const statesByPath = new Map<string, ReadModel.StateFact>()
  const statesBySemanticId = new Map<string, ReadModel.StateFact>()
  const statesInDocumentOrder: Array<ReadModel.StateFact> = []
  const semanticOwners = new Map<string, "State" | "Transition">()

  const visit = (state: ReadModel.StateFact): SemanticIndexConflict | undefined => {
    const path = state.identity.path
    if (statesByPath.has(path)) return new SemanticIndexConflict({ kind: "StatePath", identity: path })
    const id = semanticId(state).value
    if (semanticOwners.has(id)) return new SemanticIndexConflict({ kind: "SemanticId", identity: id })
    statesByPath.set(path, state)
    statesBySemanticId.set(id, state)
    semanticOwners.set(id, "State")
    statesInDocumentOrder.push(state)
    for (const child of state.children) {
      const conflict = visit(child)
      if (conflict !== undefined) return conflict
    }
    return undefined
  }

  const conflict = visit(model.root)
  if (conflict !== undefined) return Result.fail(conflict)

  const orderedPaths = statesInDocumentOrder.map(({ identity }) => identity.path)
  if (
    orderedPaths.length !== model.semanticOrder.length ||
    orderedPaths.some((path, index) => path !== model.semanticOrder[index])
  ) {
    return Result.fail(
      new SemanticIndexConflict({
        kind: "SemanticOrder",
        identity: JSON.stringify({ projected: orderedPaths, declared: model.semanticOrder }),
      }),
    )
  }

  const transitionsByTraceId = new Map<string, IndexedTransition>()
  const transitionsBySemanticId = new Map<string, IndexedTransition>()
  const transitionsInDocumentOrder: Array<IndexedTransition> = []
  for (const owner of statesInDocumentOrder) {
    for (const transition of owner.anatomy.transitions) {
      const traceId = transition.identity.traceId
      if (transitionsByTraceId.has(traceId))
        return Result.fail(new SemanticIndexConflict({ kind: "TransitionTrace", identity: traceId }))
      const id = semanticId(transition)
      if (semanticOwners.has(id.value))
        return Result.fail(new SemanticIndexConflict({ kind: "SemanticId", identity: id.value }))
      const targets = transition.targets.map((target): IndexedTransitionTarget => {
        const resolved = statesByPath.get(target.path)
        return resolved === undefined
          ? {
              _tag: "UnresolvedTransitionTarget",
              transitionTraceId: traceId,
              targetPath: target.path,
              documentOrder: target.documentOrder,
            }
          : {
              _tag: "ResolvedTransitionTarget",
              transitionTraceId: traceId,
              targetPath: target.path,
              target: resolved,
              targetId: semanticId(resolved),
              documentOrder: target.documentOrder,
            }
      })
      const indexed: IndexedTransition = { id, owner, transition, targets }
      transitionsByTraceId.set(traceId, indexed)
      transitionsBySemanticId.set(id.value, indexed)
      transitionsInDocumentOrder.push(indexed)
      semanticOwners.set(id.value, "Transition")
    }
  }

  return Result.succeed({
    chartName: model.chartName,
    statesByPath,
    statesBySemanticId,
    statesInDocumentOrder,
    transitionsByTraceId,
    transitionsBySemanticId,
    transitionsInDocumentOrder,
  })
}

const pushUnique = (output: Array<Layout.SemanticId>, seen: Set<string>, id: Layout.SemanticId): void => {
  if (seen.has(id.value)) return
  seen.add(id.value)
  output.push(id)
}

/** Join one selected macrostep to the canonical semantic index without layout work. */
export const projectSelectedSignals = (
  index: SemanticIndex,
  selected: ReadModel.SelectedMacrostep,
  focused?: Layout.SemanticId,
): Result.Result<SelectedDiagramSignals, DiagramIdentityMismatch> => {
  if (selected.identity.chartName !== index.chartName) {
    return Result.fail(
      new DiagramIdentityMismatch({
        expectedChartName: index.chartName,
        actualChartName: selected.identity.chartName,
      }),
    )
  }

  const active: Array<Layout.SemanticId> = []
  const entered: Array<Layout.SemanticId> = []
  const exited: Array<Layout.SemanticId> = []
  const executed: Array<ExecutedTransition> = []
  const unresolved: Array<UnresolvedDiagramEvidence> = []
  const activeSeen = new Set<string>()
  const enteredSeen = new Set<string>()
  const exitedSeen = new Set<string>()
  const executedSeen = new Set<string>()

  for (const path of selected.configuration) {
    const state = index.statesByPath.get(path)
    if (state === undefined) unresolved.push({ _tag: "UnresolvedStateSignal", signal: "Active", path })
    else pushUnique(active, activeSeen, semanticId(state))
  }

  for (const microstep of selected.microsteps) {
    for (const path of microstep.enteredPaths) {
      const state = index.statesByPath.get(path)
      if (state === undefined) {
        unresolved.push({
          _tag: "UnresolvedStateSignal",
          signal: "Entered",
          path,
          microstepPosition: microstep.position,
        })
      } else pushUnique(entered, enteredSeen, semanticId(state))
    }
    for (const path of microstep.exitedPaths) {
      const state = index.statesByPath.get(path)
      if (state === undefined) {
        unresolved.push({
          _tag: "UnresolvedStateSignal",
          signal: "Exited",
          path,
          microstepPosition: microstep.position,
        })
      } else pushUnique(exited, exitedSeen, semanticId(state))
    }
    for (const { traceId, branch } of microstep.transitions) {
      const transition = index.transitionsByTraceId.get(traceId)
      if (transition === undefined) {
        unresolved.push({
          _tag: "UnresolvedTransitionTrace",
          traceId,
          microstepPosition: microstep.position,
        })
        continue
      }
      const key = JSON.stringify([traceId, branch])
      if (executedSeen.has(key)) continue
      executedSeen.add(key)
      executed.push({ id: transition.id, ...(branch !== undefined && { branch }) })
    }
  }

  let acceptedFocus: Layout.SemanticId | undefined
  if (focused !== undefined) {
    if (index.statesBySemanticId.has(focused.value) || index.transitionsBySemanticId.has(focused.value)) {
      acceptedFocus = focused
    } else unresolved.push({ _tag: "UnresolvedFocus", semanticId: focused.value })
  }

  return Result.succeed({
    active,
    entered,
    exited,
    executed,
    ...(acceptedFocus === undefined ? {} : { focused: acceptedFocus }),
    ...(selected.snapshot._tag !== "Running" && { ended: true }),
    unresolved,
  })
}
