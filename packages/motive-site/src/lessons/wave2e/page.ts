import type { DocBlock, LessonBeatSnapshot, LessonDefinition } from "../../contracts.js"
import { defineLesson } from "../authoring.js"
import { valueOf } from "../runtime.js"
import { CoordinatorChart, IndexerChart } from "./charts/coordinator.js"

type Example = Parameters<typeof defineLesson>[0]["beats"][number]
type Step = Pick<Example, "title" | "body" | "focus" | "mode" | "source" | "chart"> & {
  readonly createRuntime: NonNullable<Example["createRuntime"]>
  readonly prompt: string
  readonly expected: string
  readonly check: (snapshot: LessonBeatSnapshot) => boolean
}
type Page = Pick<
  LessonDefinition,
  | "title"
  | "summary"
  | "deck"
  | "keywords"
  | "symbols"
  | "diagnostics"
  | "proseSections"
  | "companionScenario"
  | "applications"
  | "applicationsHeading"
> & {
  readonly section?: LessonDefinition["sectionId"]
  readonly slug: string
  readonly chart: NonNullable<Example["chart"]>
  readonly steps: readonly Step[]
}
export function page({ section = "run-and-observe", slug, chart, steps, ...meta }: Page) {
  const examplePrefix = slug === "overview" ? section + "-overview" : slug
  return defineLesson({
    ...meta,
    id: section + "/" + slug,
    examplePrefix,
    beats: steps.map(({ title, body, source, focus, createRuntime, mode, chart: stepChart }, i) => ({
      chart: stepChart ?? chart,
      title,
      body,
      source,
      focus,
      createRuntime,
      mode: mode ?? "browser",
      filename: examplePrefix + "-" + String(i + 1).padStart(2, "0") + ".ts",
      ...(chart === CoordinatorChart && { relatedCharts: [IndexerChart] }),
    })),
    exercises: steps.map(({ prompt, expected, check }, i) => ({
      beatId: "beat-" + (i + 1),
      prompt,
      expected,
      check,
    })),
  })
}
export function shows(fields: Readonly<Record<string, string>>) {
  return (s: LessonBeatSnapshot) => Object.entries(fields).every(([key, v]) => valueOf(s, key) === v)
}
export function paragraph(text: string): DocBlock {
  return { _tag: "Paragraph", text }
}
export function snippet(filename: string, code: string): DocBlock {
  return { _tag: "Code", language: "ts", filename: filename + ".ts", code }
}
