import { playgroundSummary } from "../playground/PlaygroundExamples.js"
import { Schema } from "effect"
import { destinations } from "./destinations.js"
import { lessonHref } from "../components/DocsSidebar.js"
import {
  SiteRoute,
  type DocBlock,
  type DocSection,
  type SiteCatalog,
  type WorkbenchScenarioId,
} from "../contracts.js"

export const workbenchLabels = {
  incident: "Incident",
  ticket: "Ticket",
  desk: "Parallel Desk",
  send: "Lost Reply",
} as const satisfies Record<WorkbenchScenarioId, string>

const workbench: Record<WorkbenchScenarioId, string> = {
  incident: "Pause triage while the review clock keeps running.",
  ticket: "Restore the assignee saved in deep history.",
  desk: "Inspect parallel Legal and Editorial approvals.",
  send: "Replay a submission with the original key and draft.",
}

const Entry = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["lesson", "heading", "beat", "workbench", "playground"]),
  title: Schema.String,
  href: Schema.String,
  body: Schema.String,
  keywords: Schema.Array(Schema.String),
  symbols: Schema.Array(Schema.String),
  diagnostics: Schema.Array(Schema.String),
  context: Schema.optionalKey(Schema.String),
  page: Schema.optionalKey(Schema.String),
  mirrors: Schema.optionalKey(Schema.String),
})

export const SearchIndex = Schema.Struct({ version: Schema.Literal(1), records: Schema.Array(Entry) })
export type SearchIndex = typeof SearchIndex.Type
export type SearchEntry = typeof Entry.Type

