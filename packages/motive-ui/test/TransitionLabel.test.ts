import { describe, expect, it } from "@effect/vitest"
import * as ReadModel from "../src/ReadModel.js"
import * as TransitionLabel from "../src/TransitionLabel.js"

const modelWith = (
  values: ReadonlyArray<{ readonly trigger?: string; readonly family?: "Ordinary" | "Timer" }>,
): ReadModel.StatechartReadModel => {
  const sourcePath = ""
  return new ReadModel.StatechartReadModel({
    chartName: "TransitionLabelWitness",
    root: new ReadModel.StateFact({
      identity: new ReadModel.StateIdentity({
        path: sourcePath,
        id: "TransitionLabelWitness",
      }),
      documentOrder: 0,
      kind: "Atomic",
      containmentRole: "State",
      anatomy: new ReadModel.StateAnatomy({
        initialPaths: [],
        entry: [],
        exit: [],
        transitions: values.map(
          (value, documentPosition) =>
            new ReadModel.TransitionFact({
              identity: new ReadModel.TransitionIdentity({
                sourcePath,
                family: value.family ?? "Ordinary",
                documentPosition,
                traceId: `transition-${documentPosition}`,
              }),
              ...(value.trigger === undefined ? {} : { trigger: value.trigger }),
              kind: "External",
              targets: [],
              actions: [],
              escalates: false,
            }),
        ),
        timerMounts: [],
        activitySites: [],
        childSites: [],
      }),
      children: [],
    }),
    semanticOrder: [""],
  })
}

describe("TransitionLabel", () => {
  it("maps every listenable completion namespace to its authored citizen", () => {
    const model = modelWith([
      { trigger: "done.state.Active" },
      { trigger: "error.state.Active" },
      { trigger: "done.invoke.Work" },
      { trigger: "error.invoke.Work" },
      { trigger: "defect.invoke.Work" },
      { trigger: "memberdone.invoke.WorkBatch" },
      { trigger: "membererror.invoke.WorkBatch" },
      { trigger: "memberdefect.invoke.WorkBatch" },
      { trigger: "done.child.Worker" },
      { trigger: "error.child.Bootstrap.AnatomyShowcase.VisualChild" },
      { trigger: "defect.child.Worker" },
      { trigger: "done.children.Workers" },
      { trigger: "error.children.Workers" },
      { trigger: "defect.children.Workers" },
      { trigger: "memberdone.children.Workers" },
      { trigger: "membererror.children.Workers" },
      { trigger: "memberdefect.children.Workers" },
      { trigger: "done.timer.Refresh" },
      { trigger: "motive.done" },
      { trigger: "retrying.Work" },
    ])
    const first = TransitionLabel.make(model)
    const second = TransitionLabel.make(model)
    const expected: ReadonlyArray<readonly [string, string]> = [
      ["done.state.Active", "Active.Done"],
      ["error.state.Active", "Active.Error"],
      ["done.invoke.Work", "Work.Done"],
      ["error.invoke.Work", "Work.Error"],
      ["defect.invoke.Work", "Work.Defect"],
      ["memberdone.invoke.WorkBatch", "WorkBatch.MemberDone"],
      ["membererror.invoke.WorkBatch", "WorkBatch.MemberError"],
      ["memberdefect.invoke.WorkBatch", "WorkBatch.MemberDefect"],
      ["done.child.Worker", "Worker.Done"],
      ["error.child.Bootstrap.AnatomyShowcase.VisualChild", "VisualChild.Error"],
      ["defect.child.Worker", "Worker.Defect"],
      ["done.children.Workers", "Workers.Done"],
      ["error.children.Workers", "Workers.Error"],
      ["defect.children.Workers", "Workers.Defect"],
      ["memberdone.children.Workers", "Workers.MemberDone"],
      ["membererror.children.Workers", "Workers.MemberError"],
      ["memberdefect.children.Workers", "Workers.MemberDefect"],
      ["done.timer.Refresh", "Refresh.Done"],
      ["motive.done", "motive.done"],
      ["retrying.Work", "retrying.Work"],
    ]
    for (const [trigger, display] of expected) {
      expect(first(trigger)).toBe(display)
      expect(second(trigger)).toBe(display)
    }
    expect(first("unknown.trigger")).toBe("unknown.trigger")
  })

  it("qualifies only formatted collisions and falls back to the raw engine tag", () => {
    const qualified = TransitionLabel.make(
      modelWith([{ trigger: "done.state.A.Working" }, { trigger: "done.state.B.Working" }]),
    )
    expect(qualified("done.state.A.Working")).toBe("A.Working.Done")
    expect(qualified("done.state.B.Working")).toBe("B.Working.Done")

    const occurrenceQualified = TransitionLabel.make(
      modelWith([{ trigger: "defect.invoke.A.Work" }, { trigger: "defect.invoke.B.Work" }]),
    )
    expect(occurrenceQualified("defect.invoke.A.Work")).toBe("A.Work.Defect")
    expect(occurrenceQualified("defect.invoke.B.Work")).toBe("B.Work.Defect")

    const authoredCollision = TransitionLabel.make(
      modelWith([{ trigger: "done.state.A.Working" }, { trigger: "Working.Done" }]),
    )
    expect(authoredCollision("Working.Done")).toBe("Working.Done")
    expect(authoredCollision("done.state.A.Working")).toBe("A.Working.Done")

    const collision = TransitionLabel.make(
      modelWith([
        { trigger: "done.state.A.Working" },
        { trigger: "Working.Done" },
        { trigger: "A.Working.Done" },
        { trigger: "Root.A.Working.Done", family: "Timer" },
      ]),
    )
    expect(collision("Working.Done")).toBe("Working.Done")
    expect(collision("A.Working.Done")).toBe("A.Working.Done")
    expect(collision("done.state.A.Working")).toBe("done.state.A.Working")
  })

  it("qualifies Error-state collisions by path", () => {
    const format = TransitionLabel.make(
      modelWith([{ trigger: "error.state.Left.Working" }, { trigger: "error.state.Right.Working" }]),
    )
    expect(format("error.state.Left.Working")).toBe("Left.Working.Error")
    expect(format("error.state.Right.Working")).toBe("Right.Working.Error")
  })

  it("falls back when different canonical families name the same authored label", () => {
    const format = TransitionLabel.make(
      modelWith([{ trigger: "error.invoke.Work" }, { trigger: "error.child.Work" }]),
    )
    expect(format("error.invoke.Work")).toBe("error.invoke.Work")
    expect(format("error.child.Work")).toBe("error.child.Work")
  })

  it("leaves incomplete, similar, and unknown selector spellings verbatim", () => {
    const triggers = [
      "error.state.",
      "error.states.Active",
      "memberdone.invoked.Workers",
      "membererror.child.Worker",
      "error.children.",
      "membererror.childrens.Workers",
      "error.timer.Refresh",
      "someerror.child.Worker",
    ]
    const format = TransitionLabel.make(modelWith(triggers.map((trigger) => ({ trigger }))))
    for (const trigger of triggers) expect(format(trigger)).toBe(trigger)
  })
})
