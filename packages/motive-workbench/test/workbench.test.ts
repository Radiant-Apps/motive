// @vitest-environment happy-dom
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import {
  Activity,
  Component,
  Namespace,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import { Command, Layout, ReadModel, WorkbenchChart as W } from "@radiantops/motive-ui"
import { layer, Play, TestHost } from "@radiantops/motive-ui-effect/testing"
import { Cause, DateTime, Effect, Option, Queue, Result, Schedule, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import type {
  DiagramProps,
  MacrostepSummaryRow,
  ManualSendRequest,
  WorkbenchProps,
} from "../src/Contracts.js"
import { EventControls, EventOutbox, ShortcutOverlay } from "../src/Controls.js"
import { MacrostepDetails, MacrostepInspector, SnapshotInspector } from "../src/Inspector.js"
import { makeForkBridge, TimeTravelScrubber } from "../src/Scrubber.js"
import {
  bindWorkbenchChart,
  MacrostepList,
  paneWidth,
  projectWorkbench,
  ROW_HEIGHT,
  StatusBar,
  stepId,
  virtualWindow,
  Workbench,
  workbenchCursor,
  type WorkbenchInput,
  workbenchStyles,
} from "../src/Workbench.js"

const Begin = Schema.TaggedStruct("Begin", {})
const Cancel = Schema.TaggedStruct("Cancel", {})
const Tick = Schema.TaggedStruct("Tick", {})
const rules = Rules.of<typeof Task>()
class Task extends State.Compound<Task>()("Task") {
  static states = States.make(() => [Queued, Working, Cancelled])
}
class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ on }) => [on(Begin, Working)])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ on }) => [on(Cancel, Cancelled), on(Tick)])
}
class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}
const chart = Statechart.make(Task, { accepts: [Begin, Cancel, Tick] })
const model = ReadModel.projectStatechart(chart)
const rows = Array.from({ length: 10010 }, (_, i): MacrostepSummaryRow => ({
  seq: i + 1,
  occurredAtMs: i * 100,
  causeKind: "External",
  triggerLabel: `Tick-${i + 1}`,
  moved: false,
  activeStateCount: 2,
  summaryText: "Working",
}))
function input(extra: Partial<WorkbenchInput> = {}): WorkbenchInput {
  return {
    model,
    layout: null,
    inspection: null,
    rows: rows.slice(0, 10000),
    totalRetainedCount: 10000,
    retainedStartSeq: 1,
    liveHeadSeq: 10000,
    selectedSeq: 5000,
    pinned: true,
    availability: "Ready",
    paintMode: "model",
    inspectorMode: "State",
    focusedId: null,
    anatomyId: null,
    acceptedEvents: [new ReadModel.AcceptedEventFact({ tag: "Cancel", candidates: [] })],
    onCommand: () => {},
    ...extra,
  }
}
function requireNode<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing expected workbench node")
  return value
}
function render(html: string) {
  const host = document.createElement("main")
  host.innerHTML = html
  return host
}

const frame = Effect.promise(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
const mount = Effect.fnUntraced(function* (p: WorkbenchInput) {
  const page = yield* HtmlServer.renderToHtml(Workbench, p)
  if (page.failures.length > 0) throw new Error(JSON.stringify(page.failures))
  const host = render(page.html)
  document.body.append(host)
  yield* Effect.addFinalizer(() => Effect.sync(() => host.remove()))
  const root = yield* HtmlHydrate.hydrateEffect(Workbench, p, host, page.state)
  yield* root.adopted
  const get = (selector: string) => requireNode(host.querySelector<HTMLElement>(selector))
  const key = (value: string, el = get(".motive-wb")) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: value }))
  return { root, host, get, key }
})

function verifyList(list: HTMLElement, seq: number, count: number, start = 1) {
  expect(list.hasAttribute("aria-rowcount")).toBe(false)
  const selected = requireNode(list.querySelector<HTMLElement>(`[data-seq="${seq}"]`))
  expect(selected.id).not.toBe("")
  expect(list.getAttribute("aria-activedescendant")).toBe(selected.id)
  const options = [...list.querySelectorAll<HTMLElement>('[role="option"]')]
  expect(options.length).toBeGreaterThan(0)
  expect(options.length).toBeLessThanOrEqual(100)
  expect(new Set(options.map((option) => option.id)).size).toBe(options.length)
  expect(list.querySelectorAll('[aria-selected="true"]')).toHaveLength(1)
  expect(selected.getAttribute("aria-selected")).toBe("true")
  for (const option of options) {
    const index = String(Number(option.dataset.seq) - start + 1)
    expect(option.hasAttribute("aria-rowindex")).toBe(false)
    expect(option.getAttribute("aria-posinset")).toBe(index)
    expect(option.getAttribute("aria-setsize")).toBe(String(count))
  }
}

it.effect("scopes the same selected step to each embedded list", () =>
  Effect.gen(function* () {
    const props = input()
    const pair = Html.component({
      name: "Pair",
      model: Schema.Void,
      message: Schema.Never,
    }).make({
      init: () => undefined,
      update: () => undefined,
      view: (h) =>
        h.div.children(MacrostepList(h, { key: "left", props }), MacrostepList(h, { key: "right", props })),
    })
    const page = yield* HtmlServer.renderToHtml(pair, {}, { budget: 0 })
    expect(page.failures).toEqual([])
    const host = render(page.html)
    const lists = host.querySelectorAll<HTMLElement>('[role="listbox"]')
    expect(lists).toHaveLength(2)
    for (const list of lists) verifyList(list, 5000, 10000)
    const ids = [...host.querySelectorAll('[role="option"]')].map((option) => option.id)
    expect(new Set(ids).size).toBe(ids.length)
  }),
)

it("keeps a selected option mounted outside the viewport in a partial retained window", () => {
  const p = input({
    retainedStartSeq: 501,
    totalRetainedCount: 9500,
    rows: rows.slice(490, 550),
    selectedSeq: 9500,
  })
  for (const top of [-1, 0, 1, 3000, 10000 * ROW_HEIGHT]) {
    const page = virtualWindow(p, top)
    expect(page.options.length).toBeLessThanOrEqual(100)
    expect(page.options.some((option) => stepId(option.seq) === page.activeId)).toBe(true)
    expect(page.options.every((option) => option.seq >= 501 && option.seq <= 10000)).toBe(true)
  }
  expect(virtualWindow({ ...p, totalRetainedCount: 0 }, 0).activeId).toBeUndefined()
  expect(virtualWindow(p, 0).options[0]?.row?.triggerLabel).toBe("Tick-501")
})

it.effect(
  "server-renders a bounded 10,000-step list, a diagram slot, and full status in both polarities",
  () =>
    Effect.gen(function* () {
      for (const polarity of ["light", "dark"] satisfies Array<"light" | "dark">) {
        const calls: DiagramProps[] = []
        const commands: Command.WorkbenchCommand[] = []
        const p: WorkbenchProps = input({
          polarity,
          motion: "reduced",
          onCommand: (c) => {
            commands.push(c)
          },
          renderDiagram: (props) => {
            calls.push(props)
            return "Diagram <safe>"
          },
        })
        const page = yield* HtmlServer.renderToHtml(Workbench, p)
        expect(page.failures).toEqual([])
        const host = render(page.html)
        const list = requireNode(host.querySelector<HTMLElement>('[role="listbox"]'))
        verifyList(list, 5000, 10000)
        expect(host.querySelector(".mw-canvas")?.textContent).toBe("Diagram <safe>")
        expect(host.querySelector(".motive-wb")?.getAttribute("data-motive-polarity")).toBe(polarity)
        const status = host.querySelector(".mw-status")?.textContent
        for (const value of [
          "5000 steps back",
          "#5000",
          "Storage",
          "Ready",
          "Model",
          "Observed",
          "Send",
          "Keys",
        ])
          expect(status).toContain(value)
        const diagram = requireNode(calls[0])
        expect(diagram).toMatchObject({
          model,
          layout: null,
          polarity,
          motion: "reduced",
          paintMode: "model",
        })
        diagram.onFocus?.("state:Working")
        diagram.onOpenAnatomy?.("state:Working")
        diagram.onFocus?.(null)
        expect(commands.map((c) => c._tag)).toEqual(["Focus", "OpenAnatomy", "ClearFocus"])
      }
    }),
)

it.effect(
  "mounts through the Effect UI TestHost and keeps all chart facts out of the component model",
  () =>
    Effect.gen(function* () {
      for (const component of [
        Workbench,
        StatusBar,
        MacrostepList,
        TimeTravelScrubber,
        MacrostepInspector,
        SnapshotInspector,
        MacrostepDetails,
        EventControls,
        EventOutbox,
        ShortcutOverlay,
      ])
        expect(component.definition.restore).toBe(false)
      const mounted = yield* Play.make(Workbench, input())
      yield* TestHost.settle
      expect(mounted.root.model()).toEqual({ controls: false, shortcuts: false, pane: "steps" })
      expect(mounted.root.pending()).toEqual([])
      const defaultPage = yield* HtmlServer.renderToHtml(Workbench, input(), { budget: 0 })
      expect(defaultPage.failures).toEqual([])
      const defaultHost = render(defaultPage.html)
      expect(defaultHost.querySelector(".mw-canvas [data-motive-chart]")).not.toBeNull()
    }).pipe(Effect.provide(layer)),
)

