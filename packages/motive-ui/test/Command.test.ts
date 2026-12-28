import { Cause, Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import * as Command from "../src/Command.js"
import * as Layout from "../src/Layout.js"
import * as Fact from "../src/WorkbenchFact.js"

const id = new Layout.SemanticId({ value: "state:Running" })
const diagram = [
  new Command.Focus({ id }),
  new Command.ClearFocus(),
  new Command.OpenAnatomy({ id }),
  new Command.CloseAnatomy(),
  new Command.ShowModelPaint(),
  new Command.ShowObservedPaint(),
]
const list = [
  new Command.SelectMacrostep({ seq: 0 }),
  new Command.SelectPreviousMacrostep(),
  new Command.SelectNextMacrostep(),
  new Command.SelectRetainedStart(),
  new Command.ReturnToLive(),
  new Command.PreviewMacrostep({ seq: 4 }),
  new Command.ReleaseMacrostep({ seq: 5 }),
  new Command.PlayTimeline(),
  new Command.PauseTimeline(),
  new Command.ReplayTimeline(),
  new Command.RequestWindow({ fromSeq: 1, toSeq: 10 }),
]
const all: readonly Command.WorkbenchCommand[] = [
  ...diagram,
  ...list,
  new Command.SelectMode({ mode: "Diff" }),
  new Command.ResizeInspector({ widthPercent: 33.5 }),
]

describe("Workbench commands", () => {
  it("preserves every class on the wire and exposes only each component's own subset", () => {
    expect(new Set(all.map((c) => c._tag)).size).toBe(19)
    for (const command of all) {
      const wire = Schema.encodeSync(Command.WorkbenchCommand)(command)
      const decoded = Schema.decodeSync(Command.WorkbenchCommand)(wire)
      expect(decoded).toEqual(command)
      expect(decoded).toBeInstanceOf(command.constructor)
      expect(Schema.is(Command.DiagramCommand)(decoded)).toBe(diagram.some((c) => c._tag === command._tag))
      expect(Schema.is(Command.MacrostepListCommand)(decoded)).toBe(
        list.some((c) => c._tag === command._tag),
      )
      expect(Schema.is(Command.StatusBarCommand)(decoded)).toBe(command._tag === "ReturnToLive")
      expect(Schema.is(Command.MacrostepInspectorCommand)(decoded)).toBe(command._tag === "SelectMode")
    }
  })
  it("refuses malformed coordinates, unsupported modes and numeric overflow", () => {
    const decode = Schema.decodeUnknownResult(Command.WorkbenchCommand)
    for (const value of [-1, 0.1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      for (const _tag of ["SelectMacrostep", "PreviewMacrostep", "ReleaseMacrostep"]) {
        expect(Result.isFailure(decode({ _tag, seq: value }))).toBe(true)
      }
      expect(Result.isFailure(decode({ _tag: "RequestWindow", fromSeq: 0, toSeq: value }))).toBe(true)
    }
    for (const widthPercent of [-1, 100.1, Infinity, NaN]) {
      expect(Result.isFailure(decode({ _tag: "ResizeInspector", widthPercent }))).toBe(true)
    }
    for (const widthPercent of [0, 100])
      expect(Result.isSuccess(decode({ _tag: "ResizeInspector", widthPercent }))).toBe(true)
    expect(Result.isFailure(decode({ _tag: "SelectMode", mode: "Inspector" }))).toBe(true)
    expect(Result.isFailure(decode({ _tag: "Focus", id: "state:Running" }))).toBe(true)
    expect(Result.isFailure(decode({ _tag: "OwnerDisconnected" }))).toBe(true)
  })
  it("keeps the Activity failure cause separate from incoming owner observations", () => {
    const failure = new Fact.RowResolutionFailed({
      cause: Cause.fail(new Fact.RowResolutionError({ seq: 10, reason: "truncation" })),
    })
    expect(
      Schema.decodeSync(Fact.RowResolutionFailed)(Schema.encodeSync(Fact.RowResolutionFailed)(failure)),
    ).toEqual(failure)
    expect(Schema.is(Fact.WorkbenchFact)(failure)).toBe(false)
    for (const observation of [
      new Fact.CoherentHeadResolved({ seq: 20, retainedStartSeq: 4 }),
      new Fact.OwnerDisconnected(),
      new Fact.OwnerDeposed(),
      new Fact.ReconnectCompleted(),
      new Fact.GeometryFailed(),
    ]) {
      expect(
        Schema.decodeSync(Fact.WorkbenchFact)(Schema.encodeSync(Fact.WorkbenchFact)(observation)),
      ).toEqual(observation)
    }
    expect(Schema.is(Fact.ResolveWindowInput)({ pendingSeq: -1 })).toBe(false)
    expect(Schema.is(Fact.ResolveWindowSuccess)({ fromSeq: 4, toSeq: 13 })).toBe(true)
  })
})
