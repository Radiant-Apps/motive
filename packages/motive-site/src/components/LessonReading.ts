import { Effect } from "effect"

export const stacked = "(width < 1024px)"
const focusLine = (height: number, readingTop: number) =>
  readingTop > 0 ? readingTop + (height - readingTop) * 0.45 : Math.min(240, height * 0.27)

// A section owns the space down to the next heading, including the tail of
// the last step. This also keeps the first step selected above the story.
export function readingIndex(tops: readonly number[], height: number, readingTop = 0) {
  const line = focusLine(height, readingTop)
  return Math.max(
    0,
    tops.findLastIndex((top) => top <= line),
  )
}

const scrollKeys = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "])

interface Glide {
  /** Where the page was when the browser was asked for the glide, or for the rest of it. */
  from: number
  readonly to: number
  readonly behavior: ScrollBehavior
  /** Where the page was at the last frame, and for how many frames in a row. */
  last: number
  still: number
  /** Where the page was when the browser said that a scroll ended, until a frame shows whose end it was. */
  end: { readonly top: number; seen: boolean } | undefined
}

/** One reader per mounted lesson. Only a direct selection moves the page. */
export class LessonReading {
  #frame = 0
  /** Between a direct selection and the end of its glide. Until then, no scroll selects a step. */
  #revealing: string | undefined
  /** The glide, once the browser was asked for it. */
  #glide: Glide | undefined

  #release() {
    window.cancelAnimationFrame(this.#frame)
    this.#frame = 0
    this.#revealing = undefined
    this.#glide = undefined
  }

