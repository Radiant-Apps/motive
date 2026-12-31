import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import type { View } from "effect/ui"
import { curriculumGroups, lessonHref, sectionLinks } from "../components/DocsSidebar.js"
import { CodeFrame } from "../components/CodeFrame.js"
import { renderInline, type SiteView } from "../components/Html.js"
import { plainText } from "../search/index.js"
import {
  SiteRoute,
  type CurriculumGroupId,
  type CurriculumSectionMeta,
  type DocBlock,
  type LessonDefinition,
  type SectionId,
  type SiteCatalog,
  type WorkbenchScenarioId,
} from "../contracts.js"

export interface DocsProps<Msg> {
  readonly catalog: SiteCatalog
  readonly lesson: LessonDefinition
  readonly section: CurriculumSectionMeta
  readonly sidebar: View.Content<Msg>
  readonly mobileSidebar: View.Content<Msg>
  readonly polarity: ResolvedPolarity
}

function blockView<Msg>(
  h: SiteView<Msg>,
  block: DocBlock,
  key: string,
  heading: string,
  layout: NonNullable<LessonDefinition["pageLayout"]>,
  lessonId: string,
): View.Content<Msg> {
  const overview = lessonId === "run-and-observe/overview"
  const wrapMembers = overview || lessonId === "run-and-observe/choose-an-engine"
  const inline = (text: string, members = false) => {
    if (lessonId === "resource-boundaries/scoped-acquisition-and-release" && block._tag !== "Table")
      return renderInline(h, text, "members")
    if (lessonId === "data-and-queries/queries")
      return renderInline(h, text, undefined, (view, code) =>
        view.code
          .class("ms-inline-code")
          .children(
            code.length < 40
              ? code
              : code.split(/(?=\.\w)/u).flatMap((part, i) => (i ? [view.wbr, part] : [part])),
          ),
      )
    if (lessonId === "deployment/overview")
      return renderInline(h, text, undefined, (view, code) =>
        view.code
          .class("ms-inline-code")
          .children(
            code
              .split(/(--[a-z][\w-]*)/u)
              .map((part, index) => (index % 2 ? view.span.class("ms-cli-flag").children(part) : part)),
          ),
      )
    if (
      lessonId === "child-charts/child-mail-and-send" ||
      lessonId === "child-charts/child-emissions" ||
      lessonId === "components/parameterization-safety-and-identity" ||
      lessonId === "recursive-systems/statechart-contract" ||
      lessonId === "time/timers-and-arm" ||
      lessonId === "operations/overview" ||
      lessonId === "versioning-and-migrations/overview" ||
      lessonId === "views-and-rpc/overview" ||
      lessonId === "run-and-observe/engines" ||
      lessonId === "run-and-observe/persistence-and-recovery" ||
      lessonId === "run-and-observe/simulation-and-trace" ||
      lessonId === "state-modeling/chart-and-instance" ||
      lessonId === "state-modeling/atomic-states" ||
      lessonId === "lint/overview" ||
      lessonId === "understand/testing-simulation-and-conformance" ||
      lessonId === "understand/state-topology-and-history" ||
      lessonId === "capacity-and-settlement/contention-and-weighted-capacity" ||
      lessonId === "observability/committed-inspection-and-provenance" ||
      lessonId === "observability/explorer" ||
      lessonId === "recipes/overview" ||
      lessonId === "recipes/build-a-machine" ||
      lessonId === "effect-ui/overview" ||
      lessonId === "components/parameterized-component-factories" ||
      lessonId === "recipes/nested-routing"
    )
      return renderInline(h, text, "identifiers")
    if (
      lessonId === "resource-boundaries/durable-keys-and-resource-input" ||
      lessonId === "versioning-and-migrations/migrations" ||
      lessonId === "events-and-transitions/on" ||
      lessonId === "actions/entry" ||
      lessonId === "actions/exit" ||
      lessonId === "events-and-transitions/internal-descendant-transitions" ||
      lessonId === "data-and-queries/query-gen"
    )
      return renderInline(h, text, "camelCase")
    const renderCode = block._tag === "Table" ? block.renderCode : undefined
    return renderInline<Msg>(h, text, members ? "members" : undefined, renderCode)
  }
  switch (block._tag) {
    case "Subheading":
      const title = renderInline(h, block.text)
      return h.h3
        .attr("id", block.id)
        .children(block.headingAlias ? h.span.attr("id", block.headingAlias).children(title) : title)
    case "Paragraph":
      return h.p.attr("id", block.id).children(inline(block.text, wrapMembers))
    case "Code":
      const figure = h.figure
        .key(key)
        .children(CodeFrame(h, { ...block, key }), block.caption && h.figcaption(inline(block.caption)))
      const lines = block.code.split("\n").length
      if (!block.filename || (block.expand ?? lines <= 20)) return figure
      const full = h.details
        .class("ms-source-fold")
        .key(key)
        .children(
          h.summary(
            lessonId === "run-and-observe/engines" && h.span("Full program · "),
            lessonId === "deployment/overview" && block.language === "ts"
              ? h.span
                  .class("ms-file")
                  .children(
                    h.span.class("ms-file-type").attr("aria-hidden", "true").children("TS"),
                    h.code(block.filename),
                  )
              : h.code(block.filename),
            h.span(block.foldLabel ?? lines + " lines"),
          ),
          figure,
        )
      if (!block.excerpt) return full
      const excerptKey = key + "-excerpt"
      return h.div.key(key).children(
        h.figure.key(excerptKey).children(
          CodeFrame(h, {
            key: excerptKey,
            language: block.language,
            code: block.excerpt,
          }),
        ),
        full,
      )
    case "Callout":
      return h.aside
        .class("ms-callout")
        .attrs({ "data-tone": block.tone, "aria-label": block.tone })
        .children(
          h.strong(inline(block.title)),
          block.text.split("\n\n").map((text) => h.p(inline(text))),
        )
    case "Table":
      const table = h.div
        .class("ms-table-scroll")
        .attrs({
          role: "region",
          tabindex: "0",
          "aria-label": block.caption ? plainText(block.caption) : heading,
        })
        .children(
          h.table.children(
            block.caption && h.caption(inline(block.caption, overview)),
            h.thead(
              h.tr(block.headers.map((cell) => h.th.attr("scope", "col").children(inline(cell, overview)))),
            ),
            h.tbody(
              block.rows.map((row, rowIndex) =>
                h.tr(
                  row.map((cell, index) =>
                    h.td
                      .attr(
                        "data-column",
                        layout === "story" ? undefined : plainText(block.headers[index] ?? ""),
                      )
                      .children(
                        overview && index === 0 && cell === block.rows[rowIndex - 1]?.[0]
                          ? h.span.class("ms-repeated-label").children(inline(cell, true))
                          : lessonId === "deployment/overview" && block.headers[index] === "Proof status"
                            ? h.span
                                .attr("data-proof", cell === "Verified live" ? "live" : "preview")
                                .children(cell)
                            : inline(cell, overview),
                      ),
                  ),
                ),
              ),
            ),
          ),
        )
      return block.foldLabel
        ? h.details.class("ms-source-fold").key(key).children(h.summary(block.foldLabel), table)
        : table
    case "List":
      return (block.ordered ? h.ol : h.ul).children(
        block.items.map((item) =>
          h.li(
            item.lead && h.strong(inline(item.lead, overview)),
            item.lead && " ",
            inline(item.detail, wrapMembers),
            item.points && h.ul(item.points.map((point) => h.li(inline(point, wrapMembers)))),
          ),
        ),
      )
    case "Explorable":
      return block.render(h, key)
  }
}

