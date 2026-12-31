// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { Effect } from "effect"
import { format } from "oxfmt"
import { encodeSource, sourceFiles, sourceIdentities } from "../scripts/source-identities.ts"
import { decodeSource } from "../src/lessons/sourceTokens.js"
import { projectSource } from "../src/lessons/sourceProjection.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { LessonReading, readingIndex } from "../src/components/LessonReading.js"
import { control, weights } from "../src/components/SourceMorph.js"
import { sources } from "../src/lessons/wave2a/sources.js"

it("clamps before and after the story and switches at the reading line in both directions", () => {
  expect(readingIndex([450, 850, 1250], 1000)).toBe(0)
  expect(readingIndex([0, 241, 501], 1000)).toBe(0)
  expect(readingIndex([0, 240, 500], 1000)).toBe(1)
  expect(readingIndex([-920, -520, -120], 1000)).toBe(2)
  expect(readingIndex([0, 217, 425], 800)).toBe(0)
  expect(readingIndex([0, 216, 424], 800)).toBe(1)
})

/**
 * A lesson of three steps, 700 px apart, in a browser that draws a frame only when the test says so. With `instant`,
 * an instant scroll moves the page at once, and the next frame reports it.
 */
function lesson({ scrollend = true, instant = false } = {}) {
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
  let moved = false
  const jump = (to: number) => {
    y = to
    moved = true
  }
  const asked = vi.spyOn(window, "scrollTo").mockImplementation((options?: ScrollToOptions | number) => {
    if (
      instant &&
      typeof options === "object" &&
      options.behavior === "instant" &&
      options.top !== undefined
    )
      jump(options.top)
  })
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
    /**
     * Draw one frame, `ms` after the last one, with the page scrolled to `to`. As in a browser, the scroll and an
     * `end` of a scroll are reported before the frame's callbacks run.
     */
    frame: (to = y, ms = 16, end = false) => {
      vi.advanceTimersByTime(ms)
      if (to !== y || moved) {
        y = to
        moved = false
        fire("scroll")
      }
      if (end) fire("scrollend")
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
    /** Write the selected step's address, as the router does: it aligns the heading to `top` at once. */
    write: (top: number) => Effect.runSync(reader.keep(Effect.sync(() => jump(top)))),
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
      const { select, frame, pick } = lesson({ scrollend })
      pick(2)
      frame()
      // The page stays where the browser said that the glide ended, so the end was this glide's.
      if (scrollend) {
        frame(700, 16, true)
        frame()
      } else {
        frame(700)
        for (let i = 0; i < 13; i++) frame()
      }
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

describe("when Next follows Previous and the step's address is written", () => {
  for (const between of [false, true])
    it(`keeps the next step when Previous's stopped glide ends ${between ? "between frames" : "in a frame"}`, () => {
      const { select, fire, frame, pick } = lesson({ instant: true })
      pick(1)
      frame()
      frame(400)
      frame(700)
      pick(0)
      frame()
      frame(400)
      // Next stops the glide back to the first step.
      pick(1)
      frame()
      if (between) {
        frame(500)
        fire("scrollend")
      } else frame(500, 16, true)
      frame(600)
      frame(700)
      expect(select).not.toHaveBeenCalled()
      frame(1400)
      frame()
      expect(select.mock.calls).toEqual([[2]])
    })

  it("continues a glide that the router's jump to the heading stops", () => {
    const { select, asked, frame, pick, write } = lesson({ instant: true })
    pick(1)
    frame()
    expect(asked).toHaveBeenLastCalledWith({ top: 700, behavior: "smooth" })
    frame(150)
    write(900)
    expect(asked.mock.calls.slice(-2)).toEqual([
      [{ left: 0, top: 150, behavior: "instant" }],
      [{ top: 700, behavior: "smooth" }],
    ])
    // The jumps, then the stopped glide, end before and after the rest of the glide moves.
    frame(150, 16, true)
    frame()
    frame(300, 16, true)
    frame(500)
    frame(700)
    expect(select).not.toHaveBeenCalled()
    frame(1400)
    frame()
    expect(select.mock.calls).toEqual([[2]])
  })

  it("puts the page back for a glide that has not started", () => {
    const { select, asked, frame, pick, write } = lesson({ instant: true })
    pick(1)
    write(900)
    expect(asked).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: "instant" })
    frame(0, 16, true)
    expect(asked).toHaveBeenLastCalledWith({ top: 700, behavior: "smooth" })
    frame(350)
    frame(700)
    expect(select).not.toHaveBeenCalled()
    frame(1400)
    frame()
    expect(select.mock.calls).toEqual([[2]])
  })

  it("leaves a page that the write did not move", () => {
    const { asked, frame, pick, write } = lesson({ instant: true })
    pick(1)
    frame()
    frame(150)
    const before = asked.mock.calls.length
    write(150)
    expect(asked).toHaveBeenCalledTimes(before)
  })
})

