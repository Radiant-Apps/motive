# @radiantops/motive-workbench

Effect UI components for looking at a Motive state machine: an interactive diagram, a timeline, a state inspector and forms for sending events. The Workbench combines them, and lets you try events on a simulated copy without changing the real instance.

```sh
pnpm add @radiantops/motive-workbench @radiantops/motive-layout-elkjs @radiantops/motive-ui @radiantops/motive effect@4.2.1
```

This package uses the experimental `effect/ui` modules, which can change in any Effect release. It accepts exactly Effect 4.2.1.

## Draw a diagram

```ts
import type { Statechart } from "@radiantops/motive"
import { LayoutElkjs } from "@radiantops/motive-layout-elkjs"
import { ReadModel } from "@radiantops/motive-ui"
import { StatechartDiagram } from "@radiantops/motive-workbench/Diagram"
import { themeCss } from "@radiantops/motive-workbench/Theme"
import { Effect } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"

const draw = (chart: Statechart.AnyStatechart, host: HTMLElement) =>
  Effect.gen(function* () {
    document.head.append(Object.assign(document.createElement("style"), { textContent: themeCss }))
    const props = { model: ReadModel.projectStatechart(chart), layout: null }
    const page = yield* HtmlServer.renderToHtml(StatechartDiagram, props)
    host.innerHTML = page.html
    yield* HtmlHydrate.hydrateEffect(StatechartDiagram, props, host, page.state)
    return yield* Effect.never
  }).pipe(Effect.provide(LayoutElkjs.layer), Effect.scoped)
```

Give `host` a non-zero height. The diagram stays live until the Effect scope closes. On a server, `renderToHtml` alone renders the states and transitions as a readable document.

## Use the whole Workbench

The [browser-workbench starter](https://github.com/Radiant-Apps/motive/tree/main/starters/browser-workbench) connects the Workbench to a real instance with saved history, live updates and simulated forks.

| Subpath     | Contents                                                              |
| ----------- | --------------------------------------------------------------------- |
| `Workbench` | The combined component and `bindWorkbenchChart`, which feeds it       |
| `Diagram`   | The diagram, its camera and an SVG renderer                           |
| `Scrubber`  | The timeline, and `makeForkBridge` for simulated copies               |
| `Inspector` | Details of a saved step and of a state                                |
| `Controls`  | Event forms built from your schemas, the list of sends, and shortcuts |
| `Theme`     | Light and dark colors, and contrast checks                            |
| `Contracts` | Types for the component props                                         |

## Embed a saved timeline

For a small, read-only report, pass the matching machine definition, instance ID and all retained entries from `yield* client.timeline()` in ascending order. This example selects the last step. It builds the timeline counts from the full window and the inspector diff from just the last two rows.

```ts
import type { Statechart, StatechartEngine } from "@radiantops/motive"
import { DiagramModel, ReadModel } from "@radiantops/motive-ui"
import { Workbench, type WorkbenchInput } from "@radiantops/motive-workbench/Workbench"
import { DateTime, Result } from "effect"
import { HtmlServer } from "effect/ui/html"

export function renderHistory(
  chart: Statechart.AnyStatechart,
  instanceId: string,
  entries: readonly StatechartEngine.Row[],
) {
  const model = ReadModel.projectStatechart(chart)
  const target = { chartName: chart.name, instanceId }
  const rows = entries.map((row) => ReadModel.inspectStepRow(target, row))
  const selected = rows.at(-1)
  if (!selected) throw new Error("No retained steps")

  const retainedStartSeq = rows[0]!.seq
  const bounds = { model, retainedStartSeq, coherentHeadSeq: selected.seq }
  const temporalIndex = Result.getOrThrow(ReadModel.projectTemporalIndex({ ...bounds, rows }))
  const inspection = Result.getOrThrow(
    ReadModel.projectInspection({
      model,
      selected,
      predecessor: rows.at(-2),
      armingRows: rows,
      referenceTime: DateTime.makeUnsafe(selected.occurredAt),
    }),
  )
  const index = Result.getOrThrow(DiagramModel.buildSemanticIndex(model))
  const signals = Result.getOrThrow(DiagramModel.projectSelectedSignals(index, inspection.selected))

  const props: WorkbenchInput = {
    model,
    temporalIndex,
    inspection,
    signals,
    layout: null,
    rows: rows.map((row, i) => {
      const step = Result.getOrThrow(
        ReadModel.projectMacrostepPosition({
          ...bounds,
          row,
          predecessor: rows[i - 1],
          selectedSeq: selected.seq,
        }),
      )
      const { configuration } = Result.getOrThrow(ReadModel.projectSelectedMacrostep(row, model))
      return {
        seq: row.seq,
        occurredAtMs: row.occurredAt,
        causeKind: step.cause._tag,
        triggerLabel: step.eventTag,
        moved: step.outcome._tag !== "Stayed",
        activeStateCount: configuration.length,
        summaryText: configuration.join(" / "),
      }
    }),
    totalRetainedCount: rows.length,
    retainedStartSeq,
    liveHeadSeq: selected.seq,
    selectedSeq: selected.seq,
    pinned: true,
    availability: "Ready",
    paintMode: "observed",
    inspectorMode: "Diff",
    focusedId: null,
    anatomyId: null,
    onCommand: () => {},
  }
  return HtmlServer.renderToHtml(Workbench, props)
}
```

For memory timelines, provide `StatechartEngine.layerMemoryWith({ trace: true })` before starting the instance to record which transitions ran. Keep each row’s `rules` digest. Without a matching digest the inspector can still name work saved in the step, but cannot attribute actions to the current rules.

`projectTemporalIndex` rejects gaps. Fetch all pages through the same head before rendering. For interactive selection and playback, use `bindWorkbenchChart` as in the starter. It builds the row summaries, inspection and diagram signals for each selection.

The components show everything in the history you pass them. Check who may see an instance before you send its history to a browser.
