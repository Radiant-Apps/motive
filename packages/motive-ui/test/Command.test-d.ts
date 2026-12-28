/** @module Type-level exhaustiveness witness for WorkbenchCommand. */
import { Match, pipe } from "effect"
import { expectTypeOf, test } from "vitest"
import type * as Command from "../src/Command.js"

const consumeWorkbenchCommand = pipe(
  Match.type<Command.WorkbenchCommand>(),
  Match.tagsExhaustive({
    Focus: ({ id }) => id.value,
    ClearFocus: () => "ClearFocus",
    OpenAnatomy: ({ id }) => id.value,
    CloseAnatomy: () => "CloseAnatomy",
    SelectMacrostep: ({ seq }) => String(seq),
    SelectPreviousMacrostep: () => "SelectPreviousMacrostep",
    SelectNextMacrostep: () => "SelectNextMacrostep",
    SelectRetainedStart: () => "SelectRetainedStart",
    ReturnToLive: () => "ReturnToLive",
    PreviewMacrostep: ({ seq }) => String(seq),
    ReleaseMacrostep: ({ seq }) => String(seq),
    PlayTimeline: () => "PlayTimeline",
    PauseTimeline: () => "PauseTimeline",
    ReplayTimeline: () => "ReplayTimeline",
    RequestWindow: ({ fromSeq, toSeq }) => `${fromSeq}-${toSeq}`,
    SelectMode: ({ mode }) => mode,
    ShowModelPaint: () => "ShowModelPaint",
    ShowObservedPaint: () => "ShowObservedPaint",
    ResizeInspector: ({ widthPercent }) => String(widthPercent),
  }),
)

test("WorkbenchCommand has an exhaustive tagged consumer", () => {
  expectTypeOf(consumeWorkbenchCommand).toEqualTypeOf<(command: Command.WorkbenchCommand) => string>()
})