function workbenchLink<Msg>(h: SiteView<Msg>, scenario: WorkbenchScenarioId) {
  const name = { ticket: "Ticket", send: "Send", desk: "Desk", incident: "Incident" }[scenario]
  return h.a
    .class("ms-fork")
    .attrs({
      href: SiteRoute.Workbench.href({ search: { scenario } }),
      "aria-label": "Open " + name + " in Workbench",
    })
    .children(scenario === "desk" ? "Open Desk in Workbench →" : "Open Workbench →")
}

const lessonUrl = ({ sectionId, slug }: LessonDefinition) => lessonHref(sectionId, slug)

export function DocsPage<Msg>(h: SiteView<Msg>, props: DocsProps<Msg>): View.Content<Msg> {
  const { catalog, lesson, sidebar, mobileSidebar } = props
  const layout = lesson.pageLayout ?? "story"
  const { lessons } = catalog
  const { ApplicationsGrid, BoundaryDiagramCards, InteractiveLesson, TerminologyCard } = catalog.lessonView
  const current = lessons.findIndex((item) => item.id === lesson.id)
  const previous = lessons[current - 1]
  const next = current >= 0 && lessons[current + 1]
  const isAtlas = lesson.id === "understand/laws"
  const companion = lesson.companionScenario
  const workbench = companion === "migration" ? "incident" : companion
  const workbenchSection = lesson.proseSections.find(
    (section) => section.id === "rpc-transport-and-operations",
  )
  function workbenchAction<M>(view: SiteView<M>) {
    return workbench && view.div.class("ms-doc-actions").children(workbenchLink(view, workbench))
  }
  function renderProse<M>(view: SiteView<M>) {
    const cards = [
      ...BoundaryDiagramCards(view, lesson.boundaryCards ?? []),
      lesson.applications?.length
        ? ApplicationsGrid(view, lesson.applications, lesson.applicationsHeading)
        : undefined,
    ]
    const sections = view.div.class("ms-prose").children(
      lesson.opening?.map((text) => view.p(renderInline(view, text))),
      lesson.proseSections.map((section) =>
        view.section
          .key(section.id)
          .attr("id", section.id)
          .children(
            section.heading &&
              !(isAtlas && section.id === "atlas") &&
              view.h2.attr("id", section.headingAlias).children(section.heading),
            section.blocks.map((block, i) =>
              blockView(
                view,
                block,
                lesson.id + ":" + section.id + ":" + i,
                section.heading,
                layout,
                lesson.id,
              ),
            ),
            section === workbenchSection && workbenchAction(view),
          ),
      ),
    )
    return view.div
      .class("ms-lesson-prose")
      .children(layout === "reference" ? [sections, ...cards] : [...cards, sections])
  }
  return h.main
    .key(lesson.id)
    .class("ms-lesson-page")
    .attrs({
      "data-lesson": lesson.id,
      "data-page-layout": layout,
      "data-polarity": props.polarity,
    })
    .children(
      mobileSidebar,
      h.div.class("ms-doc-layout", "ms-lesson-layout").children(
        h.div.class("ms-lesson-sidebar").children(sidebar),
        h.article.class("ms-lesson-article").children(
          h.div
            .class("ms-lesson-intro")
            .children(
              h.header.children(
                h.h1(lesson.title),
                h.p.class("ms-deck").children(renderInline(h, lesson.deck)),
              ),
              h.div
                .class("ms-lesson-context")
                .children(
                  lesson.terminology?.length ? TerminologyCard(h, lesson.terminology) : undefined,
                  !workbenchSection && workbenchAction(h),
                ),
            ),
          InteractiveLesson(h, {
            key: lesson.id,
            props: { lesson, catalog, renderProse, polarity: props.polarity },
          }),
          h.nav
            .class("ms-pagination")
            .attr("aria-label", "More lessons")
            .children(
              previous &&
                h.a
                  .attrs({ href: lessonUrl(previous), rel: "prev" })
                  .children(h.span("← Previous"), previous.title),
              next &&
                h.a.attrs({ href: lessonUrl(next), rel: "next" }).children(h.span("Next →"), next.title),
            ),
        ),
      ),
    )
}

