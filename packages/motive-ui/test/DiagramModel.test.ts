import { describe, expect, it } from "vitest"
import { Result, Struct } from "effect"
import * as DiagramModel from "../src/DiagramModel.js"
import * as Layout from "../src/Layout.js"
import * as ReadModel from "../src/ReadModel.js"
import { geometryModel, selectedMacrostep } from "./DiagramModel.fixture.js"

const requireSuccess = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

describe("DiagramModel", () => {
  it("indexes recursive public facts, every transition family, and branch cardinality", () => {
    const index = requireSuccess(DiagramModel.buildSemanticIndex(geometryModel))

    expect(index.statesInDocumentOrder.map(({ identity }) => identity.path)).toEqual(
      geometryModel.semanticOrder,
    )
    const transitionFamilies = index.transitionsInDocumentOrder.map(
      ({ transition }) => transition.identity.family,
    )
    expect(new Set(transitionFamilies)).toEqual(
      new Set(["Ordinary", "Timer", "InvokeDone", "InvokeError", "StateDone"]),
    )
    expect(transitionFamilies.filter((family) => family.startsWith("Invoke"))).toEqual([
      "InvokeDone",
      "InvokeError",
    ])
    expect(transitionFamilies.filter((family) => family.startsWith("Invoke"))).toHaveLength(2)

    const multiTarget = index.transitionsByTraceId.get("Idle#0")
    if (multiTarget === undefined) throw new Error("missing multi-target transition")
    expect(multiTarget.transition.targets).toHaveLength(2)
    expect(
      multiTarget.targets.every(
        (target): target is DiagramModel.ResolvedTransitionTarget =>
          target._tag === "ResolvedTransitionTarget",
      ),
    ).toBe(true)
    expect(multiTarget.id.value).toBe(DiagramModel.semanticId(multiTarget.transition).value)

    const targetless = index.transitionsByTraceId.get("Idle#1")
    expect(targetless?.transition.targets).toEqual([])
    expect(targetless?.targets).toEqual([])
  })

  it("retains unresolved target and trace evidence instead of guessing or dropping", () => {
    const idle = geometryModel.root.children[0]
    if (idle === undefined) throw new Error("missing fixture idle state")
    const firstTransition = idle.anatomy.transitions[0]
    if (firstTransition === undefined) throw new Error("missing fixture transition")
    const unresolvedTransition = new ReadModel.TransitionFact(
      Struct.assign(firstTransition, {
        targets: [new ReadModel.TransitionTarget({ path: "missing.path", documentOrder: 0 })],
      }),
    )
    const model = new ReadModel.StatechartReadModel(
      Struct.assign(geometryModel, {
        root: new ReadModel.StateFact(
          Struct.assign(geometryModel.root, {
            children: [
              new ReadModel.StateFact(
                Struct.assign(idle, {
                  anatomy: new ReadModel.StateAnatomy(
                    Struct.assign(idle.anatomy, {
                      transitions: [unresolvedTransition, ...idle.anatomy.transitions.slice(1)],
                    }),
                  ),
                }),
              ),
              ...geometryModel.root.children.slice(1),
            ],
          }),
        ),
      }),
    )
    const index = requireSuccess(DiagramModel.buildSemanticIndex(model))
    expect(index.transitionsByTraceId.get(firstTransition.identity.traceId)?.targets).toEqual([
      expect.objectContaining({
        _tag: "UnresolvedTransitionTarget",
        targetPath: "missing.path",
        transitionTraceId: firstTransition.identity.traceId,
      }),
    ])

    const signals = requireSuccess(
      DiagramModel.projectSelectedSignals(
        index,
        selectedMacrostep({ transitions: [{ traceId: "unknown-trace" }] }),
      ),
    )
    expect(signals.executed).toEqual([])
    expect(signals.unresolved).toEqual([
      { _tag: "UnresolvedTransitionTrace", traceId: "unknown-trace", microstepPosition: 0 },
    ])
  })

  it("joins active, entered, exited, executed, and focus through one identity index", () => {
    const index = requireSuccess(DiagramModel.buildSemanticIndex(geometryModel))
    const transition = index.transitionsByTraceId.get("Idle#0")
    if (transition === undefined) throw new Error("missing fixture transition")
    const focus = new Layout.SemanticId({ value: transition.id.value })
    const signals = requireSuccess(DiagramModel.projectSelectedSignals(index, selectedMacrostep(), focus))

    expect(signals.active.map(({ value }) => value)).toContain("state:Running.Left.LeftWorking")
    expect(signals.entered.map(({ value }) => value)).toContain("state:Running.Right.RightWorking")
    expect(signals.exited.map(({ value }) => value)).toEqual(["state:Idle"])
    expect(signals.executed).toEqual([{ id: transition.id }])
    expect(signals.focused).toEqual(focus)
    expect(signals.unresolved).toEqual([])
  })

  it("fails on duplicate authority and a selected step for another chart", () => {
    const firstState = geometryModel.root.children[0]
    if (firstState === undefined) throw new Error("missing fixture state")
    const duplicate = new ReadModel.StatechartReadModel(
      Struct.assign(geometryModel, {
        root: new ReadModel.StateFact(
          Struct.assign(geometryModel.root, {
            children: [...geometryModel.root.children, firstState],
          }),
        ),
      }),
    )
    const duplicateResult = DiagramModel.buildSemanticIndex(duplicate)
    expect(duplicateResult).toMatchObject({
      _tag: "Failure",
      failure: {
        _tag: "SemanticIndexConflict",
        kind: "StatePath",
      },
    })

    const index = requireSuccess(DiagramModel.buildSemanticIndex(geometryModel))
    const mixed = selectedMacrostep()
    const mixedResult = DiagramModel.projectSelectedSignals(
      index,
      new ReadModel.SelectedMacrostep(
        Struct.assign(mixed, {
          identity: new ReadModel.StepIdentity(
            Struct.assign(mixed.identity, { chartName: "OtherGeometry" }),
          ),
        }),
      ),
    )
    expect(mixedResult, "selected step crossed chart identities").toMatchObject({
      _tag: "Failure",
      failure: {
        _tag: "DiagramIdentityMismatch",
        expectedChartName: geometryModel.chartName,
        actualChartName: "OtherGeometry",
      },
    })
  })
})

it("tracks unresolved states and focus without inventing diagram authority", () => {
  const index = requireSuccess(DiagramModel.buildSemanticIndex(geometryModel))
  const selected = selectedMacrostep({
    configuration: ["", "Missing"],
    enteredPaths: ["Elsewhere"],
    exitedPaths: ["Old"],
  })
  const signals = requireSuccess(
    DiagramModel.projectSelectedSignals(index, selected, new Layout.SemanticId({ value: "state:Absent" })),
  )
  expect(signals.active.map((id) => id.value)).toEqual(["state:"])
  expect(signals.unresolved).toMatchObject([
    { _tag: "UnresolvedStateSignal", signal: "Active", path: "Missing" },
    { _tag: "UnresolvedStateSignal", signal: "Entered", path: "Elsewhere" },
    { _tag: "UnresolvedStateSignal", signal: "Exited", path: "Old" },
    { _tag: "UnresolvedFocus", semanticId: "state:Absent" },
  ])
})
