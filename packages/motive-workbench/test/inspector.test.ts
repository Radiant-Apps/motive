// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import {
  compile,
  type Decision,
  Kernel,
  type ResourceProtocol,
  ResourceScheduling,
  type Snapshot,
} from "@radiantops/motive/driver"
import { Command, ReadModel } from "@radiantops/motive-ui"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import type { WorkbenchOutboxItem } from "../src/Contracts.js"
import {
  MacrostepDetails,
  MacrostepInspector,
  type MacrostepInspectorProps,
  SnapshotInspector,
} from "../src/Inspector.js"
import { formatCountdown } from "../src/inspector/Details.js"

const Open = Schema.TaggedStruct("Open", { note: Schema.String })
const Close = Schema.TaggedStruct("Close", {})
const Notice = Schema.TaggedStruct("Notice", { message: Schema.String })
const Wake = Timer.relative("Wake")
const Family = Timer.relative("Member").each("Reminders")
const Fetch = Activity.make("Fetch", { success: Schema.String })
const Workers = Fetch.each("Workers")
const Checks = Timer.relative("Check").each("Checks")
const rules = Rules.of<typeof Case>()
class Case extends State.Compound<Case>()("Case", {
  note: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("empty"))),
}) {
  static states = States.make(() => [Idle, Pending])
}
class Idle extends State.Atomic<Idle>()("Idle", {
  previousOwner: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("old"))),
}) {
  static rules = rules(this, ({ on, exit }) => [
    on(Open, Pending).when(({ event }) => event.note.length === 0),
    on(Open, Pending)
      .update(Case, ({ event }) => ({ note: event.note }))
      .emit(Notice, () => ({ message: "hidden emit" })),
    exit().emit(Notice, () => ({ message: "hidden exit" })),
  ])
}
class Pending extends State.Atomic<Pending>()("Pending", {
  nextOwner: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("new"))),
}) {
  static rules = rules(this, ({ on, arm, invoke }) => [
    arm(Wake),
    arm(Family, () => []),
    invoke(Fetch),
    invoke(Workers, () => [""]),
    arm(Checks, () => ["x/y"]),
    on(Checks.MemberDone),
    on(Workers.MemberDone),
    on(Wake.Done, Idle),
    on(Fetch.Done, Idle),
    on(Family.MemberDone),
    on(Close, Idle),
  ])
}
const chart = Statechart.make(Case, { accepts: [Open, Close] })
const model = ReadModel.projectStatechart(chart)
const identity = { chartName: chart.name, instanceId: "item-1" }
const program = compile(chart)
const birth = Kernel.boot(program, undefined, { instanceId: identity.instanceId, trace: true })
const event = Open.make({ note: "retained note" })
const opened = Kernel.step(
  program,
  birth.snapshot,
  { _tag: "Event", event },
  { trace: true, messageId: "receipt-2", now: 50 },
)

function need<A>(value: A | undefined): A {
  if (value === undefined) throw new Error("Missing committed fixture member.")
  return value
}

function record(decision: Decision, trigger: unknown) {
  const s = decision.snapshot
  const work = (members: readonly Snapshot.Member[]) =>
    members.map((m) => {
      const site = need(program.mounts[m.mount])
      return {
        occurrence: site.name,
        statePath: need(program.nodes[site.owner]).path,
        ref: m.ref,
        key: m.key,
        attempt: m.attempt,
        status: m.status,
        position: { revision: m.revision, microstep: m.microstep, ordinal: m.ordinal },
      }
    })
  return ReadModel.inspectStepRow(
    identity,
    {
      seq: s.seq,
      event: trigger,
      trace: decision.trace ?? [],
      occurredAt: decision.meta.receivedAt,
      provenance: { _tag: "ExternalAdmission", admissionId: decision.meta.messageId },
      snapshot: {
        seq: s.seq,
        _tag: s._tag,
        configuration: s.configuration,
        facets: Object.fromEntries(
          s.active.map((index) => {
            const { ref, path } = need(program.nodes[index])
            if (!Schema.isSchema(ref)) throw new Error("missing schema")
            const codec = Schema.toCodecJson(Schema.make<Schema.Codec<unknown, unknown>>(ref.ast))
            return [path, Schema.encodeUnknownSync(codec)(s.data[index])]
          }),
        ),
        timers: work(s.timers),
        activities: work(s.activities),
        children: [],
        history: [],
      },
    },
    decision,
  )
}
const previous = record(birth, { _tag: "Start" })
const current = record(opened, event)
const snapshot = Result.getOrThrow(ReadModel.projectSelectedMacrostep(current, model)).snapshot
const timer = { ...need(snapshot.timers[0]), deadline: 250 }
const head = { ...identity, seq: 2, status: "running" as const, snapshot: { ...snapshot, timers: [timer] } }
const inspect = (options: Partial<ReadModel.InspectionInput> = {}) =>
  Result.getOrThrow(
    ReadModel.projectInspection({
      model,
      selected: current,
      predecessor: previous,
      coherentHead: head,
      armingRows: [current],
      referenceTime: DateTime.makeUnsafe(100),
      ...options,
    }),
  )