const trackDescriptions = {
  core: "States, typed fields, queries, transitions, side effects, and durable timers.",
  composition:
    "Child charts, error supervision, keyed worker families, resources, and reusable components.",
  runtime:
    "Choosing an engine, inspecting history, handling operational incidents, and migrating running charts.",
  platform: "Projecting views over RPC, binding charts to Effect UI, deploying with Alchemy, and linting.",
} satisfies Record<CurriculumGroupId, string>

const sectionSummaries = {
  start: "Model a voice call step by step, then add guards and a payment activity to a checkout flow.",
  "state-modeling":
    "Charts, instances, atomic states, nested compound trees, and independent parallel regions.",
  "data-and-queries":
    "Store typed fields on the state where they exist and read them safely with typestate queries.",
  "completion-and-history":
    "Terminal Done and Error states, plus shallow and deep history bookmarks for resuming paused work.",
  "events-and-transitions":
    "Event schemas, transition rules, guards, exhaustive match branching, and re-entry behavior.",
  actions: "Run entry, exit, .update, and .raise actions inside a single committed step.",
  "side-effects":
    "Record outgoing messages with .emit and run scoped async Activities with Done and Error handlers.",
  time: "Arm durable timers, pass dynamic durations, name concurrent deadlines, and restart or cancel them.",
  "child-charts":
    "Spawn child state machines, handle their completion or errors, send mail, and subscribe to emissions.",
  supervision:
    "Distinguish modeled errors from unexpected defects, configure retries, and decide where failures stop.",
  multiplicity: "Run named occurrences, fixed batches, dynamic keyed families, epochs, and join barriers.",
  "resource-boundaries":
    "Keep handles and credentials in process memory while durable checkpoints store only serializable keys.",
  "capacity-and-settlement":
    "Share limited permits with fairness policies, voucher settlement, and keyed expiration.",
  "recursive-systems":
    "Define self-referential and mutually recursive charts with depth limits and inherited resources.",
  components:
    "Reuse subcharts across multiple placements with isolated namespaces and parameterized factories.",
  "run-and-observe":
    "Pick between memory, browser, and cluster engines, recover checkpoints, and test paths in simulation.",
  observability:
    "Query committed SQL checkpoints, trace why a decision happened, and inspect live timelines.",
  operations: "Inspect parked incidents, check pending outbox duties, and redrive failed work safely.",
  "versioning-and-migrations":
    "Upgrade running charts across releases while preserving active state, timers, and child links.",
  understand:
    "Core concepts, a step-by-step introduction, comparisons with Effect reducers and XState, and macrostep rules.",
  recipes: "Runnable patterns and starter examples for common workflows and UI flows.",
  reference:
    "Searchable API reference covering all 11 Motive packages, their entry points, and exported symbols.",
  "views-and-rpc":
    "Project authorized Views, read at or after a committed sequence, and serve charts over RPC.",
  "effect-ui": "Bind selections and actions to Effect UI components with scoped lifetimes.",
  deployment:
    "Deploy the same Motive server to SQLite, Docker, AWS, Fly, Neon, or E2B with @radiantops/motive-alchemy.",
  lint: "Keep chart definitions consistent with motive-lint and type-aware Oxlint presets.",
} satisfies Record<SectionId, string>

