import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Schema } from "effect"
import { Html, HtmlServer } from "effect/ui/html"
import { Window } from "happy-dom"
import ts from "typescript-ts6"
import { describe, expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { analyzeBrowserChartStyle } from "../src/playground/diagnostics.js"
import { resolvePlaygroundExamples } from "../src/playground/PlaygroundExamples.js"
import { initialPlaygroundPanel, PlaygroundSimulator } from "../src/playground/PlaygroundPage.js"
import {
  createSandboxSession,
  type SandboxCommand,
  type SandboxSnapshot,
} from "../src/playground/sandboxWorker.js"
import { buildSearchIndex } from "../src/search/index.js"

const catalog = createSiteCatalog()
const examples = resolvePlaygroundExamples(catalog)
const source = (id: string) => catalog.getPlaygroundExample(id)!.sourceCode

function session(code: string) {
  const javascript = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText
  const run = createSandboxSession()
  function step(command: SandboxCommand) {
    const result = run(command)
    expect(result.error).toBeUndefined()
    expect(result.status).not.toBe("Invalid")
    return result
  }
  const initial = step({ type: "load", javascript, instanceId: "playground-test" })
  const send = (tag: string, fields = {}) => step({ type: "send", tag, fields })
  const advance = (milliseconds: number) => step({ type: "advance", milliseconds })
  return { initial, run, step, send, advance }
}

describe("Playground instructions", () => {
  it("opens the three original call programs independently of the placement bench", () => {
    for (const id of ["compound-states-01", "compound-states-02", "compound-states-03"]) {
      const item = catalog.getPlaygroundExample(id)!
      expect(item.beatId).toBeUndefined()
      expect(item).toMatchObject({
        lessonId: "state-modeling/compound-states",
        filename: "compound-states.ts",
        mode: "browser",
      })
      expect(
        catalog.getLesson(item.lessonId!)!.proseSections.find((section) => section.id === item.lessonAnchor)
          ?.headingAlias,
      ).toBe("beat-" + id.at(-1))
      const { send } = session(item.sourceCode)
      const connected = send("Connect")
      expect(connected.activePaths).toEqual(
        id === "compound-states-01" ? ["", "Live"] : ["", "Connected", "Connected.Live"],
      )
      const outside = id === "compound-states-03"
      const before = send(outside ? "DropNetwork" : "Mute")
      expect(send("HangUp")).toMatchObject(
        outside
          ? { activePaths: ["", "Reconnecting"], seq: before.seq }
          : { activePaths: ["", "Idle"], seq: before.seq + 1 },
      )
    }
  })

  it("keeps the three timer programs available independently of lesson steps", () => {
    for (const id of ["timers-and-arm-01", "timers-and-arm-02", "timers-and-arm-03"]) {
      const item = catalog.getPlaygroundExample(id)!
      expect(item.beatId).toBeUndefined()
      expect(item.lessonId).toBe("time/timers-and-arm")
      expect(item.summary).toContain("BeginWaiting")
    }
    const { send } = session(source("timers-and-arm-01"))
    send("BeginWaiting")
    expect(send("Expire")).toMatchObject({ activePaths: ["", "Expired"], now: 0, runningTimers: [] })
  })

  it("keeps a spent targetless timer spent after two partial advances and a third step", () => {
    const { initial, send, advance } = session(source("timers-and-arm-02"))
    expect(initial).toMatchObject({ hasTimers: true, runningTimers: [], now: 0 })
    const waiting = send("BeginWaiting")
    expect(advance(800)).toMatchObject({
      now: 800,
      seq: waiting.seq,
      activePaths: ["", "Waiting"],
      runningTimers: [{ remaining: 800 }],
    })
    const spent = advance(800)
    expect(spent).toMatchObject({
      now: 1600,
      seq: waiting.seq + 1,
      activePaths: ["", "Waiting"],
      runningTimers: [],
      hasTimers: true,
    })
    expect(spent.trace.at(-1)?.outcome).toBe("Step")
    const later = advance(800)
    expect(later).toMatchObject({
      now: 2400,
      seq: spent.seq,
      runningTimers: [],
      activePaths: spent.activePaths,
    })
    expect(later.trace.at(-1)?.outcome).toBe("Noop")
  })

  it("can complete halfway through the wait or expire on a fresh run", () => {
    const { send, advance, step } = session(source("timers-and-arm-03"))
    send("BeginWaiting")
    advance(800)
    const done = send("Complete")
    expect(done).toMatchObject({ activePaths: ["", "Completed"], runningTimers: [] })
    expect(advance(1000)).toMatchObject({ now: 1800, activePaths: done.activePaths, seq: done.seq })
    expect(step({ type: "reset" }).now).toBe(0)
    send("BeginWaiting")
    expect(advance(1600).activePaths).toContain("Expired")
  })

  it("restarts for the full duration at 600 ms", () => {
    const { send, advance } = session(source("restart-and-cancel-01"))
    const old = send("BeginWaiting").runningTimers[0]!
    expect(advance(600).runningTimers[0]?.remaining).toBe(1000)
    const restarted = send("RestartDeadline").runningTimers[0]!
    expect(restarted.ref).not.toBe(old.ref)
    expect(restarted).toMatchObject({ remaining: 1600, deadline: 2200 })
    expect(advance(1600)).toMatchObject({ now: 2200, activePaths: ["", "Expired"] })
  })

  it("can advance the empty clock and rearm after cancellation", () => {
    const { send, advance } = session(source("restart-and-cancel-02"))
    send("BeginWaiting")
    const cancelled = send("CancelDeadline")
    expect(cancelled).toMatchObject({ hasTimers: true, runningTimers: [] })
    expect(advance(1600)).toMatchObject({ seq: cancelled.seq, now: 1600, activePaths: ["", "Waiting"] })
    expect(send("RestartDeadline").runningTimers).toMatchObject([{ remaining: 1600, deadline: 3200 }])
  })

  it("rejects invalid durations on either branch without changing the clock", () => {
    const { step, run, advance } = session(source("timers-and-arm-02"))
    expect(advance(0).now).toBe(0)
    expect(advance(17.5).now).toBe(17.5)
    for (const type of ["advance", "forkAdvance"] as const) {
      if (type === "forkAdvance") step({ type: "forkAt", seq: 1 })
      for (const milliseconds of [-1, Infinity, NaN]) {
        const result = run({ type, milliseconds })
        expect(result.error).toMatch(/milliseconds/u)
        expect((result.fork ?? result).now).toBe(17.5)
      }
    }
  })

  it("exposes retention timers even before a provider holds a key", () => {
    const { initial, step, advance } = session(source("expiration-and-acknowledgement-01"))
    expect(initial).toMatchObject({ runningTimers: [], hasTimers: true })
    const ready = step({ type: "resolve", ref: initial.runningWork[0]!.ref, payload: { code: "code-1" } })
    expect(advance(99).seq).toBe(ready.seq)
    expect(advance(1).seq).toBe(ready.seq + 1)
  })

  it("preserves the remaining retention interval when forking between provider expirations", () => {
    const { initial, step, advance, send } = session(source("expiration-and-acknowledgement-03"))
    step({ type: "resolve", ref: initial.runningWork[0]!.ref, payload: { code: "first" } })
    advance(20)
    const second = send("Again")
    const ready = step({ type: "resolve", ref: second.runningWork[0]!.ref, payload: { code: "second" } })
    const live = advance(100)
    expect(live.seq).toBe(ready.seq + 2)
    const fork = step({ type: "forkAt", seq: ready.seq + 1 }).fork!
    expect(fork.now).toBe(100)
    expect(step({ type: "forkAdvance", milliseconds: 19 }).fork?.seq).toBe(fork.seq)
    expect(step({ type: "forkAdvance", milliseconds: 1 }).fork?.seq).toBe(fork.seq + 1)
  })

  it("rounds advances below half a nanosecond like the simulator", () => {
    const { advance, send } = session(source("timers-and-arm-02"))
    expect(advance(0.0000004).now).toBe(0)
    expect(send("BeginWaiting")).toMatchObject({ now: 0, runningTimers: [{ deadline: 1600 }] })
  })

  it.each(["account-01", "account-02", "account-03"])(
    "prepares %s without rewinding a late review",
    (id) => {
      const { advance, step } = session(source(id))
      const before = advance(1_200_000)
      const now = Date.parse("2026-09-08T10:20:00Z")
      expect(before).toMatchObject({ now, runningTimers: [{ remaining: 600_000 }] })
      const after = step({ type: "prepare" })
      expect(after.now).toBe(now)
      expect(after.trace.at(-1)?.at).toBe(now)
      expect(after.runningTimers).toMatchObject([
        { deadline: before.runningTimers[0]!.deadline, remaining: 600_000 },
      ])
      expect(advance(600_000).runningTimers).toEqual([])
    },
  )

  it("retains an absolute review deadline through migration", () => {
    const code = source("account-01")
      .replaceAll("Timer.relative", "Timer.absolute")
      .replace('Review: "30 minutes"', 'Review: DateTime.makeUnsafe("2026-09-08T10:30:00Z")')
    const { step, advance } = session(code)
    const prepared = step({ type: "prepare" })
    expect(prepared.runningTimers).toMatchObject([
      { deadline: Date.parse("2026-09-08T10:30:00Z"), remaining: 1080000 },
    ])
    expect(advance(1080000).runningTimers).toEqual([])
  })

  it("approves the order and resolves both Gateway occurrences independently", () => {
    const order = session(source("emit-02"))
    expect(order.initial.hasTimers).toBe(false)
    expect(order.send("Approve", { orderId: "order-1" }).activePaths).toContain("Approved")
    const { step, initial } = session(source("ports-03"))
    const [deposit, balance] = initial.runningWork
    expect(initial.runningWork.map((w) => w.label)).toEqual(["Deposit", "Balance"])
    const next = step({ type: "resolve", ref: deposit!.ref, payload: "deposit-1" })
    expect(next.runningWork).toEqual([balance])
    expect(step({ type: "resolve", ref: balance!.ref, payload: "balance-2" }).runningWork).toEqual([])
  })

  it("distinguishes two Pulse placements when firing one timer", () => {
    const { initial, step } = session(source("repeated-placements-and-occurrence-identity-03"))
    const left = initial.runningTimers.find((t) => t.label === "Left.Waiting.Pulse")!
    const next = step({ type: "fireTimer", ref: left.ref })
    expect(next.activePaths).toContain("Left.Lit")
    expect(next.runningTimers).toMatchObject([{ label: "Right.Waiting.Pulse" }])
  })
})

describe("intermediate timer forks", () => {
  it("forks at the pinned commit even when its advance ended a second later", () => {
    const { advance, send, step } = session(source("virtual-time-03"))
    advance(4000)
    send("RestartRight")
    expect(advance(2000)).toMatchObject({ seq: 3, runningTimers: [{ remaining: 3000 }] })
    expect(advance(3000).activePaths).toContain("Right.RightExpired")
    const pinned = step({ type: "selectStep", seq: 3 }).pinned!
    expect(pinned).toMatchObject({
      seq: 3,
      now: Date.parse("2026-01-01T09:00:05Z"),
      runningTimers: [{ label: "RightDeadline", remaining: 4000 }],
    })
    const fork = step({ type: "forkAt", seq: 3 }).fork!
    expect(fork.now).toBe(pinned.now)
    expect(fork.runningTimers).toEqual(pinned.runningTimers)
    expect(step({ type: "forkAdvance", milliseconds: 3000 }).fork?.runningTimers).toMatchObject([
      { remaining: 1000 },
    ])
    expect(step({ type: "forkAdvance", milliseconds: 1000 }).fork?.activePaths).toContain(
      "Right.RightExpired",
    )
  })

  it("restarts Right for five seconds after Left expired at the same instant", () => {
    const { initial, advance, step } = session(source("virtual-time-03"))
    const live = advance(5000)
    expect(live.activePaths).toContain("Right.RightExpired")
    const middle = live.steps.find(
      (s) => s.paths.includes("Left.LeftExpired") && s.paths.includes("Right.RightWaiting"),
    )!
    const forked = step({ type: "forkAt", seq: middle.seq })
    expect(forked.fork?.runningTimers).toMatchObject([{ label: "RightDeadline", remaining: 0 }])
    const restarted = step({ type: "forkSend", tag: "RestartRight" })
    expect(restarted.fork?.runningTimers).toMatchObject([
      { remaining: 5000, deadline: initial.now + 10000 },
    ])
    expect(restarted.fork?.runningTimers[0]?.ref).not.toBe(forked.fork?.runningTimers[0]?.ref)
    const expired = step({ type: "forkAdvance", milliseconds: 5000 })
    expect(expired.fork?.activePaths).toContain("Right.RightExpired")
    expect(expired.fork?.now).toBe(initial.now + 10000)
    expect(step({ type: "closeFork" })).toEqual(live)
  })

  const keyed = `import { Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { DateTime, Schema } from "effect"
const Restart = Schema.TaggedStruct("Restart", {})
const Ticks = Timer.relative("Tick").each("Ticks")
const rules = Rules.of<typeof Roster>()
class Roster extends State.Atomic<Roster>()("Roster") {
  static rules = rules(this, ({ arm, on }) => [
    arm(Ticks, () => ["a", "b", "c"]),
    on(Restart).restart(Ticks, () => "b"),
  ])
}
export const chart = Statechart.make(Roster, { accepts: Restart })
const delays = { a: 100, b: 400, c: 700 }
export const simulation = Simulator.make(chart, {
  startAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
  timers: Object.freeze({ Tick: ({ address, meta }) => delays[address.key] }),
})`
  it("keeps fractional absolute deadlines when rebuilding an intermediate commit", () => {
    const code = keyed
      .replace("Timer.relative", "Timer.absolute")
      .replace(
        "=> delays[address.key]",
        "=> DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => meta.receivedAt + delays[address.key] + 0.5)",
      )
    const { initial, advance, step } = session(code)
    advance(701)
    const fork = step({ type: "forkAt", seq: initial.seq + 1 }).fork!
    expect(fork.now).toBe(initial.now + 100.5)
    expect(fork.runningTimers).toMatchObject([
      { deadline: initial.now + 400.5, remaining: 300 },
      { deadline: initial.now + 700.5, remaining: 600 },
    ])
    expect(step({ type: "forkAdvance", milliseconds: 299.5 }).fork?.seq).toBe(fork.seq)
    expect(step({ type: "forkAdvance", milliseconds: 0.5 }).fork?.seq).toBe(fork.seq + 1)
  })

  it.each(["relative", "absolute"])(
    "restores each %s deadline and delegates later keyed restarts",
    (clock) => {
      const code =
        clock === "absolute"
          ? keyed
              .replace("Timer.relative", "Timer.absolute")
              .replace(
                "=> delays[address.key]",
                "=> DateTime.makeUnsafe(meta.receivedAt + delays[address.key])",
              )
          : keyed
      const { initial, advance, step } = session(code)
      const live = advance(700)
      expect(live.seq).toBe(initial.seq + 3)
      const fork = step({ type: "forkAt", seq: initial.seq + 1 }).fork!
      expect(fork.now).toBe(initial.now + 100)
      expect(fork.runningTimers).toMatchObject([
        { label: "Ticks[b]", remaining: 300, deadline: initial.now + 400 },
        { label: "Ticks[c]", remaining: 600, deadline: initial.now + 700 },
      ])
      const restarted = step({ type: "forkSend", tag: "Restart" }).fork!
      expect(restarted.runningTimers).toMatchObject([
        { label: "Ticks[b]", remaining: 400, deadline: initial.now + 500 },
        { label: "Ticks[c]", remaining: 600, deadline: initial.now + 700 },
      ])
      expect(step({ type: "forkAdvance", milliseconds: 400 }).fork?.runningTimers).toEqual([
        { ...fork.runningTimers[1], remaining: 200 },
      ])
      expect(step({ type: "closeFork" })).toEqual(live)
    },
  )
})

describe("Playground presentation", () => {
  it("keeps the SQLite migration in the picker after retiring the overview exercise", () => {
    expect(examples.filter((e) => e.section === "Versioning & Migrations").map((e) => e.id)).toEqual([
      "migration-commit-01",
      "account-01",
      "account-02",
      "account-03",
    ])
  })

  it("publishes the same actionable instructions in the picker, search and page head", async () => {
    const { records } = buildSearchIndex(catalog)
    expect(JSON.stringify(records)).not.toMatch(/w2[a-f]-[\w.-]+\.ts/u)
    const search = new Map(records.map((record) => [record.id, record.body]))
    const picker = new Map(examples.map((item) => [item.id, item.summary]))
    const window = new Window()
    try {
      expect(examples.filter((item) => item.mode === "host")).toHaveLength(6)
      for (const { id, summary, mode } of catalog.playgroundExamples) {
        expect(picker.get(id)).toBe(summary)
        expect(search.get("playground:" + id)).toBe(summary)
        expect(summary).not.toMatch(
          /switch handlers|unbound emit|choose (?:an|the) order ID|Gateway Layers|fire (?:the |a )?retired|switch to escalation|choose new attempt/iu,
        )
        const page = await Effect.runPromise(
          HtmlServer.renderToHtml(SiteApp, {
            catalog,
            initialRoute: SiteRoute.Playground({ search: { example: id } }),
            renderPlayground: () => ({ _tag: "Text", text: "" }),
          }),
        )
        expect(page.failures).toEqual([])
        window.document.head.innerHTML = page.head
        const meta = window.document.querySelector('meta[name="description"]')?.getAttribute("content")
        expect(meta).toBe(summary)
        if (mode !== "host") continue
        for (const text of [picker.get(id), search.get("playground:" + id), meta]) {
          expect(text).not.toMatch(
            /pause the desk|compare targets|reset|click|below (?:the )?editor|below shows|seven target|request one row|try a missing|reload the tab|lose the process|press the|toggle/iu,
          )
          expect(text).toMatch(/typecheck|typescript|copy|download/iu)
        }
      }
    } finally {
      await window.happyDOM.close()
    }
  }, 30000)

  function simulatorPage(id: string) {
    const example = examples.find((e) => e.id === id)!
    const window = new Window()
    async function render(snapshot: SandboxSnapshot) {
      const view = {
        ...initialPlaygroundPanel(),
        snapshot,
        runtimeMode: "indexeddb" as const,
        instanceId: snapshot.instanceId,
      }
      const page = Html.component({
        name: "SimulatorTest",
        model: Schema.Void,
        message: Schema.Never,
      }).make({
        init: () => undefined,
        update: () => undefined,
        view: (h) => PlaygroundSimulator(h, example, view, "light"),
      })
      const result = await Effect.runPromise(HtmlServer.renderToHtml(page, {}))
      expect(result.failures).toEqual([])
      window.document.body.innerHTML = result.html
      return window.document
    }
    return { ...session(example.sourceCode), render, window }
  }

  it.each(["ports-03", "expiration-and-acknowledgement-01", "review-02"])(
    "explains simulated work in forks even alongside other controls in %s",
    async (id) => {
      const { step, initial, render, window } = simulatorPage(id)
      try {
        const branch = step({ type: "forkAt", seq: initial.seq })
        expect(branch.fork?.runningWork).toHaveLength(id === "ports-03" ? 2 : 1)
        expect(branch.fork?.runningTimers).toEqual([])
        expect(branch.fork?.hasTimers).toBe(id === "expiration-and-acknowledgement-01")
        expect(Boolean(branch.fork?.acceptedEvents.length)).toBe(id === "review-02")
        const explanation = "This fork simulates Activities and child charts"
        const panel = (await render(branch)).querySelector(".pg-events")
        expect(panel?.textContent).toContain(explanation)
        expect(panel?.querySelectorAll(".pg-summary")).toHaveLength(1)
        expect(panel?.querySelector(".pg-work")).toBeNull()
        expect((await render(initial)).querySelector(".pg-events")?.textContent).not.toContain(explanation)
      } finally {
        await window.happyDOM.close()
      }
    },
  )

  it("does not promise results for a review already cancelled on live", async () => {
    const { initial, send, step, render, window } = simulatorPage("review-02")
    try {
      const cancelled = send("Cancel")
      expect(cancelled.activePaths).toContain("Cancelled")
      expect(cancelled.runningWork).toEqual([])
      const branch = step({ type: "forkAt", seq: initial.seq })
      expect(branch.fork?.runningWork).toHaveLength(1)
      const panel = (await render(branch)).querySelector(".pg-events")
      expect(panel?.querySelector(".pg-work")).toBeNull()
      expect(panel?.querySelector(".pg-summary")?.textContent).toContain(
        "Return to Live discards the fork. You can supply results only for work still pending on live.",
      )
      const restored = step({ type: "closeFork" })
      expect(restored).toEqual(cancelled)
      expect((await render(restored)).querySelector(".pg-work")).toBeNull()
    } finally {
      await window.happyDOM.close()
    }
  })

  it("renders the branch position, timeline, actions and inspector in reading order", async () => {
    const { send, step, render, window } = simulatorPage("restart-and-cancel-02")
    try {
      const live = await render(send("BeginWaiting"))
      expect(live.querySelector("[data-pg-instance]")?.textContent).toBe("IndexedDB · playgrou · Step #2")
      expect(live.querySelectorAll(".pg-time strong")).toHaveLength(1)
      for (const selector of [
        ".pg-timeline [data-pg-step]",
        '.pg-events [data-pg-action="fireTimer"]',
        '.pg-events [data-pg-action="advance"]',
        ".pg-inspector summary",
        ".pg-history .pg-facts",
        ".pg-trace",
      ])
        expect(live.querySelector(selector)).not.toBeNull()
      const pinned = await render(step({ type: "selectStep", seq: 1 }))
      expect(pinned.querySelector("[data-pg-instance]")?.textContent).toContain("Pinned #1")
      expect(pinned.querySelector(".pg-events")).toBeNull()
      step({ type: "forkAt", seq: 2 })
      const fork = await render(step({ type: "forkSend", tag: "CancelDeadline" }))
      expect(fork.querySelector("[data-pg-instance]")?.textContent).toBe("IndexedDB · playgrou · Fork #3")
      expect(
        fork.querySelector(".pg-history.pg-timeline + .pg-events + .pg-history.pg-inspector"),
      ).not.toBeNull()
      expect(fork.querySelectorAll(".pg-branches code")).toHaveLength(2)
      expect(fork.querySelector('[data-pg-fork-event="RestartDeadline"] button')).not.toBeNull()
      expect(fork.querySelector('[data-pg-action="advance"]')).toBeNull()
      expect(
        fork.querySelector(
          '[data-pg-advance] input[type="number"][name="milliseconds"][min="0"][step="any"]',
        ),
      ).not.toBeNull()
      expect(
        [...fork.querySelectorAll('[data-pg-action="advance-ms"]')].map((button) =>
          button.getAttribute("data-ms"),
        ),
      ).toEqual(["600", "800", "1600"])
    } finally {
      await window.happyDOM.close()
    }
  })
})

describe("browser chart style parity", () => {
  const cases = [
    [
      'class Panel extends ns.$Sub.État.as<Panel>()("Panel") { get label() { return label } }\nconst chart = Statechart.make(Panel)\nconst label = "ready"',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { static [Key]() {} }\nconst Key = Symbol()',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { static [Key] = 1 }\nconst Key = Symbol()',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { get [Key]() { return 1 } }\nconst Key = Symbol()',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { set [Key](Key: number) {} }\nconst Key = Symbol()',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { static map = { [Key]() {} } }\nconst Key = Symbol()',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { static map = { [Key]: 1 } }\nconst Key = Symbol()',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { get label() { return label } }\nconst chart = Statechart.make(Panel)\nconst label = "ready"',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { label() { return label } }\nconst chart = Statechart.make(Panel)\nconst label = "ready"',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { set label(value: string) { use(label, value) } }\nconst chart = Statechart.make(Panel)\nconst label = "ready"',
      ["CS1"],
    ],
    [
      'class Panel extends State.Atomic<Panel>()("Panel") { static map = { get label() { return label } } }\nconst chart = Statechart.make(Panel)\nconst label = "ready"',
      ["CS1"],
    ],

    ['const $Playback = Playback; export class Player extends $Playback.as<Player>()("Other") {}', ["CS4"]],
    ['const État = Playback; class Joueur extends État.as<Joueur>()("Autre") {}', ["CS4"]],
    ['class Player extends ns.$Sub.Playback.as<Player>()("Other") {}', ["CS4"]],
    ['class Player extends ((ns.État as typeof État)!).as<Player>()("Other") {}', ["CS4"]],
    ['class Player extends a["as"]<Player>()("Other") {}', []],
    ['class Player extends a?.as<Player>()("Other") {}', []],
    ['class Player extends a.as?.<Player>()("Other") {}', []],
    ['class Player extends (a?.as<Player>()("Other")) {}', []],
    ['class Player extends (a?.nested).as<Player>()("Other") {}', []],
    ['class Player extends (State?.Atomic<Player>()("Other")) {}', []],
    [
      'class Player extends State.Atomic<Player>()("Player") {}\nconst Late = Schema.TaggedStruct("Late", {})',
      ["CS1"],
    ],
    [
      'class Child extends State.Atomic<Child>()("Child") {}\nclass Parent extends State.Compound<Parent>()("Parent") { static states = States.make(() => [Child]) }',
      ["CS2"],
    ],
    [
      'const Other = Component.make(() => { class Player extends State.Atomic<Player>()("Player") {} return Player })',
      ["CS3"],
    ],
    [
      'class PlayerRoot extends État.as<PlayerRoot>()("PlayerRoot") { static /* readonly */ readonly rules = [] }',
      ["CS5", "CS6"],
    ],
    [
      'class Parent extends State.Compound<Parent>()("Parent") { static readonly states = States.make(() => [Parent?.Child]) }',
      ["CS6"],
    ],
    [
      'class Player extends State.Atomic<Player>()("Player") {}\nconst Late = Schema?.TaggedStruct("Late", {})',
      [],
    ],
    [
      'class Player extends State.Atomic<Player>()("Player") {}\nconst Late = Component["make"](() => Player)',
      [],
    ],
    [
      '/* in a block\n// @ts-expect-error */\nclass Player extends State.Atomic<Player>()("Other") {}',
      ["CS4"],
    ],
    [
      '// @ts-expect-error witness\r\nexport class PlayerRoot extends ns.État.as<PlayerRoot>()("Other") {}',
      [],
    ],
    ['class LegalWaiting extends State.Atomic<LegalWaiting, Brand.Brand<"Legal">>()("Waiting") {}', []],
    [
      'const Audit = Schema.TaggedStruct("Audit", {})\nclass AuditState extends State.Atomic<AuditState>()("Audit") {}',
      [],
    ],
    ["const Phone = Component.make(() => build().root)", ["CS3"]],
    ["const Phone = Component.make(() => { return build().root })", ["CS3"]],
    ["const Phone = Component.make(() => { return })", ["CS3"]],
  ] as const
  it.each(cases)("agrees with native diagnostics for %s", (text, expected) => {
    const native = analyzeChartStyleSource("example.ts", text)
    expect(native.map((d) => d.rule)).toEqual(expected)
    expect(analyzeBrowserChartStyle(text).map((d) => [d.code, d.line, d.column])).toEqual(
      native.map((d) => [d.rule, d.line, d.column]),
    )
  })
})
