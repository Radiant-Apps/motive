import { anatomyFor, buildLayoutRequest, performLayout } from "@radiantops/motive-workbench/Diagram"
import { CodeFrame } from "./CodeFrame.js"
import { TactileCall, callAction } from "./TactileCall.js"
import { Layout, ReadModel } from "@radiantops/motive-ui"
import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import { Effect, Layer, Option, Predicate, Queue, Schema, Stream } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  SiteRoute,
  type ApplicationCard,
  type BoundaryDiagram,
  type LessonBeat,
  type LessonBeatReadout,
  type LessonBeatRuntime,
  type LessonControls,
  type LessonBeatSnapshot,
  type LessonDefinition,
  type TerminologyEntry,
  type SiteCatalog,
} from "../contracts.js"
import { projectSource, type SourceFrame } from "../lessons/sourceProjection.js"
import { renderInline, scrollRegion, type SiteView } from "./Html.js"
import {
  LessonDiagram,
  chartLayoutKind,
  chartReadModel,
  rootLabel,
  sourceTargets,
  type ChartLayoutKind,
} from "./LessonDiagram.js"
import { fullSource } from "../lessons/authoring.js"
import { destinationOf } from "../lessons/runtime.js"
import { LessonReading, stacked } from "./LessonReading.js"
import { captureSource, morphCanvas } from "./SourceMorph.js"
import { routerService } from "../router.js"

export function TerminologyCard<Msg>(h: SiteView<Msg>, entries: ReadonlyArray<TerminologyEntry>) {
  const terms = () =>
    h.dl(
      entries.map(({ term, definition }) =>
        h.div.key(term).children(h.dt(term), h.dd(renderInline(h, definition))),
      ),
    )
  return h.aside
    .class("ms-terminology")
    .attr("aria-label", "Terminology")
    .children(h.details.children(h.summary("Terminology"), terms()))
}

const categories = [
  "UI",
  "Workflows",
  "Agents",
  "Distributed",
  "Control",
  "Recursive",
  "Migrations",
  "Operations",
]

export function ApplicationsGrid<Msg>(
  h: SiteView<Msg>,
  cards: ReadonlyArray<ApplicationCard>,
  heading = "Common use cases",
) {
  return h.section
    .class("ms-applications")
    .children(
      h.h2(heading),
      h.div.children(
        cards.map(({ title, body, href, eyebrow }, index) =>
          h.section
            .key(title)
            .children(
              h.span.class("ms-eyebrow").children(eyebrow ?? categories[index] ?? "Application"),
              h.h3(href ? h.a.attr("href", href).children(title, " →") : title),
              h.p(renderInline(h, body)),
            ),
        ),
      ),
    )
}

export function BoundaryDiagramCards<Msg>(h: SiteView<Msg>, diagrams: ReadonlyArray<BoundaryDiagram>) {
  return diagrams.map(({ title, columns, caption }) =>
    h.figure
      .key(title)
      .class("ms-boundary-card")
      .children(
        h.h2(renderInline(h, title)),
        h.div
          .class("ms-boundary-columns")
          .style({ "--columns": String(columns.length) })
          .children(
            columns.map((column) =>
              h.section.key(column.title).children(
                h.h3.class("ms-eyebrow").children(renderInline(h, column.title)),
                column.items.map((item, i) => (i === 0 ? h.strong : h.p).children(renderInline(h, item))),
              ),
            ),
          ),
        caption && h.figcaption(renderInline(h, caption)),
      ),
  )
}

interface ExerciseProps<Msg> {
  readonly lesson: LessonDefinition
  readonly beat: LessonBeat
  readonly session: Session
  readonly onJump: (index: number) => Msg
}

export function LessonExercises<Msg>(h: SiteView<Msg>, props: ExerciseProps<Msg>) {
  const { lesson, beat, session, onJump } = props
  return h.section.class("ms-exercises").children(
    h.h2("Exercises"),
    h.ol(
      lesson.exercises.map((exercise, exerciseIndex) => {
        const index = lesson.beats.findIndex((item) => item.id === exercise.beatId)
        const target = exercise.beatId ? lesson.beats[index] : beat
        const passed = target && session.passed(target, exerciseIndex)
        return h.li
          .attrs({ "data-passed": String(passed), "data-exercise-beat": exercise.beatId })
          .children(
            h.div.children(
              h.strong(renderInline(h, exercise.prompt)),
              exercise.hideExpectedUntilSolved && !passed
                ? h.details.children(
                    h.summary("Show expected result"),
                    h.p(renderInline(h, exercise.expected)),
                  )
                : h.p(renderInline(h, exercise.expected)),
              index >= 0 &&
                h.button
                  .attrs({ type: "button", "data-jump": exercise.beatId })
                  .on("click", () => onJump(index))
                  .children("Jump to step ", String(index + 1), " ↑"),
            ),
            exercise.check &&
              h.span
                .class("ms-lesson-badge")
                .attrs({
                  role: "status",
                  "data-tone": passed ? "ok" : "neutral",
                })
                .children(passed ? "Passed" : "Pending"),
          )
      }),
    ),
  )
}

export function proseLeads(lesson: LessonDefinition) {
  return lesson.pageLayout === "hub" || lesson.pageLayout === "reference"
}

export interface InteractiveLessonProps {
  readonly lesson: LessonDefinition
  readonly catalog: SiteCatalog
  readonly polarity?: ResolvedPolarity
  readonly renderProse?: <Msg>(h: SiteView<Msg>, controls?: LessonControls<Msg>) => View.Content<Msg>
}

// A fresh session on hydration keeps executable objects out of the wire
// state. A shared key lets several beats use the same live cursor.
class Session extends Schema.Class<Session, { readonly brand: unique symbol }>("LessonSession")({}) {
  readonly reading = new LessonReading()
  visit = 0
  readonly #runs = new Map<LessonBeat | string, LessonBeatRuntime>()
  readonly #passed = new Map<LessonBeat | string, Set<number>>()
  #prewarmCharts: ReadonlyArray<ReadModel.StatechartReadModel> = []

  setCharts(beats: readonly LessonBeat[]) {
    const seen = new Set<string>()
    const list: ReadModel.StatechartReadModel[] = []
    for (let i = 1; i < beats.length; i++) {
      const beat = beats[i]!
      if (!beat.chart || beat.relatedCharts?.length) continue
      const model = chartReadModel(beat.chart)
      const sig = anatomyFor(model).signature
      if (seen.has(sig)) continue
      seen.add(sig)
      list.push(model)
    }
    this.#prewarmCharts = list
  }

