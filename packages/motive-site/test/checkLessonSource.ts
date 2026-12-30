import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { expect } from "vitest"

export function checkSource(name: string, source: string) {
  expect(source).not.toMatch(
    /["'`]node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
  )
  expect(analyzeChartStyleSource(name, source)).toEqual([])
}

export function checkProgram(name: string, source: string, excerpt: string) {
  expect(source).toMatch(/^import /u)
  expect(source).toContain(excerpt)
  checkSource(name, source)
}
