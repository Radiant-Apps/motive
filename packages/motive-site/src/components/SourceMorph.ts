import type { SiteView } from "./Html.js"

const tag = "motive-code-morph"
const beforeChange = "lesson-source-capture"
const reduce = "(prefers-reduced-motion: reduce)"
const easing = "cubic-bezier(0.22, 1, 0.36, 1)"
const substantive = /[a-zA-Z0-9]/
const lift = (opacity: number) => [
  { opacity, transform: "translateY(4px)" },
  { opacity: 1, transform: "none" },
]

// Match the actual visible windows, even on a reverse or a skipped beat.
// The nth identical line has its own identity. A declaration can move across
// another declaration without either being treated as a deletion.
export function matchLines(before: readonly string[], after: readonly string[]) {
  const occurrences = new Map<string, number[]>()
  for (let i = before.length - 1; i >= 0; i--) {
    const key = before[i]!.trim()
    if (!substantive.test(key)) continue
    const indices = occurrences.get(key) ?? []
    indices.push(i)
    occurrences.set(key, indices)
  }
  let lastSubstantive = 0
  let matchedSubstantive = 0
  const matches = after.map((line) => {
    const key = line.trim()
    if (!substantive.test(key)) return undefined
    lastSubstantive++
    const index = occurrences.get(key)?.pop()
    if (index !== undefined) matchedSubstantive++
    return index
  })
  const removed = Array.from(occurrences.values()).flat()
  const substantiveOverlap = matchedSubstantive / Math.max(1, lastSubstantive)
  return { matches, removed, crossfade: matchedSubstantive < 2 || substantiveOverlap < 0.3 }
}

function visibleLines(frame: HTMLElement) {
  const region = frame.querySelector(".ms-code-scroll")?.getBoundingClientRect()
  const panel = frame.closest(".ms-lesson-panel")?.getBoundingClientRect()
  if (!region?.height || !panel) return []
  const top = Math.max(0, region.top, panel.top)
  const bottom = Math.min(window.innerHeight, region.bottom, panel.bottom)
  return Array.from(frame.querySelectorAll<HTMLElement>(".ms-code-line")).flatMap((node) => {
    const rect = node.getBoundingClientRect()
    if (rect.bottom <= top || rect.top >= bottom) return []
    const source = node.querySelector<HTMLElement>(".ms-source")!
    const rule = source.querySelector<HTMLElement>("[data-morph-rule]")
    return [
      {
        node,
        rect,
        text: source.textContent,
        left: source.getBoundingClientRect().left,
        rule: rule && {
          node: rule,
          owner: rule.dataset.morphRule,
          rect: rule.getBoundingClientRect(),
          text: rule.textContent,
        },
      },
    ]
  })
}

type Lines = ReturnType<typeof visibleLines>

function translation(from: DOMRect, to: DOMRect) {
  return "translate(" + (from.left - to.left) + "px," + (from.top - to.top) + "px)"
}

// Read before Effect UI patches the children. Cached coordinates would be
// stale after scrolling the code pane, resizing or changing the live chart.
export function captureSource(id: string) {
  if (typeof document === "undefined") return
  document
    .getElementById(id)
    ?.closest(".ms-lesson")
    ?.querySelector(tag)
    ?.dispatchEvent(new Event(beforeChange))
}

