import type { View } from "effect/ui"
import {
  SiteRoute,
  type CurriculumGroupId,
  type CurriculumSectionMeta,
  type LessonDefinition,
  type SectionId,
  type SiteCatalog,
} from "../contracts.js"
import type { SiteView } from "./Html.js"

export interface DocsSidebarProps {
  readonly catalog: SiteCatalog
  readonly activePath: string
  readonly variant?: "desktop" | "mobile"
  readonly outline?: ReadonlyArray<{ readonly id: string; readonly heading: string }>
}

const groups = [
  ["core", "Foundations"],
  ["composition", "Composition"],
  ["runtime", "Runtime & Ops"],
  ["platform", "Platform"],
] as const satisfies ReadonlyArray<readonly [CurriculumGroupId, string]>

export function curriculumGroups(catalog: SiteCatalog) {
  return groups
    .map(([id, title]) => ({
      id,
      title,
      sections: catalog.curriculum.filter((section) => section.group === id),
    }))
    .filter(({ sections }) => sections.length > 0)
}

export function lessonHref(section: SectionId, slug: string) {
  return SiteRoute.DocsLesson.href({ params: { section, slug } })
}

export function sectionLinks(catalog: SiteCatalog, section: CurriculumSectionMeta) {
  const lessons = section.pages.flatMap((page) => {
    const lesson = catalog.getLesson(page.id)
    return lesson ? [{ page, lesson, href: lessonHref(section.id, page.slug) }] : []
  })
  const first = lessons[0]
  // The section route opens its published landing. Keep a distinct introductory
  // lesson (e.g. Getting Started) discoverable under its own title.
  const landing =
    first &&
    first.page.id === section.landing &&
    (first.lesson.title === section.title || first.page.slug === "overview")
      ? first
      : undefined
  const href = landing ? landing.href : SiteRoute.DocsSection.href({ params: { section: section.id } })
  return { section, href, landing, lessons, children: landing ? lessons.slice(1) : lessons }
}

// The rail survives client navigation. Reveal once per path after the host
// patches its children, and again when a previously hidden drawer opens.
const tag = "motive-doc-sections"
function installSections() {
  if (typeof customElements === "undefined" || customElements.get(tag)) return
  customElements.define(
    tag,
    class extends HTMLElement {
      static observedAttributes = ["data-path"]
      private drawer: HTMLDetailsElement | null = null

      private frame: number | undefined
      private observer: ResizeObserver | undefined

      connectedCallback() {
        this.drawer = this.closest("details.ms-lesson-drawer")
        this.drawer?.addEventListener("toggle", this.reveal)
        this.addEventListener("click", this.closeDrawer)
        this.reveal()
      }
      disconnectedCallback() {
        this.cancelReveal()
        this.drawer?.removeEventListener("toggle", this.reveal)
        this.removeEventListener("click", this.closeDrawer)
      }
      attributeChangedCallback() {
        if (this.isConnected) this.reveal()
      }
      private closeDrawer = (event: MouseEvent) => {
        if (this.drawer && event.target instanceof Element && event.target.closest("a[href]"))
          this.drawer.open = false
      }
      private cancelReveal() {
        if (this.frame !== undefined) cancelAnimationFrame(this.frame)
        this.frame = undefined
        this.observer?.disconnect()
        this.observer = undefined
      }
      private reveal = () => {
        this.cancelReveal()
        if (this.drawer && !this.drawer.open) return
        if (typeof requestAnimationFrame === "undefined") {
          queueMicrotask(this.center)
          return
        }
        this.frame = requestAnimationFrame(() => {
          this.frame = requestAnimationFrame(this.center)
        })
      }
      private center = () => {
        this.frame = undefined
        if (!this.isConnected || (this.drawer && !this.drawer.open)) return
        const rail = this.closest<HTMLElement>(".ms-lesson-sidebar, .ms-lesson-drawer nav")
        const current = this.querySelector<HTMLElement>('[aria-current="page"]')
        if (!rail || !current) return
        const limit = rail.scrollHeight - rail.clientHeight
        if (!rail.clientHeight || limit <= 0) {
          if (!this.observer && typeof ResizeObserver !== "undefined") {
            this.observer = new ResizeObserver(this.center)
            this.observer.observe(rail)
            // Hydration can grow the list without resizing the sticky rail.
            this.observer.observe(this)
          }
          return
        }
        this.cancelReveal()
        const link = current.getBoundingClientRect()
        const top = rail.scrollTop + link.top - rail.getBoundingClientRect().top
        rail.scrollTop = Math.max(0, Math.min(limit, top - (rail.clientHeight - link.height) / 2))
      }
    },
  )
}

export function DocsSidebar<Msg>(h: SiteView<Msg>, props: DocsSidebarProps): View.Content<Msg> {
  installSections()
  const { catalog, outline, activePath } = props
  function onPage(href: string, lesson: LessonDefinition) {
    if (href !== activePath || !outline) return
    const proseCount = lesson.proseSections.length
    if (outline.length - proseCount < 6 && proseCount < 3) return
    return h.details.class("ms-on-page").children(
      h.summary("On this page"),
      h.ol
        .class("ms-outline")
        .attr("aria-label", "On this page")
        .children(
          outline.map(({ id, heading }) =>
            h.li.key(id).children(h.a.attr("href", "#" + encodeURIComponent(id)).children(heading)),
          ),
        ),
    )
  }
  function link(href: string, title: string, lesson?: LessonDefinition) {
    return (lesson ? h.a.class("ms-sidebar-link") : h.a)
      .attrs({ href, "aria-current": href === activePath ? "page" : undefined })
      .children(title)
  }
  function child({ page, lesson, href }: ReturnType<typeof sectionLinks>["lessons"][number]) {
    return h.li.key(page.id).children(link(href, lesson.title, lesson), onPage(href, lesson))
  }

  const published: View.Content<Msg, never>[] = []
  const upcoming: View.Content<Msg, never>[] = []
  let showUpcoming = false
  for (const section of catalog.curriculum) {
    const { href, landing, lessons, children } = sectionLinks(catalog, section)
    const item = h.section
      .key(section.id)
      .class("ms-doc-section")
      .attr("data-section", section.id)
      .children(
        h.h2.class("ms-doc-section-title").children(link(href, section.title, landing?.lesson)),
        landing && onPage(href, landing.lesson),
        children.length > 0 && h.ul(children.map(child)),
      )
    if (lessons.length) published.push(item)
    else {
      upcoming.push(item)
      if (href === activePath) showUpcoming = true
    }
  }

  const nav = h.nav.attr("aria-label", "Documentation")
  const sections = h
    .el(tag)
    .attr("data-path", activePath)
    .children(
      published,
      upcoming.length > 0 &&
        h.details
          .class("ms-upcoming")
          .attr("open", showUpcoming ? "" : undefined)
          .children(h.summary("Upcoming sections (" + upcoming.length + ")"), upcoming),
    )
  return props.variant === "mobile"
    ? h.details
        .class("ms-doc-index", "ms-lesson-drawer")
        .children(h.summary("Documentation"), nav.children(sections))
    : nav.class("ms-doc-nav").children(sections)
}