function count(n: number, unit: string) {
  return n + " " + unit + (n === 1 ? "" : "s")
}

function arrow<Msg>(h: SiteView<Msg>) {
  return h.span.class("ms-guide-arrow").attr("aria-hidden", "true").children("→")
}

function sectionCard<Msg>(h: SiteView<Msg>, links: ReturnType<typeof sectionLinks>) {
  const { section, href, landing, lessons, children } = links
  const first = lessons[0]?.lesson
  const summary = sectionSummaries[section.id]
  return h.section
    .key(section.id)
    .class("ms-guide-card")
    .children(
      h.header(
        h.h3(h.a.attr("href", href).children(section.title, landing && arrow(h))),
        h.span.class("ms-guide-count").children(first ? count(lessons.length, "lesson") : "Upcoming"),
      ),
      summary && h.p(renderInline(h, summary)),
      children.length > 0 &&
        h.ul(
          children.map(({ page, lesson, href: target }) =>
            h.li.key(page.id).children(h.a.attr("href", target).children(h.span(lesson.title), arrow(h))),
          ),
        ),
    )
}

function curriculumIndex<Msg>(h: SiteView<Msg>, catalog: SiteCatalog) {
  const tracks = curriculumGroups(catalog).map(({ id, title, sections }) => {
    const cards = sections.map((section) => sectionLinks(catalog, section))
    const total = cards.reduce((sum, card) => sum + card.lessons.length, 0)
    return { id, title, cards, total }
  })
  const reference = catalog.getLesson("reference/overview")
  const features = [
    {
      lesson: catalog.getLesson("start/getting-started"),
      label: "Guide",
      description: "Model a voice call, fix a bug with mute, and run the state machine with Effect.",
    },
    {
      lesson: catalog.getLesson("start/crash-course"),
      label: "Guide",
      description: "Trace a checkout through a total guard, a payment activity, and a card decline.",
    },
    {
      lesson: reference,
      label: "Reference",
      description: "Look up exports and import paths across all 11 Motive packages.",
    },
  ].flatMap(({ lesson, label, description }, index) => {
    if (!lesson) return []
    return [
      h.a
        .key(label + "-" + index)
        .attr("href", lessonUrl(lesson))
        .children(
          h.span
            .class("ms-guide-label")
            .children(label, lesson !== reference && " · " + count(lesson.beats.length, "step")),
          arrow(h),
          h.strong(lesson === reference ? "API Reference" : lesson.title),
          h.span.class("ms-guide-description").children(description),
        ),
    ]
  })
  return [
    h.header
      .class("ms-guide-hero")
      .children(
        h.div.class("ms-eyebrow").children("Motive 0.1.3"),
        h.h1("Motive Docs"),
        h.p
          .class("ms-deck")
          .children(
            "Interactive guides and API docs for Motive 0.1.3. Run live TypeScript state machines beside their source, and download host-runtime examples for SQLite, PostgreSQL, and Alchemy.",
          ),
        h.div
          .class("ms-guide-meta")
          .children(
            h.span(count(catalog.lessons.length, "interactive lesson")),
            reference && h.a.attr("href", lessonUrl(reference)).children("API Reference"),
            h.a.attrs({ href: "/llms.txt", target: "_blank", rel: "noopener" }).children("llms.txt"),
          ),
      ),
    features.length > 0 &&
      h.section
        .class("ms-guide-start")
        .children(h.h2("Start here"), h.div.class("ms-guide-features").children(features)),
    h.nav
      .class("ms-guide-jumps")
      .attr("aria-label", "Jump to a track")
      .children(
        tracks.map(({ id, title, total }) =>
          h.a
            .key(id)
            .attrs({ href: "#track-" + id, "aria-label": title + " " + count(total, "lesson") })
            .children(h.span(title), " ", h.span.class("ms-guide-count").children(String(total))),
        ),
      ),
    h.nav.attr("aria-label", "Guides").children(
      tracks.map(({ id, title, cards }) =>
        h.section
          .key(id)
          .class("ms-guide-track")
          .attr("id", "track-" + id)
          .children(
            h.h2(title),
            h.p(trackDescriptions[id]),
            h.div.class("ms-guide-list").children(cards.map((card) => sectionCard(h, card))),
          ),
      ),
    ),
  ]
}