export function morphFrame<Msg>(h: SiteView<Msg>, key: string, view: "preview" | "source") {
  if (typeof customElements !== "undefined" && !customElements.get(tag)) {
    customElements.define(
      tag,
      class extends HTMLElement {
        #pending = 0
        #animations = new Set<Animation>()
        #first: Lines = []
        #motion = window.matchMedia(reduce)

        connectedCallback() {
          this.addEventListener(beforeChange, this.#capture)
          this.#motion.addEventListener("change", this.#cancel)
        }

        disconnectedCallback() {
          this.removeEventListener(beforeChange, this.#capture)
          this.#motion.removeEventListener("change", this.#cancel)
          this.#cancel()
        }

        #cancel = () => {
          cancelAnimationFrame(this.#pending)
          this.#pending = 0
          this.#first = []
          for (const animation of this.#animations) animation.cancel()
          this.#animations.clear()
          this.querySelectorAll("[data-code-exit-ghost]").forEach((ghost) => ghost.remove())
        }

        #capture = () => {
          const first = this.#motion.matches || typeof this.animate !== "function" ? [] : visibleLines(this)
          this.#cancel()
          this.#first = first
        }

        set morphKey(_key: string) {
          if (!this.#first.length || this.#pending) return
          // scrollRegion reveals the new focus in a microtask after patching.
          this.#pending = requestAnimationFrame(() => {
            this.#pending = 0
            const first = this.#first
            this.#first = []
            const last = visibleLines(this)
            if (last.length && !this.#motion.matches) this.#play(first, last)
          })
        }

        #track(node: HTMLElement, frames: Keyframe[], duration: number, delay = 0) {
          const animation = node.animate(frames, { duration, delay, easing, fill: "backwards" })
          this.#animations.add(animation)
          animation.onfinish = animation.oncancel = () => {
            this.#animations.delete(animation)
            if (node.hasAttribute("data-code-exit-ghost")) node.remove()
          }
        }

        #play(first: Lines, last: Lines) {
          const { matches, removed, crossfade } = matchLines(
            first.map((row) => row.text),
            last.map((row) => row.text),
          )
          if (crossfade) {
            this.#track(this.querySelector<HTMLElement>(".ms-code-scroll pre")!, lift(0.4), 160)
            return
          }
          const origin = this.getBoundingClientRect()
          const ghost = (text: string, left: number, top: number) => {
            const span = document.createElement("span")
            span.setAttribute("aria-hidden", "true")
            span.setAttribute("data-code-exit-ghost", "")
            span.textContent = text
            span.style.left = left - origin.left + "px"
            span.style.top = top - origin.top + "px"
            this.append(span)
            return span
          }
          const rules = first.flatMap(({ rule }) => (rule ? [rule] : []))
          const destinations = last.flatMap(({ rule }) => (rule ? [rule] : []))
          // A rule that keeps its owner rides its matching row. When ownership
          // changes, the fragments travel independently to the new owner(s).
          const consolidate =
            rules.length > 0 &&
            destinations.length > 0 &&
            (rules.length !== destinations.length ||
              destinations.some((rule, i) => rule.owner !== rules[i]?.owner))
          for (const index of removed) {
            const { text, left, rect, rule } = first[index]!
            // The moving fragment gets its own path; don't leave a duplicate
            // of it in the fading line.
            const exit = consolidate && rule ? text.replace(rule.text, " ".repeat(rule.text.length)) : text
            if (exit.trim())
              this.#track(ghost(exit, left, rect.top), [{ opacity: 0.85 }, { opacity: 0 }], 110)
          }
          last.forEach(({ node, rect, rule }, i) => {
            const index = matches[i]
            const from = index === undefined ? undefined : first[index]
            if (from) {
              if (from.rect.left !== rect.left || from.rect.top !== rect.top)
                this.#track(node, [{ transform: translation(from.rect, rect) }, { transform: "none" }], 300)
            } else {
              this.#track(node, lift(0.2), 190, 20)
            }
            if (!rule || !consolidate) return
            for (const source of rules) {
              const moving = ghost(rule.text, rule.rect.left, rule.rect.top)
              moving.className = "ms-rule-ghost"
              this.#track(
                moving,
                [
                  { transform: translation(source.rect, rule.rect), opacity: 1 },
                  { opacity: 1, offset: 0.6 },
                  { transform: "none", opacity: 0 },
                ],
                340,
              )
            }
            this.#track(rule.node, [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], 340)
          })
        }
      },
    )
  }
  return h.el(tag).key(view).prop("morphKey", key)
}