function element(html: string) {
  const host = document.createElement("main")
  host.innerHTML = html
  return host
}
function props(
  inspectorMode: Command.InspectorMode,
  extra: Partial<MacrostepInspectorProps> = {},
): MacrostepInspectorProps {
  return { model, inspection: inspect(), inspectorMode, anatomyId: null, onCommand: () => {}, ...extra }
}

it.effect(
  "shows Now hierarchy, owner data, work, storage, and distinguishes mounted-empty from absent",
  () =>
    Effect.gen(function* () {
      const result = yield* HtmlServer.renderToHtml(MacrostepInspector, props("State"))
      expect(result.failures).toEqual([])
      const host = element(result.html)
      const now = host.querySelector(".mw-now")
      expect(now?.querySelectorAll(".mw-tree li")).toHaveLength(2)
      expect(Array.from(host.querySelectorAll(".mw-data .mw-group"), (owner) => owner.textContent)).toEqual(
        ['Casenote"retained note"', 'PendingnextOwner"new"'],
      )
      for (const text of [
        "Case",
        "Pending",
        "retained note",
        "Pending · Fetch",
        'Pending · Workers[""]',
        'Pending · Checks["x/y"]',
        "Attempt",
        "Running",
        "Pending · Wake",
        "Mounted · empty",
        "Reminders",
      ])
        expect(now?.textContent).toContain(text)
      expect(now?.textContent).not.toContain("Head storage")
      expect(now?.querySelector("output")?.textContent).toBe("150ms remaining")
      const absent = inspect({ selected: previous, predecessor: undefined })
      const earlier = yield* HtmlServer.renderToHtml(SnapshotInspector, { inspection: absent })
      expect(element(earlier.html).textContent).not.toContain("Mounted families")
    }),
)

it.each([
  [Number.NaN, "0ms"],
  [Infinity, "0ms"],
  [-Infinity, "0ms"],
  [-1, "0ms"],
  [0, "0ms"],
  [149.5, "150ms"],
  [450, "450ms"],
  [999, "999ms"],
  [1000, "1.0s"],
  [12_398, "12.4s"],
  [45_200, "45.2s"],
  [59_949, "59.9s"],
  [59_950, "1m 00s"],
  [59_999, "1m 00s"],
  [60_000, "1m 00s"],
  [61_999, "1m 01s"],
  [135_000, "2m 15s"],
  [899_808, "14m 59s"],
  [3_599_999, "59m 59s"],
  [3_600_000, "1h 00m"],
  [3_900_000, "1h 05m"],
  [86_399_999, "23h 59m"],
  [86_400_000, "1d 00h"],
  [90_000_000, "1d 01h"],
  [93_600_000, "1d 02h"],
  [259_199_999, "2d 23h"],
])("formats a countdown of %s milliseconds as %s", (millis, expected) => {
  expect(formatCountdown(millis)).toBe(expected)
})

