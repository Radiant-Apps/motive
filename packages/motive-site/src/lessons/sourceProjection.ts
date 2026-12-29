import type { LessonBeat, SiteCatalog } from "../contracts.js"
import { tokenizeTypeScript } from "../components/CodeFrame.js"
import { decodeSource, type SourceRole, type SourceTokenIdentity } from "./sourceTokens.js"
import { fullSource, previewRange } from "./authoring.js"

export interface SourceFrame extends LessonBeat {
  readonly inlineSource?: boolean
}

// Runtime replacements can differ from the linked program or come from a
// section that has not loaded. Never apply another file's AST offsets to them.
function inlineProgram(full: LessonBeat) {
  const tokens: SourceTokenIdentity[] = []
  let start = 0
  for (const line of tokenizeTypeScript(full.sourceCode)) {
    for (const { kind, text } of line) {
      const end = start + text.length
      if (text.trim()) tokens.push({ kind, start, end, key: "inline-" + start })
      start = end
    }
    start += full.sourceCode.startsWith("\r\n", start) ? 2 : 1
  }
  return { tokens, folds: [], full, keys: new Set(tokens.map(({ key }) => key)) }
}

const cache = new WeakMap<LessonBeat, ReturnType<typeof program>>()
function program(beat: SourceFrame, catalog: SiteCatalog) {
  if (beat.inlineSource) return inlineProgram(beat)
  const id = beat.playgroundExampleId
  const full = fullSource(beat, catalog.getPlaygroundExample(id))
  const { sourceCode } = full
  const encoded = catalog.sourceIdentities[id]
  if (!encoded) throw new Error("Missing source identities for " + id)
  const data = decodeSource(sourceCode, encoded)
  return { ...data, full, keys: new Set(data.tokens.map(({ key }) => key)) }
}

function read(beat: SourceFrame, catalog: SiteCatalog) {
  let value = cache.get(beat)
  if (!value) {
    value = program(beat, catalog)
    cache.set(beat, value)
  }
  return value
}

interface Token {
  key: string
  kind: SourceRole
  text: string
  column: number
  entering: boolean
  after: number
}

export function projectSource(
  catalog: SiteCatalog,
  beat: SourceFrame,
  preview: boolean,
  expanded: readonly string[],
  previous?: LessonBeat,
) {
  const { full, tokens, folds } = read(beat, catalog)
  const old = previous && read(previous, catalog).keys
  const frame = preview ? beat : full
  const raw = frame.sourceCode.split("\n")
  const range = preview ? previewRange(beat) : { start: 0, end: raw.length }
  const id = beat.playgroundExampleId
  const wrapping = !beat.inlineSource && /^call-0[678]$/u.test(id)
  if (preview && wrapping && id !== "call-06") {
    range.start = raw.findIndex((line) => line.startsWith("export class Connected "))
    range.end = raw.findIndex((line) => line.startsWith("export class Muted ")) + 3
  }
  const requested = wrapping
    ? raw.findIndex((line) => line.startsWith("export class Idle ")) + 1
    : Math.max(1, (frame.highlightLines[0]?.startLine ?? 1) - 3)
  const long = preview && range.end - range.start > 9 && !wrapping
  const source = full.sourceCode
  let cursor = source.indexOf(frame.sourceCode)
  let index = 0
  let owner: string | undefined
  const lines = []
  for (let i = 0; i < range.end; i++) {
    const line = i + 1
    const start = cursor
    let text = raw[i]!
    const declaration = /^(?:export )?class (\w+)/u.exec(text)?.[1]
    if (declaration) owner = declaration
    const fold = folds.find((item) => item.start >= start && item.start <= start + text.length)
    const collapsed =
      fold &&
      !expanded.includes(fold.key) &&
      fold.end < start + raw.slice(i, range.end).join("\n").length &&
      i >= range.start
    let end = start + text.length
    if (fold && collapsed) {
      i += source.slice(fold.start, fold.end).split("\n").length - 1
      end = source.indexOf("\n", fold.end)
      if (end < 0) end = source.length
      text = source.slice(start, fold.start) + " … " + source.slice(fold.end, end)
    }
    cursor = end + 1
    const items: Token[] = []
    const add = (key: string, kind: SourceRole, value: string, column: number, entering: boolean) => {
      const last = items.at(-1)
      if (last?.entering && entering) last.after = column - last.column - last.text.length
      items.push({ key, kind, text: value, column, entering, after: 0 })
    }
    while (index < tokens.length && tokens[index]!.end <= start) index++
    for (let j = index; j < tokens.length && tokens[j]!.start < end; j++) {
      const token = tokens[j]!
      if (fold && collapsed && token.start >= fold.start && token.end <= fold.end) continue
      const from = Math.max(start, token.start)
      const shift = fold && collapsed && from >= fold.end ? fold.end - fold.start - 3 : 0
      add(
        token.key + (from > token.start ? "-" + (from - token.start) : ""),
        token.kind,
        source.slice(from, Math.min(token.end, end)),
        from - start - shift,
        !!old && !old.has(token.key),
      )
    }
    if (fold && collapsed) {
      const at = fold.start - start + 1
      const entering =
        !!old && tokens.some((t) => t.start >= fold.start && t.end <= fold.end && !old.has(t.key))
      items.splice(
        items.findIndex((t) => t.column > at),
        0,
        { key: "fold-" + fold.key, kind: "punct", text: "…", column: at, entering, after: 0 },
      )
    }
    if (i >= range.start)
      lines.push({
        line,
        text,
        items,
        owner,
        fold,
        collapsed,
        changed: frame.changedLines.includes(line),
        highlighted: frame.highlightLines.some((span) => span.startLine <= line && line <= span.endLine),
      })
    if (text.startsWith("}") || (declaration && text.endsWith("{}"))) owner = undefined
  }
  // A collapsed import can swallow the requested context line. Choose
  // the next displayed row so a previous beat's scroll position never wins.
  const reveal = lines.find(({ line }) => line >= requested)?.line ?? lines.at(-1)?.line
  return { lines, long, reveal, digits: String(raw.length).length }
}