function sectionIndex<Msg>(h: SiteView<Msg>, catalog: SiteCatalog, section: CurriculumSectionMeta) {
  return [
    h.header
      .class("ms-guide-hero")
      .children(
        h.a.attr("href", SiteRoute.DocsIndex.href()).children("← Motive Docs"),
        h.h1(section.title),
      ),
    section.pages.length
      ? h.ul.class("ms-guide-topics").children(
          section.pages.map((page) => {
            const lesson = catalog.getLesson(page.id)
            return h.li
              .key(page.id)
              .children(
                lesson
                  ? h.a
                      .attr("href", lessonUrl(lesson))
                      .children(
                        h.h2(lesson.title),
                        lesson.beats.length > 0 &&
                          h.span.class("ms-guide-count").children(count(lesson.beats.length, "step")),
                        arrow(h),
                        h.p(renderInline(h, lesson.summary || lesson.deck)),
                      )
                  : h.div(h.h2(page.title), h.span.class("ms-guide-count").children("Coming soon")),
              )
          }),
        )
      : h.p("Guides for this section are coming soon."),
  ]
}

export function DocsIndex<Msg>(
  h: SiteView<Msg>,
  props: Pick<DocsProps<Msg>, "catalog" | "sidebar" | "mobileSidebar"> & {
    readonly section?: CurriculumSectionMeta
  },
) {
  const { catalog, sidebar, mobileSidebar, section } = props
  return h.main
    .key(section?.id ?? "docs")
    .class("ms-lesson-page")
    .children(
      mobileSidebar,
      h.div
        .class("ms-doc-layout", "ms-lesson-layout")
        .children(
          h.div.class("ms-lesson-sidebar").children(sidebar),
          h.article
            .class("ms-lesson-article", "ms-curriculum")
            .children(section ? sectionIndex(h, catalog, section) : curriculumIndex(h, catalog)),
        ),
    )
}