  #cancel = () => {
    const revealing = this.#revealing
    this.#release()
    if (revealing) window.scrollTo({ top: window.scrollY, behavior: "instant" })
  }

  /**
   * Hold the page until the glide has ended. Look once for each frame that the browser draws: a slow computer
   * may start late or skip time between two frames, and neither means that the glide is over.
   */
  #follow(from: number, to: number, behavior: ScrollBehavior) {
    const glide: Glide = { from, to, behavior, last: from, still: 0, end: undefined }
    this.#glide = glide
    const look = () => {
      this.#frame = 0
      const now = window.scrollY
      // Release on arrival so even the very next scroll belongs to the reader.
      if (Math.abs(now - to) <= 1.5) return this.#release()
      // The end was this glide's if the page stays there for a whole frame. Otherwise it was an earlier scroll's.
      // The browser reports an end just before it draws, so this frame may be the one that reported it.
      const end = glide.end
      if (end) {
        if (Math.abs(now - end.top) > 0.5) glide.end = undefined
        else if (end.seen) return this.#release()
        else end.seen = true
      }
      glide.still = now === glide.last ? glide.still + 1 : 0
      glide.last = now
      // The browser says when a glide ends, except Safari before 26.2. There it has ended once it holds still.
      // A glide that never starts must not hold the page forever.
      const enough = now === glide.from || "onscrollend" in window ? 120 : 12
      if (glide.still >= enough) return this.#release()
      this.#frame = window.requestAnimationFrame(look)
    }
    look()
  }

  /**
   * Write the selected step's address without moving the page. The router aligns a hash to the top at once, even
   * on replace. That jump and the one back stop a glide under way, so ask for the rest of it from where it stopped.
   */
  keep<A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
    return Effect.suspend(() => {
      if (typeof window === "undefined") return write
      const { scrollX, scrollY } = window
      return Effect.ensuring(
        write,
        Effect.sync(() => {
          if (window.scrollX === scrollX && window.scrollY === scrollY) return
          window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" })
          const glide = this.#glide
          if (!glide) return
          // Any end the browser reports before the rest of the glide moves belongs to these scrolls.
          glide.from = glide.last = scrollY
          glide.still = 0
          glide.end = undefined
          window.scrollTo({ top: glide.to, behavior: glide.behavior })
        }),
      )
    })
  }

  reveal(id: string, focus: boolean, smooth: boolean) {
    if (typeof window === "undefined") return
    this.#cancel()
    this.#revealing = id
    this.#frame = window.requestAnimationFrame(() => {
      this.#frame = 0
      const target = document.getElementById(id)
      if (!target) return this.#release()
      if (focus) target.querySelector("button")?.focus({ preventScroll: true })
      if (target.closest('[data-page-layout]:not([data-page-layout="story"])')) {
        target.scrollIntoView({ block: "nearest" })
        return this.#release()
      }
      const behavior =
        smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant"
      const from = window.scrollY
      // A jump from outside the story needs the pinned offset, even before the stage sticks.
      const offset = window.matchMedia(stacked).matches
        ? Number.parseFloat(getComputedStyle(target).scrollMarginBlockStart)
        : Math.min(220, window.innerHeight * 0.25)
      const top = from + target.getBoundingClientRect().top - offset
      const lowest = document.documentElement.scrollHeight - window.innerHeight
      const to = Math.max(0, Math.min(top, lowest))
      window.scrollTo({ top: to, behavior })
      this.#follow(from, to, behavior)
    })
  }

  // A reader who inspected the previous diagram's details should see the new diagram.
  resetPanel(id: string) {
    if (typeof window === "undefined" || !window.matchMedia(stacked).matches) return
    const lesson = document.getElementById(id)?.closest(".ms-lesson")
    const panel = lesson?.querySelector(".ms-lesson-panel")
    if (panel) panel.scrollTop = 0
  }

  observe(firstId: string, select: (index: number) => void) {
    const column = document.getElementById(firstId)?.closest(".ms-lesson-beats")
    const sections = Array.from(column?.querySelectorAll<HTMLElement>("section") ?? [])
    if (!column) return () => this.#cancel()
    const narrow = window.matchMedia(stacked)
    const stage = column.closest(".ms-lesson")?.querySelector(".ms-lesson-stage")
    const progress = column.querySelector(".ms-lesson-progress")
    const measure = () => {
      this.#frame = 0
      if (!column.isConnected) return
      const height = window.innerHeight
      // Progress sticks below the stage, or directly below the header on short screens.
      const bar = narrow.matches ? progress?.getBoundingClientRect() : undefined
      // Returning to an unpinned inspector must not select the preceding steps on the way up.
      if (bar && getComputedStyle(column).getPropertyValue("--step-selection").trim() === "manual") return
      const readingTop = bar?.bottom ?? 0
      const bounds = column.getBoundingClientRect()
      // Tabbing back to an unpinned stage scrolls the whole column below its controls.
      if (
        bar &&
        bounds.top >= bar.top &&
        stage?.contains(document.activeElement) &&
        getComputedStyle(stage).position === "static"
      )
        return
      // Leave explicit prose anchors alone below the interactive story.
      if (
        bounds.bottom < focusLine(height, readingTop) &&
        window.location.hash &&
        !sections.some(({ id }) => "#" + id === window.location.hash)
      )
        return
      const index = readingIndex(
        sections.map((section) => section.getBoundingClientRect().top),
        height,
        readingTop,
      )
      if (sections[index]?.dataset.selected !== "true") select(index)
    }
    const schedule = () => {
      if (!this.#revealing && !this.#frame) this.#frame = window.requestAnimationFrame(measure)
    }
    const resize = () => {
      // A resize can move the heading while the browser still aims at its old position.
      if (this.#revealing && this.#glide) this.reveal(this.#revealing, false, false)
      else schedule()
    }
    // An end before the glide has moved belongs to an earlier scroll. The next frames tell whether a later one did.
    const end = () => {
      const glide = this.#glide
      if (glide && window.scrollY !== glide.from) glide.end = { top: window.scrollY, seen: false }
    }
    const interrupt = () => {
      if (this.#revealing) this.#cancel()
    }
    // The diagram normally consumes the wheel to zoom. In the stacked layout
    // let a vertical wheel scroll the page and keep pinch and zoom controls.
    const wheel = (event: WheelEvent) => {
      interrupt()
      if (
        narrow.matches &&
        !event.ctrlKey &&
        Math.abs(event.deltaY) > Math.abs(event.deltaX) &&
        event.target instanceof Element &&
        stage?.contains(event.target) &&
        event.target.closest(".ms-lesson-drawing [data-stage]")
      )
        event.stopPropagation()
    }
    const key = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && scrollKeys.has(event.key)) interrupt()
    }
    const controller = new AbortController()
    const options = { passive: true, signal: controller.signal }
    // Drop an unmeasured scroll too. History restoration can scroll while
    // the router is still applying the new anchor, before the next paint.
    const pop = () => {
      this.#release()
      this.#frame = window.requestAnimationFrame(() => this.#release())
    }
    window.addEventListener("wheel", wheel, { ...options, capture: true })
    if (sections.length > 1 && !column.closest('[data-page-layout]:not([data-page-layout="story"])')) {
      window.addEventListener("popstate", pop, { ...options, capture: true })
      window.addEventListener("scroll", schedule, options)
      window.addEventListener("scrollend", end, options)
      window.addEventListener("resize", resize, options)
      window.addEventListener("touchstart", interrupt, options)
      window.addEventListener("keydown", key, options)
    }
    return () => {
      controller.abort()
      this.#cancel()
    }
  }
}
