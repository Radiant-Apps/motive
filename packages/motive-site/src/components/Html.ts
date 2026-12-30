import type { Component, View } from "effect/ui"
import type { Html } from "effect/ui/html"

export type SiteView<Msg> = Component.ViewHelper<unknown, Msg, Html.Elements, {}, never, {}>

const tag = "motive-site-scroll"

/** Scroll the local list or source pane only. The host writes properties
 * before patching children, so wait until that commit has finished. */
export function scrollRegion<Msg>(h: SiteView<Msg>, selection: string) {
  if (typeof customElements !== "undefined" && !customElements.get(tag)) {
    customElements.define(
      tag,
      class extends HTMLElement {
        private scheduled = false
        private observer?: ResizeObserver
        connectedCallback() {
          this.reveal()
          if (this.classList.contains("ms-code-scroll") && typeof ResizeObserver !== "undefined") {
            let visible = this.clientHeight > 0
            // Classic scrollbars consume part of the last line. Reserve their
            // actual height, which is zero for overlay scrollbars.
            this.observer = new ResizeObserver(() => {
              // A preview mounted at phone width has no line offsets until it appears.
              if (!visible && this.clientHeight && this.hasAttribute("data-long-preview")) this.reveal()
              visible = this.clientHeight > 0
              const height = this.offsetHeight - this.clientHeight + "px"
              if (this.style.getPropertyValue("--ms-scrollbar") !== height)
                requestAnimationFrame(() => this.style.setProperty("--ms-scrollbar", height))
            })
            this.observer.observe(this)
          }
        }
        disconnectedCallback() {
          this.observer?.disconnect()
        }
        set selectionKey(_key: string) {
          this.reveal()
        }
        private reveal() {
          if (this.scheduled) return
          this.scheduled = true
          queueMicrotask(() => {
            this.scheduled = false
            if (!this.isConnected) return
            const target = this.querySelector<HTMLElement>('[data-reveal], [aria-selected="true"]')
            if (!target) return
            const top = target.offsetTop
            if (target.hasAttribute("data-reveal")) {
              // Align the selected declaration even if it was already on
              // screen below imports. A new selection starts at column one.
              this.scrollTop = top
              this.scrollLeft = 0
            } else if (
              top < this.scrollTop ||
              top + target.offsetHeight > this.scrollTop + this.clientHeight
            ) {
              this.scrollTop = Math.max(0, top - this.clientHeight / 3)
            }
          })
        }
      },
    )
  }
  return h.el(tag).prop("selectionKey", selection)
}

/** Prefer identifier boundaries to a break in the middle of a word. */
export function breakIdentifier<Msg>(h: SiteView<Msg>, value: string, camelCase = false) {
  return value
    .split(camelCase ? /(?<=[./_:,(-])|(?<=[a-z])(?=[A-Z])/u : /(?<=[./_:,(-])/u)
    .flatMap((part, index) => (index ? [h.wbr, part] : [part]))
}

/** Give long identifiers break points without changing the text readers copy. */
export function breakLongIdentifier<Msg>(h: SiteView<Msg>, code: string) {
  if (!/\S{24}/u.test(code)) return code
  return code
    .split(/(?=<)|(?<=[,(])|(?<=[a-z])(?=[A-Z])|(?=\.[a-zA-Z])/u)
    .flatMap((word, i) => (i ? [h.wbr, word] : [word]))
}

/** Keep unmatched or unsafe markup literal. Code spans take precedence over
 * links, and Effect UI escapes both the label and the attribute value. */
export function renderInline<Msg>(
  h: SiteView<Msg>,
  text: string,
  wrap?: "members" | "identifiers" | "camelCase",
  renderCode?: (h: SiteView<Msg>, code: string) => View.Content<Msg>,
): Array<string | View.Content<Msg>> {
  const parts: Array<string | View.Content<Msg>> = []
  let start = 0
  for (const match of text.matchAll(
    /`([^`\n]+)`|\[([^[\]\n]+)\]\(([^\s()]+)\)|\*\*([^*\n]+)\*\*|\*([^*`\n]+)\*/gu,
  )) {
    const [raw, code, label, href, strong, emphasis] = match
    if (match.index > start) parts.push(text.slice(start, match.index))
    start = match.index + raw.length
    if (code && renderCode) {
      parts.push(renderCode(h, code))
    } else if (code) {
      if (wrap === "camelCase") {
        parts.push(h.code.class("ms-inline-code").children(breakLongIdentifier(h, code)))
        continue
      }
      const identifier = /^\w{28,}$/u.test(code)
      // Break qualified names without inserting invisible characters into copied code.
      const qualified = wrap === "members" && code.includes(".")
      const breaks = qualified ? /(?<=\.)(?=[A-Za-z_$])/u : identifier ? /(?<=[a-z])(?=[A-Z])/u : /(?<=\()/u
      const content =
        wrap === "identifiers" && code.length > 18 && !identifier
          ? breakIdentifier(h, code, true)
          : !qualified && code.length < 28
            ? code
            : code.split(breaks).flatMap((part, i) => (i ? [h.wbr, part] : [part]))
      parts.push(
        h.code
          .class("ms-inline-code")
          .attr("data-long-identifier", identifier ? "" : undefined)
          .attr("data-short-code", wrap === "identifiers" && code.length < 24 ? "" : undefined)
          .children(content),
      )
    } else if (strong) {
      parts.push(h.strong(renderInline(h, strong, wrap, renderCode)))
    } else if (emphasis) {
      parts.push(h.em(emphasis))
    } else if (href && label && safeLink(href)) {
      parts.push(
        h.a
          .attrs({
            href,
            rel: href.startsWith("/") || href.startsWith("#") ? undefined : "noopener noreferrer",
          })
          .children(label),
      )
    } else parts.push(raw)
  }
  if (start < text.length) parts.push(text.slice(start))
  return parts
}

function safeLink(href: string) {
  if (/^#[a-z][a-z0-9-]*$/u.test(href)) return true
  if (/[\p{Cc}\\<>"'`]/u.test(href)) return false
  if (href.startsWith("/") && !href.startsWith("//")) return URL.canParse(href, "https://motive.invalid")
  if (!/^https:\/\/[^/?#]/iu.test(href) || !URL.canParse(href)) return false
  const url = new URL(href)
  return !url.username && !url.password
}
