import { lessonHref } from "../components/DocsSidebar.js"
import {
  SiteRoute,
  type DocBlock,
  type DocSection,
  type LessonDefinition,
  type SiteCatalog,
} from "../contracts.js"

const introduction = `# Motive 0.1.3

> TypeScript state machines for Effect 4.2.1. A state owns its data, rules and work. Run the same chart in memory, in a browser worker or on Effect Cluster.

- [Documentation](/docs)
- [Playground](/playground)
- [Workbench](/workbench)
- [Complete Markdown corpus](/llms-full.txt)

## Packages

- \`@radiantops/motive\` defines charts, Queries, Resources, Views, the Simulator, the memory engine and driver contracts.
- \`@radiantops/motive-storage\` stores SQL checkpoints, receipts, duties and migrations and supports read-only inspection.
- \`@radiantops/motive-cluster\` runs durable Effect Cluster instances with fencing, deadlines and recovery.
- \`@radiantops/motive-rpc\` exposes View, inspection and operator RPC groups and unary HTTP.
- \`@radiantops/motive-browser\` connects tab clients to a resident SharedWorker with IndexedDB storage.
- \`@radiantops/motive-ui-effect\` supplies Effect UI components, shared reads, hydration and tests.
- \`@radiantops/motive-ui\` defines renderer-neutral inspection, diagram, layout and Workbench contracts.
- \`@radiantops/motive-layout-elkjs\` runs ELK layout in a module worker.
- \`@radiantops/motive-workbench\` provides the interactive diagram, timeline, inspector and simulation forks.
- \`@radiantops/motive-lint\` analyzes charts and supplies Oxlint presets and the \`motive-lint\` CLI.
- \`@radiantops/motive-alchemy\` supplies deployment Layers, a scoped Node host and a browser-safe \`/client\`.

## Architectural boundaries

- The chart decides synchronously. Start a fresh instance with \`yield* client.start()\` before reading its snapshot. Use \`Query.option\` when a perspective cannot prove presence.
- The driver commits a decision with its receipts and outstanding work before handlers run. Recover committed duties after a crash (\`redriveOutbox\` for exhausted outbound work, \`redriveParked\` for parked roots). Retry an uncertain send with its original address, key and bytes; receipts keep their own retention window (\`Conflict\` on changed payload, \`ReceiptExpired\` after expiry).
- Resource keys cross the durable boundary. Providers acquire live values, release grants and settle committed Outputs. Because \`settle\` calls can arrive out of order, compare \`order\` atomically with the write (or use \`Resource.orderedSettlement\` inside your transaction and persist \`Deleted\` tombstones). A Simulator fork runs without live handlers or provider calls.
- Views restrict what each audience may read or send. \`ViewRpc\` requires an explicit authorization policy (or opt-in \`allowAll\`), and Alchemy enforces a 4 MiB request preflight limit by default. Keep inspection and operator authority separate, and keep credentials out of browser code and deployment state.

## Writing a chart

- Import \`Rules\`, \`State\`, \`States\`, \`Statechart\` and \`Query\` from \`@radiantops/motive\`, and \`Schema\` from \`effect\`.
- Bind \`const rules = Rules.of<typeof Root>()\` and use \`static rules = rules(this, ...)\` on the states that own each response.
- Declare public commands with \`Statechart.make(Root, { accepts: [...] })\`. Omitting the list exposes no public commands.
- Read an active state with \`snapshot.at(State)\`, or use a typed \`Selection\`. Expose a narrow \`View.make\` surface with \`ViewRpc\`. Mount \`InspectRpc\` and \`OpsRpc\` separately.
- Render with \`ChartUI.view\` or \`ChartUI.mounted\` from \`@radiantops/motive-ui-effect\` and \`effect/ui\`.

## Starters

- \`starters/ticket-alchemy\` runs a SQLite server, a typed WebSocket client and interchangeable host and database Layers.
- \`starters/browser-workbench\` shares one durable ticket across tabs and forks a simulation from a retained step.`

function link(title: string, href: string) {
  return "[" + title.replace(/[[\]]/gu, "\\$&") + "](" + href + ")"
}

