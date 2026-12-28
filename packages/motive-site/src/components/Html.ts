import type { Component } from "effect/ui"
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

/** Only paired inline backticks have meaning. Effect UI escapes both text
 * and code, including angle brackets in type arguments. */
export function renderInline<Msg>(h: SiteView<Msg>, text: string) {
  return text
    .split(/`([^`\n]+)`/gu)
    .map((part, index) => (index % 2 ? h.code.class("ms-inline-code").children(part) : part))
}
