import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { expect } from "vitest"

export function checkSource(name: string, source: string) {
  expect(source).not.toMatch(
    /["'`]node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
  )
  expect(analyzeChartStyleSource(name, source)).toEqual([])
}