it.effect("shows a readable countdown with the precise time in the tooltip", () =>
  Effect.gen(function* () {
    for (const [remaining, label] of [
      [90_000_123, "1d 01h"],
      [3_900_001, "1h 05m"],
      [899_808, "14m 59s"],
      [59_950, "1m 00s"],
      [45_200, "45.2s"],
      [150, "150ms"],
    ] as const) {
      const inspection = inspect({
        coherentHead: {
          ...head,
          snapshot: { ...snapshot, timers: [{ ...timer, deadline: remaining + 100 }] },
        },
      })
      const page = yield* HtmlServer.renderToHtml(SnapshotInspector, { inspection })
      const countdown = element(page.html).querySelector("output")
      expect(countdown?.textContent).toBe(label + " remaining")
      expect(countdown?.title).toBe(remaining + " ms")
      expect(countdown?.style.getPropertyValue("font-variant-numeric")).toBe("lining-nums tabular-nums")
    }
  }),
)

it.effect(
  "does not invent a countdown from a retained arming row after the head supersedes its timer",
  () =>
    Effect.gen(function* () {
      const replacement = {
        ...head,
        seq: 3,
        status: "parked" as const,
        snapshot: { ...head.snapshot, seq: 3, timers: [{ ...timer, ref: "new" }] },
      }
      const inspection = inspect({ coherentHead: replacement })
      expect(inspection.views.now.timers[0]?.remainingMillis).toEqual(Option.none())
      const page = yield* HtmlServer.renderToHtml(SnapshotInspector, { inspection })
      const host = element(page.html)
      expect(host.querySelector("output")).toBeNull()
      expect(host.textContent).toContain("No matching head deadline.")
      expect(host.textContent).toContain("parked")
    }),
)

it.effect("renders the weighted admission ledger with exact fractions, ordering and queue positions", () =>
  Effect.gen(function* () {
    const pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
    const policy = ResourceScheduling.Discipline.weightedFair({ weights: { Normal: 2, Urgent: 3 } })
    let ledger = ResourceScheduling.empty(1, false, policy, ["Urgent", "Normal"])
    const waiter: ResourceProtocol.Request = {
      id: "grant-1",
      owner: need(opened.snapshot.activities[0]).ref,
      path: [],
      key: "one",
      keyId: "one",
      permits: 1,
      contention: "Wait",
      serviceClass: "Normal",
    }
    for (const entry of [
      { ...waiter, id: "grant-0", owner: "holder" },
      waiter,
      { ...waiter, id: "grant-2", owner: "other", serviceClass: "Urgent" },
    ])
      ledger = ResourceScheduling.acquire(ledger, entry).ledger
    const provider: ResourceProtocol.Provider = {
      ...identity,
      ledger,
      id: "pool",
      mount: 0,
      resource: pool.source,
      profile: "private provider",
      open: true,
      owners: {},
      retention: {},
    }
    const inspection = inspect({ coherentHead: { ...head, providers: [provider] } })
    const page = yield* HtmlServer.renderToHtml(SnapshotInspector, { inspection })
    const text = element(page.html).textContent
    for (const fact of [
      "VirtualFinish",
      "Virtual finish",
      "1/2",
      "5/6",
      "1 of 2",
      "2 of 2",
      "grant-1",
      "grant-2",
      "Normal",
      "Urgent",
    ])
      expect(text).toContain(fact)
    expect(text).not.toContain("private provider")
  }),
)