it.effect(
  "preserves pinned scroll during a live append and mounts a distant selection after navigation",
  () =>
    Effect.gen(function* () {
      const p = input()
      const { root, get } = yield* mount(p)
      const list = get('[role="listbox"]')
      const offset = 840.5
      list.scrollTop = offset
      list.dispatchEvent(new Event("scroll", { bubbles: true }))
      yield* frame
      yield* frame
      verifyList(list, 5000, 10000)
      expect(list.querySelector('[aria-posinset="28"]')).not.toBeNull()
      const grown = { ...p, liveHeadSeq: 10001, totalRetainedCount: 10001, rows: rows.slice(0, 10001) }
      root.setProps(grown)
      yield* frame
      expect(get('[role="listbox"]')).toBe(list)
      expect(list.scrollTop).toBe(offset)
      verifyList(list, 5000, 10001)
      // The HTML host patches attributes before descendants. Observe the actual
      // write, since a final DOM assertion would miss a dangling reference.
      const premature: string[] = []
      const setAttribute = list.setAttribute.bind(list)
      list.setAttribute = (name, value) => {
        if (name === "aria-activedescendant" && !list.querySelector("#" + value)) premature.push(value)
        setAttribute(name, value)
      }
      root.setProps({ ...grown, selectedSeq: 9987 })
      yield* frame
      yield* frame
      expect(premature).toEqual([])
      verifyList(list, 9987, 10001)
      expect(list.scrollTop).toBeGreaterThan(9900 * ROW_HEIGHT)
    }),
)

it.effect(
  "commits the captured semantic sequence under 10 Hz live appends despite a shifted release target",
  () =>
    Effect.gen(function* () {
      const commands: Command.WorkbenchCommand[] = []
      const p = input({
        pinned: false,
        selectedSeq: 10000,
        onCommand: (command) => {
          commands.push(command)
        },
      })
      const { root, get } = yield* mount(p)
      const list = get('[role="listbox"]')
      const original = get('.mw-row[data-seq="9996"]')
      const pointer = (target: HTMLElement, type: string) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            button: 0,
            pointerId: 12,
            clientX: 27,
            clientY: 41,
            pointerType: "mouse",
          }),
        )
      pointer(original, "pointerdown")
      for (let i = 1; i <= 3; i++) {
        yield* Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 100)))
        const head = 10000 + i
        root.setProps({
          ...p,
          liveHeadSeq: head,
          selectedSeq: head,
          totalRetainedCount: head,
          rows: rows.slice(0, head),
        })
        yield* frame
        verifyList(list, head, head)
      }
      const shifted = get('.mw-row[data-seq="9999"]')
      expect(shifted.textContent).toContain("Tick-9999")
      pointer(shifted, "pointerup")
      shifted.click()
      yield* frame
      expect(commands).toEqual([new Command.SelectMacrostep({ seq: 9996 })])
      pointer(shifted, "pointerdown")
      pointer(shifted, "pointercancel")
      shifted.click()
      yield* frame
      expect(commands).toHaveLength(1)
    }),
)

it.effect(
  "routes navigation and splitter keys, and dismisses shortcuts, controls and anatomy before going live",
  () =>
    Effect.gen(function* () {
      const commands: Command.WorkbenchCommand[] = []
      const sent: ManualSendRequest[] = []
      const p = input({
        anatomyId: "state:Working",
        onCommand: (c) => {
          commands.push(c)
        },
        onSend: (r) => {
          sent.push(r)
        },
      })
      const { root, host, get, key } = yield* mount(p)
      key("s")
      yield* frame
      yield* frame
      const live = get(".mw-controls")
      expect(live.hidden).toBe(false)
      expect(live.textContent).toContain("Targets LIVE head (#10000)")
      const trigger = get(".mw-controls select")
      expect(document.activeElement).toBe(trigger)
      if (!(trigger instanceof HTMLSelectElement)) return expect.fail("missing event picker")
      expect(live.querySelector("textarea")).toBeNull()
      trigger.value = "Cancel"
      trigger.dispatchEvent(new Event("change", { bubbles: true }))
      yield* frame
      const field = requireNode(live.querySelector("textarea"))
      field.value = '{"note":"pinned"}'
      field.dispatchEvent(new Event("input", { bubbles: true }))
      key("?", field)
      yield* frame
      expect(host.querySelector(".mw-keys")).toBeNull()
      key("?")
      yield* frame
      expect(host.querySelector(".mw-keys")).not.toBeNull()
      key("Escape", get(".mw-keys button"))
      yield* frame
      expect(host.querySelector(".mw-keys")).toBeNull()
      expect(live.hidden).toBe(false)
      key("Escape", field)
      yield* frame
      expect(live.hidden).toBe(true)
      expect(commands).toEqual([])
      key("Escape")
      yield* frame
      expect(commands).toEqual([new Command.CloseAnatomy()])
      root.setProps({ ...p, anatomyId: null })
      yield* frame
      key("Escape")
      yield* frame
      expect(commands[1]).toEqual(new Command.ReturnToLive())
      key("s")
      yield* frame
      expect(field.value).toBe('{"note":"pinned"}')
      get(".mw-controls button[type=submit]").click()
      yield* frame
      yield* frame
      expect(sent).toEqual([{ tag: "Cancel", fields: { note: "pinned" } }])
      key("Escape")
      yield* frame
      key("j", get(".mw-diary"))
      key("ArrowLeft", get('[role="separator"]'))
      yield* frame
      expect(commands.slice(-2)).toEqual([
        new Command.SelectNextMacrostep(),
        new Command.ResizeInspector({ widthPercent: 32 }),
      ])
      expect([paneWidth(-10), paneWidth(120), paneWidth(NaN)]).toEqual([20, 60, 30])
    }),
)

it.effect("drags the splitter from its original grab and ignores cancelled or foreign pointers", () =>
  Effect.gen(function* () {
    const commands: Command.WorkbenchCommand[] = []
    const p = input({
      onCommand: (c) => {
        commands.push(c)
      },
    })
    const { get, root } = yield* mount(p)
    const divider = get(".mw-splitter")
    get(".mw-split").getBoundingClientRect = () => new DOMRect(0, 0, 1000, 650)
    const drag = (type: string, clientX: number, pointerId = 11) =>
      divider.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          button: 0,
          pointerId,
          clientX,
          clientY: 43,
          pointerType: "mouse",
        }),
      )
    drag("pointerdown", 700)
    yield* frame
    drag("pointermove", 400, 99)
    drag("pointermove", 620)
    yield* frame
    expect(commands).toEqual([new Command.ResizeInspector({ widthPercent: 38 })])
    root.setProps({ ...p, inspectorWidthPercent: 38 })
    yield* frame
    expect(divider.getAttribute("aria-valuenow")).toBe("38")
    drag("pointerup", 600)
    drag("lostpointercapture", 610)
    yield* frame
    expect(commands[1]).toEqual(new Command.ResizeInspector({ widthPercent: 40 }))
    drag("pointerdown", 650)
    yield* frame
    drag("pointercancel", 500)
    drag("pointerup", 900)
    yield* frame
    expect(commands).toHaveLength(2)
  }),
)

// The same machine after an edit that reordered Working's rules.
const edited = (() => {
  const rules = Rules.of<typeof Task>()
  class Task extends State.Compound<Task>()("Task") {
    static states = States.make(() => [Queued, Working, Cancelled])
  }
  class Queued extends State.Atomic<Queued>()("Queued") {
    static rules = rules(this, ({ on }) => [on(Begin, Working)])
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = rules(this, ({ on }) => [on(Tick), on(Cancel, Cancelled)])
  }
  class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}
  return ReadModel.projectStatechart(Statechart.make(Task, { accepts: [Begin, Cancel, Tick] }))
})()

const openWith = Effect.fnUntraced(function* (
  resolve: Activity.Handler<typeof W.ResolveWindow.spec, never>,
) {
  yield* chart.register()
  const subject = (yield* chart.client)(Statechart.id("task-1"))
  yield* subject.start()
  const first = yield* subject.snapshot
  yield* subject.send.Begin()
  const base = yield* subject.snapshot
  yield* subject.send.Tick()
  const head = yield* subject.snapshot
  const data = {
    model,
    referenceTime: DateTime.makeUnsafe(0),
    rows: (yield* subject.timeline()).entries.map((row) =>
      ReadModel.inspectStepRow({ instanceId: subject.id, chartName: chart.name }, row),
    ),
  }
  const fork = yield* makeForkBridge({
    chart,
    live: () => head,
    snapshotAt: (seq) => [first, base, head].find((s) => s.seq === seq),
  })
  yield* W.chart.register({
    activities: {
      CatchUp: () => Effect.succeed({}),
      ResolveWindow: resolve,
      ResolveScrubWindow: resolve,
      ResolvePlaybackWindow: resolve,
    },
    timers: { PlaybackCadence: () => 750 },
  })
  const client = (yield* W.chart.client)(Statechart.id("workbench"))
  yield* client.start()
  yield* client.send.CoherentHeadResolved({ seq: 3, retainedStartSeq: 1 })
  yield* client.awaitPresent(W.chart.at(W.Ready))
  const controller = yield* bindWorkbenchChart(client, () => data, { fork })
  return { client, subject, controller, data, fork }
})
const open = openWith(W.ResolveWindow.of(() => Effect.succeed({ fromSeq: 1, toSeq: 3 })))

