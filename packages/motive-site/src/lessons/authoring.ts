import { playgroundSummary } from "../playground/PlaygroundExamples.js"
import { Schema } from "effect"
import { curriculum } from "./curriculum.js"
import { sectionIdSchema } from "../contracts.js"
import type { LessonBeat, LessonDefinition, PlaygroundExample } from "../contracts.js"

interface Example extends Pick<
  LessonBeat,
  | "title"
  | "body"
  | "note"
  | "presets"
  | "chart"
  | "relatedCharts"
  | "primaryReadouts"
  | "guardLabels"
  | "runtimeKey"
  | "createRuntime"
> {
  readonly source: string
  readonly focus: ReadonlyArray<string>
  readonly filename?: string
  readonly mode?: PlaygroundExample["mode"]
  /** A focused section can quote a longer, complete Playground program. */
  readonly program?: string
}

type Draft = Omit<LessonDefinition, "beats" | "slug" | "sectionId"> & {
  readonly examplePrefix: string
  readonly beats: ReadonlyArray<Example>
}

export interface PublishedLesson {
  readonly lesson: LessonDefinition
  readonly examples: ReadonlyArray<PlaygroundExample>
}

// Widen only after the concrete simulator has typechecked each event and
// outcome. Comparing the types of unrelated charts in an array is expensive.
export function demonstration(
  chart: NonNullable<Example["chart"]>,
  createRuntime: NonNullable<Example["createRuntime"]>,
) {
  return { chart, createRuntime }
}

// Diff against the previous authored frame. A longest common subsequence
// keeps unchanged lines stable when an import or an entire state is inserted.
export function diffLines(before: string, after: string) {
  const removed: number[] = []
  const added: number[] = []
  if (!before || before === after) return { removed, added }
  const a = before.split("\n")
  const b = after.split("\n")
  const keep = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      keep[i]![j] = a[i] === b[j] ? 1 + keep[i + 1]![j + 1]! : Math.max(keep[i + 1]![j]!, keep[i]![j + 1]!)
    }
  }
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (a[i] === b[j]) {
      i++
      j++
    } else if (j === b.length || (i < a.length && keep[i + 1]![j]! >= keep[i]![j + 1]!)) {
      if (a[i]?.trim()) removed.push(i + 1)
      i++
    } else {
      if (b[j]?.trim()) added.push(j + 1)
      j++
    }
  }
  return { removed, added }
}

export function excerpt(program: string, from: string, until?: string) {
  const start = program.indexOf(from)
  const end = until ? program.indexOf(until, start) : program.length
  if (start === -1 || end < start) throw new Error("Missing lesson source boundary " + from)
  return program.slice(start, end).trimEnd()
}

// Focus and diff coordinates belong to the excerpt used in Topology.
// Source and Copy share the complete Playground file.
export function fullSource(beat: LessonBeat, example: PlaygroundExample | undefined): LessonBeat {
  const sourceCode = example?.sourceCode ?? beat.sourceCode
  if (sourceCode === beat.sourceCode) return beat
  const start = sourceCode.indexOf(beat.sourceCode)
  if (start < 0) return { ...beat, sourceCode, changedLines: [], highlightLines: [] }
  const offset = sourceCode.slice(0, start).split("\n").length - 1
  return {
    ...beat,
    sourceCode,
    changedLines: beat.changedLines.map((line) => line + offset),
    highlightLines: beat.highlightLines.map((span) => ({
      ...span,
      startLine: span.startLine + offset,
      endLine: span.endLine + offset,
    })),
  }
}

// Authored modules put each top-level declaration at column zero. Keep
// the focused declaration whole, then fill spare space with its neighbors.
// The curriculum tests parse every resulting window as TypeScript.
export function previewRange(beat: LessonBeat) {
  const lines = beat.sourceCode.split("\n")
  const focus = (beat.highlightLines[0]?.startLine ?? 1) - 1
  const starts = [0]
  for (let i = 1; i < lines.length; i++) {
    if (/^(?:import|export|const|class|function|type|interface)\b/u.test(lines[i]!)) starts.push(i)
  }
  starts.push(lines.length)
  let first = starts.findLastIndex((line) => line <= focus)
  let last = first + 1
  const end = (index: number) => {
    let line = starts[index]!
    while (line > 0 && !lines[line - 1]!.trim()) line--
    return line
  }
  while (last + 1 < starts.length && end(last + 1) - starts[first]! <= 9) last++
  while (first > 0 && end(last) - starts[first]! < 6 && end(last) - starts[first - 1]! <= 9) first--
  // A short declaration can sit between two long ones. Include its nearest
  // neighbor whole and let the scrollable preview reveal the focus.
  if (end(last) - starts[first]! < 6) {
    if (last + 1 < starts.length) last++
    else if (first > 0) first--
  }
  return { start: starts[first]!, end: end(last) }
}

export function defineLesson({ examplePrefix, beats, ...meta }: Draft): PublishedLesson {
  const [sectionId, key] = meta.id.split("/")
  if (!Schema.is(sectionIdSchema)(sectionId) || !key || meta.id !== sectionId + "/" + key)
    throw new Error("Invalid lesson ID " + meta.id)
  const slug =
    curriculum.find((section) => section.id === sectionId)?.pages.find((page) => page.id === meta.id)
      ?.slug ?? key
  const examples: PlaygroundExample[] = []
  const frames = beats.map((draft, index): LessonBeat => {
    const { source, program, focus, mode, filename, ...beat } = draft
    const number = String(index + 1).padStart(2, "0")
    const id = "beat-" + (index + 1)
    const playgroundExampleId = examplePrefix + "-" + number
    const lines = source.split("\n")
    const highlightLines = focus.map((needle) => {
      const line = lines.findIndex((s) => s.includes(needle)) + 1
      if (!line) throw new Error(`${playgroundExampleId} cannot find ${needle}`)
      return { startLine: line, endLine: line, label: beat.title }
    })
    const example: PlaygroundExample = {
      id: playgroundExampleId,
      title: meta.title + " · " + beat.title,
      summary: beat.body,
      filename: filename ?? examplePrefix + ".ts",
      mode: mode ?? "browser",
      sourceCode: program ?? source,
      ...(beat.chart && { chart: beat.chart }),
      beatId: id,
      lessonId: meta.id,
    }
    examples.push({ ...example, summary: playgroundSummary(example) })
    return {
      ...beat,
      id,
      eyebrow: beats.length === 1 && !meta.exercises.length ? "Playground" : "Step " + number,
      playgroundExampleId,
      sourceCode: source,
      highlightLines,
      changedLines: diffLines(beats[index - 1]?.source ?? "", source).added,
    }
  })
  return { lesson: { ...meta, sectionId, slug, beats: frames }, examples }
}