it.effect(
  "renders Step candidates in document order, receipt, phase order, exact facet changes and only this step’s outbox",
  () =>
    Effect.gen(function* () {
      const outbox = [1, 2].map<WorkbenchOutboxItem>((seq) => ({
        seq,
        id: `${seq}`,
        destination: `worker-${seq}`,
        attempts: 1,
        kind: "Emit",
        status: "delivered",
      }))
      const result = yield* HtmlServer.renderToHtml(MacrostepInspector, props("Diff", { outbox }))
      expect(result.failures).toEqual([])
      const host = element(result.html)
      const text = host.textContent
      for (const fact of [
        "Open",
        "External",
        "receipt-2",
        "retained note",
        "Exit",
        "Enter",
        "Transition",
        "Notice",
        "Schedule",
        "Armed",
        "Started",
        "worker-2",
        "Pending · Wake",
        "Pending · Fetch",
        'Pending · Workers[""]',
        'Pending · Checks["x/y"]',
      ])
        expect(text).toContain(fact)
      expect(
        [...host.querySelectorAll("[data-selected]")].map((item) => item.getAttribute("data-selected")),
      ).toEqual(["false", "true"])
      expect(text).not.toContain("Ref/v1")
      expect([...host.querySelectorAll("[data-change]")].map((item) => item.textContent)).toEqual([
        'note: "empty" → "retained note"',
        'Idle.previousOwner: "old" → absent',
        'Pending.nextOwner: absent → "new"',
      ])
      expect(text).not.toContain("hidden emit")
      expect(text).not.toContain("hidden exit")
      expect(text).not.toContain("worker-1")
      const micro = [...host.querySelectorAll("section")].find(
        (node) => node.querySelector("h3")?.textContent === "Microsteps",
      )
      const steps = micro?.textContent ?? ""
      expect(steps.indexOf("Exit")).toBeLessThan(steps.indexOf("Transition"))
      expect(steps.indexOf("Transition")).toBeLessThan(steps.indexOf("Enter"))
      expect(steps.indexOf("Enter")).toBeLessThan(steps.indexOf("Payload"))
    }),
)

it.effect("discloses missing predecessor evidence and shows a retry verdict without inferring a diff", () =>
  Effect.gen(function* () {
    const retry = new ReadModel.RetryFact({
      identity: { _tag: "Activity", statePath: "Pending", invokeId: "Fetch" },
      armingPosition: 2,
      attempt: 3,
      schedulePosition: 4,
      verdict: "exhausted",
    })
    const inspection = inspect({ selected: { ...current, retry }, predecessor: undefined })
    const page = yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection })
    const host = element(page.html)
    expect(host.textContent).toContain("Exact predecessor unavailable")
    expect(host.textContent).not.toContain("No facet changes")
    expect(host.querySelectorAll("[data-change]")).toHaveLength(0)
    expect(host.textContent).toContain("Retry · exhausted")
    expect(host.textContent).toContain("Attempt 3")
  }),
)

it.effect("labels canceled timers and stopped activities after their owner has left", () =>
  Effect.gen(function* () {
    const event = Close.make({})
    const closed = Kernel.step(program, opened.snapshot, { _tag: "Event", event }, { trace: true })
    const inspection = inspect({
      selected: record(closed, event),
      predecessor: current,
      coherentHead: undefined,
    })
    const page = yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection })
    expect(page.failures).toEqual([])
    const text = element(page.html).textContent
    expect(text).toContain("CanceledPending · Wake")
    expect(text).toContain('CanceledPending · Checks["x/y"]')
    expect(text).toContain("StoppedPending · Fetch")
    expect(text).toContain('StoppedPending · Workers[""]')
    expect(text).not.toContain("Ref/v1")
    expect(text).not.toContain("timer/Pending")
  }),
)

it.effect("says in a sentence that the cause of a step is uncertain", () =>
  Effect.gen(function* () {
    // Saved by another version of the chart, without a trace.
    const selected = { ...current, event: { _tag: "Timer" }, trace: [], rules: null }
    const inspection = inspect({ selected, predecessor: undefined })
    expect(inspection.views.step.causeKind).toEqual({ _tag: "Uncertain", tag: "Timer" })
    const page = yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection })
    expect(element(page.html).textContent).toContain(
      'The engine or a command named "Timer" caused this step. The saved step does not say which.',
    )
  }),
)

it.effect("says that the data of an event cannot be shown", () =>
  Effect.gen(function* () {
    const missing = "This event holds a value that is not JSON, so its data cannot be shown."
    const text = Effect.fn(function* (selected: ReadModel.InspectStepRow) {
      const inspection = inspect({ selected })
      return element((yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection })).html).textContent
    })
    const shown = yield* text(current)
    expect(shown).toContain("retained note")
    expect(shown).not.toContain(missing)
    expect(yield* text({ ...current, event: { ...event, note: 7n } })).toContain(missing)
  }),
)