  get charts() {
    return this.#prewarmCharts
  }

  dispose() {
    for (const run of this.#runs.values()) run.dispose?.()
  }

  passed(beat: LessonBeat, index: number) {
    return this.#passed.get(beat.runtimeKey ?? beat)?.has(index) ?? false
  }

  // Keep visited hints in the reading flow without starting demos ahead of the reader.
  note(beat: LessonBeat) {
    if (typeof beat.note !== "function") return beat.note
    const snapshot = this.#runs.get(beat.runtimeKey ?? beat)?.snapshot()
    return snapshot && beat.note(snapshot)
  }

  reset(beat: LessonBeat) {
    this.#passed.delete(beat.runtimeKey ?? beat)
    this.get(beat)?.reset()
  }

  dispatch(lesson: LessonDefinition, beat: LessonBeat, id: string) {
    const snapshot = this.get(beat)?.dispatch(id)
    if (!snapshot) return
    const key = beat.runtimeKey ?? beat
    const passed = this.#passed.get(key) ?? new Set<number>()
    lesson.exercises.forEach(({ beatId, check }, index) => {
      const target = beatId ? lesson.beats.find((item) => item.id === beatId) : beat
      if ((target?.runtimeKey ?? target) === key && check?.(snapshot)) passed.add(index)
    })
    this.#passed.set(key, passed)
  }

  get(beat: LessonBeat) {
    const key = beat.runtimeKey ?? beat
    let run = this.#runs.get(key)
    if (!run && beat.createRuntime) {
      run = beat.createRuntime()
      this.#runs.set(key, run)
    }
    return run
  }
}

const tabs = ["Topology", "Source", "Evidence"] as const
const Tab = Schema.Literals(tabs)
const CopyStatus = Schema.Literals(["Copy", "Copied", "Copy unavailable"])
const Copied = Schema.TaggedStruct("Copied", { id: Schema.String, status: CopyStatus })
const Anchor = Schema.TaggedStruct("Anchor", { id: Schema.String })
const Complete = Schema.TaggedStruct("Complete", {})
const Reading = Schema.TaggedStruct("Reading", { index: Schema.Int, visit: Schema.Int })
const Select = Schema.TaggedStruct("Select", { index: Schema.Int, focus: Schema.Boolean })
const Live = Schema.TaggedStruct("Live", { enabled: Schema.Boolean })
class ConnectDiagram extends Command.Service<ConnectDiagram>()("@radiantops/motive-site/LessonDiagram", {
  args: {},
  success: Live,
}) {}
const connect = ConnectDiagram.toLayer(() =>
  Effect.map(Effect.serviceOption(Layout.Layout), (service) =>
    Live.make({ enabled: Option.isSome(service) }),
  ),
)
const Message = Schema.Union([
  Live,
  Schema.TaggedStruct("Brush", { id: Schema.NullOr(Schema.String) }),
  Select,
  Anchor,
  Complete,
  Reading,
  Copied,
  Schema.TaggedStruct("Fold", { key: Schema.String }),
  Schema.TaggedStruct("Tab", { tab: Tab }),
  Schema.TaggedStruct("Dispatch", { id: Schema.String, beat: Schema.optionalKey(Schema.String) }),
  Schema.TaggedStruct("Reset", { beat: Schema.optionalKey(Schema.String) }),
  Schema.TaggedStruct("Copy", {}),
])
type Message = typeof Message.Type

class Clipboard extends Command.Service<Clipboard>()("@radiantops/motive-site/LessonCopy", {
  args: { id: Schema.String, code: Schema.String },
  mode: "switch",
  stream: true,
  success: Copied,
}) {}
const clipboard = Clipboard.toLayer(({ code, id }) =>
  Stream.concat(
    Stream.fromEffect(
      Effect.tryPromise(() => navigator.clipboard.writeText(code)).pipe(
        Effect.match({
          onSuccess: () => Copied.make({ id, status: "Copied" }),
          onFailure: () => Copied.make({ id, status: "Copy unavailable" }),
        }),
      ),
    ),
    Stream.fromEffect(Effect.as(Effect.sleep(2200), Copied.make({ id, status: "Copy" }))),
  ),
)

class Fragments extends Command.Service<Fragments>()("@radiantops/motive-site/LessonFragments", {
  args: { session: Session, firstId: Schema.String },
  stream: true,
  success: Schema.Union([Anchor, Reading]),
}) {}
const nativeFragments = Stream.callback<typeof Anchor.Type>((queue) => {
  if (typeof window === "undefined") return Effect.void
  const read = () => {
    const id = window.location.hash.slice(1)
    Queue.offerUnsafe(queue, Anchor.make({ id }))
  }
  return Effect.acquireRelease(
    Effect.sync(() => {
      window.addEventListener("hashchange", read)
      read()
    }),
    () => Effect.sync(() => window.removeEventListener("hashchange", read)),
  )
})
const fragments = Fragments.toLayer(
  Effect.gen(function* () {
    const host = yield* Effect.serviceOption(routerService)
    // BrowserRouter emits the current location first, then pushes and pops,
    // including a return to the fragment-free entry.
    return ({ session, firstId }) => {
      // Router.location().seq stays the same on a hash-only Back. Give
      // pushes and pops their own visits, preserving ours across replaces.
      const anchors = Option.isSome(host)
        ? host.value.changes.pipe(
            Stream.map(({ hash, action }) => {
              if (action !== "replace") session.visit++
              return Anchor.make({ id: hash.slice(1) })
            }),
          )
        : nativeFragments
      const readings = Stream.callback<typeof Reading.Type>((queue) => {
        if (typeof window === "undefined") return Effect.void
        return Effect.acquireRelease(
          Effect.sync(() =>
            session.reading.observe(firstId, (index) => {
              Queue.offerUnsafe(queue, Reading.make({ index, visit: session.visit }))
            }),
          ),
          (stop) => Effect.sync(stop),
        )
      })
      return anchors.pipe(Stream.merge(readings), Stream.ensuring(Effect.sync(() => session.dispose())))
    }
  }),
)

// Keep beat fragment updates inside BrowserRouter (the site's single history
// writer) while preserving the reader's scroll position. Debounce scroll-driven
// updates so BrowserRouter's synchronous hash scroll never fights trackpad inertia.
class ReplaceBeat extends Command.Service<ReplaceBeat>()("@radiantops/motive-site/ReplaceBeat", {
  args: {
    id: Schema.String,
    scroll: Schema.optionalKey(Schema.Struct({ session: Session, visit: Schema.Int })),
  },
  mode: "switch",
  success: Complete,
}) {}
const replaceBeat = ReplaceBeat.toLayer(({ id, scroll }) =>
  Effect.gen(function* () {
    if (scroll) {
      yield* Effect.sleep(160)
      if (scroll.session.visit !== scroll.visit) return
    }
    const host = yield* Effect.serviceOption(routerService)
    if (Option.isNone(host) || typeof window === "undefined") return
    const { url, hash } = host.value.location()
    const fragment = "#" + encodeURIComponent(id)
    if (!url.startsWith("/docs/") || hash === fragment) return
    // BrowserRouter aligns a hash to the top synchronously, even on replace.
    // Keep the reader's position until reveal can use the patched beat's bounds.
    const { scrollX, scrollY } = window
    yield* host.value.navigate(url + fragment, { replace: true })
    if (window.scrollX !== scrollX || window.scrollY !== scrollY)
      window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" })
  }).pipe(Effect.as(Complete.make({}))),
)

// Warm the ELK layout cache for upcoming single-diagram beats after Beat 0 paints
// so scrolling across topology changes begins morphing on frame 0 with zero worker stall.
class PrewarmLayouts extends Command.Service<PrewarmLayouts>()("@radiantops/motive-site/PrewarmLayouts", {
  args: { session: Session, firstId: Schema.String },
  mode: "switch",
  success: Complete,
}) {}
const prewarmLayouts = PrewarmLayouts.toLayer(
  Effect.gen(function* () {
    const service = yield* Effect.serviceOption(Layout.Layout)
    return ({ session, firstId }) =>
      Effect.gen(function* () {
        if (Option.isNone(service) || typeof document === "undefined") return
        const models = session.charts
        if (!models.length) return
        let width = 0
        let height = 0
        for (let attempt = 0; attempt < 4; attempt++) {
          yield* Effect.sleep(80)
          const stage = document
            .getElementById(firstId)
            ?.closest(".ms-lesson")
            ?.querySelector<HTMLElement>(".ms-lesson-drawing [data-stage]")
          width = stage?.clientWidth ?? 0
          height = stage?.clientHeight ?? 0
          if (width > 0 && height > 0) break
        }
        if (!(width > 0 && height > 0)) return
        for (const model of models) {
          yield* performLayout(buildLayoutRequest(model, { width, height, padding: 12 }, 1)).pipe(
            Effect.provideService(Layout.Layout, service.value),
            Effect.ignore,
          )
        }
      }).pipe(Effect.as(Complete.make({})))
  }),
)

const select = (index: number, focus = false) => Select.make({ index, focus })

interface Key {
  readonly key: string
  readonly meta: boolean
  readonly ctrl: boolean
  readonly alt: boolean
  readonly composing: boolean
}

function move(index: number, count: number, heading: boolean) {
  return ({ key, ctrl, meta, alt, composing }: Key) => {
    if (meta || ctrl || alt || composing) return undefined
    if (heading && key === "Home") return select(0, true)
    if (heading && key === "End") return select(count - 1, true)
    if ((key === "ArrowLeft" || (heading && key === "ArrowUp")) && index > 0)
      return select(index - 1, heading || index === 1)
    if ((key === "ArrowRight" || (heading && key === "ArrowDown")) && index + 1 < count)
      return select(index + 1, heading || index + 2 === count)
    return undefined
  }
}

function switcher(h: SiteView<Message>, current: typeof Tab.Type) {
  return h.div
    .class("ms-lesson-tabs")
    .attrs({ role: "tablist", "aria-label": "Lesson view" })
    .children(
      tabs.map((tab, i) =>
        h.button
          .key(tab)
          .attrs({
            type: "button",
            role: "tab",
            id: h.id("tab", tab),
            "aria-controls": h.id("panel"),
            "aria-selected": current === tab ? "true" : "false",
            tabindex: current === tab ? "0" : "-1",
          })
          .on("click", { _tag: "Tab", tab })
          .on(
            "keydown",
            ({ key, meta, alt, ctrl, composing }) => {
              if (meta || ctrl || alt || composing) return undefined
              const next =
                key === "Home"
                  ? tabs[0]
                  : key === "End"
                    ? tabs.at(-1)
                    : key === "ArrowLeft"
                      ? tabs.at(i - 1)
                      : key === "ArrowRight"
                        ? tabs[(i + 1) % tabs.length]
                        : undefined
              if (!next) return undefined
              if (typeof document !== "undefined")
                document.getElementById(h.id("tab", next))?.focus({ preventScroll: true })
              return { _tag: "Tab", tab: next }
            },
            { preventDefault: true },
          )
          .children(tab),
      ),
    )
}

function progress(h: SiteView<Message>, index: number, count: number) {
  return h.nav
    .class("ms-lesson-progress")
    .attr("aria-label", "Lesson steps")
    .on("keydown", move(index, count, false), { preventDefault: true })
    .children(
      h.button
        .attrs({ type: "button", "aria-label": "Previous step", "data-prev": "" })
        .disabled(index === 0)
        .on("click", select(index - 1, index === 1))
        .children("←", h.span("Previous")),
      h.span.attr("aria-live", "polite").children(`${index + 1} of ${count}`),
      h.button
        .attrs({ type: "button", "aria-label": "Next step", "data-next": "" })
        .disabled(index + 1 === count)
        .on("click", select(index + 1, index + 2 === count))
        .children(h.span("Next"), "→"),
    )
}

function editorial(h: SiteView<Message>, lesson: LessonDefinition, current: number, session: Session) {
  return h.div.class("ms-lesson-beats").children(
    lesson.beats.length > 1 && progress(h, current, lesson.beats.length),
    lesson.beats.map((beat, index) => {
      const selected = current === index
      const note = session.note(beat)
      return h.section
        .key(beat.id)
        .attrs({ id: beat.id, "data-selected": String(selected) })
        .children(
          h.h2(
            h.button
              .attrs({
                type: "button",
                "data-select-beat": beat.id,
                tabindex: selected ? "0" : "-1",
                "aria-current":
                  selected && (lesson.beats.length > 1 || lesson.exercises.length > 0) ? "step" : undefined,
                "aria-controls": h.id("stage"),
              })
              .on("click", select(index))
              .on("keydown", move(index, lesson.beats.length, true), { preventDefault: true })
              .children(h.span.class("ms-eyebrow").children(beat.eyebrow), h.span(beat.title)),
          ),
          h.p(renderInline(h, beat.body)),
          note &&
            h.p
              .class("ms-lesson-note")
              .attr("data-adaptive", typeof beat.note === "function" ? "" : undefined)
              .attr("aria-live", selected ? "polite" : undefined)
              .children(renderInline(h, note)),
        )
    }),
  )
}

function paths(h: SiteView<Message>, names: readonly string[], root: string) {
  return h.div
    .class("ms-lesson-paths")
    .children(
      names.map((name) =>
        h.code
          .attr("data-path", name)
          .children((name || root).split(/(?<=\.)/u).map((part) => h.span(part))),
      ),
    )
}

// Only the topology preview abbreviates wire data. Evidence stays copyable.
export function topologyValue(value: string): string {
  if (!value.startsWith("[") && !value.startsWith("{")) return value
  try {
    const data: unknown = JSON.parse(value)
    if (
      Array.isArray(data) &&
      data[0] === "Ref/v1" &&
      typeof data[3] === "string" &&
      typeof data[5] === "number"
    ) {
      const name = data[3].split("/").at(-1)
      if (typeof name === "string")
        return name + (typeof data[4] === "string" ? " · " + data[4] : "") + " · gen " + data[5]
    }
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const entries = Object.entries(data as Record<string, unknown>)
      if (
        entries.length &&
        entries.every(
          ([key, item]) =>
            item &&
            typeof item === "object" &&
            "_tag" in item &&
            item._tag === key &&
            Object.keys(item).length === 1,
        )
      )
        return "{ " + Object.keys(data).join(", ") + " }"
      return "{ " + entries.map(([key, item]) => key + ": " + JSON.stringify(item)).join(", ") + " }"
    }
  } catch {
    // Some labels use braces for ordinary text.
  }
  return value
}

