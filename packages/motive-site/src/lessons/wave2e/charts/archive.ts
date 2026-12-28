import { ReadModel } from "@radiantops/motive-ui"
import { DateTime } from "effect"

export function archive(chart: Parameters<typeof ReadModel.exportStatechart>[0], build: string) {
  return { build, document: ReadModel.exportStatechart(chart) }
}

export function project(
  artifact: ReturnType<typeof archive>,
  selected: ReadModel.InspectStepRow,
  predecessor?: ReadModel.InspectStepRow,
) {
  const model = ReadModel.projectStatechart(selected.chartName!, artifact.document)
  return ReadModel.projectInspection({
    model,
    selected,
    predecessor,
    armingRows: [],
    referenceTime: DateTime.makeUnsafe(selected.occurredAt),
  })
}