it.effect("calls a microstep internal only if this chart can read its trace", () =>
  Effect.gen(function* () {
    const text = Effect.fn(function* (selected: ReadModel.InspectStepRow) {
      const inspection = inspect({ selected, predecessor: undefined })
      return element((yield* HtmlServer.renderToHtml(MacrostepDetails, { inspection })).html).textContent
    })
    expect(yield* text(previous)).toContain("1 · Internal")
    expect(yield* text({ ...previous, rules: null })).toContain("1 · Unknown")
  }),
)

it.effect("shows only the work that the step itself holds if this chart has other rules", () =>
  Effect.gen(function* () {
    const text = Effect.fn(function* (selected: ReadModel.InspectStepRow) {
      const inspection = inspect({ selected, predecessor: undefined, coherentHead: undefined })
      return element((yield* HtmlServer.renderToHtml(SnapshotInspector, { inspection })).html).textContent
    })
    const own = yield* text(current)
    expect(own).toContain("Mounted families")
    expect(own).toContain("Reminders")
    expect(own).toContain("Fetch · armed #2")
    const other = yield* text({ ...current, rules: null })
    expect(other).toContain("Mounted families")
    expect(other).not.toContain("Reminders")
    // The step has the name of the work, but not that of its definition.
    expect(other).toContain("FetchRunning")
    expect(other).toContain("Armed #2")
    expect(other).not.toContain("· armed")
  }),
)

it.effect("renders the canonical JSON unchanged and exposes state and transition anatomy", () =>
  Effect.gen(function* () {
    const page = yield* HtmlServer.renderToHtml(MacrostepInspector, props("JSON"))
    expect(element(page.html).querySelector("pre")?.textContent).toBe(
      JSON.stringify(inspect().views.json.value, null, 2),
    )
    for (const [anatomyId, facts] of [
      ["state:Pending", ["Contracts", "JSON Schema", "Mounts", "Wake", "Fetch"]],
      ["state:Idle", ["Exit actions", "Transitions", "Guard", "Notice"]],
      ["transition:Idle#0", ["Transition", "Guard", "Pending"]],
    ] satisfies Array<[string, string[]]>) {
      const overlay = yield* HtmlServer.renderToHtml(MacrostepInspector, props("JSON", { anatomyId }))
      const host = element(overlay.html)
      expect(host.querySelector(".mw-inspector-base")?.hasAttribute("inert")).toBe(true)
      const text = host.querySelector('[role="dialog"]')?.textContent
      for (const fact of facts) expect(text).toContain(fact)
    }
  }),
)

const frame = Effect.promise(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
it.effect(
  "closes anatomy on Escape before a live return, and makes lint severity and location readable",
  () =>
    Effect.gen(function* () {
      const commands: Command.WorkbenchCommand[] = []
      const initial = props("Diff", {
        anatomyId: "state:Pending",
        onCommand: (c) => {
          commands.push(c)
        },
        lintDiagnostics: [
          {
            ruleId: "StateOrder",
            severity: "warning",
            message: "Move Pending",
            filePath: "Case.ts",
            line: 11,
            column: 4,
          },
        ],
      })
      const page = yield* HtmlServer.renderToHtml(MacrostepInspector, initial)
      const host = element(page.html)
      document.body.append(host)
      yield* Effect.addFinalizer(() => Effect.sync(() => host.remove()))
      const root = yield* HtmlHydrate.hydrateEffect(MacrostepInspector, initial, host, page.state)
      yield* root.adopted
      const escape = () =>
        need(host.querySelector(".mw-inspector") ?? undefined).dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        )
      escape()
      yield* frame
      expect(commands).toEqual([new Command.CloseAnatomy()])
      root.setProps({ ...initial, anatomyId: null })
      yield* frame
      escape()
      yield* frame
      expect(commands).toEqual([new Command.CloseAnatomy(), new Command.ReturnToLive()])
      const lint = need(
        [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Lint")),
      )
      lint.click()
      yield* frame
      expect(lint.getAttribute("aria-selected")).toBe("true")
      for (const text of ["! Warning", "StateOrder", "Move Pending", "Case.ts:11:4"])
        expect(host.textContent).toContain(text)
      root.setProps({ ...initial, anatomyId: null, lintDiagnostics: [] })
      yield* frame
      expect(host.textContent).toContain("No issues reported.")
    }),
)