function code(source: string, language = "ts") {
  const fence = "`".repeat(Math.max(3, ...Array.from(source.matchAll(/`+/gu), ([run]) => run.length + 1)))
  return fence + language + "\n" + source.trimEnd() + "\n" + fence
}

function table(headers: readonly string[], rows: ReadonlyArray<readonly string[]>) {
  const row = (cells: readonly string[]) =>
    "| " + cells.map((cell) => cell.replaceAll("|", "\\|").replace(/\s*\n\s*/gu, " ")).join(" | ") + " |"
  return [row(headers), row(headers.map(() => "---")), ...rows.map(row)].join("\n")
}

// Attribute each program to its first occurrence, including complete programs
// shared by several beats, prose exhibits and standalone Playground entries.
function programWriter() {
  const origins = new Map<string, string>()
  return (source: string, title: string, href: string, language = "ts") => {
    const key = source.trimEnd().replace(/\r\n?/gu, "\n")
    const origin = origins.get(key)
    if (origin) return "Source in " + origin + "."
    origins.set(key, link(title, href))
    return code(key, language)
  }
}

type Program = ReturnType<typeof programWriter>

function blockText(block: DocBlock, section: DocSection, href: string, program: Program) {
  switch (block._tag) {
    case "Subheading":
      return "#### " + block.text
    case "Paragraph":
      return block.text
    case "Callout":
      return "> **" + block.title + "**\n>\n> " + block.text.replaceAll("\n", "\n> ")
    case "Table":
      return table(block.headers, block.rows)
    case "List":
      return block.items
        .map(
          ({ lead, detail, points }, i) =>
            (block.ordered ? String(i + 1) + ". " : "- ") +
            (lead ? "**" + lead + "** " : "") +
            detail +
            (points?.map((point) => "\n   - " + point).join("") ?? ""),
        )
        .join("\n")
    case "Explorable":
      return ["**" + link(block.title, href) + "**", block.outcome].join("\n\n")
    case "Demo":
      return [
        "**Interactive lab** " + link(block.title, href),
        block.question,
        block.options.map((option) => "- " + option).join("\n"),
        block.outcome,
      ].join("\n\n")
    case "Code":
      return [block.filename, program(block.code, section.heading, href, block.language), block.caption]
        .filter(Boolean)
        .join("\n\n")
  }
}

function lessonText(lesson: LessonDefinition, program: Program) {
  const href = lessonHref(lesson.sectionId, lesson.slug)
  const parts = ["## " + link(lesson.title, href), lesson.deck]
  if (lesson.summary && lesson.summary !== lesson.deck) parts.push(lesson.summary)
  if (lesson.symbols.length) parts.push("**API** " + lesson.symbols.join(", "))
  if (lesson.diagnostics.length) parts.push("**Diagnostics** " + lesson.diagnostics.join(", "))
  if (lesson.opening) parts.push(...lesson.opening)
  if (lesson.terminology?.length)
    parts.push(
      "### Terminology",
      lesson.terminology.map(({ term, definition }) => "- **" + term + "** " + definition).join("\n"),
    )
  if (lesson.applications?.length)
    parts.push(
      "### Applications",
      ...lesson.applications.map(
        ({ title, href, body }) => "**" + (href ? link(title, href) : title) + "** " + body,
      ),
    )
  for (const card of lesson.boundaryCards ?? []) {
    parts.push(
      "### " + card.title,
      table(
        card.columns.map(({ title }) => title),
        Array.from({ length: Math.max(0, ...card.columns.map(({ items }) => items.length)) }, (_, i) =>
          card.columns.map(({ items }) => items[i] ?? ""),
        ),
      ),
    )
    if (card.caption) parts.push(card.caption)
  }
  for (const beat of lesson.beats) {
    const url = href + "#" + encodeURIComponent(beat.id)
    parts.push("### " + link(beat.title, url), beat.eyebrow, beat.body)
    if (beat.sourceCode) parts.push(program(beat.sourceCode, beat.title, url))
    if (typeof beat.note === "function") {
      // Only project the initial note. Never dispatch an event or serialize the runtime.
      const initial = beat.createRuntime?.().snapshot() ?? {
        seq: 0,
        activePaths: [],
        actions: [],
        readouts: [],
        trace: [],
      }
      parts.push(beat.note(initial))
    } else if (beat.note) parts.push(beat.note)
    if (beat.playgroundExampleId)
      parts.push(
        link(
          "Open in Playground",
          SiteRoute.Playground.href({ search: { example: beat.playgroundExampleId } }),
        ),
      )
  }
  for (const section of lesson.proseSections) {
    const url = href + "#" + encodeURIComponent(section.id)
    parts.push(
      "### " + section.heading,
      ...section.blocks.map((block) => blockText(block, section, url, program)),
    )
  }
  if (lesson.exercises.length)
    parts.push(
      "### Exercises",
      ...lesson.exercises.flatMap(({ prompt, expected }) => [prompt, "**Expected outcome** " + expected]),
    )
  return parts
}

// Match the fences emitted by code() before inline spans. A stray backtick
// in prose must not pair with a template literal in the next program.
const literal = /^(`{3,})[^`\n]*\n[\s\S]*?^\1$|(?<!`)(`+)(?!`)[^\n]*?(?<!`)\2(?!`)/gmu
const html = /<!--[\s\S]*?-->|<!doctype\b[^>]*>|<\/?[A-Za-z][\w:-]*(?:\s+[^<>]*?)?\s*\/?>/giu
const voidElement = /^<(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b/iu
function markdown(parts: readonly string[]) {
  const content = parts.filter(Boolean).join("\n\n").replace(/\r\n?/gu, "\n").trimEnd() + "\n"
  const paired = new Set(
    Array.from(content.matchAll(/<\/([\w:-]+)\s*>/gu), (match) => match[1]!.toLowerCase()),
  )
  const chunks = []
  let start = 0
  for (const match of content.matchAll(literal)) {
    chunks.push(escapeProse(content.slice(start, match.index), paired), match[0])
    start = match.index + match[0].length
  }
  return chunks.join("") + escapeProse(content.slice(start), paired)
}

// Keep unquoted type arguments such as State.Atomic<Assigned> in prose.
function escapeProse(content: string, paired: ReadonlySet<string>) {
  return content.replace(html, (tag, offset: number) => {
    const name = /^<([\w:-]+)/u.exec(tag)?.[1]?.toLowerCase()
    if (
      name &&
      /[\w$.]/u.test(content[offset - 1] ?? "") &&
      !paired.has(name) &&
      !voidElement.test(tag) &&
      !tag.includes("=") &&
      !tag.endsWith("/>")
    )
      return tag
    return "&lt;" + tag.slice(1, -1) + "&gt;"
  })
}

export function generateLlmsTxt(catalog: SiteCatalog): { readonly summary: string; readonly full: string } {
  const pages = catalog.lessons.map(({ sectionId, slug, title, proseSections }) =>
    [
      "- " + link(title, lessonHref(sectionId, slug)),
      ...proseSections.flatMap((section) =>
        section.blocks.flatMap((block) =>
          block._tag === "Explorable"
            ? [
                "  - " +
                  link(block.title, lessonHref(sectionId, slug) + "#" + section.id) +
                  " " +
                  block.outcome,
              ]
            : [],
        ),
      ),
    ].join("\n"),
  )
  const summary = markdown([introduction, "## Guides", pages.join("\n")])
  const full = [summary.trimEnd()]
  const program = programWriter()
  for (const lesson of catalog.lessons) full.push(...lessonText(lesson, program))
  for (const example of catalog.playgroundExamples) {
    const href = SiteRoute.Playground.href({ search: { example: example.id } })
    const beat = example.lessonId
      ? catalog.getLesson(example.lessonId)?.beats.find(({ id }) => id === example.beatId)
      : undefined
    full.push(
      "## " + link(example.title, href),
      beat?.body === example.summary ? "" : example.summary,
      example.filename + (example.mode === "host" ? " (host only)" : " (browser)"),
      program(example.sourceCode, example.title, href),
    )
  }
  return { summary, full: markdown(full) }
}
