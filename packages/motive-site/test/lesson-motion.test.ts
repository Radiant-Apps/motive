// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { LessonReading, readingIndex } from "../src/components/LessonReading.js"
import { matchLines } from "../src/components/SourceMorph.js"
import { sources } from "../src/lessons/sources/call.js"

it("clamps before and after the story and switches at the reading line in both directions", () => {
  expect(readingIndex([450, 850, 1250], 1000)).toBe(0)
  expect(readingIndex([0, 241, 501], 1000)).toBe(0)
  expect(readingIndex([0, 240, 500], 1000)).toBe(1)
  expect(readingIndex([-920, -520, -120], 1000)).toBe(2)
  expect(readingIndex([0, 217, 425], 800)).toBe(0)
  expect(readingIndex([0, 216, 424], 800)).toBe(1)
})

/** A lesson of three steps, 700 px apart, in a browser that draws a frame only when the test says so. */
function lesson({ scrollend = true } = {}) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const column = document.createElement("div")
  column.className = "ms-lesson-beats"
  column.innerHTML =
    '<section id="one"></section><section id="two"></section><section id="three"></section>'
  document.body.append(column)
  let y = 0
  let selected = 0
  const sections = [...column.querySelectorAll("section")]
  const mark = () => sections.forEach((section, i) => (section.dataset.selected = String(i === selected)))
  mark()
  for (const [i, section] of sections.entries())
    vi.spyOn(section, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 200 + i * 700 - y, 200, 700),
    )
  vi.spyOn(column, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 200 - y, 200, 2100))
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: query.includes("min-width") }) as MediaQueryList,
  )
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(800)
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(4000)
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => y)
  const asked = vi.spyOn(window, "scrollTo").mockImplementation(() => {})
  let next = 0
  const waiting = new Map<number, FrameRequestCallback>()
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((draw) => {
    waiting.set(++next, draw)
    return next
  })
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => void waiting.delete(id))
  if (scrollend) Object.assign(window, { onscrollend: null })
  const reader = new LessonReading()
  const select = vi.fn<(index: number) => void>((index) => {
    selected = index
    mark()
  })
  const stop = reader.observe("one", select)
  onTestFinished(() => {
    stop()
    column.remove()
    Reflect.deleteProperty(window, "onscrollend")
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  const fire = (name: string) => window.dispatchEvent(new Event(name))
  return {
    select,
    asked,
    fire,
    /** Draw one frame, `ms` after the last one, with the page scrolled to `to`. */
    frame: (to = y, ms = 16) => {
      vi.advanceTimersByTime(ms)
      if (to !== y) {
        y = to
        fire("scroll")
      }
      const draws = [...waiting.values()]
      waiting.clear()
      for (const draw of draws) draw(performance.now())
    },
    /** Select a step, as a click on it does. */
    pick: (index: number) => {
      selected = index
      mark()
      reader.reveal(sections[index]!.id, false, true)
    },
  }
}

it("drops pending and restoration scrolls when Back starts a new visit", () => {
  const { select, fire, frame } = lesson()
  fire("scroll")
  fire("popstate")
  frame(700)
  expect(select).not.toHaveBeenCalled()
  frame(1400)
  expect(select.mock.calls).toEqual([[2]])
})

it("reads scrolls once for each frame, and lets the reader take over from a glide", () => {
  const { select, asked, fire, frame, pick } = lesson()
  frame(1400)
  fire("scroll")
  frame()
  expect(select.mock.calls).toEqual([[2]])
  pick(0)
  frame()
  expect(asked).toHaveBeenLastCalledWith({ top: 0, behavior: "smooth" })
  frame(1000)
  expect(select).toHaveBeenCalledTimes(1)
  window.dispatchEvent(new WheelEvent("wheel"))
  expect(asked).toHaveBeenLastCalledWith({ top: 1000, behavior: "instant" })
  frame(990)
  frame()
  expect(select.mock.calls).toEqual([[2], [1]])
})

it("keeps the picked heading at the reading line when a resize moves it during a glide", () => {
  const { asked, fire, frame, pick, select } = lesson()
  pick(2)
  frame()
  frame(700)
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(600)
  fire("resize")
  frame()
  expect(asked).toHaveBeenLastCalledWith({ top: 1450, behavior: "instant" })
  frame(1450)
  frame(750)
  frame()
  expect(select.mock.calls).toEqual([[1]])
})

for (const scrollend of [true, false])
  describe(`in a browser ${scrollend ? "with" : "without"} scrollend`, () => {
    /** Glide from the first step to the last one, past the second. */
    const glide = (frame: (to?: number, ms?: number) => void, late = 16) => {
      frame(300)
      frame(700)
      frame(900, late)
      frame(1200)
      frame(1400)
    }

    it("keeps the selected step when the glide starts late", () => {
      const { select, frame, pick } = lesson({ scrollend })
      pick(2)
      // Forty frames, or two thirds of a second, in which nothing moves.
      for (let i = 0; i < 40; i++) frame()
      glide(frame)
      expect(select).not.toHaveBeenCalled()
      // It has arrived, so the next scroll is the reader's.
      frame(800)
      frame()
      expect(select.mock.calls).toEqual([[1]])
    })

    it("keeps the selected step when one frame of the glide is late", () => {
      const { select, frame, pick } = lesson({ scrollend })
      pick(2)
      frame()
      glide(frame, 400)
      expect(select).not.toHaveBeenCalled()
    })

    it("lets go of a glide that ends early or never starts", () => {
      const { select, fire, frame, pick } = lesson({ scrollend })
      pick(2)
      frame()
      frame(700)
      if (scrollend) fire("scrollend")
      else for (let i = 0; i < 13; i++) frame()
      frame(710)
      frame()
      expect(select.mock.calls).toEqual([[1]])
      pick(2)
      for (let i = 0; i < 130; i++) frame()
      frame(720)
      frame()
      expect(select.mock.calls).toEqual([[1], [1]])
    })

    it("does not hold a page that is already there or cannot scroll further", () => {
      const { select, frame, pick } = lesson({ scrollend })
      pick(0)
      frame()
      frame(700)
      frame()
      expect(select.mock.calls).toEqual([[1]])
      vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(1500)
      pick(2)
      frame()
      frame(20)
      frame()
      expect(select.mock.calls).toEqual([[1], [0]])
    })
  })

it("tracks duplicate code in order without anchoring blank or punctuation-only rows", () => {
  const from = ["const a = 1", "  return a", "}", "class Stop {}", "return a", "const old = 0", "", "])"]
  const to = ["class Stop {}", "const a = 2", "return a  ", "}", "return a", " ", "])"]
  expect(matchLines(from, to)).toEqual({
    matches: [3, undefined, 1, undefined, 4, undefined, undefined],
    removed: [5, 0],
    crossfade: false,
  })
  expect(matchLines(to, from).matches).toEqual([
    undefined,
    2,
    undefined,
    0,
    4,
    undefined,
    undefined,
    undefined,
  ])
  expect(matchLines([], to).removed).toEqual([])
})

it("crossfades unless at least two lines and 30% of the incoming code survive", () => {
  const lines = Array.from({ length: 10 }, (_, i) => "const value = " + i)
  const braces = ["", "}", "{", "])"]
  expect(matchLines(braces, braces).crossfade).toBe(true)
  expect(matchLines(lines, lines.slice(0, 1)).crossfade).toBe(true)
  expect(matchLines(lines.slice(0, 2), lines).crossfade).toBe(true)
  expect(matchLines(lines, lines.slice(0, 2)).crossfade).toBe(false)
  expect(matchLines(lines.slice(0, 3), [...lines, ...braces]).crossfade).toBe(false)
})

it("keeps the call rule owners in motion when wrapping and consolidating in either direction", () => {
  const flat = sources.call06.split("\n")
  const wrapped = sources.call07.split("\n")
  const consolidated = sources.call08.split("\n")
  for (const [before, after] of [
    [flat, wrapped],
    [wrapped, consolidated],
    [consolidated, wrapped],
    [wrapped, flat],
  ] as const) {
    const { matches, crossfade } = matchLines(before, after)
    expect(crossfade).toBe(false)
    for (const name of ["Live", "Muted"]) {
      const owner = after.findIndex((line) => line.startsWith("export class " + name + " "))
      expect(before[matches[owner]!]).toBe(after[owner])
    }
  }
})