it.effect(
  "attributes parallel stays to verified winners, even on a timer restart without a data change",
  () =>
    Effect.gen(function* () {
      const Snooze = Schema.TaggedStruct("Snooze", {})
      const Assign = Schema.TaggedStruct("Assign", {})
      const Reminder = Timer.relative("Reminder")
      const incidentRules = Rules.of<typeof Incident>()
      class Incident extends State.Parallel<Incident>()("Incident") {
        static states = States.make(() => [Comms, Mitigation, SlaWatch])
      }
      class Comms extends State.Compound<Comms>()("Comms") {
        static states = States.make(() => [CustomerNotified])
      }
      class CustomerNotified extends State.Atomic<CustomerNotified>()("CustomerNotified") {}
      class Mitigation extends State.Compound<Mitigation>()("Mitigation", {
        count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
      }) {
        static states = States.make(() => [Investigating])
        static rules = incidentRules(this, ({ on }) => [
          on(Assign).update(Mitigation, ({ state }) => ({ count: state.count + 1 })),
          on(Tick),
        ])
      }
      class Investigating extends State.Atomic<Investigating>()("Investigating") {}
      class SlaWatch extends State.Atomic<SlaWatch>()("SlaWatch") {
        static rules = incidentRules(this, ({ arm, on }) => [
          arm(Reminder),
          on(Reminder.Done),
          on(Snooze).restart(Reminder),
          on(Tick),
        ])
      }
      const incident = Statechart.make(Incident, { accepts: [Assign, Snooze, Tick] })
      yield* incident.register({ timers: { Reminder: () => 1000 } })
      const subject = (yield* incident.client)(Statechart.id("incident"))
      yield* subject.start()
      yield* subject.send.Assign()
      yield* subject.send.Snooze()
      yield* subject.send.Tick()
      const history = (yield* subject.timeline()).entries.map((row) =>
        ReadModel.inspectStepRow({ chartName: incident.name, instanceId: subject.id }, row),
      )
      const { client } = yield* open
      const cursor = requireNode(workbenchCursor(yield* client.snapshot))
      const summaries = (entries: typeof history) =>
        Result.getOrThrow(
          projectWorkbench(
            { ...cursor, selectedSeq: 4, liveHeadSeq: 4 },
            {
              model: ReadModel.projectStatechart(incident),
              referenceTime: DateTime.makeUnsafe(0),
              rows: entries,
            },
            { onCommand: () => {} },
          ),
        )
          .rows.slice(1)
          .map((row) => row.summaryText)
      expect(summaries(history)).toEqual([
        "Mitigation · stayed",
        "SlaWatch · stayed",
        "Mitigation + SlaWatch · stayed",
      ])
      expect(summaries(history.map((row) => ({ ...row, rules: null })))).toEqual([
        "Stayed",
        "Stayed",
        "Stayed",
      ])
    }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("keeps the path when a compact diary label could name either placement", () =>
  Effect.gen(function* () {
    const Review = Component.make(() => {
      class Review extends State.Compound<Review>()("Review") {
        static states = States.make(() => [Waiting])
      }
      class Waiting extends State.Atomic<Waiting>()("Waiting") {}
      return Review
    })
    class Reviews extends State.Compound<Reviews>()("Reviews") {
      static states = States.make(() => [Legal, Editorial])
    }
    class Legal extends Review.as<Legal>()("Legal") {}
    class Editorial extends Review.as<Editorial>()("Editorial") {}
    const reviews = Statechart.make(Reviews)
    yield* reviews.register()
    const client = (yield* reviews.client)(Statechart.id("reviews"))
    yield* client.start()
    const entry = requireNode((yield* client.timeline()).entries[0])
    const { client: bench } = yield* open
    const cursor = requireNode(workbenchCursor(yield* bench.snapshot))
    const page = Result.getOrThrow(
      projectWorkbench(
        { ...cursor, selectedSeq: 1, liveHeadSeq: 1 },
        {
          model: ReadModel.projectStatechart(reviews),
          referenceTime: DateTime.makeUnsafe(0),
          rows: [ReadModel.inspectStepRow({ chartName: reviews.name, instanceId: client.id }, entry)],
        },
        { onCommand: () => {} },
      ),
    )
    expect(page.rows[0]?.summaryText).toBe("Legal.Waiting")
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.live("shows the full names of two commands that end the same", () =>
  Effect.gen(function* () {
    const [Left, Right] = [Namespace.make("Left", [Tick]), Namespace.make("Right", [Tick])]
    const Knock = Activity.make("Knock", { success: Schema.Void, sends: [Left.Tick, Right.Tick] })
    class Door extends State.Atomic<Door>()("Door") {
      static rules = Rules.of<typeof Door>()(this, ({ invoke, on }) => [
        invoke(Knock),
        on(Knock.Done),
        on(Left.Tick),
        on(Right.Tick),
      ])
    }
    const door = Statechart.make(Door)
    yield* door.register({
      activities: {
        Knock: Knock.of(({ send }) =>
          send(Left.Tick).pipe(Effect.andThen(send(Right.Tick)), Effect.andThen(Effect.never)),
        ),
      },
    })
    const client = (yield* door.client)(Statechart.id("door"))
    yield* client.start()
    yield* client.snapshot.pipe(
      Effect.repeat({ until: ({ seq }) => seq === 3, schedule: Schedule.spaced("5 millis") }),
      Effect.timeout("5 seconds"),
    )
    const target = { chartName: door.name, instanceId: client.id }
    const rows = (yield* client.timeline()).entries.map((row) => ReadModel.inspectStepRow(target, row))
    const { client: bench } = yield* open
    const cursor = requireNode(workbenchCursor(yield* bench.snapshot))
    const page = Result.getOrThrow(
      projectWorkbench(
        { ...cursor, selectedSeq: 2, liveHeadSeq: 3 },
        { model: ReadModel.projectStatechart(door), referenceTime: DateTime.makeUnsafe(0), rows },
        { onCommand: () => {} },
      ),
    )
    expect(page.rows.map((row) => row.triggerLabel)).toEqual(["Start", "Left/Tick", "Right/Tick"])
    expect(page.live?.lastEventTag).toBe("Right/Tick")
    const { html } = yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection: page.inspection! })
    const details = document.createElement("main")
    details.innerHTML = html
    expect(details.querySelector("section")?.textContent).toContain("Left/Tick")
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect(
  "bounds summary projection for a full 10,000-row diary while retaining pin, scroll page and live head",
  () =>
    Effect.gen(function* () {
      const { client, data } = yield* open
      const cursor = requireNode(workbenchCursor(yield* client.snapshot))
      const tick = requireNode(data.rows.at(-1))
      const older = data.rows.slice(0, 2)
      const diary = older.concat(
        Array.from({ length: 9998 }, (_, i): ReadModel.InspectStepRow => {
          const seq = i + 3
          return {
            ...tick,
            seq,
            occurredAt: seq * 100,
            snapshot: { ...tick.snapshot, seq },
            provenance: {
              _tag: "ExternalAdmission",
              admissionId: JSON.stringify([chart.name, tick.instanceId, seq]),
            },
          }
        }),
      )
      const selection = {
        ...cursor,
        pinned: true,
        selectedSeq: 1234,
        liveHeadSeq: 10000,
        requestedWindow: { fromSeq: 5000, toSeq: 5034 },
      }
      const source = { ...data, rows: diary }
      const hooks = { onCommand: () => {} }
      const props = Result.getOrThrow(projectWorkbench(selection, source, hooks))
      expect(props.totalRetainedCount).toBe(10000)
      expect(props.rows.length).toBeLessThanOrEqual(100)
      expect(props.rows.map((row) => row.seq)).toEqual(expect.arrayContaining([1234, 5000, 5034, 10000]))
      expect(props.inspection?.selected.identity.seq).toBe(1234)
      const foreign = {
        chartName: chart.name,
        instanceId: "task-2",
        seq: 10000,
        snapshot: requireNode(diary.at(-1)).snapshot,
      }
      expect(
        Result.isFailure(projectWorkbench(selection, { ...source, coherentHead: foreign }, hooks)),
      ).toBe(true)
      const withoutFork = yield* bindWorkbenchChart(client, () => data)
      expect(Option.getOrThrow(yield* Stream.runHead(withoutFork.changes)).selectedSeq).toBe(3)
    }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("keeps Lint open across live appends and reveals Diff on a deliberate pin", () =>
  Effect.gen(function* () {
    const { controller, client, data } = yield* open
    const cursor = requireNode(workbenchCursor(yield* client.snapshot))
    const previous = Result.getOrThrow(
      projectWorkbench({ ...cursor, liveHeadSeq: 2, selectedSeq: 2 }, data, {
        onCommand: controller.onCommand,
      }),
    )
    const { root, get } = yield* mount(previous)
    const lint = get('[role="tab"]:last-child')
    lint.click()
    yield* frame
    expect(lint.getAttribute("aria-selected")).toBe("true")
    root.setProps(yield* controller.read)
    yield* frame
    expect(get(".mw-status").textContent).toContain("#3")
    expect(lint.getAttribute("aria-selected")).toBe("true")
    expect(get('[role="tabpanel"]').textContent).toBe("No lint results supplied.")
    yield* controller.dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    root.setProps(yield* controller.read)
    yield* frame
    expect(get('[role="tab"][aria-selected=true]').textContent).toBe("Diff")
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("drives all five chart regions through typed commands and projects a coherent live row", () =>
  Effect.gen(function* () {
    const { controller, client, data } = yield* open
    const { dispatch } = controller
    const live = yield* controller.read
    expect(live).toMatchObject({
      liveHeadSeq: 3,
      selectedSeq: 3,
      pinned: false,
      availability: "Ready",
      inspectorMode: "State",
    })
    expect(live.rows.map((row) => row.seq)).toEqual([1, 2, 3])
    expect(live.signals?.active.map((id) => id.value)).toContain("state:Working")
    expect(Option.getOrThrow(yield* Stream.runHead(controller.changes)).selectedSeq).toBe(3)
    const cursor = requireNode(workbenchCursor(yield* client.snapshot))
    expect(Result.isFailure(projectWorkbench(cursor, { ...data, rows: data.rows.slice(0, 2) }, live))).toBe(
      true,
    )
    controller.onCommand(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    expect(yield* controller.read).toMatchObject({ pinned: true, selectedSeq: 2, inspectorMode: "Diff" })
    yield* dispatch(new Command.SelectPreviousMacrostep())
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    const early = yield* controller.read
    expect(early.selectedSeq).toBe(1)
    expect(early.acceptedEvents?.map((event) => event.tag)).toContain("Cancel")
    yield* dispatch(new Command.SelectNextMacrostep())
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    expect((yield* controller.read).selectedSeq).toBe(2)
    yield* dispatch(new Command.SelectRetainedStart())
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    yield* dispatch(new Command.PlayTimeline())
    expect((yield* controller.read).playing).toBe(true)
    yield* dispatch(new Command.PauseTimeline())
    expect((yield* controller.read).playing).toBe(false)
    yield* dispatch(new Command.ReplayTimeline())
    yield* client.awaitPresent(W.chart.at(W.PlaybackWaiting))
    yield* dispatch(new Command.ReturnToLive())
    yield* client.awaitPresent(W.chart.at(W.FollowingHead))
    yield* dispatch(new Command.PreviewMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Scrubbed))
    expect((yield* controller.read).selectedSeq).toBe(2)
    yield* dispatch(new Command.ReleaseMacrostep({ seq: 3 }))
    yield* client.awaitPresent(W.chart.at(W.FollowingHead))
    expect((yield* controller.read).pinned).toBe(false)
    const id = new Layout.SemanticId({ value: "state:Working" })
    yield* dispatch(new Command.RequestWindow({ fromSeq: 1, toSeq: 3 }))
    yield* dispatch(new Command.SelectMode({ mode: "JSON" }))
    yield* dispatch(new Command.ResizeInspector({ widthPercent: 42 }))
    yield* dispatch(new Command.Focus({ id }))
    yield* dispatch(new Command.OpenAnatomy({ id }))
    yield* dispatch(new Command.ShowObservedPaint())
    expect(workbenchCursor(yield* client.snapshot)?.requestedWindow).toEqual({ fromSeq: 1, toSeq: 3 })
    expect(yield* controller.read).toMatchObject({
      focusedId: id.value,
      anatomyId: id.value,
      paintMode: "observed",
      inspectorMode: "JSON",
      inspectorWidthPercent: 42,
    })
    yield* dispatch(new Command.CloseAnatomy())
    yield* dispatch(new Command.ClearFocus())
    yield* dispatch(new Command.ShowModelPaint())
    yield* client.send.OwnerDisconnected()
    expect(yield* controller.read).toMatchObject({
      availability: "Reconnecting",
      focusedId: null,
      anatomyId: null,
      paintMode: "model",
    })
    yield* client.send.OwnerDeposed()
    expect((yield* controller.read).availability).toBe("OwnerDeposed")
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.live("keeps the latest target of a fast scrub, and every command between two scrubs", () =>
  Effect.gen(function* () {
    const { controller, client } = yield* open
    // A drag reports far more positions than the mailbox can hold.
    for (let i = 0; i < 1000; i++) controller.onCommand(new Command.PreviewMacrostep({ seq: 1 + (i % 2) }))
    controller.onCommand(new Command.SelectMode({ mode: "JSON" }))
    for (let i = 0; i < 1000; i++) controller.onCommand(new Command.PreviewMacrostep({ seq: 2 - (i % 2) }))
    // Only the second drag ends at the first step.
    while ((yield* controller.read).selectedSeq !== 1) yield* Effect.sleep("10 millis")
    const tags = (yield* client.timeline()).entries.map(({ event }) =>
      typeof event === "object" && event !== null && "_tag" in event ? event._tag : undefined,
    )
    expect(tags.filter((tag) => tag === "PreviewMacrostep").length).toBeLessThanOrEqual(4)
    expect(tags).toContain("SelectMode")
    expect(tags.lastIndexOf("PreviewMacrostep")).toBeGreaterThan(tags.indexOf("SelectMode"))
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("a release or return to live replaces a queued preview without losing other commands", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    const errors: unknown[] = []
    const bind = (commandCapacity: number) =>
      bindWorkbenchChart(client, () => data, {
        commandCapacity,
        onError: (cause) => errors.push(Cause.squash(cause)),
      })
    const one = yield* bind(1)
    expect(one.onCommand(new Command.PreviewMacrostep({ seq: 1 }))).toBe(true)
    expect(one.onCommand(new Command.ReleaseMacrostep({ seq: 2 }))).toBe(true)
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    expect(yield* one.read).toMatchObject({ selectedSeq: 2, pinned: true })
    const two = yield* bind(2)
    two.onCommand(new Command.PreviewMacrostep({ seq: 1 }))
    two.onCommand(new Command.SelectMode({ mode: "JSON" }))
    expect(two.onCommand(new Command.ReturnToLive())).toBe(true)
    yield* client.awaitPresent(W.chart.at(W.FollowingHead))
    expect(yield* two.read).toMatchObject({ selectedSeq: 3, pinned: false, inspectorMode: "JSON" })
    expect(errors).toEqual([])
    const tags = (yield* client.timeline()).entries.map(({ event }) =>
      typeof event === "object" && event !== null && "_tag" in event ? event._tag : undefined,
    )
    expect(tags).not.toContain("PreviewMacrostep")
    expect(tags.indexOf("SelectMode")).toBeLessThan(tags.indexOf("ReturnToLive"))
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("a refused release clears the scrubber and leaves Fork Here at the confirmed pin", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    const errors: unknown[] = []
    const controller = yield* bindWorkbenchChart(client, () => data, {
      commandCapacity: 1,
      onError: (cause) => errors.push(Cause.squash(cause)),
    })
    yield* controller.dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    const forks: number[] = []
    const { get } = yield* mount({
      ...(yield* controller.read),
      onCommand: (command) => {
        if (command._tag === "PreviewMacrostep") return true
        // Hold the only place with unrelated work during the same UI turn.
        controller.onCommand(new Command.ShowObservedPaint())
        return controller.onCommand(command)
      },
      onForkAtStep: (seq) => {
        forks.push(seq)
      },
    })
    const track = get('[role="slider"]')
    track.getBoundingClientRect = () => new DOMRect(0, 0, 400, 28)
    track.setPointerCapture = () => {}
    const pointer = (type: string, x: number) =>
      track.dispatchEvent(
        new PointerEvent(type, {
          clientX: x,
          pointerId: 7,
          button: 0,
          bubbles: true,
          pointerType: "mouse",
        }),
      )
    for (const x of [400, 0]) {
      pointer("pointerdown", 200)
      yield* frame
      pointer("pointermove", x)
      yield* frame
      yield* frame
      expect(get(".mw-badge").textContent).not.toBe("LIVE")
      pointer("pointerup", x)
      yield* frame
      expect(errors.at(-1)).toMatchObject({ _tag: "CommandCapacityExceeded", command: "ReleaseMacrostep" })
      expect(track.getAttribute("aria-valuenow")).toBe("2")
      expect(get(".mw-badge").textContent).toBe("1 step back")
      get(".mw-fork-here").click()
      yield* frame
    }
    expect(forks).toEqual([2, 2])
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.live("reports a command it has no room for and keeps the ones it took", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    const errors: unknown[] = []
    const controller = yield* bindWorkbenchChart(client, () => data, {
      commandCapacity: 2,
      onError: (cause) => errors.push(Cause.squash(cause)),
    })
    controller.onCommand(new Command.SelectMode({ mode: "JSON" }))
    controller.onCommand(new Command.ShowObservedPaint())
    controller.onCommand(new Command.ResizeInspector({ widthPercent: 42 }))
    controller.onCommand(new Command.ShowModelPaint())
    expect(errors.at(-1)).toMatchObject({
      _tag: "CommandCapacityExceeded",
      command: "ShowModelPaint",
      capacity: 2,
    })
    for (;;) {
      const view = yield* controller.read
      if (view.inspectorMode === "JSON" && view.paintMode === "observed") break
      yield* Effect.sleep("10 millis")
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect(
  "forks the visible pin from the hydrated shell and compares a simulated Cancel with a separate live subject",
  () =>
    Effect.gen(function* () {
      const { controller, client, subject, fork } = yield* open
      yield* controller.dispatch(new Command.SelectMacrostep({ seq: 2 }))
      yield* client.awaitPresent(W.chart.at(W.Resolved))
      const { get, root } = yield* mount(yield* controller.read)
      get(".mw-fork-here").click()
      const branch = Option.getOrThrow(
        yield* Stream.runHead(Stream.filter(fork.changes, (s) => s !== null)),
      )
      expect(branch.baseSeq).toBe(2)
      root.setProps(yield* controller.read)
      yield* frame
      expect(get(".mw-fork").textContent).toContain("FORK @ #2 · SIMULATED")
      expect(get(".mw-fork").textContent).toContain("LIVE @ #3")
      const select = requireNode(get(".mw-fork").querySelector("select"))
      select.value = "Cancel"
      select.dispatchEvent(new Event("change", { bubbles: true }))
      yield* frame
      get(".mw-fork button[type=submit]").click()
      yield* frame
      yield* frame
      const compared = yield* controller.read
      expect(compared.activeFork).toMatchObject({ lastOutcome: "Handled", activeStates: ["", "Cancelled"] })
      root.setProps(compared)
      yield* frame
      expect(get(".mw-compare").textContent).toContain("Cancelled")
      expect(get(".mw-compare").textContent).toContain("Working")
      expect((yield* subject.snapshot).configuration).toEqual(["", "Working"])
      expect((yield* subject.timeline()).entries).toHaveLength(3)
      yield* client.send.OwnerDisconnected()
      root.setProps(yield* controller.read)
      yield* frame
      expect(get(".mw-fork").textContent).toContain("LAST KNOWN @ #3")
      expect(get(".mw-fork").textContent).not.toContain("LIVE @")
    }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("announces a refused fork without replacing the branch and clears the notice on retry", () =>
  Effect.gen(function* () {
    const { client, data, fork } = yield* open
    const errors: unknown[] = []
    let available = true
    const bridge = yield* makeForkBridge({
      ...fork.source,
      snapshotAt: (seq) => (available ? fork.source.snapshotAt(seq) : undefined),
    })
    yield* bridge.open(2)
    const previous = yield* bridge.current
    available = false
    const controller = yield* bindWorkbenchChart(client, () => data, {
      fork: bridge,
      onError: (cause) => errors.push(Cause.squash(cause)),
    })
    const { root, get } = yield* mount(yield* controller.read)
    const notice = get('.mw-fork-error[role="status"]')
    expect(notice.textContent).toBe("")
    get(".mw-fork-here").click()
    const refused = Option.getOrThrow(
      yield* Stream.runHead(Stream.filter(controller.changes, (view) => !!view.forkError)),
    )
    root.setProps(refused)
    yield* frame
    expect(notice.textContent).toBe("Cannot fork #3. The step is no longer retained.")
    expect(get(".mw-fork").textContent).toContain("FORK @ #2")
    expect(yield* bridge.current).toBe(previous)
    expect((yield* controller.read).forkError).toBe(refused.forkError)
    expect(errors).toHaveLength(1)
    available = true
    get(".mw-fork-here").click()
    const retried = Option.getOrThrow(
      yield* Stream.runHead(Stream.filter(controller.changes, (view) => view.activeFork?.baseSeq === 3)),
    )
    root.setProps(retried)
    yield* frame
    expect(notice.textContent).toBe("")
    expect(get(".mw-fork").textContent).toContain("FORK @ #3")
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("says a step cannot be shown instead of leaving the previous one on screen as live", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    // Step 3 entered a state that the chart no longer has.
    const rows = data.rows.map((row) =>
      row.seq === 3 ? { ...row, trace: row.trace.map((t) => ({ ...t, entries: [99] })) } : row,
    )
    const errors: string[] = []
    const { changes, dispatch } = yield* bindWorkbenchChart(
      client,
      () => ({ ...data, model: edited, rows }),
      {
        onSend: () => {},
        onError: (cause) => {
          errors.push(JSON.stringify(Cause.squash(cause)))
        },
      },
    )
    yield* client.send.CoherentHeadResolved({ seq: 2, retainedStartSeq: 1 })
    const seen: WorkbenchInput[] = []
    yield* Effect.forkScoped(
      Stream.runForEach(changes, (props) => Effect.sync(() => seen.push(props))),
      {
        startImmediately: true,
      },
    )
    const shown = (seq: number) =>
      Effect.map(Effect.yieldNow, () => seen.at(-1)).pipe(
        Effect.repeat({ until: (props) => props?.selectedSeq === seq, times: 100 }),
        Effect.map(requireNode),
      )
    const before = yield* shown(2)
    expect(before.inspection?.selected.identity.seq).toBe(2)
    const { root, get } = yield* mount(before)

    // Tick committed as step 3, and this model cannot read it.
    yield* client.send.CoherentHeadResolved({ seq: 3, retainedStartSeq: 1 })
    const broken = yield* shown(3)
    expect(broken).toMatchObject({ unavailable: "Step", inspection: null, liveHeadSeq: 3, pinned: false })
    expect(broken.rows.map((row) => [row.seq, row.triggerLabel, row.summaryText])).toEqual([
      [1, "Start", "Root → Queued"],
      [2, "Begin", "Queued → Working"],
      [3, "Tick", "Cannot show"],
    ])
    expect(broken.acceptedEvents?.map((event) => event.tag)).toEqual(["Tick", "Cancel"])
    expect(errors.at(-1)).toContain("UnknownState")
    root.setProps(broken)
    yield* frame
    expect(get(".mw-status").textContent).toContain("#3Cannot show this step")
    expect(get(".mw-status").textContent).not.toContain("Storage")
    expect(get('[role="tabpanel"]').textContent).toBe("Cannot show this step.")

    // Every other step still works, with the unreadable one in the list.
    yield* dispatch(new Command.SelectPreviousMacrostep())
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    const previous = yield* shown(2)
    expect(previous.unavailable).toBeUndefined()
    expect(previous.inspection?.selected.identity.seq).toBe(2)
    expect(previous.rows.at(-1)?.summaryText).toBe("Cannot show")
    root.setProps(previous)
    yield* frame
    expect(get(".mw-status").textContent).not.toContain("Cannot show")
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("reports each failed selection once and allows a retry on an idle head", () =>
  Effect.gen(function* () {
    const failure = new W.RowResolutionError({ seq: 2, reason: "resolution" })
    const { client, data } = yield* openWith(({ input }) =>
      input.pendingSeq === 2 ? Effect.fail(failure) : Effect.succeed({ fromSeq: 1, toSeq: 3 }),
    )
    const errors: unknown[] = []
    const controller = yield* bindWorkbenchChart(client, () => data, {
      onError: (cause) => errors.push(Cause.squash(cause)),
    })
    const before = yield* controller.read
    yield* controller.dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.FollowingHead))
    const restored = yield* controller.read
    expect(restored.inspection?.selected.identity).toEqual(before.inspection?.selected.identity)
    expect(restored.historyError).toContain("Cannot read step #2")
    expect(restored.availability).toBe("Ready")
    const { get } = yield* mount(restored)
    expect(get('[aria-label="Return to live"]').hasAttribute("disabled")).toBe(false)
    expect(get('[role="slider"]').getAttribute("aria-disabled")).toBe("false")
    yield* controller.dispatch(new Command.SelectMode({ mode: "JSON" }))
    expect((yield* controller.read).inspectorMode).toBe("JSON")
    expect(Option.getOrThrow(yield* Stream.runHead(controller.changes)).historyError).toBe(
      restored.historyError,
    )
    expect((yield* controller.read).historyError).toBe(restored.historyError)
    expect(errors).toEqual([failure])
    yield* controller.dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.FollowingHead))
    expect((yield* controller.read).historyError).toBe(restored.historyError)
    expect(errors).toEqual([failure, failure])
    expect((yield* controller.dispatch(new Command.SelectRetainedStart()))._tag).toBe("Handled")
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    const fresh = yield* controller.read
    expect(fresh.historyError).toBeUndefined()
    expect(fresh.availability).toBe("Ready")
    expect(fresh.selectedSeq).toBe(1)
    expect(Result.isSuccess(controller.project(yield* client.snapshot, null))).toBe(true)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("shows a pruned pin notice on the checked head and lets Return to live clear it", () =>
  Effect.gen(function* () {
    const { client, subject } = yield* open
    let retained = 1
    let history: readonly ReadModel.InspectStepRow[] = []
    const errors: unknown[] = []
    const { read, dispatch } = yield* bindWorkbenchChart(
      client,
      () => ({
        model,
        referenceTime: DateTime.makeUnsafe(0),
        rows: history.filter((row) => row.seq >= retained),
      }),
      { onError: (cause) => errors.push(Cause.squash(cause)) },
    )
    const advance = Effect.gen(function* () {
      yield* subject.send.Tick()
      history = (yield* subject.timeline()).entries.map((row) =>
        ReadModel.inspectStepRow({ instanceId: subject.id, chartName: chart.name }, row),
      )
      const seq = requireNode(history.at(-1)).seq
      retained = Math.max(1, seq - 2)
      yield* client.send.CoherentHeadResolved({ seq, retainedStartSeq: retained })
    })
    yield* advance
    yield* dispatch(new Command.SelectMacrostep({ seq: 3 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    expect(yield* read).toMatchObject({ pinned: true, selectedSeq: 3 })
    yield* advance
    yield* advance
    const restored = yield* read
    expect(restored).toMatchObject({
      pinned: false,
      selectedSeq: 6,
      retainedStartSeq: 4,
      liveHeadSeq: 6,
      availability: "Ready",
    })
    expect(restored.inspection?.selected.identity.seq).toBe(6)
    expect(restored.historyError).toContain("Step #3 was pruned")
    expect((yield* read).historyError).toBe(restored.historyError)
    expect(errors).toEqual([new W.RowResolutionError({ seq: 3, reason: "truncation" })])
    expect((yield* dispatch(new Command.ReturnToLive()))._tag).toBe("Handled")
    yield* client.awaitPresent(W.chart.at(W.FollowingHead))
    const fresh = yield* read
    expect(fresh).toMatchObject({
      pinned: false,
      selectedSeq: 6,
      retainedStartSeq: 4,
      availability: "Ready",
    })
    expect(fresh.inspection?.selected.identity.seq).toBe(6)
    expect(fresh.historyError).toBeUndefined()
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

// The same machine after Queued was renamed. Only its first step, and any
// later step back in that state, names the old one.
const renamed = (() => {
  const rules = Rules.of<typeof Task>()
  class Task extends State.Compound<Task>()("Task") {
    static states = States.make(() => [Queued, Working, Cancelled])
  }
  class Queued extends State.Atomic<Queued>()("Initial") {
    static rules = rules(this, ({ on }) => [on(Begin, Working)])
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = rules(this, ({ on }) => [on(Cancel, Cancelled), on(Tick)])
  }
  class Cancelled extends State.Atomic<Cancelled>()("Cancelled") {}
  return ReadModel.projectStatechart(Statechart.make(Task, { accepts: [Begin, Cancel, Tick] }))
})()

it.effect("shows a later step when an older one cannot be read", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    for (const armingRows of [[], data.rows]) {
      const errors: unknown[] = []
      const { changes, dispatch } = yield* bindWorkbenchChart(
        client,
        () => ({ ...data, model: renamed, armingRows }),
        { onError: (cause) => errors.push(Cause.squash(cause)) },
      )
      const shown = Effect.map(Stream.runHead(changes), Option.getOrThrow)
      for (const seq of [3, 2]) {
        yield* dispatch(new Command.SelectMacrostep({ seq }))
        yield* client.awaitPresent(W.chart.at(W.Resolved))
        const view = yield* shown
        expect(view.selectedSeq).toBe(seq)
        expect(view.unavailable).toBeUndefined()
        const { result } = requireNode(view.inspection).views.step
        expect(result.predecessorAvailable).toBe(seq === 3)
      }
      expect(errors).toEqual([])
      yield* dispatch(new Command.SelectMacrostep({ seq: 1 }))
      yield* client.awaitPresent(W.chart.at(W.Resolved))
      expect((yield* shown).unavailable).toBe("Step")
      expect(errors).toHaveLength(1)
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("shows an older step when the head and its checkpoint cannot be read", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    const snapshot = {
      ...requireNode(data.rows[2]).snapshot,
      configuration: ["", "Queued"],
    }
    const rows = [...data.rows.slice(0, 2), { ...requireNode(data.rows[2]), snapshot }]
    const coherentHead = { chartName: chart.name, instanceId: "task-1", seq: 3, snapshot }
    const { read, dispatch } = yield* bindWorkbenchChart(
      client,
      () => ({ ...data, model: renamed, rows, coherentHead }),
      { onError: () => {} },
    )
    expect((yield* read).unavailable).toBe("Step")
    yield* dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    const older = yield* read
    expect(older.selectedSeq).toBe(2)
    expect(older.unavailable).toBeUndefined()
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect(
  "keeps the checked inspection through missing, mixed and failed reads and resumes at the same head",
  () =>
    Effect.gen(function* () {
      const { client, data, fork } = yield* open
      const errors: unknown[] = []
      let source = () => data
      const bound = yield* bindWorkbenchChart(client, () => source(), {
        fork,
        onSend: () => {},
        onError: (cause) => errors.push(Cause.squash(cause)),
      })
      yield* client.send.CoherentHeadResolved({ seq: 2, retainedStartSeq: 1 })
      const before = yield* bound.read
      expect(before.inspection?.selected.identity.seq).toBe(2)
      const views = yield* Queue.unbounded<WorkbenchInput>()
      source = () => ({ ...data, rows: data.rows.slice(0, 1) })
      yield* Effect.forkScoped(Stream.runForEach(bound.changes, (view) => Queue.offer(views, view)))
      const refresh = Effect.gen(function* () {
        yield* client.send.CoherentHeadResolved({ seq: 3, retainedStartSeq: 1 })
        return yield* Queue.take(views)
      })
      const missing = yield* Queue.take(views)
      source = () => ({ ...data, rows: [data.rows[0]!, data.rows[2]!] })
      const gap = yield* refresh
      expect(gap.historyError).toContain("Gap in history at #2")
      const other = (yield* chart.client)(Statechart.id("another"))
      yield* other.start()
      yield* other.send.Begin()
      yield* other.send.Cancel()
      const foreign = (yield* other.timeline()).entries.map((row) =>
        ReadModel.inspectStepRow({ instanceId: other.id, chartName: chart.name }, row),
      )
      source = () => ({ ...data, rows: foreign })
      const wrong = yield* refresh
      expect(wrong.historyError).toContain("identity mismatch")
      source = () => {
        throw new Error("Checkpoint read failed")
      }
      const failed = yield* refresh
      source = () => {
        throw new DOMException("Cancelled", "AbortError")
      }
      const interrupted = yield* bound.read
      expect(interrupted.historyError).toContain("interrupted")
      for (const view of [missing, gap, wrong, failed, interrupted]) {
        expect(view).toMatchObject({
          liveHeadSeq: 2,
          selectedSeq: 2,
          totalRetainedCount: 2,
          unavailable: "History",
          availability: "CatchingUp",
          acceptedEvents: [],
        })
        expect(view.rows).toBe(before.rows)
        expect(view.inspection).toBe(before.inspection)
        expect(view.signals).toBe(before.signals)
        expect(view.onSend).toBeUndefined()
        expect(view.onForkAtStep).toBeUndefined()
      }
      expect(errors).toHaveLength(5)
      const { root, get } = yield* mount(failed)
      expect(get(".mw-status").textContent).toContain("NOT LIVE#2Stale")
      expect(get('[role="tabpanel"]').textContent).not.toContain("Cannot show")
      expect(get('[role="slider"]').getAttribute("aria-disabled")).toBe("true")
      source = () => data
      const fresh = yield* refresh
      expect(fresh.inspection?.selected.identity.seq).toBe(3)
      expect(fresh.unavailable).toBeUndefined()
      expect(fresh.availability).toBe("Ready")
      expect(fresh.onSend).toBeDefined()
      expect(fresh.acceptedEvents?.length).toBeGreaterThan(0)
      root.setProps(fresh)
      yield* frame
      expect(get(".mw-status").textContent).toContain("LIVE#3")
      expect(get(".mw-status").textContent).not.toContain("Stale")
    }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("keeps local inspection controls responsive while the history cannot be verified", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    const errors: unknown[] = []
    let rows = data.rows
    const { read, dispatch } = yield* bindWorkbenchChart(client, () => ({ ...data, rows }), {
      onError: (cause) => errors.push(Cause.squash(cause)),
    })
    const before = yield* read
    rows = data.rows.slice(2)
    expect((yield* read).historyError).toContain("Gap in history at #1")
    const id = new Layout.SemanticId({ value: "state:Working" })
    yield* dispatch(new Command.SelectMode({ mode: "JSON" }))
    yield* dispatch(new Command.ResizeInspector({ widthPercent: 41 }))
    yield* dispatch(new Command.ShowObservedPaint())
    yield* dispatch(new Command.Focus({ id }))
    yield* dispatch(new Command.OpenAnatomy({ id }))
    const geometry = new Layout.LayoutResult({
      generation: new Layout.LayoutGeneration({ value: 1 }),
      anatomySignature: "workbench",
      decision: new Layout.LayoutDecision({ direction: "down", tier: "downTieBreak" }),
      contentSize: new Layout.Size({ width: 100, height: 80 }),
      nodes: [],
      ports: [],
      labels: [],
      transitions: [],
    })
    yield* client.send.GeometryComputed({ generation: 1, geometry })
    const stale = yield* read
    expect(stale).toMatchObject({
      inspectorMode: "JSON",
      paintMode: "observed",
      inspectorWidthPercent: 41,
      anatomyId: id.value,
      focusedId: id.value,
      layout: geometry,
      availability: "CatchingUp",
      acceptedEvents: [],
    })
    expect(stale.inspection).toBe(before.inspection)
    yield* dispatch(new Command.CloseAnatomy())
    yield* dispatch(new Command.ClearFocus())
    expect(yield* read).toMatchObject({ anatomyId: null, focusedId: null })
    expect(errors).toHaveLength(1)
    rows = data.rows
    expect((yield* read).availability).toBe("Ready")
    rows = data.rows.slice(2)
    expect((yield* read).availability).toBe("CatchingUp")
    expect(errors).toHaveLength(2)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("checks pinned neighborhoods and releases a distant scroll request after returning live", () =>
  Effect.gen(function* () {
    const { client, data, controller } = yield* open
    const tick = data.rows[2]!
    const at = (seq: number): ReadModel.InspectStepRow => ({
      ...tick,
      seq,
      snapshot: { ...tick.snapshot, seq },
      provenance: {
        _tag: "ExternalAdmission",
        admissionId: JSON.stringify([chart.name, tick.instanceId, seq]),
      },
    })
    const cursor = requireNode(workbenchCursor(yield* client.snapshot))
    const hooks = { onCommand: () => {} }
    expect(
      projectWorkbench(
        { ...cursor, retainedStartSeq: 2, liveHeadSeq: 5, selectedSeq: 2, pinned: true },
        { ...data, rows: [data.rows[1]!, at(5)] },
        hooks,
      ),
    ).toMatchObject({ _tag: "Failure", failure: { reason: "InvalidWindow", seq: 3 } })
    yield* client.send.CoherentHeadResolved({ seq: 500, retainedStartSeq: 1 })
    yield* controller.dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    yield* controller.dispatch(new Command.RequestWindow({ fromSeq: 10, toSeq: 20 }))
    const scrolled = requireNode(workbenchCursor(yield* client.snapshot))
    const page = [data.rows[1]!, ...Array.from({ length: 11 }, (_, i) => at(i + 10)), at(500)]
    expect(Result.isSuccess(projectWorkbench(scrolled, { ...data, rows: page }, hooks))).toBe(true)
    yield* controller.dispatch(new Command.ReturnToLive())
    yield* client.awaitPresent(W.chart.at(W.FollowingHead))
    const live = requireNode(workbenchCursor(yield* client.snapshot))
    expect(live.requestedWindow).toBeNull()
    const rows = Array.from({ length: 49 }, (_, i) => at(i + 452))
    expect(Result.isSuccess(projectWorkbench(live, { ...data, rows }, hooks))).toBe(true)
    expect(projectWorkbench(live, { ...data, rows: rows.slice(1) }, hooks)).toMatchObject({
      _tag: "Failure",
      failure: { reason: "InvalidWindow", seq: 452 },
    })
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("resumes the live neighborhood after an append and detects a missing prefix", () =>
  Effect.gen(function* () {
    const { client, subject, data } = yield* open
    for (let i = 3; i < 60; i++) yield* subject.send.Tick()
    const diary = (yield* subject.timeline()).entries.map((row) =>
      ReadModel.inspectStepRow({ instanceId: subject.id, chartName: chart.name }, row),
    )
    let rows = [...diary.slice(0, 3), diary[58]!]
    const { read, dispatch } = yield* bindWorkbenchChart(client, () => ({ ...data, rows }))
    yield* client.send.CoherentHeadResolved({ seq: 59, retainedStartSeq: 1 })
    yield* dispatch(new Command.RequestWindow({ fromSeq: 1, toSeq: 3 }))
    expect(yield* read).toMatchObject({ selectedSeq: 59, availability: "Ready" })
    rows = diary.slice(-49)
    yield* client.send.CoherentHeadResolved({ seq: 60, retainedStartSeq: 1 })
    expect(yield* read).toMatchObject({ selectedSeq: 60, availability: "Ready" })
    rows = rows.slice(1)
    expect(yield* read).toMatchObject({
      availability: "CatchingUp",
      historyError: expect.stringContaining("Gap in history at #12"),
    })
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("never treats pruned scroll requests or unrelated pages as evidence of coverage", () =>
  Effect.gen(function* () {
    const { client, subject, data } = yield* open
    yield* subject.send.Tick()
    const diary = (yield* subject.timeline()).entries.map((row) =>
      ReadModel.inspectStepRow({ instanceId: subject.id, chartName: chart.name }, row),
    )
    const hooks = { onCommand: () => {} }
    const pruned = { fromSeq: 1, toSeq: 1 }
    const future = { fromSeq: 5, toSeq: 6 }
    for (const pinned of [false, true]) {
      yield* client.send.CoherentHeadResolved({ seq: 4, retainedStartSeq: 1 })
      if (pinned) {
        yield* client.send.SelectMacrostep({ seq: 2 })
        yield* client.awaitPresent(W.chart.at(W.Resolved))
      }
      yield* client.send.RequestWindow(pruned)
      yield* client.send.CoherentHeadResolved({ seq: 4, retainedStartSeq: 2 })
      const cursor = requireNode(workbenchCursor(yield* client.snapshot))
      expect(cursor.requestedWindow).toBeNull()
      const rows = pinned ? [diary[1]!, diary[3]!] : [diary[3]!]
      const failure = { _tag: "Failure", failure: { reason: "InvalidWindow" } }
      for (const requestedWindow of [null, pruned, future]) {
        expect(projectWorkbench({ ...cursor, requestedWindow }, { ...data, rows }, hooks)).toMatchObject({
          _tag: "Failure",
          failure: { reason: "InvalidWindow", seq: pinned ? 3 : 2 },
        })
      }
      for (const pages of [[pruned], [future], [pruned, future], [{ fromSeq: 3, toSeq: 3 }]]) {
        expect(projectWorkbench(cursor, { ...data, rows: diary, pages }, hooks)).toMatchObject(failure)
      }
      const requestedWindow = { fromSeq: 2, toSeq: 3 }
      const pages = [{ fromSeq: cursor.selectedSeq, toSeq: cursor.selectedSeq }, pruned]
      expect(
        projectWorkbench({ ...cursor, requestedWindow }, { ...data, rows, pages }, hooks),
      ).toMatchObject(failure)
      expect(
        Result.isSuccess(
          projectWorkbench({ ...cursor, requestedWindow }, { ...data, rows: diary, pages }, hooks),
        ),
      ).toBe(true)
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("checks continuity within each fetched page of a sparse diary", () =>
  Effect.gen(function* () {
    const { client, data, subject } = yield* open
    for (let i = 0; i < 7; i++) yield* subject.send.Tick()
    const diary = (yield* subject.timeline()).entries.map((row) =>
      ReadModel.inspectStepRow({ instanceId: subject.id, chartName: chart.name }, row),
    )
    const pages = [
      { fromSeq: 1, toSeq: 3 },
      { fromSeq: 6, toSeq: 8 },
    ]
    const rows = [...diary.slice(0, 3), ...diary.slice(5, 8), diary[9]!]
    const cursor = {
      ...requireNode(workbenchCursor(yield* client.snapshot)),
      pinned: true,
      selectedSeq: 2,
      liveHeadSeq: 10,
    }
    const project = (input: typeof rows) =>
      projectWorkbench(cursor, { ...data, rows: input, pages }, { onCommand: () => {} })
    expect(Result.getOrThrow(project(rows)).rows.map((row) => row.seq)).toEqual([1, 2, 3, 6, 7, 8, 10])
    for (const missing of [1, 3, 6, 7, 8]) {
      expect(project(rows.filter((row) => row.seq !== missing))).toMatchObject({
        _tag: "Failure",
        failure: { reason: "InvalidWindow", seq: missing },
      })
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("shows nothing from a window that mixes two machines", () =>
  Effect.gen(function* () {
    const { client, data, controller, fork } = yield* open
    const foreign = (yield* chart.client)(Statechart.id("task-2"))
    yield* foreign.start()
    yield* foreign.send.Begin()
    yield* foreign.send.Cancel()
    const other = (yield* foreign.timeline()).entries.map((row) =>
      ReadModel.inspectStepRow({ instanceId: foreign.id, chartName: chart.name }, row),
    )
    yield* controller.dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    yield* fork.open(1)
    const foreignHead = requireNode(other[2])
    // Anonymous rows still name their machine in the admission.
    const { chartName: _chart, instanceId: _instance, ...anonymous } = foreignHead
    const mixed = [...data.rows.slice(0, 2), foreignHead]
    const target = { chartName: chart.name, instanceId: "task-1" }
    const counts = (rows: readonly ReadModel.InspectStepRow[]) =>
      Result.getOrThrow(
        ReadModel.projectTemporalIndex({ model, rows, retainedStartSeq: 1, coherentHeadSeq: 3 }),
      )
    // Both rows outside the visible page carry only an admission.
    const far = { ...anonymous, seq: 900, snapshot: { ...anonymous.snapshot, seq: 900 } }
    const acceptedEvents = [new ReadModel.AcceptedEventFact({ tag: "Cancel", candidates: [] })]
    const { provenance } = foreignHead
    if (provenance._tag !== "ExternalAdmission") throw new Error("Expected an admission")
    const admission = { ...provenance, admissionId: JSON.stringify([chart.name, "task-2", 900]) }
    const windows = [
      { rows: mixed },
      { rows: [...data.rows.slice(0, 2), { ...anonymous, seq: 3 }] },
      { rows: other },
      { rows: data.rows.slice(0, 2) },
      { rows: [...data.rows, { ...far, provenance: admission }] },
      { temporalIndex: counts(other) },
      {
        temporalIndex: Result.getOrThrow(
          ReadModel.projectTemporalIndex({
            model,
            rows: data.rows.slice(1),
            retainedStartSeq: 2,
            coherentHeadSeq: 3,
          }),
        ),
      },
      { rows: [data.rows[1]!, data.rows[0]!, data.rows[2]!] },
      {
        coherentHead: {
          chartName: chart.name,
          instanceId: "task-2",
          seq: 3,
          snapshot: foreignHead.snapshot,
        },
      },
      { coherentHead: { ...target, seq: 2, snapshot: data.rows[1]!.snapshot } },
      { coherentHead: { ...target, chartName: "Other", seq: 3, snapshot: data.rows[2]!.snapshot } },
      // A stored checkpoint. Only its own number says which step it is for.
      {
        coherentHead: {
          chartName: chart.name,
          instanceId: "task-1",
          seq: 2,
          status: "running" as const,
          head: {},
        },
      },
      {
        temporalIndex: Result.getOrThrow(
          ReadModel.projectTemporalIndex({
            model,
            rows: data.rows.slice(0, 2),
            retainedStartSeq: 1,
            coherentHeadSeq: 2,
          }),
        ),
      },
    ]
    for (const model of [data.model, edited])
      for (const window of windows) {
        const errors: unknown[] = []
        let reads = 0
        const bound = yield* bindWorkbenchChart(
          client,
          () => {
            reads++
            return { ...data, model, outbox: [], acceptedEvents, ...window }
          },
          { fork, onSend: () => {}, onError: (cause) => errors.push(Cause.squash(cause)) },
        )
        const views = [yield* bound.read, Option.getOrThrow(yield* Stream.runHead(bound.changes))]
        for (const view of views) {
          expect(view).toMatchObject({
            rows: [],
            totalRetainedCount: 0,
            acceptedEvents: [],
            inspection: null,
            unavailable: "History",
          })
          for (const key of ["activeFork", "comparison", "live", "outbox", "signals", "temporalIndex"])
            expect(view).not.toHaveProperty(key)
        }
        expect(errors).toHaveLength(1)
        expect(reads).toBe(2)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { host, get } = yield* mount(requireNode(views[0]))
            expect(host.textContent).not.toContain("Cancelled · ")
            expect(host.querySelectorAll('[role="option"]')).toHaveLength(0)
            expect(host.querySelector(".mw-fork")).toBeNull()
            expect(get('.mw-controls button[type="submit"]').hasAttribute("disabled")).toBe(true)
            expect(get(".mw-fork-here").hasAttribute("disabled")).toBe(true)
            const shown = "Cannot show this history"
            expect(get(".mw-status .mw-status-group").textContent).toBe("NOT LIVE" + shown)
            expect(get('[role="tabpanel"]').textContent).toBe(shown + ".")
            // No step number, count or last known head came from a checked window.
            for (const unseen of host.querySelectorAll("style, .mw-target[hidden]")) unseen.remove()
            expect(host.textContent).not.toMatch(/#\d|retained|Last known|Awaiting|Waiting/)
          }),
        )
      }
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("compares a step only with a predecessor from its own machine", () =>
  Effect.gen(function* () {
    const { client, data } = yield* open
    const foreign = (yield* chart.client)(Statechart.id("task-2"))
    yield* foreign.start()
    yield* foreign.send.Begin()
    const target = { chartName: chart.name, instanceId: foreign.id }
    const other = (yield* foreign.timeline()).entries.map((row) => ReadModel.inspectStepRow(target, row))
    // Without its names, a row still names its machine in the admission.
    const { chartName: _chart, instanceId: _instance, ...anonymous } = requireNode(other[1])
    for (const [predecessor, available] of [
      [data.rows[1], true],
      [other[1], false],
      [anonymous, false],
    ] as const) {
      const { read } = yield* bindWorkbenchChart(client, () => ({
        ...data,
        rows: data.rows.slice(2),
        pages: [{ fromSeq: 3, toSeq: 3 }],
        predecessor: requireNode(predecessor),
      }))
      const { result } = requireNode((yield* read).inspection).views.step
      expect(result.predecessorAvailable).toBe(available)
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("keeps the previous page's actions and outbox out of an empty Workbench", () =>
  Effect.gen(function* () {
    const { data } = yield* open
    const client = (yield* W.chart.client)(Statechart.id("next-workbench"))
    yield* client.start()
    yield* client.awaitPresent(W.chart.at(W.Ready))
    const temporalIndex = Result.getOrThrow(
      ReadModel.projectTemporalIndex({ ...data, retainedStartSeq: 1, coherentHeadSeq: 3 }),
    )
    const acceptedEvents = [new ReadModel.AcceptedEventFact({ tag: "Cancel", candidates: [] })]
    const outbox = [
      { id: "one", kind: "Emit", destination: "old", status: "pending" as const, attempts: 0, seq: 3 },
    ]
    const { read } = yield* bindWorkbenchChart(
      client,
      () => ({ ...data, className: "bench", acceptedEvents, outbox, temporalIndex }),
      { onSend: () => {} },
    )
    const empty = yield* read
    expect(empty).toMatchObject({ className: "bench", liveHeadSeq: 0, acceptedEvents: [], rows: [] })
    expect(empty.unavailable).toBeUndefined()
    expect(empty).not.toHaveProperty("temporalIndex")
    expect(empty).not.toHaveProperty("outbox")
    const { get } = yield* mount(empty)
    expect(get('.mw-controls button[type="submit"]').hasAttribute("disabled")).toBe(true)
    yield* client.send.CoherentHeadResolved({ seq: 3, retainedStartSeq: 1 })
    expect(yield* read).toMatchObject({ acceptedEvents, temporalIndex, outbox })
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("offers no events for a machine that has ended, even when the host supplies some", () =>
  Effect.gen(function* () {
    const { client, subject, data } = yield* open
    const acceptedEvents = [new ReadModel.AcceptedEventFact({ tag: "Cancel", candidates: [] })]
    const running = yield* bindWorkbenchChart(client, () => ({ ...data, acceptedEvents }))
    expect((yield* running.read).acceptedEvents).toEqual(acceptedEvents)
    yield* subject.interrupt
    const rows = (yield* subject.timeline()).entries.map((row) =>
      ReadModel.inspectStepRow({ chartName: chart.name, instanceId: subject.id }, row),
    )
    yield* client.send.CoherentHeadResolved({ seq: 4, retainedStartSeq: 1 })
    const ended = yield* bindWorkbenchChart(client, () => ({ ...data, rows, acceptedEvents }))
    const view = yield* ended.read
    expect(view.rows).toHaveLength(4)
    expect(view.acceptedEvents).toEqual([])
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("announces why a step or a history cannot be shown, and keeps saying it on a phone", () =>
  Effect.gen(function* () {
    const { root, get } = yield* mount(input())
    const status = get('.mw-status [role="status"]')
    expect(status.textContent).toBe("Ready")
    for (const [change, text] of [
      [{ unavailable: "Step" }, "Cannot show this step"],
      [{ unavailable: "Step", availability: "Reconnecting" }, "Cannot show this step · Reconnecting"],
      [{ unavailable: "History", availability: "CatchingUp" }, "Cannot show this history"],
      [{ availability: "OwnerDeposed" }, "OwnerDeposed"],
      [{}, "Ready"],
    ] as const) {
      root.setProps(input(change))
      yield* frame
      // A screen reader only announces a change inside an element it knows.
      expect(get('.mw-status [role="status"]')).toBe(status)
      expect(status.textContent).toBe(text)
      // Narrow screens hide this one.
      expect(get(".mw-status").querySelector(".mw-meta")?.textContent ?? "").not.toContain("Cannot show")
    }
  }),
)

it.effect("stops playback at a pruned step and follows the next checked head", () =>
  Effect.gen(function* () {
    const { client, subject } = yield* open
    const history = Effect.map(subject.timeline(), ({ entries }) =>
      entries.map((row) =>
        ReadModel.inspectStepRow({ instanceId: subject.id, chartName: chart.name }, row),
      ),
    )
    let rows = yield* history
    const { changes, dispatch } = yield* bindWorkbenchChart(
      client,
      () => ({ model, referenceTime: DateTime.makeUnsafe(0), rows }),
      { onError: () => {} },
    )
    const shown = Effect.map(Stream.runHead(changes), Option.getOrThrow)
    const head = Effect.fnUntraced(function* (seq: number, retainedStartSeq: number) {
      rows = yield* history
      yield* client.send.CoherentHeadResolved({ seq, retainedStartSeq })
    })
    yield* subject.send.Tick()
    yield* subject.send.Tick()
    yield* head(5, 1)
    yield* dispatch(new Command.SelectMacrostep({ seq: 2 }))
    yield* client.awaitPresent(W.chart.at(W.Resolved))
    yield* dispatch(new Command.PlayTimeline())
    yield* TestClock.adjust(W.PLAYBACK_CADENCE_MILLIS)
    expect(yield* shown).toMatchObject({ selectedSeq: 3, playing: true })
    yield* head(5, 5)
    yield* TestClock.adjust(W.PLAYBACK_CADENCE_MILLIS)
    expect(yield* shown).toMatchObject({
      selectedSeq: 5,
      playing: false,
      historyError: "Step #3 was pruned",
    })
    yield* head(5, 5)
    expect(yield* shown).toMatchObject({ selectedSeq: 5, playing: false, pinned: false })
    yield* subject.send.Tick()
    yield* head(6, 5)
    expect(yield* shown).toMatchObject({ selectedSeq: 6, playing: false, pinned: false })
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("keeps keyboard focus when anatomy covers the inspector, and gives it back on close", () =>
  Effect.gen(function* () {
    const { controller } = yield* open
    const commands: Command.WorkbenchCommand[] = []
    const p: WorkbenchInput = {
      ...(yield* controller.read),
      onCommand: (command) => {
        commands.push(command)
      },
    }
    const { root, get, key } = yield* mount(p)
    const opener = get('.mw-tree [aria-label="Inspect Working"]')
    opener.focus()
    opener.click()
    yield* frame
    expect(commands.map((command) => command._tag)).toEqual(["OpenAnatomy"])
    root.setProps({ ...p, anatomyId: "state:Working" })
    yield* frame
    expect(document.activeElement).toBe(get(".mw-anatomy .mw-close"))
    key("Escape", get(".mw-anatomy .mw-close"))
    expect(commands.at(-1)).toEqual(new Command.CloseAnatomy())
    root.setProps(p)
    yield* frame
    expect(document.activeElement).toBe(opener)

    // A live update can remove that button while anatomy is open.
    opener.click()
    root.setProps({ ...p, anatomyId: "state:Working" })
    yield* frame
    root.setProps({ ...p, anatomyId: "state:Working", inspection: null })
    yield* frame
    expect(opener.isConnected).toBe(false)
    root.setProps({ ...p, inspection: null })
    yield* frame
    expect(document.activeElement).toBe(get('[role="tab"][aria-selected="true"]'))

    // Opened from outside the inspector, focus is still usable where it was.
    const list = get(".mw-diary")
    list.focus()
    root.setProps({ ...p, anatomyId: "state:Working" })
    yield* frame
    expect(document.activeElement).toBe(list)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect(
  "claims LIVE only while connected, and says nothing about an outbox the host never supplied",
  () =>
    Effect.gen(function* () {
      const p = input({ pinned: false, selectedSeq: 10000, onSend: () => {} })
      const { root, host, get } = yield* mount(p)
      expect(get(".mw-target").textContent).toBe("Targets LIVE head (#10000)")
      const badges = () => [...host.querySelectorAll(".mw-badge")].map((badge) => badge.textContent)
      expect(badges()).toEqual(["LIVE", "LIVE"])
      expect(host.querySelector(".mw-outbox")).toBeNull()
      root.setProps({ ...p, availability: "Reconnecting", outbox: [] })
      yield* frame
      expect(badges()).toEqual(["NOT LIVE", "NOT LIVE"])
      expect(host.querySelector('.mw-badge[data-live="true"]')).toBeNull()
      expect(get(".motive-wb").dataset.live).toBe("false")
      expect(get(".mw-target").textContent).toBe("Last known head (#10000)")
      expect(get(".mw-outbox").textContent).toContain("No deliveries.")
      expect(host.querySelector(".mw-main > .mw-outbox")).toBeNull()
      const item = {
        id: "42",
        destination: "Customer",
        seq: 1,
        kind: "Send",
        status: "pending" as const,
        attempts: 0,
      }
      root.setProps({ ...p, outbox: [item] })
      yield* frame
      expect(get(".mw-main > .mw-diary + .mw-outbox").textContent).toContain("pending")
      expect(get(".mw-controls .mw-outbox").textContent).toContain("pending")
      root.setProps({ ...p, outbox: [] })
      yield* frame
      expect(host.querySelector(".mw-main > .mw-outbox")).toBeNull()
    }),
)

it("ships a scoped responsive theme and has no Node imports in any browser source", () => {
  const source = join(import.meta.dirname, "../src")
  const files = readdirSync(source, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.(?:ts|cts)$/.test(file),
  )
  expect(files.length).toBeGreaterThan(10)
  for (const file of files)
    expect(readFileSync(join(source, file), "utf8")).not.toMatch(
      /(?:from\s+|(?:import|require)\s*\(?\s*)["']node:/,
    )
  for (const rule of [
    "oklch(",
    "--motive-",
    "tabular-nums lining-nums",
    "prefers-reduced-motion",
    "max-width: 768px",
    "overflow-wrap: anywhere",
    "min-inline-size: 0",
    ":focus-visible",
  ])
    expect(workbenchStyles).toContain(rule)
  expect(workbenchStyles).not.toMatch(/transition:\s*all|@keyframes/)
})
