import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { expect } from "vitest"

export function checkSource(name: string, source: string) {
  expect(source).not.toMatch(
    /["'`]node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
  )
  expect(analyzeChartStyleSource(name, source)).toEqual([])
}

// Compile each excerpt with the surrounding declarations from the lesson.
export function completeAtomicExcerpt(filename: string, text: string, files: ReadonlyMap<string, string>) {
  if (filename === "signal-timer.ts") {
    // Replace Proceed in the preceding example and register its actual chart after assembly.
    const aspects = files.get("signal-aspects.ts")!
    const parts = text.split("\n\n")
    expect(parts).toHaveLength(3)
    const [timer, proceed, registration] = parts
    return (
      aspects
        .replace("States }", "States, Timer }")
        .replace("export class Signal", timer + "\n\nexport class Signal")
        .replace(/export class Proceed[\s\S]*?(?=export const SignalChart)/u, proceed + "\n\n") +
      "\n\n" +
      registration
    )
  }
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