export function plainText(text: string) {
  return text
    .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/gu, "$1")
    .replace(/^\s*(?:#{1,6}|[-*+]|\d+\.)\s+/gmu, " ")
    .replace(/[`*]|__|~~/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
}

function blockText(block: DocBlock): string {
  switch (block._tag) {
    case "Subheading":
    case "Paragraph":
      return block.text
    case "Callout":
      return block.title + " " + block.text
    case "Code":
      return [block.filename, block.caption].join(" ")
    case "Table":
      return [block.caption, ...block.headers, ...block.rows.flat()].filter(Boolean).join(" ")
    case "List":
      return block.items.flatMap(({ lead, detail, points }) => [lead, detail, ...(points ?? [])]).join(" ")
    case "Explorable":
      return block.title + " " + block.outcome
  }
}

// Index the code vocabulary once per destination, without shipping every growing
// program again. An ordinary prose mention remains a passage, not a declaration.
function identifiers(text: string) {
  const symbols = new Set<string>()
  const diagnostics = new Set<string>()
  for (const [name] of text.matchAll(
    /@[\w-]+\/[\w-]+(?:\/[\w-]+)*|\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/gu,
  )) {
    if (name.startsWith("@") || name.includes(".") || /^[a-z]+[A-Z]/u.test(name)) symbols.add(name)
    else if (
      /^(?:CS[1-6]|(?:[A-Z]\w*)?(?:Must|Needs|Mismatch|Cannot|Requires|Incompatible|Unavailable|Forbidden|Exceeded|Expired|Gap|Refused|Denied|Parked|Defect|Conflict|Malformed|Preempted|Ended|Started)\w*)$/u.test(
        name,
      )
    )
      diagnostics.add(name)
  }
  return { symbols: [...symbols], diagnostics: [...diagnostics] }
}

function sectionLinks(catalog: SiteCatalog) {
  return catalog.curriculum.map((section) => {
    const href = SiteRoute.DocsSection.href({ params: { section: section.id } })
    const landing = catalog.getLesson(section.landing)
    return {
      id: href,
      kind: "lesson" as const,
      href,
      title: section.title,
      keywords: [section.id],
      // A section with a published landing renders that lesson at both URLs.
      ...(landing ? { page: lessonHref(landing.sectionId, landing.slug) } : {}),
    }
  })
}

const workbenchIds = ["incident", "ticket", "desk", "send"] as const
const navigation = new WeakMap<SiteCatalog, SearchIndex>()

/** Route labels only, available while the JSON asset loads or if it fails. */
export function navigationIndex(catalog: SiteCatalog): SearchIndex {
  const cached = navigation.get(catalog)
  if (cached) return cached
  const records: SearchEntry[] = []
  function link(kind: SearchEntry["kind"], href: string, title: string, keywords: readonly string[] = []) {
    records.push({ id: href, kind, href, title, keywords, body: "", symbols: [], diagnostics: [] })
  }
  link("lesson", SiteRoute.DocsIndex.href(), "Motive Docs")
  for (const section of sectionLinks(catalog))
    records.push({ ...section, body: "", symbols: [], diagnostics: [] })
  for (const lesson of catalog.lessons)
    link("lesson", lessonHref(lesson.sectionId, lesson.slug), lesson.title, [lesson.slug])
  link("playground", SiteRoute.Playground.href(), "Playground")
  for (const example of catalog.playgroundExamples)
    if (!example.beatId)
      link("playground", SiteRoute.Playground.href({ search: { example: example.id } }), example.title)
  for (const scenario of workbenchIds)
    link("workbench", SiteRoute.Workbench.href({ search: { scenario } }), workbenchLabels[scenario])
  const index: SearchIndex = { version: 1, records }
  navigation.set(catalog, index)
  return index
}

/** Synchronous catalog search for build tools and tests. The browser reads the JSON asset. */
export function searchSite(catalog: SiteCatalog, query: string) {
  return destinations(buildSearchIndex(catalog), query)
}

export function buildSearchIndex(catalog: SiteCatalog): SearchIndex {
  const records: SearchEntry[] = []
  const destinations = new Set<string>()
  const ids = new Set<string>()
  function add(
    record: Pick<SearchEntry, "id" | "kind" | "title" | "href" | "body"> & Partial<SearchEntry>,
    source = "",
  ) {
    if (destinations.has(record.href) || ids.has(record.id))
      throw new Error("Duplicate search record " + record.href)
    destinations.add(record.href)
    ids.add(record.id)
    const inline = Array.from(record.body.matchAll(/`([^`\n]+)`/gu), (match) => match[1])
    const detected = identifiers([source, ...inline].join(" "))
    records.push({
      id: record.id,
      kind: record.kind,
      title: plainText(record.title),
      href: record.href,
      body: record.kind === "playground" ? record.body : plainText(record.body),
      keywords: record.keywords ?? [],
      symbols: [...new Set([...(record.symbols ?? []), ...detected.symbols])],
      diagnostics: [...new Set([...(record.diagnostics ?? []), ...detected.diagnostics])],
      ...(record.context ? { context: record.context } : {}),
      ...(record.page ? { page: record.page } : {}),
      ...(record.mirrors ? { mirrors: record.mirrors } : {}),
    })
  }
  function sections(href: string, context: string, entries: readonly DocSection[]) {
    for (const section of entries) {
      const anchor =
        href === "/docs/resource-boundaries/scoped-acquisition-and-release"
          ? (section.headingAlias ?? section.id)
          : section.id
      const url = href + "#" + encodeURIComponent(anchor)
      const code = section.blocks.flatMap((block) => (block._tag === "Code" ? [block.code] : []))
      add(
        {
          id: url,
          kind: "heading",
          href: url,
          title: section.heading || context,
          context,
          body: section.blocks.map(blockText).join(" "),
        },
        code.join("\n"),
      )
    }
  }

  const docs = SiteRoute.DocsIndex.href()
  add({ id: docs, kind: "lesson", href: docs, title: "Motive Docs", body: "" })
  for (const section of sectionLinks(catalog)) add({ ...section, body: "" })
  for (const lesson of catalog.lessons) {
    const href = lessonHref(lesson.sectionId, lesson.slug)
    const section = catalog.curriculum.find(({ id }) => id === lesson.sectionId)
    add({
      id: lesson.id,
      kind: "lesson",
      href,
      title: lesson.title,
      context: section?.title ?? lesson.sectionId,
      body: [
        lesson.deck,
        lesson.summary,
        ...(lesson.opening ?? []),
        ...(lesson.terminology?.map(({ term, definition }) => term + " " + definition) ?? []),
        ...(lesson.applications?.map(({ title, body }) => title + " " + body) ?? []),
        ...(lesson.boundaryCards?.flatMap(({ title, columns, caption }) => [
          title,
          ...columns.flatMap((column) => [column.title, ...column.items]),
          caption,
        ]) ?? []),
        ...lesson.exercises.flatMap(({ prompt, expected }) => [prompt, expected]),
      ].join(" "),
      keywords: [...lesson.keywords, lesson.slug, lesson.sectionId],
      symbols: lesson.symbols,
      diagnostics: lesson.diagnostics,
    })
    for (const beat of lesson.beats) {
      add(
        {
          id: lesson.id + "#" + beat.id,
          kind: "beat",
          href: href + "#" + encodeURIComponent(beat.id),
          title: beat.title,
          context: lesson.title,
          body: beat.eyebrow + " · " + beat.body + (typeof beat.note === "string" ? " " + beat.note : ""),
        },
        beat.sourceCode,
      )
    }
    sections(href, lesson.title, lesson.proseSections)
  }
  add({
    id: "playground",
    kind: "playground",
    href: SiteRoute.Playground.href(),
    title: "Playground",
    body: "Explore TypeScript examples.",
  })
  for (const example of catalog.playgroundExamples) {
    const lesson = example.lessonId && catalog.getLesson(example.lessonId)
    add(
      {
        id: "playground:" + example.id,
        kind: "playground",
        href: SiteRoute.Playground.href({ search: { example: example.id } }),
        title: example.title,
        context: lesson ? lesson.title : example.filename,
        ...(example.lessonId ? { page: "playground:" + example.lessonId } : {}),
        ...(lesson && example.beatId ? { mirrors: lesson.id + "#" + example.beatId } : {}),
        body: playgroundSummary(example),
        keywords: [example.id, example.mode, example.filename],
      },
      example.sourceCode,
    )
  }
  for (const scenario of workbenchIds) {
    const href = SiteRoute.Workbench.href({ search: { scenario } })
    add({
      id: href,
      kind: "workbench",
      href,
      title: workbenchLabels[scenario],
      body: workbench[scenario],
      keywords: [scenario],
    })
  }
  return { version: 1, records }
}