const catalog = createSiteCatalog()
it("ships exactly the parser output for every lesson including complete programs behind excerpts", async () => {
  for (const [id, source] of sourceFiles(catalog)) {
    const path = "../src/lessons/identities/" + id + ".ts"
    const result = await format(path, source, { semi: false, printWidth: 108 })
    expect(result.errors).toEqual([])
    await expect(result.code).toMatchFileSnapshot(path)
  }
})

it("covers every non-whitespace character and shares keys between previews and programs", () => {
  for (const lesson of catalog.lessons)
    for (const beat of lesson.beats) {
      const id = beat.playgroundExampleId
      const source = catalog.getPlaygroundExample(id)!.sourceCode
      const { tokens, folds } = decodeSource(source, catalog.sourceIdentities[id]!)
      expect(new Set(tokens.map((t) => t.key)).size).toBe(tokens.length)
      expect(
        tokens
          .map((t) => source.slice(t.start, t.end))
          .join("")
          .replaceAll(/\s/gu, ""),
      ).toBe(source.replaceAll(/\s/gu, ""))
      const keys = folds.map((f) => f.key)
      const lookup = new Map(tokens.map((token) => [token.key, source.slice(token.start, token.end)]))
      for (const preview of [true, false]) {
        for (const row of projectSource(catalog, beat, preview, keys).lines) {
          const painted = row.items.map((t) => t.text).join("")
          expect(painted.replaceAll(/\s/gu, "")).toBe(row.text.replaceAll(/\s/gu, ""))
          for (const item of row.items)
            if (!lookup.get(item.key.split("-")[0]!)?.includes(item.text))
              throw new Error(id + " lost source identity for " + item.text)
        }
      }
    }
})

function keys(source: string, text: string, occurrence = 0) {
  let start = -1
  for (let i = 0; i <= occurrence; i++) start = source.indexOf(text, start + 1)
  expect(start).toBeGreaterThanOrEqual(0)
  return sourceIdentities(source)
    .tokens.filter((t) => t.start >= start && t.end <= start + text.length)
    .map((t) => t.key)
}

it("slides the original generic, call and braces past an intra-line edit", () => {
  const a = `import { State, Statechart } from "@radiantops/motive"

export class Call extends State.Atomic<Call>()("Call") {}

export const CallChart = Statechart.make(Call)`
  const b = `import { State, Statechart, States } from "@radiantops/motive"

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live])
}
export class Idle extends State.Atomic<Idle>()("Idle") {}
export class Live extends State.Atomic<Live>()("Live") {}

export const CallChart = Statechart.make(Call)`
  for (const text of [
    "export class Call extends State.",
    '<Call>()("Call") {',
    "Statechart.make(Call)",
    "Statechart",
  ])
    expect(keys(a, text)).toEqual(keys(b, text))
  expect(keys(a, "Atomic")).not.toEqual(keys(b, "Compound"))
  const before = "class A { run(){ return f(this, x) } }"
  const after = "class A { more = 2; run(){ return f(this,\n  y, x) } }"
  expect(keys(before, "f(this")).toEqual(keys(after, "f(this"))
  expect(keys(before, "x")).toEqual(keys(after, "x"))
})

