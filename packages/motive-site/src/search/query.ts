import type { SearchEntry, SearchIndex } from "./index.js"

export type SearchHit = SearchEntry & {
  readonly score: number
  readonly matchedIdentifier?: { readonly name: string; readonly kind: "symbol" | "diagnostic" }
}
export type DestinationGroup = "Docs" | "Playground" | "Workbench"
export function groupFor(kind: SearchEntry["kind"]): DestinationGroup {
  switch (kind) {
    case "workbench":
      return "Workbench"
    case "playground":
      return "Playground"
    default:
      return "Docs"
  }
}

const words = (text: string) => text.match(/@?[\p{L}\p{N}_$]+(?:[./-][\p{L}\p{N}_$]+)*/gu) ?? []

// Preserve exact spellings as single tokens and also allow a reader to type
// "work outcome", "query option" or "getting started" one word at a time.
function tokens(text: string) {
  return words(text).flatMap((word) => {
    const parts = word.split(/[.@/_-]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/u)
    return parts.length === 1
      ? [word.toLowerCase()]
      : [word.toLowerCase(), ...parts.filter(Boolean).map((part) => part.toLowerCase())]
  })
}

function prepare(index: SearchIndex) {
  const postings = new Map<string, Map<number, number>>()
  let totalLength = 0
  const documents = index.records.map((record, id) => {
    const title = tokens(record.title)
    const identifiers = [...record.symbols, ...record.diagnostics].map((name) => name.toLowerCase())
    const terms = [
      ...title,
      ...tokens(
        [record.body, record.context, ...record.keywords, ...record.symbols, ...record.diagnostics].join(
          " ",
        ),
      ),
    ]
    for (const term of terms) {
      let counts = postings.get(term)
      if (!counts) postings.set(term, (counts = new Map()))
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    totalLength += terms.length
    return { record, title, identifiers, length: terms.length }
  })
  return { documents, postings, average: totalLength / documents.length || 1 }
}

// Only the compact source records cross the wire. The inverted lists live
// for the lifetime of that exact index, never in application or SSR state.
const prepared = new WeakMap<SearchIndex, ReturnType<typeof prepare>>()

export interface QueryOptions {
  readonly dedupeByPage?: boolean
  readonly limit?: number
}

// These shortcuts are intentionally independent of the number of published beats.
const featured = new Set([
  "/docs",
  "/docs/start/getting-started",
  "/docs/start/crash-course",
  "/playground",
  "/playground?example=call",
  "/playground?example=checkout",
  "/workbench?scenario=incident",
  "/workbench?scenario=ticket",
])

// These identifiers recur throughout lessons. Prefer the first
// explanation of each when that page is in the active catalog.
const introductions = new Map([
  ["workoutcomeneedshandler", "/docs/side-effects/activities-and-invoke#where-work-runs"],
  ["query.option", "/docs/data-and-queries/query-option#strict-vs-optional"],
  ["releasegrant", "/docs/resource-boundaries/scoped-acquisition-and-release#beat-2"],
  ["statechart.make", "/docs/state-modeling/chart-and-instance#chart-definition"],
  ["port.make", "/docs/child-charts/ports#beat-1"],
  ["view.make", "/docs/views-and-rpc/overview#view-surface"],
])

function identifierFor(record: SearchEntry, text: string) {
  let prefix
  let ambiguous = false
  for (const kind of ["diagnostic", "symbol"] as const) {
    for (const name of kind === "diagnostic" ? record.diagnostics : record.symbols) {
      const key = name.toLowerCase()
      if (key === text) return { name, kind }
      if (!key.startsWith(text)) continue
      if (prefix && prefix.name !== name) ambiguous = true
      prefix = { name, kind }
    }
  }
  return ambiguous ? undefined : prefix
}

const k1 = 1.2
const b = 0.75

// A Playground copy can match every word of its parent beat. Keep the
// explanation first, but preserve the most relevant example within its family.
function tierFor(record: SearchEntry, text: string, exact: boolean, titled: boolean) {
  const section = record.kind === "heading" || record.kind === "beat"
  if (record.kind === "lesson" && (record.title.toLowerCase() === text || record.href === "/docs/" + text))
    return 7
  if (record.kind === "playground") {
    if (record.title.toLowerCase() === text) return 4
    return exact || titled ? 2 : 0
  }
  if (exact) return section && record.body.toLowerCase().includes(text) ? 6 : 5
  if (titled) return section ? 3 : 4
  return 1
}

export function querySearchIndex(
  index: SearchIndex,
  query: string,
  options: QueryOptions = {},
): readonly SearchHit[] {
  const { dedupeByPage = true, limit } = options
  const input = query.trim().toLowerCase()
  const scope = /^(docs|playground|workbench)(?:\s+|$)/u.exec(input)
  const text = input.slice(scope?.[0].length ?? 0)
  const terms = [...new Set(words(text))]
  if (text && !terms.length) return []
  const inScope = (record: SearchEntry) => !scope || groupFor(record.kind).toLowerCase() === scope[1]
  let results: SearchHit[]
  if (terms.length === 0) {
    results = index.records
      .filter((entry) =>
        scope
          ? inScope(entry) && entry.kind !== "beat" && entry.kind !== "heading"
          : featured.has(entry.href),
      )
      .map((entry) => ({ ...entry, score: 0 }))
  } else {
    let corpus = prepared.get(index)
    if (!corpus) prepared.set(index, (corpus = prepare(index)))
    const { documents, postings, average } = corpus
    const scores = new Map<number, number>()
    for (const [position, term] of terms.entries()) {
      // BM25 per expansion. A prefix can cover several lexical variants in
      // one passage, so take its strongest contribution only.
      const matches = new Map<number, number>()
      for (const [word, counts] of postings) {
        if (!word.startsWith(term)) continue
        const idf = Math.log(1 + (documents.length - counts.size + 0.5) / (counts.size + 0.5))
        for (const [id, frequency] of counts) {
          if (position > 0 && !scores.has(id)) continue
          const document = documents[id]!
          if (!inScope(document.record)) continue
          const norm = k1 * (1 - b + (b * document.length) / average)
          const weight = (idf * frequency * (k1 + 1)) / (frequency + norm)
          matches.set(id, Math.max(matches.get(id) ?? 0, weight * (word === term ? 1 : 0.55)))
        }
      }
      for (const id of scores.keys()) if (!matches.has(id)) scores.delete(id)
      for (const [id, score] of matches) scores.set(id, (scores.get(id) ?? 0) + score)
      if (!scores.size) return []
    }
    results = Array.from(scores, ([id, weight]) => {
      const { record, title, identifiers } = documents[id]!
      const exact = terms.some((term) => identifiers.includes(term))
      const titled = terms.every((term) => title.some((word) => word.startsWith(term)))
      // The bounded BM25 component breaks ties within each relevance tier.
      const matchedIdentifier = terms.length === 1 ? identifierFor(record, text) : undefined
      const introduction =
        exact &&
        (introductions.get(text) === record.href ||
          (scope?.[1] === "playground" &&
            text === "query.option" &&
            record.href === "/playground?example=strict-read"))
      const tier = introduction ? 6 : tierFor(record, text, exact, titled)
      const relevance = weight + (record.title.toLowerCase() === text ? 1 : 0)
      return {
        ...record,
        ...(matchedIdentifier && { matchedIdentifier }),
        score: tier + (Number(introduction) + relevance / (1 + relevance)) / 2,
      }
    })
    results.sort((a, b) => b.score - a.score)
  }

  if (dedupeByPage) {
    // A scoped Playground search has no matching Docs beats. Standalone
    // programs also remain discoverable even when they link to a lesson.
    const beats = new Set(results.filter((hit) => hit.kind === "beat").map((hit) => hit.id))
    const pages = new Set<string>()
    results = results.filter(({ href, page: canonical, mirrors }) => {
      if (mirrors && beats.has(mirrors)) return false
      const page = canonical ?? href.split("#", 1)[0]!.replace(/\/+$/u, "")
      if (pages.has(page)) return false
      pages.add(page)
      return true
    })
  }
  return limit === undefined ? results : results.slice(0, Math.max(0, limit))
}