function readouts(h: SiteView<Message>, data: readonly LessonBeatReadout[], compact = false) {
  return h.dl.class("ms-lesson-readouts").children(
    data.map(({ label, value, tone }) =>
      h.div
        .key(label)
        .attr("data-tone", tone)
        .children(
          h.dt(label.split(/(?<=\()/u).map((part) => h.span(part))),
          h.dd(compact ? topologyValue(value) : value),
        ),
    ),
  )
}

function topology(
  h: SiteView<Message>,
  beat: LessonBeat,
  snapshot: LessonBeatSnapshot | undefined,
  live: boolean,
  hovered: string | null,
  polarity: ResolvedPolarity,
  stableNested: boolean,
) {
  const chart = destinationOf(snapshot?.trace.at(-1)) ?? beat.chart
  const related = snapshot?.relatedActivePaths
  const reads = snapshot?.readouts ?? []
  const primary = reads.filter((item) => item.primary || beat.primaryReadouts?.includes(item.label))
  const visible = primary.length ? primary : reads.slice(0, 6)
  const remaining = reads.length - visible.length
  const multi = Boolean(chart && beat.relatedCharts?.length)
  const layoutKind: ChartLayoutKind | undefined =
    chart && !multi && stableNested && chartLayoutKind(chart) === "compact" ? "nested" : undefined
  const callLevel = beat.playgroundExampleId.startsWith("call-")
    ? (snapshot?.activePaths
        .map((path) => path.split(".").at(-1))
        .find((name) => name === "Idle" || name === "Live" || name === "Muted") ?? "Call")
    : undefined
  return h.div
    .class("ms-lesson-topology")
    .attr("data-diagrams", multi ? "multi" : undefined)
    .children(
      !chart &&
        !beat.relatedCharts?.length &&
        !snapshot &&
        h.p
          .class("ms-lesson-evidence")
          .children("This step is source-only. Open the Source tab to inspect the TypeScript."),
      chart &&
        LessonDiagram(h, {
          chart,
          snapshot,
          polarity,
          live,
          layoutKind,
          hovered,
          guardLabels: beat.guardLabels,
          key: "primary",
          onBrush: (id) => ({ _tag: "Brush", id }),
        }),
      ...(beat.relatedCharts ?? []).map((chart, i) => {
        const activePaths =
          related && (Object.hasOwn(related, chart.name) ? related[chart.name] : related[i])
        return LessonDiagram(h, {
          chart,
          live,
          polarity,
          key: "related-" + i,
          // A related chart has its own history. Never paint the parent's transitions on it.
          snapshot: activePaths && { activePaths, trace: [] },
        })
      }),
      snapshot &&
        h.div.class("ms-lesson-configuration").children(
          callLevel &&
            TactileCall(h, callLevel, callAction(beat, snapshot, callLevel), (id) => ({
              _tag: "Dispatch",
              id,
            })),
          h.h3("Active leaves"),
          paths(
            h,
            snapshot.activePaths.filter(
              (path) =>
                !snapshot.activePaths.some(
                  (other) => other !== path && (!path || other.startsWith(path + ".")),
                ),
            ),
            rootLabel(chart),
          ),
          readouts(h, visible, true),
          remaining > 0 &&
            h.button
              .class("ms-more-reads")
              .attr("type", "button")
              .on("click", () => {
                const id = h.id("tab", "Evidence")
                window.requestAnimationFrame(() => {
                  const tab = document.getElementById(id)
                  if (tab?.getAttribute("aria-selected") !== "true") return
                  tab.focus({ preventScroll: true })
                  const panel = tab.closest(".ms-lesson-stage")?.querySelector(".ms-lesson-panel")
                  const firstHidden = reads.findIndex((item) => !visible.includes(item))
                  const extra = panel?.querySelectorAll(".ms-lesson-readouts > div")[firstHidden]
                  if (panel && extra && window.matchMedia(stacked).matches)
                    panel.scrollTop +=
                      extra.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8
                  tab.scrollIntoView({
                    block: "nearest",
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                      ? "instant"
                      : "smooth",
                  })
                })
                return { _tag: "Tab", tab: "Evidence" }
              })
              .children(
                "+" + remaining + (remaining === 1 ? " more read" : " more reads") + " in Evidence →",
              ),
        ),
    )
}

function evidence(
  h: SiteView<Message>,
  snapshot: LessonBeatSnapshot,
  beat: LessonBeat,
  latestFirst: boolean,
) {
  // Keep the latest bench event beside the reads it produced.
  const trace = latestFirst ? snapshot.trace.toReversed() : snapshot.trace
  return h.div.class("ms-lesson-evidence").children(
    h.h3("Current reads"),
    readouts(h, snapshot.readouts),
    h.h3("Execution trace"),
    h.ol.class("ms-lesson-trace").children(
      trace.map((entry, i) =>
        h.li
          .key(String(i))
          .attr("data-outcome", entry.outcome)
          .children(
            h.div
              .class("ms-lesson-trace-head")
              .children(h.span("#" + entry.seq), h.code(entry.trigger), badge(h, entry.outcome)),
            h.p(entry.summary),
            paths(h, entry.activePaths, rootLabel(destinationOf(entry) ?? beat.chart)),
          ),
      ),
    ),
  )
}

function badge(h: SiteView<Message>, outcome: string) {
  const tone =
    outcome === "Handled" ? "ok" : outcome === "Refused" || outcome === "Unhandled" ? "warn" : "neutral"
  return h.span
    .class("ms-lesson-badge")
    .attrs({ "data-tone": tone, "data-outcome": outcome })
    .children(outcome)
}

function transport(h: SiteView<Message>, snapshot: LessonBeatSnapshot, empty = false) {
  const result = snapshot.trace.at(-1)
  if (empty) {
    return h.div.class("ms-lesson-controls-placeholder").children(
      h.span.class("ms-lesson-actions").children("No events on this step yet"),
      h.div.class("ms-lesson-status").children(
        h.span.attrs({ role: "status", "aria-atomic": "true" }).children(
          "Step ",
          h.span
            .class("ms-lesson-seq")
            .attrs({ id: h.id("seq"), "data-seq": String(snapshot.seq) })
            .children("#" + snapshot.seq),
          " · ",
          h.span
            .attr("data-outcome", result?.outcome)
            .children(
              result?.outcome === "Step"
                ? (snapshot.readouts.find((item) => item.label === "Status")?.value ?? "Committed")
                : (result?.outcome ?? "Ready"),
            ),
        ),
      ),
    )
  }
  type Action = LessonBeatSnapshot["actions"][number]
  const button = ({ id, label, enabled, active, kind, hint }: Action) =>
    h.button
      .key(id)
      .attrs({
        type: "button",
        "data-action": id,
        "data-kind": kind,
        "aria-pressed": active === undefined ? undefined : active ? "true" : "false",
        title: hint,
      })
      .disabled(!enabled)
      .on("click", { _tag: "Dispatch", id })
      .children(label)
  const controls: View.Content<Message>[] = []
  for (let i = 0; i < snapshot.actions.length;) {
    const action = snapshot.actions[i++]!
    if (!action.group) {
      controls.push(button(action))
      continue
    }
    const start = i - 1
    while (snapshot.actions[i]?.group === action.group) i++
    controls.push(
      h.div
        .key(action.id)
        .class("ms-lesson-action-group")
        .attrs({ role: "group", "aria-label": action.group })
        .children(
          h.span.class("ms-lesson-group-label").children(action.group),
          snapshot.actions.slice(start, i).map(button),
        ),
    )
  }
  return h.div.class("ms-lesson-controls").children(
    h.div
      .class("ms-lesson-actions")
      .attrs({ role: "group", "aria-label": "Run this step" })
      .children(controls),
    h.div.class("ms-lesson-status").children(
      h.span.attrs({ role: "status", "aria-atomic": "true" }).children(
        "Step ",
        h.span
          .class("ms-lesson-seq")
          .attrs({ id: h.id("seq"), "data-seq": String(snapshot.seq) })
          .children("#" + snapshot.seq),
        " · ",
        h.span
          .attr("data-outcome", result?.outcome)
          .children(
            result?.outcome === "Step"
              ? (snapshot.readouts.find((item) => item.label === "Status")?.value ?? "Committed")
              : (result?.outcome ?? "Ready"),
          ),
      ),
      h.button
        .class("ms-reset")
        .attr("type", "button")
        .on("click", { _tag: "Reset" })
        .children(snapshot.actions.some((action) => action.label === "Reset") ? "Reset demo" : "Reset"),
    ),
  )
}

const morphStates = new Map([
  ["call-06", "duplicate"],
  ["call-07", "wrapped"],
  ["call-08", "consolidated"],
])
function morphBadge(h: SiteView<Message>, mode: string | undefined) {
  return (
    mode &&
    h.span
      .class("ms-lesson-badge")
      .attr("data-morph-state", mode)
      .children(
        mode === "duplicate"
          ? "2 rules"
          : mode === "wrapped"
            ? "2 rules inside Connected"
            : "1 rule on Connected",
      )
  )
}

function sourceLines(
  h: SiteView<Message>,
  catalog: SiteCatalog,
  beat: SourceFrame,
  preview: boolean,
  hovered: string | null,
  expanded: readonly string[],
  previous: LessonBeat | undefined,
) {
  const { lines, long, reveal, digits } = projectSource(catalog, beat, preview, expanded, previous)
  const targets = beat.chart && sourceTargets(beat.chart)
  const edges = beat.chart ? anatomyFor(chartReadModel(beat.chart)).edges : []
  const rows = lines.map((row) => {
    const state = row.owner && targets?.get(row.owner)
    const local = edges.filter((edge) => edge.fact && edge.owner.value === state)
    const items = row.items.map((token) => {
      const matches = local.filter((edge) => edge.label === token.text)
      const id = matches.length === 1 ? matches[0]?.id.value : targets?.get(token.text)
      return { ...token, id }
    })
    // Keep one native text flow for selection and assistive technology.
    // Only the identifiers which respond to brushing need their own span.
    const content: (View.Content<Message> | string)[] = []
    let cursor = 0
    for (const { column, text, id, key } of items) {
      if (!id) continue
      if (cursor < column) content.push(row.text.slice(cursor, column))
      content.push(
        h.span
          .key(key)
          .class("ms-brush-token")
          .attrs({
            tabindex: "0",
            "data-brush-key": key,
            "data-brush-target": id,
            "data-brushed": hovered === id ? "" : undefined,
          })
          // At the leading edge of a focusable span Chromium places the
          // caret in the preceding text node, then cancels drag selection.
          // Let the native press place its caret before restoring tab focus.
          .on("mousedown", ({ button }) => {
            if (button !== 0) return
            const token = document.querySelector<HTMLElement>('[data-brush-key="' + key + '"]')
            if (!token) return
            token.removeAttribute("tabindex")
            requestAnimationFrame(() => {
              token.tabIndex = 0
            })
          })
          .on("click", { _tag: "Brush", id })
          .on("pointerenter", { _tag: "Brush", id })
          .on("pointerleave", { _tag: "Brush", id: null })
          .on("focus", { _tag: "Brush", id })
          .on("blur", { _tag: "Brush", id: null })
          .children(text),
      )
      cursor = column + text.length
    }
    if (cursor < row.text.length) content.push(row.text.slice(cursor))
    return { ...row, items, content }
  })
  // Only the paint layer is flat. Tokens can cross rows without remounting.
  return scrollRegion(h, beat.playgroundExampleId + ":" + reveal)
    .attrs({
      class: "ms-code-scroll",
      role: "region",
      tabindex: "0",
      "data-long-preview": long ? "" : undefined,
      "aria-label": preview ? "Source excerpt" : "Lesson source code",
    })
    .children(
      h.pre(
        h.code.style({ "--ms-digits": String(digits) }).children(
          h.span.class("ms-source-rows").children(
            rows.map(({ line, items, changed, highlighted, content, fold, collapsed }) =>
              h.span
                .key(String(line))
                .class("ms-code-line")
                .attrs({
                  "data-line": String(line),
                  "data-brushed": hovered && items.some((item) => item.id === hovered) ? "" : undefined,
                  "data-changed": changed ? "" : undefined,
                  "data-highlight": highlighted ? "" : undefined,
                  "data-reveal": (!preview || long) && line === reveal ? "" : undefined,
                })
                .children(
                  h.span
                    .class("ms-line-number")
                    .attr("aria-hidden", "true")
                    .children(changed && h.span("+"), String(line)),
                  h.span.class("ms-source").children(content.length ? content : h.br),
                  fold &&
                    h.button
                      .class("ms-import-fold")
                      .attrs({
                        type: "button",
                        "aria-expanded": collapsed ? "false" : "true",
                        "aria-label": (collapsed ? "Expand" : "Collapse") + " import on line " + line,
                      })
                      .on("click", { _tag: "Fold", key: fold.key })
                      .children(h.span.attr("aria-hidden", "true").children("›")),
                ),
            ),
          ),
          morphCanvas(h, beat.playgroundExampleId + "/" + expanded.join(","))
            .attr("aria-hidden", "true")
            .children(
              rows.flatMap(({ line, items }, row) =>
                items.map(({ text, kind, id, column, key, entering, after }, i) => {
                  return h.span
                    .key(key)
                    .attrs({
                      "data-token": kind,
                      "data-source-key": key,
                      "data-source-line": String(line),
                      "data-entering": entering ? "" : undefined,
                      "data-brushed": hovered === id ? "" : undefined,
                    })
                    .style({
                      "--position": "translate(" + column + "ch," + row + "lh)",
                      ...(entering && {
                        "--source-highlight-before": (i === 0 ? column : 0) + "ch",
                        "--source-highlight-after": after + "ch",
                      }),
                    })
                    .children(text)
                }),
              ),
            ),
        ),
      ),
    )
}

// Explicit runtime source is already a full file. Only authored excerpts
// need rebasing into their Playground program for Source and Copy.
export function lessonSource(
  props: InteractiveLessonProps,
  beat: LessonBeat,
  snapshot?: LessonBeatSnapshot,
) {
  const playgroundExampleId = snapshot?.playgroundExampleId ?? beat.playgroundExampleId
  const example = props.catalog.getPlaygroundExample(playgroundExampleId)
  const alternate = playgroundExampleId !== beat.playgroundExampleId
  // Other lessons have only metadata on a cold visit. Require the same inline
  // program even after a visit, and check it against the full catalog at SSR.
  if (alternate && example?.lessonId && example.lessonId !== props.lesson.id) {
    if (!snapshot?.sourceCode?.trim() || (example.sourceCode && example.sourceCode !== snapshot.sourceCode))
      throw new Error("Cross-lesson variant requires the complete sourceCode for " + playgroundExampleId)
  }
  if (alternate && !example) throw new Error("Unknown Playground example " + playgroundExampleId)
  const sourceCode =
    snapshot?.sourceCode ?? (alternate ? example?.sourceCode : undefined) ?? beat.sourceCode
  const replaced = sourceCode !== beat.sourceCode
  const inlineSource =
    snapshot?.sourceCode !== undefined ||
    (alternate && !props.catalog.sourceIdentities[playgroundExampleId])
  const preview: SourceFrame =
    inlineSource || snapshot?.highlightLines || alternate
      ? {
          ...beat,
          inlineSource,
          playgroundExampleId,
          sourceCode,
          highlightLines: snapshot?.highlightLines ?? (replaced ? [] : beat.highlightLines),
          changedLines: replaced ? [] : beat.changedLines,
        }
      : beat
  return {
    preview,
    example,
    full: () => (inlineSource ? preview : fullSource(preview, example)),
  }
}

function stage(
  h: SiteView<Message>,
  props: InteractiveLessonProps,
  beat: LessonBeat,
  snapshot: LessonBeatSnapshot | undefined,
  live: boolean,
  hovered: string | null,
  tab: typeof Tab.Type,
  copy: typeof CopyStatus.Type,
  stableNested: boolean,
  hasInteractiveBeats: boolean,
  expanded: readonly string[],
  previous: LessonBeat | undefined,
  controls?: LessonControls<Message>,
) {
  const bench = props.lesson.bench
  const { preview, example, full } = lessonSource(props, beat, snapshot)
  const source = bench && tab === "Source" ? full() : undefined
  const custom =
    bench && controls && tab === "Topology"
      ? bench.render(h, beat, controls)
      : source
        ? CodeFrame(h, {
            code: source.sourceCode,
            filename: example?.filename ?? "chart.ts",
            highlightLines: source.highlightLines,
            changedLines: source.changedLines,
            showLabels: false,
          })
        : undefined
  // The call animation uses declaration boundaries specific to the authored file.
  const morph = preview === beat ? morphStates.get(beat.playgroundExampleId) : undefined
  const href = SiteRoute.Playground.href({ search: { example: preview.playgroundExampleId } })
  return h.div
    .class("ms-lesson-stage")
    .attr("id", h.id("stage"))
    .children(
      h.div
        .class("ms-lesson-stage-head")
        .children(
          switcher(h, tab),
          h.span
            .class("ms-file")
            .children(
              tab === "Source" && h.span.class("ms-file-type").children("TS"),
              tab === "Source"
                ? (example?.filename ?? "chart.ts")
                : (destinationOf(snapshot?.trace.at(-1))?.name ?? beat.chart?.name ?? beat.eyebrow),
            ),
          tab === "Source" &&
            !bench &&
            h.button
              .class("ms-copy")
              .attrs({ type: "button", "aria-label": "Copy code", "aria-live": "polite" })
              .on("click", { _tag: "Copy" })
              .children(copy),
          h.a
            .class("ms-lesson-playground")
            .attrs({ href, "aria-label": "Open in Playground" })
            .children(h.span("Open in "), "Playground →"),
        ),
      !bench &&
        snapshot &&
        (snapshot.actions.length > 0
          ? transport(h, snapshot, false)
          : hasInteractiveBeats && transport(h, snapshot, true)),
      snapshot?.logs &&
        h.div
          .class("ms-program-output")
          .attrs({ role: "log", "aria-label": "Effect log" })
          .children(
            snapshot.logs.length === 0 && h.span("Run the program to see the Effect log."),
            snapshot.logs.map(({ timestamp, level, fiberId, message }) =>
              h.div
                .key(String(fiberId))
                .children(
                  h.strong("Effect log"),
                  h.time.attr("datetime", timestamp).children(timestamp.slice(11, 23) + " UTC"),
                  h.span(level + " · Fiber #" + fiberId),
                  h.code(
                    message
                      .map((part) => (typeof part === "string" ? part : JSON.stringify(part)))
                      .join(" "),
                  ),
                ),
            ),
          ),
      h.div
        .key("lesson-panel-" + tab)
        .class("ms-lesson-panel")
        .attrs({
          id: h.id("panel"),
          role: "tabpanel",
          tabindex: "0",
          "aria-labelledby": h.id("tab", tab),
          "data-panel": tab,
        })
        .children(
          custom ??
            (tab === "Topology"
              ? [
                  topology(h, beat, snapshot, live, hovered, props.polarity ?? "light", stableNested),
                  h.div
                    .key("preview")
                    .attr("class", "ms-code-frame ms-lesson-source ms-lesson-preview")
                    .attr("data-language", "ts")
                    .children(
                      h.div
                        .class("ms-code-head")
                        .children(
                          h.span
                            .class("ms-file")
                            .children(
                              h.span.class("ms-file-type").children("TS"),
                              example?.filename ?? "chart.ts",
                            ),
                          morphBadge(h, morph),
                          h.button
                            .attr("type", "button")
                            .on("click", { _tag: "Tab", tab: "Source" })
                            .children("Full source →"),
                        ),
                      h.lazy(sourceLines, props.catalog, preview, true, hovered, expanded, previous),
                    ),
                ]
              : tab === "Evidence"
                ? snapshot
                  ? evidence(h, snapshot, beat, !!bench)
                  : h.p("Static source step (no runtime attached).")
                : h.div
                    .key("source")
                    .attr("class", "ms-code-frame ms-lesson-source")
                    .attr("data-language", "ts")
                    .children(
                      morphBadge(h, morph),
                      h.lazy(sourceLines, props.catalog, preview, false, hovered, expanded, previous),
                    )),
        ),
    )
}

// The router can finish its fragment scroll before a lazy lesson mounts.
function restoreProseAnchor(lesson: LessonDefinition, anchor: string) {
  if (!anchor || typeof window === "undefined") return
  if (
    lesson.proseSections.some(
      ({ id, headingAlias, blocks }) =>
        id === anchor ||
        headingAlias === anchor ||
        blocks.some(
          (block) =>
            ("id" in block && block.id === anchor) ||
            (block._tag === "Subheading" && block.headingAlias === anchor),
        ),
    )
  )
    window.requestAnimationFrame(() => {
      if (window.location.hash.slice(1) === anchor)
        document.getElementById(anchor)?.scrollIntoView({ block: "start" })
    })
}

function initialTab(beat: LessonBeat | undefined): typeof Tab.Type {
  return beat?.chart || beat?.relatedCharts?.length || beat?.createRuntime ? "Topology" : "Source"
}

function initialIndex(lesson: LessonDefinition) {
  return Math.max(
    0,
    lesson.beats.findIndex(({ id }) => id === lesson.bench?.initial),
  )
}

function controls(session: Session, beat: LessonBeat): LessonControls<Message> {
  return {
    runtime: session.get(beat)!,
    send: (id) => ({ _tag: "Dispatch", id, beat: beat.id }),
    reset: { _tag: "Reset", beat: beat.id },
  }
}

export const InteractiveLesson = Component.provide(
  Html.component({
    name: "MotiveInteractiveLesson",
    props: Schema.declare<InteractiveLessonProps>(
      (value): value is InteractiveLessonProps =>
        Predicate.hasProperty(value, "lesson") && Predicate.hasProperty(value.lesson, "beats"),
    ),
    model: Schema.Struct({
      session: Session,
      live: Schema.Boolean,
      hovered: Schema.NullOr(Schema.String),
      index: Schema.Int,
      tab: Tab,
      previous: Schema.Int,
      expanded: Schema.Array(Schema.String),
      revision: Schema.Int,
      copy: CopyStatus,
    }),
    message: Message,
    restore: false,
  }).make({
    init: ($) =>
      $.set({
        session: new Session(),
        live: false,
        hovered: null,
        index: initialIndex($.props.lesson),
        previous: -1,
        expanded: [],
        tab: initialTab($.props.lesson.beats[initialIndex($.props.lesson)]),
        revision: 0,
        copy: "Copy",
      }).run(ConnectDiagram.make({})),
    update: ($, action) => {
      const { model, props } = $
      const { beats } = props.lesson
      const beat = beats[model.index]
      if (!beat) {
        if (action._tag === "Live" && typeof window !== "undefined")
          restoreProseAnchor(props.lesson, window.location.hash.slice(1))
        return model
      }
      switch (action._tag) {
        case "Live": {
          // Hydration decodes the model separately from init commands. Attach
          // the lifetime of the adopted session to the mounted subscription.
          if (!props.lesson.bench) model.session.setCharts(beats)
          const commands = [
            Fragments.make({ session: model.session, firstId: beats[0]!.id }),
            ...(action.enabled && model.session.charts.length > 0
              ? [PrewarmLayouts.make({ session: model.session, firstId: beats[0]!.id })]
              : []),
          ]
          return $.set({ ...model, live: action.enabled }).run(...commands)
        }
        case "Brush":
          return { ...model, hovered: action.id }
        case "Complete":
          return model
        case "Reading":
        case "Anchor":
        case "Select": {
          if (action._tag === "Reading" && action.visit !== model.session.visit) return model
          const index =
            action._tag === "Anchor"
              ? action.id === ""
                ? initialIndex(props.lesson)
                : beats.findIndex((item) => item.id === action.id)
              : action.index
          const next = beats[index]
          if (!next) {
            if (action._tag === "Anchor") restoreProseAnchor(props.lesson, action.id)
            return model
          }
          // A same-route href also emits on changes. Do not reveal our own selection twice.
          if (action._tag === "Anchor" && index === model.index) return model
          if (action._tag === "Select" || (action._tag === "Anchor" && action.id))
            model.session.reading.reveal(
              next.id,
              action._tag === "Select" && action.focus,
              action._tag === "Select",
            )
          if (index === model.index)
            return action._tag === "Select" ? $.set(model).run(ReplaceBeat.make({ id: next.id })) : model
          captureSource(beat.id)
          model.session.reading.resetPanel(beat.id)
          const selection = $.set({
            ...model,
            index,
            previous: model.index,
            hovered: null,
            tab:
              initialTab(next) === "Source" || initialTab(beat) === "Source" ? initialTab(next) : model.tab,
            copy: "Copy" as const,
          })
          return action._tag !== "Anchor"
            ? selection.run(
                ReplaceBeat.make({
                  id: next.id,
                  ...(action._tag === "Reading" && {
                    scroll: { session: model.session, visit: action.visit },
                  }),
                }),
              )
            : selection
        }
        case "Fold":
          captureSource(beat.id)
          return {
            ...model,
            expanded: model.expanded.includes(action.key)
              ? model.expanded.filter((key) => key !== action.key)
              : [...model.expanded, action.key],
          }
        case "Tab":
          return { ...model, hovered: null, tab: action.tab }
        case "Copy": {
          const source = lessonSource(props, beat, model.session.get(beat)?.snapshot())
          return $.run(
            Clipboard.make({ id: beat.id + ":" + model.revision, code: source.full().sourceCode }),
          )
        }
        case "Copied":
          return beat.id + ":" + model.revision === action.id ? { ...model, copy: action.status } : model
        case "Dispatch":
        case "Reset": {
          const target = action.beat ? beats.find(({ id }) => id === action.beat) : beat
          if (!target) return model
          if (action._tag === "Reset") model.session.reset(target)
          else model.session.dispatch(props.lesson, target, action.id)
          return { ...model, copy: "Copy", revision: model.revision + 1 }
        }
      }
    },
    view(h, { session, index, tab, copy, live, hovered, expanded, previous }) {
      const { lesson, renderProse } = h.props
      const beat = lesson.beats[index]
      if (!beat) return h.div.class("ms-lesson-body").children(renderProse?.(h))
      const snapshot = session.get(beat)?.snapshot()
      const stableNested =
        !lesson.bench &&
        lesson.beats.some(
          (item) => item.chart && !item.relatedCharts?.length && chartLayoutKind(item.chart) === "nested",
        )
      const hasInteractiveBeats =
        !lesson.bench &&
        lesson.beats.some(
          (item) =>
            Boolean(item.createRuntime) &&
            Boolean(item.chart) &&
            anatomyFor(chartReadModel(item.chart!)).edges.some((edge) => edge.fact !== undefined),
        )
      const layout = lesson.pageLayout ?? "story"
      const proseFirst = proseLeads(lesson)
      const bench = lesson.bench
      const prose =
        renderProse &&
        (bench
          ? renderProse(h, controls(session, lesson.beats[initialIndex(lesson)]!))
          : h.lazy(renderProse<Message>))
      return h.div.class("ms-lesson-body").children(
        proseFirst && prose,
        h.section
          .class("ms-lesson")
          .attrs({
            "data-beat": beat.id,
            "aria-label":
              layout === "explorer"
                ? "Interactive lab"
                : proseFirst
                  ? "Interactive example"
                  : "Interactive lesson",
          })
          .children(
            bench
              ? h.nav
                  .class("ms-lesson-progress")
                  .attr("aria-label", "Example model")
                  .children(
                    lesson.beats.map((item, i) =>
                      h.button
                        .attrs({
                          type: "button",
                          id: item.id,
                          "data-select-beat": item.id,
                          "data-selected": String(index === i),
                          "aria-current": index === i ? "step" : undefined,
                          "aria-controls": h.id("stage"),
                        })
                        .on("click", select(i))
                        .children(bench.labels[i]),
                    ),
                  )
              : editorial(h, lesson, index, session),
            stage(
              h,
              h.props,
              beat,
              snapshot,
              live,
              hovered,
              tab,
              copy,
              stableNested,
              hasInteractiveBeats,
              expanded,
              lesson.beats[previous],
              bench && controls(session, beat),
            ),
            bench &&
              h.div.class("ms-lesson-beats").children(
                lesson.beats.map((item, i) =>
                  h.section
                    .key(item.id)
                    .attr("data-selected", String(index === i))
                    .children(
                      h.h2(item.title),
                      item.body.split("\n\n").map((text) => h.p(renderInline(h, text, "identifiers"))),
                      session.note(item) &&
                        h.p
                          .class("ms-lesson-note")
                          .children(renderInline(h, session.note(item)!, "identifiers")),
                    ),
                ),
              ),
          ),
        !proseFirst && prose,
        lesson.exercises.length > 0 &&
          LessonExercises(h, { lesson, beat, session, onJump: (target) => select(target, true) }),
      )
    },
  }),
  Layer.mergeAll(clipboard, fragments, replaceBeat, prewarmLayouts, connect),
)
