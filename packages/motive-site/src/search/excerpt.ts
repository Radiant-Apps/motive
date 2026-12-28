export interface ExcerptSegment {
  readonly text: string
  readonly match: boolean
}

/** Return text for ordinary text nodes and marks. No part of the source is markup. */
export function buildExcerpt(body: string, query: string, maxLength = 160): readonly ExcerptSegment[] {
  const text = body.trim().replace(/\s+/gu, " ")
  if (!text || maxLength < 1) return []
  if (text.length > maxLength && maxLength < 3) return [{ text: "…", match: false }]
  const terms = [...new Set(query.trim().split(/\s+/u).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
  const matches = terms.length ? [...text.matchAll(new RegExp(terms.join("|"), "giu"))] : []
  let start = 0
  let end = text.length
  if (end > maxLength) {
    const width = maxLength - 2
    // Prefer a window covering several different query words to one with
    // many repetitions of the first. Ties go to the earliest passage.
    const frequencies = new Map<string, number>()
    let left = 0
    let best = 0
    let first = 0
    let last = 0
    for (const [right, match] of matches.entries()) {
      const word = match[0].toLowerCase()
      frequencies.set(word, (frequencies.get(word) ?? 0) + 1)
      const after = match.index + match[0].length
      while (left < right && after - matches[left]!.index > width) {
        const removed = matches[left++]![0].toLowerCase()
        const count = frequencies.get(removed)! - 1
        if (count > 0) frequencies.set(removed, count)
        else frequencies.delete(removed)
      }
      if (frequencies.size > best) {
        best = frequencies.size
        first = matches[left]!.index
        last = after
      }
    }
    start = Math.max(0, Math.min(text.length - width, Math.floor((first + last - width) / 2)))
    end = start + width
    const next = text.indexOf(" ", start)
    const previous = text.lastIndexOf(" ", end)
    if (start && text[start - 1] !== " " && next >= start && next < first) start = next + 1
    if (end < text.length && previous > Math.max(start, last)) end = previous
    if (text[start] === " ") start++
    if (text[end - 1] === " ") end--
  }

  const segments: ExcerptSegment[] = []
  const append = (part: string, match = false) => {
    if (part) segments.push({ text: part, match })
  }
  let cursor = start
  if (start > 0) append("…")
  for (const match of matches) {
    if (match.index >= end) break
    const after = Math.min(end, match.index + match[0].length)
    if (after <= cursor) continue
    if (match.index > cursor) append(text.slice(cursor, match.index))
    append(text.slice(Math.max(cursor, match.index), after), true)
    cursor = after
  }
  append(text.slice(cursor, end))
  if (end < text.length) append("…")
  return segments
}
