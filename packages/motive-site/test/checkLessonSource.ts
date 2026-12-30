import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { expect } from "vitest"

export function checkSource(name: string, source: string) {
  expect(source).not.toMatch(
    /["'`]node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
  )
  expect(analyzeChartStyleSource(name, source)).toEqual([])
}

// These excerpts show just the leaf classes. The collision only occurs
// when mounting them together, checked in the negative consumer pass.
export function completeAtomicExcerpt(filename: string, text: string) {
  if (filename === "signal-leaves.ts")
    return 'import { State } from "@radiantops/motive"\nimport { Schema } from "effect"\n' + text
  if (filename === "waiting-collision.ts")
    return (
      'import { State } from "@radiantops/motive"\n' +
      text +
      "\nexport { NorthboundWaiting, SouthboundWaiting }"
    )
  return text
}