it("retains both owners through wrapping and moves the first complete HangUp to the parent", () => {
  const { callFlat: a, callNested: b, callOutside: c } = sources
  for (const text of ["export class Live", "export class Muted", "on(Mute, Muted)", "on(Unmute, Live)"]) {
    expect(keys(a, text)).toEqual(keys(b, text))
    expect(keys(b, text)).toEqual(keys(c, text))
  }
  const rule = "on(HangUp, Idle)"
  expect(keys(b, rule)).toHaveLength(6)
  expect(keys(a, rule)).toEqual(keys(b, rule))
  expect(keys(a, rule, 1)).toEqual(keys(b, rule, 1))
  expect(keys(b, rule)).toEqual(keys(c, rule))
  expect(keys(b, rule, 1)).not.toEqual(keys(c, rule))
})

it("keeps comments, ignores brackets inside literals, and pairs six depths including generics", () => {
  const source = '/** docs */\n// note\nf<T>([({ a: [[")"]] })]) /* more\n lines */'
  const { tokens } = sourceIdentities(source)
  expect(tokens.filter((t) => t.kind === "comment").map((t) => source.slice(t.start, t.end))).toEqual([
    "/** docs */",
    "// note",
    "/* more\n lines */",
  ])
  expect(keys(source, "// note")).toEqual(keys("const b = 4\n" + source, "// note"))
  expect(tokens.filter((t) => t.kind.startsWith("bracket")).map((t) => t.kind)).toEqual(
    [1, 1, 1, 2, 3, 4, 5, 6, 6, 5, 4, 3, 2, 1].map((n) => "bracket-" + n),
  )
})

it("reveals the next visible source row when a fold hides the context line", () => {
  const sourceCode = 'import {\n  Foo,\n  Bar,\n} from "example"\nconst x = 1\nconst y = 2'
  const beat = {
    ...catalog.getLesson("events-and-transitions/guards")!.beats[0]!,
    playgroundExampleId: "fold",
    sourceCode,
    changedLines: [],
    highlightLines: [{ startLine: 5, endLine: 5, label: "x" }],
  }
  const local = { ...catalog, sourceIdentities: { fold: encodeSource(sourceCode, new Map()) } }
  const collapsed = projectSource(local, beat, false, [])
  expect(collapsed.reveal).toBe(5)
  const expanded = projectSource(local, beat, false, [collapsed.lines[0]!.fold!.key])
  expect(expanded.reveal).toBe(2)
})

it("retains a folded import and highlights new specifiers behind its placeholder", () => {
  const lesson = catalog.getLesson("state-modeling/compound-states")!
  const ids = new Map<string, number>()
  const make = (id: string, names: string) => ({
    ...lesson.beats[0]!,
    playgroundExampleId: id,
    sourceCode: "import {\n  " + names + '\n} from "example"\nconst x = 1',
  })
  const a = make("a", "Foo,")
  const b = make("b", "Bar, Foo,")
  const local = {
    ...catalog,
    sourceIdentities: { a: encodeSource(a.sourceCode, ids), b: encodeSource(b.sourceCode, ids) },
  }
  const first = projectSource(local, a, false, []).lines[0]!
  const next = projectSource(local, b, false, [], a).lines
  expect(next[0]!.text).toBe('import { … } from "example"')
  expect(next[0]!.fold?.key).toBe(first.fold?.key)
  expect(next[0]!.items.find((t) => t.text === "…")?.entering).toBe(true)
  expect(next[1]!.line).toBe(4)
  expect(
    projectSource(local, b, false, [first.fold!.key], a).lines[1]!.items.find((t) => t.text === "Foo")
      ?.entering,
  ).toBe(false)
})

it("retargets from the current position and velocity and finishes at rest", () => {
  for (const elapsed of [10, 100, 220, 380, 650]) {
    const { a, b, da, db } = weights(elapsed)
    const x = 100 * a + control(100) * b
    const v = 100 * da + control(100) * db
    const offset = x - 280
    const first = weights(0)
    expect(offset * first.a + control(offset, v) * first.b + 280).toBeCloseTo(x, 8)
    expect(offset * first.da + control(offset, v) * first.db).toBeCloseTo(v, 8)
  }
  expect(weights(680).da).toBeCloseTo(0)
  expect(weights(680).db).toBeCloseTo(0)
})
