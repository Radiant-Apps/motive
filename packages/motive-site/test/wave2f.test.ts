// @vitest-environment happy-dom
import { spawnSync } from "node:child_process"
import {
  mkdirSync,
  symlinkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { Statechart, issues } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { bundleBrowser } from "../scripts/build-site.ts"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex } from "../src/search/index.js"
import { querySearchIndex } from "../src/search/query.js"
import { apiReferenceData } from "../src/lessons/wave2f/apiReferenceData.js"
import { importLineFor, referencePackages, searchReferenceSymbols } from "../src/demos/ReferenceExplorer.js"
import { referenceDocLinks } from "../src/demos/referenceDocLinks.js"
import { deployment } from "../src/lessons/deployment.js"
import ts from "typescript-ts6"
import { expect, it, onTestFinished, vi } from "vitest"
import { previewRange } from "../src/lessons/authoring.js"
import { valueOf } from "../src/lessons/runtime.js"
import { wave2fLessons } from "../src/lessons/wave2f/index.js"
import { rules } from "../src/demos/lint/presets.js"
import { curriculum } from "../src/lessons/curriculum.js"
import { sources } from "../src/lessons/wave2f/sources.js"
import { gauntlet } from "../src/demos/eventsSelection/gauntlet.js"
import { ReceiverChart } from "../src/demos/eventsSelection/receiver.js"
import { DeployGate } from "../src/lessons/wave2f/charts/deployGate.js"
import {
  createGateLab,
  dispatchGateLab,
  disposeGateLab,
  type Command,
} from "../src/demos/deployGate/runtime.js"
import { fold, openDelivery } from "../src/demos/atomicPublication/runtime.js"
import { SwitchRuntime } from "../src/lessons/wave2f/switchRuntime.js"

const root = join(import.meta.dirname, "../src/lessons/wave2f")
const workspace = join(import.meta.dirname, "../../..")
function runtime(exampleId: string) {
  const beat = wave2fLessons
    .flatMap(({ lesson }) => lesson.beats)
    .find((b) => b.playgroundExampleId === exampleId)
  if (!beat?.createRuntime) throw new Error("No live example " + exampleId)
  const run = beat.createRuntime()
  onTestFinished(() => run.dispose?.())
  return run
}

it("derives the browser exhibits verbatim from all compiled modules", async () => {
  const charts = join(root, "charts")
  const files = readdirSync(charts)
    .filter((name) => name.endsWith(".ts"))
    .sort()
  const generate = (names: string[]) => {
    const lines = names.map((name) => {
      const text = readFileSync(join(charts, name), "utf8").trimEnd()
      const escaped = text.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${")
      return "  " + name.slice(0, -3) + ": `" + escaped + "`,\n"
    })
    return (
      "// Generated from wave2f/charts. Refresh with wave2f.test.ts --update.\nexport const sources = {\n" +
      lines.join("") +
      "}\n"
    )
  }
  await expect(generate(files)).toMatchFileSnapshot("../src/lessons/wave2f/sources.ts")
})

function checkSource(name: string, source: string) {
  expect(source).not.toMatch(
    /["']node:|`node:(?!\*`)|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
  )
  expect(analyzeChartStyleSource(name, source)).toEqual([])
}

it("keeps the whole wave browser safe and follows CS1 through CS6", () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((file) => file.isFile())
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    checkSource(file.name, readFileSync(join(file.parentPath, file.name), "utf8"))
  }
})

import { wave2fPaths as paths } from "./exercisePaths.js"

const pages = curriculum
  .filter((s) =>
    ["understand", "recipes", "reference", "views-and-rpc", "effect-ui", "lint"].includes(s.id),
  )
  .flatMap((s) => s.pages)
const counts = [0, 0, 0, 2, 3, 0, 2, 4, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]
it("publishes all nineteen pages in curriculum order with their reserved story IDs", () => {
  expect(wave2fLessons.map(({ lesson: { id, title } }) => ({ id, title }))).toEqual(
    pages.map(({ id, title }) => ({ id, title })),
  )
  const examples = wave2fLessons.flatMap((w) => w.examples)
  expect(examples.map((e) => e.id)).toEqual(
    pages.flatMap((page, i) =>
      Array.from(
        { length: counts[i]! },
        (_, j) =>
          (page.slug === "overview" ? page.id.split("/")[0]! : page.id.split("/")[1]!) +
          "-" +
          String(j + 1).padStart(2, "0"),
      ),
    ),
  )
  expect(examples.filter((e) => e.mode === "host").map((e) => e.id)).toEqual([])
  expect(new Set(examples.map((e) => e.sourceCode))).toEqual(
    new Set(
      Object.values(sources).filter(
        (source) =>
          source !== sources.switch &&
          source !== sources.deployGate &&
          source !== sources.deadline &&
          source !== sources.ticketView,
      ),
    ),
  )
})

for (const { lesson, examples } of wave2fLessons) {
  it(lesson.id + " has live, clean, resettable programs and parseable previews", () => {
    const standalone = examples.filter((example) => !example.beatId)
    expect(standalone.map((example) => example.id)).toEqual(
      lesson.id === "recipes/overview"
        ? ["recipes-01"]
        : lesson.slug === "macrosteps-and-atomic-publication"
          ? [
              "macrosteps-and-atomic-publication-01",
              "macrosteps-and-atomic-publication-02",
              "macrosteps-and-atomic-publication-03",
            ]
          : [],
    )
    expect(lesson.beats.length + standalone.length).toBe(examples.length)
    for (const [i, beat] of lesson.beats.entries()) {
      const example = examples[i]!
      expect(example.id).toBe(beat.playgroundExampleId)
      expect(example.beatId).toBe(beat.id)
      expect(example.lessonId).toBe(lesson.id)
      expect(example.sourceCode).toBe(beat.sourceCode)
      expect(example.chart).toBe(beat.chart)
      expect(Statechart.isStatechart(beat.chart)).toBe(true)
      for (const chart of [beat.chart!, ...(beat.relatedCharts ?? [])]) expect(issues(chart)).toEqual([])
      const { start, end } = previewRange(beat)
      const focus = beat.highlightLines[0]!.startLine
      expect(start).toBeLessThan(focus)
      expect(end).toBeGreaterThanOrEqual(focus)
      const preview = beat.sourceCode.split("\n").slice(start, end).join("\n")
      expect(ts.transpileModule(preview, { reportDiagnostics: true }).diagnostics).toEqual([])
      const run = runtime(example.id)
      const initial = run.snapshot()
      expect(initial.trace.length).toBeGreaterThan(0)
      expect(run.dispatch("undeclared")).toBe(initial)
      expect(initial.actions.some((a) => a.enabled)).toBe(true)
      for (const command of initial.actions) {
        const current = run.snapshot()
        const after = run.dispatch(command.id)
        expect(after !== current).toBe(command.enabled)
        expect(run.reset()).toEqual(initial)
      }
    }
  })
  it(lesson.id + " requires live exercise evidence and clears it on reset", () => {
    const solutions = paths[lesson.slug === "overview" ? lesson.sectionId : lesson.slug]!
    expect(solutions.length > 0).toBe(lesson.beats.length > 0)
    expect(lesson.exercises.length).toBe(solutions.length)
    for (const [i, exercise] of lesson.exercises.entries()) {
      const beat = lesson.beats.find((b) => b.id === exercise.beatId)!
      const run = runtime(beat.playgroundExampleId)
      expect(exercise.check!(run.snapshot())).toBe(false)
      for (const id of solutions[i]!) {
        const before = run.snapshot()
        expect(run.dispatch(id)).not.toBe(before)
      }
      expect(exercise.check!(run.snapshot())).toBe(true)
      expect(exercise.check!(run.reset())).toBe(false)
    }
  })
}

it("keeps switch memory scopes isolated", () => {
  const a = SwitchRuntime()
  const b = SwitchRuntime()
  onTestFinished(() => a.dispose?.())
  onTestFinished(() => b.dispose?.())
  expect(valueOf(a.dispatch("Toggle"), "View · lit")).toBe("true")
  expect(valueOf(b.snapshot(), "View · lit")).toBe("false")
})

it("keeps independent live gates, idempotent starts and pinned snapshots across commits", () => {
  let lab = createGateLab()
  onTestFinished(() => disposeGateLab(lab))
  function dispatch(command: Command) {
    lab = dispatchGateLab(lab, command)
    return lab.log[0]!
  }
  const first = lab.savedBilling
  const search = lab.searchCurrent
  const position = { chart: "DeployGate", instance: "billing", seq: 1 }
  expect(lab.billingAck).toEqual({ outcome: "Started", position })
  expect(lab.searchAck).toEqual({ outcome: "Started", position: { ...position, instance: "search" } })
  expect(lab.log.map(({ call }) => call)).toEqual(["search.start()", "billing.start()"])
  expect(first.program).toBe(search.program)
  expect(first.program.manifest.accepts).toEqual(["SetMode"])
  expect(Object.isFrozen(first)).toBe(true)
  expect(Option.getOrThrow(first.at(DeployGate))).toBeInstanceOf(DeployGate)
  expect(dispatch("billing:start").result).toEqual({ outcome: "AlreadyStarted", position })
  expect(lab.billingCurrent).toBe(first)
  expect(dispatch("billing:frozen")).toEqual({
    call: 'billing.send.SetMode({ mode: "frozen", reason: "Incident #412" })',
    result: { _tag: "Handled", outcome: "Handled", position: { ...position, seq: 2 } },
  })
  const frozen = lab.billingCurrent
  expect(frozen).not.toBe(first)
  expect(lab.savedBilling).toBe(first)
  expect(Option.getOrThrow(first.at(DeployGate))).toMatchObject({ mode: "open", reason: "Ready" })
  expect(lab.searchCurrent).toBe(search)
  expect(dispatch("billing:start").result).toEqual({
    outcome: "AlreadyStarted",
    position: { ...position, seq: 2 },
  })
  expect(lab.billingCurrent).toBe(frozen)
  dispatch("billing:pin")
  expect(lab.savedBilling).toBe(frozen)
  dispatch("search:canary")
  expect(dispatch("search:start").result).toEqual({
    outcome: "AlreadyStarted",
    position: { chart: "DeployGate", instance: "search", seq: 2 },
  })
  expect(Option.getOrThrow(lab.searchCurrent.at(DeployGate))).toMatchObject({
    mode: "canary",
    reason: "25% traffic",
  })
  expect(lab.billingCurrent).toBe(frozen)
  dispatch("billing:canary")
  expect(Option.getOrThrow(lab.billingCurrent.at(DeployGate))).toMatchObject({
    mode: "canary",
    reason: "10% traffic",
  })
  expect(lab.billingCurrent.seq).toBe(3)
  expect(lab.searchCurrent.seq).toBe(2)
  dispatch("search:open")
  dispatch("billing:open")
  for (const frame of [lab.searchCurrent, lab.billingCurrent])
    expect(Option.getOrThrow(frame.at(DeployGate))).toMatchObject({ mode: "open", reason: "All clear" })
  expect(lab.savedBilling).toBe(frozen)
  expect(Option.getOrThrow(frozen.at(DeployGate))).toMatchObject({
    mode: "frozen",
    reason: "Incident #412",
  })
  expect(lab.log).toHaveLength(5)
  const old = lab
  dispatch("reset")
  expect(old.scope.state._tag).toBe("Closed")
  expect(lab.billing).not.toBe(old.billing)
  expect(lab.savedBilling).not.toBe(first)
  expect(lab.billingCurrent).toBe(lab.savedBilling)
  expect([lab.billingCurrent.seq, lab.searchCurrent.seq]).toEqual([1, 1])
  expect(lab.log).toHaveLength(2)
})

it("routes walkthroughs to the gallery with links to published guides and both starters", async () => {
  const catalog = createSiteCatalog()
  const initialRoute = Option.getOrThrow(SiteRoute.parse("/walkthroughs"))
  expect(SiteRoute.printPath(initialRoute)).toBe("/docs/recipes/build-a-machine")
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute }))
  expect(page.failures).toEqual([])
  const dom = new DOMParser().parseFromString(page.html, "text/html")
  const links = Array.from(dom.querySelectorAll("#footprint td a"), (a) => a.getAttribute("href")!)
  expect(dom.querySelectorAll("#footprint tbody tr")).toHaveLength(15)
  expect(links).toContain("/workbench?scenario=ticket")
  const guides = catalog.lessons.map(({ sectionId, slug }) => "/docs/" + sectionId + "/" + slug)
  for (const href of links.filter((path) => path.startsWith("/docs/"))) {
    expect(guides).toContain(href)
  }
  expect(links).toContain("/playground?example=ticket")
  for (const starter of ["browser-workbench", "ticket-alchemy"]) {
    expect(links).toContain("https://github.com/Radiant-Apps/motive/tree/main/starters/" + starter)
  }
})

it("discards both the exit patch and staged emit on either transition failure", () => {
  for (const [action, failure] of [
    ["Rush", "UpdateTargetMustRemainActive"],
    ["Empty", "SchemaError"],
  ] as const) {
    expect(fold(action)).toMatchObject({
      failure,
      seq: 1,
      order: { orderId: "pending", audit: [] },
      stock: { held: false },
      paths: ["Checks", "Checks.Reviewing", "Checks.Stock"],
      frames: 0,
      plan: [],
      timers: [],
      phases: undefined,
    })
  }
  expect(fold("Confirm")).toMatchObject({
    seq: 2,
    paths: ["Confirmed"],
    order: { orderId: "A17", audit: ["exit", "transition", "entry"] },
    frames: 1,
    phases: { exit: ["Stock", "Reviewing", "Checks"], transition: ["Reviewing"], entry: ["Confirmed"] },
    plan: [
      { kind: "Emit", name: "ReviewExited" },
      { kind: "Emit", name: "OrderConfirmed" },
      { kind: "Start", name: "DispatchDeadline" },
    ],
    timers: [{ name: "DispatchDeadline", minutes: 15 }],
  })
  expect(fold("Reset")).toMatchObject({ seq: 1, frames: 0, plan: [], failure: undefined })
})

it("reclaims the original emit after HTTP 500 without rerunning ConfirmOrder", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const send = yield* openDelivery
        const failed = yield* send("Confirm")
        expect(failed).toMatchObject({
          seq: 2,
          paths: ["Confirmed"],
          order: { orderId: "A17" },
          receipt: "Handled",
          attempts: [{ redelivery: "fresh", exit: "Failure", status: 500, stamp: { seq: 2 } }],
        })
        const [first] = failed.attempts
        expect(first!.idempotencyKey).toBeTruthy()
        yield* send("Healthy")
        const delivered = yield* send("Retry")
        expect(delivered).toMatchObject({
          seq: 2,
          order: failed.order,
          receipt: "Handled",
          attempts: [
            first,
            {
              redelivery: "reclaimed",
              exit: "Success",
              status: 200,
              stamp: first!.stamp,
              idempotencyKey: first!.idempotencyKey,
            },
          ],
        })
        expect((yield* send("Retry")).attempts).toEqual(delivered.attempts)
      }),
    ),
  )
})

it("retains the prior head and trace for a rejected drain", () => {
  const run = runtime("macrostep-02")
  const saved = run.snapshot()
  const next = run.dispatch("Drain")
  expect(next.activePaths).toEqual(saved.activePaths)
  expect(next.trace).toEqual(saved.trace)
  expect(next.seq).toBe(saved.seq)
  const strip = runtime("macrostep-01").dispatch("Drain")
  expect(strip.trace).toHaveLength(2)
  expect(strip.readouts.filter((r) => r.label.startsWith("Round")).map((r) => r.value)).toEqual([
    "e:Drain → FirstHop",
    "always → SecondHop",
    "e:Finish → Settled",
  ])
})

it("publishes the exact Receiver used by the lab", () => {
  const lesson = createSiteCatalog().getLesson("understand/events-selection-and-refusal")!
  const code = lesson.proseSections.flatMap((s) => s.blocks).find((b) => b._tag === "Code")!.code
  expect(code).toBe(readFileSync(join(root, "../../demos/eventsSelection/receiver.ts"), "utf8").trimEnd())
  expect(issues(ReceiverChart)).toEqual([])
})

it("walks from the active leaf and commits a raised audit in the same step", () => {
  const run = gauntlet()
  onTestFinished(run.close)
  const both = { local: true, fallback: true }
  const refusal = {
    stage: "selection",
    simulator: { channel: "Result.succeed", label: "Unhandled" },
    client: { channel: "Effect.succeed", label: "Refused" },
    view: { channel: "Effect.fail", label: "EventRefused" },
  }
  expect(run.send("Return", both)).toMatchObject({ ...refusal, from: 1, to: 1 })
  const local = run.send("Probe", both)
  expect(local).toMatchObject({
    stage: "selection",
    from: 1,
    to: 2,
    client: { label: "Handled", detail: "position.seq = 2" },
    view: { label: "Handled", detail: "position.seq = 2" },
  })
  expect(local.rows[0]?.detail).toContain("Selected (targetless)")
  expect(local.rows[1]?.detail).toContain("Preempted")
  expect(local.rows[2]?.label).toBe("Microstep 2 · InternalAudit")
  expect(run.snapshot().configuration).toEqual(["", "Listening"])
  expect(run.send("Probe", { local: false, fallback: false })).toMatchObject({ ...refusal, from: 2, to: 2 })
  const parent = run.send("Probe", { local: false, fallback: true })
  expect(parent.rows[0]?.detail).toContain("Declined")
  expect(parent.rows[1]?.detail).toContain("Listening → Routed")
  expect(run.snapshot().configuration).toEqual(["", "Routed"])
  expect(run.send("Probe", both).rows[0]?.detail).toBe("No rule for Probe")
  expect(run.send("Return", both)).toMatchObject({
    from: 4,
    to: 5,
    client: { label: "Handled" },
    view: { label: "Handled" },
  })
  expect(run.snapshot().configuration).toEqual(["", "Listening"])
})

it("checks admission before lifecycle and distinguishes terminal sends from refusal", () => {
  const run = gauntlet()
  onTestFinished(run.close)
  const guards = { local: true, fallback: true }
  function admission(seq: number) {
    const malformed = { channel: "Effect.fail", label: "MalformedEvent", detail: 'Probe · field: "note"' }
    expect(run.send("Bad", guards)).toMatchObject({
      stage: "admission",
      from: seq,
      to: seq,
      simulator: { channel: "Result.fail", label: "SimulatorDefect" },
      client: malformed,
      view: malformed,
    })
    for (const tag of ["InternalAudit", "Bogus"] as const) {
      const violation = { label: "EventTagMustBelongToChartAlphabet", detail: tag }
      expect(run.send(tag, guards)).toMatchObject({
        stage: "admission",
        from: seq,
        to: seq,
        raw: true,
        simulator: violation,
        client: violation,
        view: violation,
      })
    }
  }
  admission(1)
  expect(run.send("Close", guards).to).toBe(2)
  admission(2)
  const ended = { channel: "Effect.fail", label: "InstanceEnded", detail: 'status: "done"' }
  expect(run.send("Return", guards)).toMatchObject({
    stage: "admission",
    from: 2,
    to: 2,
    simulator: { channel: "Result.succeed", label: "AlreadyTerminal", detail: "committed: false" },
    client: ended,
    view: ended,
  })
})
it("restores the right depths and fresh Editor lifetimes", () => {
  for (const [id, path] of [
    ["Ordinary", "Workspace.Browsing"],
    ["Shallow", "Workspace.Editing.Title"],
    ["Deep", "Workspace.Editing.Body"],
  ] as const) {
    const run = runtime("state-topology-and-history-01")
    const first = valueOf(run.dispatch("Edit"), "Current timer")
    run.dispatch("Write")
    run.dispatch("Pause")
    const restored = run.dispatch(id)
    expect(restored.activePaths).toContain(path)
    expect(valueOf(restored, "Current timer")).not.toBe(first)
    expect(valueOf(restored, "Current timer") === "—").toBe(id === "Ordinary")
  }
  for (const id of ["Deep", "Shallow"]) {
    const run = runtime("state-topology-and-history-02")
    const initial = run.snapshot()
    const moved = run.dispatch("Forward")
    run.dispatch("Pause")
    expect(run.dispatch(id).activePaths).toEqual((id === "Deep" ? moved : initial).activePaths)
  }
})
it("distinguishes all root outcomes and surviving host cleanup", () => {
  for (const [id, status] of Object.entries({
    Finish: "Done",
    Fail: "Error",
    Crash: "Escalated",
    Interrupt: "Interrupted",
    Cancel: "Cancelled",
  })) {
    const run = runtime("completion-and-terminal-lifecycle-01")
    expect(valueOf(run.snapshot(), "Status")).toBe("Running")
    const end = run.dispatch(id)
    expect(valueOf(end, "Status")).toBe(status)
    expect(valueOf(end, "Stop intents")).toBe("1")
  }
  const batch = runtime("completion-and-terminal-lifecycle-03")
  expect(valueOf(batch.dispatch("editorial"), "Checks.Done")).toBe("pending")
  expect(valueOf(batch.dispatch("legal"), "Checks.Done")).toBe("editorial Failure, legal Success")
})

it.each([
  ["typescript-ts6", "6.0.3"],
  ["typescript", "7.0.2"],
] as const)(
  "checks standalone programs and rejects two missing contracts under %s",
  (compiler, version) => {
    const dir = mkdtempSync(join(import.meta.dirname, "../.wave2f-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const compilerRoot = join(workspace, "node_modules", compiler)
    expect(JSON.parse(readFileSync(join(compilerRoot, "package.json"), "utf8")).version).toBe(version)
    const write = (name: string, text: string) => writeFileSync(join(dir, name), text)
    write(
      "tsconfig.json",
      JSON.stringify({
        extends: "../../../tsconfig.base.json",
        compilerOptions: { strict: true, skipLibCheck: false, noEmit: true, types: ["node"] },
        include: ["*.ts"],
      }),
    )
    const modules = join(dir, "node_modules/@radiantops")
    mkdirSync(modules, { recursive: true })
    symlinkSync(join(workspace, "packages/motive-rpc"), join(modules, "motive-rpc"), "dir")
    const ui = new Map<string, string>()
    write("triage.ts", readFileSync(join(import.meta.dirname, "../src/demos/effectUi/model.ts"), "utf8"))
    const prose = new Set<string>()
    for (const { lesson, examples } of wave2fLessons) {
      for (const example of examples) {
        if (
          compiler === "typescript-ts6" &&
          /from "(?:effect[/]ui|@radiantops[/]motive-ui-effect)/u.test(example.sourceCode)
        ) {
          ui.set(example.id, example.sourceCode)
          continue
        }
        write(example.id + ".ts", example.sourceCode)
      }
      for (const { blocks } of lesson.proseSections)
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          const name = block.filename!
          expect(name).toMatch(/^(?!w2[a-f]-)[\w-]+(?:\.test)?\.ts$/u)
          expect(prose.has(name)).toBe(false)
          checkSource(name, block.code)
          prose.add(name)
          if (
            compiler === "typescript-ts6" &&
            /from "(?:effect[/]ui|@radiantops[/]motive-ui-effect)/u.test(block.code)
          )
            ui.set(name, block.code)
          else write(name, block.code)
        }
    }
    expect(prose.size).toBeGreaterThanOrEqual(4)
    function compile() {
      const result = spawnSync(
        process.execPath,
        [join(compilerRoot, "bin/tsc"), "-p", ".", "--pretty", "false", "--noErrorTruncation"],
        { cwd: dir, encoding: "utf8", timeout: 180000 },
      )
      if (result.error) throw result.error
      return { status: result.status, diagnostics: result.stdout + result.stderr }
    }
    expect(compile()).toEqual({ status: 0, diagnostics: "" })
    function checkPeer() {
      expect([...ui.keys()]).toEqual([
        "routing-routes-and-surface.ts",
        "routing-chartui-wiring.ts",
        "ticket-view-panel.ts",
        "mounted-and-children.ts",
        "projected-view-and-ssr.ts",
        "ticket-panel.test.ts",
      ])
      const filename = (id: string) => (id.endsWith(".ts") ? id : id + ".ts")
      for (const [id, code] of ui) write(filename(id), code)
      const peer = compile()
      expect(peer.status).not.toBe(0)
      expect(peer.diagnostics.trim()).toMatch(
        /^[^\n]*effect[/]dist[/]ui[/]Component[.]d[.]ts[(]1037,69[)]: error TS2589: Type instantiation is excessively deep and possibly infinite[.]$/u,
      )
      for (const id of ui.keys()) rmSync(join(dir, filename(id)))
    }
    if (compiler === "typescript-ts6") checkPeer()
    const privateGate = sources.deployGate.replace(", {\n  accepts: [SetMode],\n}", "")
    expect(privateGate).toContain("Statechart.make(DeployGate)")
    write(
      "private-listener.ts",
      privateGate +
        `
Effect.gen(function* () {
  const billing = (yield* DeployGateChart.client)(Statechart.id("billing"))
  // @ts-expect-error A listener missing from accepts is private.
  yield* billing.send.SetMode({ mode: "open", reason: "Ready" })
})
`,
    )
    const witnesses = [
      [
        "invalid-anchor.ts",
        readFileSync(join(root, "../../demos/coreConcepts/coreTicket.ts"), "utf8").replace(
          "const who = (yield* Assigned).assignee\n    return { id, who }",
          "const reason = (yield* Paused).reason\n    return { id, reason }",
        ),
        'StrictReadMustBeProvablyActive<"Paused", "perspective">',
      ],
      [
        "missing-outcome.ts",
        sources.deadline.replace("on(Deadline.Done, Expired),", ""),
        "WorkOutcomeNeedsHandler",
      ],
    ] as const
    for (const [name, code] of witnesses) write(name, code)
    const { status, diagnostics } = compile()
    expect([1, 2]).toContain(status)
    const errors = diagnostics.trim().split(/\n(?=\S.*\(\d+,\d+\): error TS)/u)
    expect(errors).toHaveLength(witnesses.length)
    for (const [name, code, law] of witnesses) {
      const line =
        code
          .split("\n")
          .findIndex((s) => s.includes(name === "invalid-anchor.ts" ? "Query.gen(" : "Statechart.make(")) +
        1
      expect(errors.find((message) => message.startsWith(name + "(" + line + ","))).toContain(law)
    }
  },
  365000,
)

it("executes the introduction, comparison, Effect UI, and diagnostic listings against installed Effect and Motive", () => {
  const dir = mkdtempSync(join(import.meta.dirname, "../.wave2f-run-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  for (const { lesson } of wave2fLessons)
    for (const { blocks } of lesson.proseSections)
      for (const block of blocks) {
        if (block._tag === "Code" && block.language === "ts")
          writeFileSync(join(dir, block.filename!), block.code)
      }
  writeFileSync(
    join(dir, "triage.js"),
    ts.transpileModule(readFileSync(join(root, "../../demos/effectUi/model.ts"), "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    }).outputText,
  )
  // The listings import the compiled definition by its .js filename.
  writeFileSync(
    join(dir, "deploy-gate.js"),
    ts.transpileModule(sources.deployGate, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    }).outputText,
  )
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import { Effect, Layer, PrimaryKey } from "effect"
 import { StatechartEngine } from "@radiantops/motive"
 import { layer, play, TestHost } from "@radiantops/motive-ui-effect/testing"
 import { Note, cards } from "./mounted-and-children.ts"
 const panels = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
   const note = yield* play(Note, {})
   const group = yield* play(yield* cards, {})
   yield* TestHost.settle
   return [note.root.text(), group.root.text()]
 })).pipe(Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(layer)))))
 import { WorkflowEngine } from "effect/workflow"
 import { program } from "./run-memory.ts"
 import { simulate } from "./simulate-gate.ts"
 import { step } from "./effect-machine.ts"
 import { FulfillOrder, FulfillOrderLive } from "./workflow.ts"
 import { assign } from "./handle-faults.ts"
 const findings = []
 const log = console.error
 try {
   console.error = (_tag, context) => findings.push({ _tag, context })
   await import("./inspect-violation.ts")
 } finally {
   console.error = log
 }
 import { findings as advisories } from "./lint-advisories.ts"
 import { original, edited } from "./keyed-approval.ts"
 import { verifyDeploy } from "./recipe-modelcheck-timers.ts"
 import { runContention } from "./recipe-cross-root-pool.ts"
 const assigned = step({ _tag: "Unassigned" }, { _tag: "Assign", assignee: "Ada" })
 const resumed = step(step(assigned, { _tag: "Pause", reason: "waiting" }), { _tag: "Resume" })
 const result = await Effect.runPromise(
   FulfillOrder.execute({orderId:"42", amountCents:3500}).pipe(
     Effect.provide(FulfillOrderLive),
     Effect.provide(WorkflowEngine.layerMemory),
     Effect.timeout("4 seconds")
   )
 )
 const deploy = Effect.runSync(verifyDeploy)
 const contention = await Effect.runPromise(runContention.pipe(Effect.scoped))
 console.log(JSON.stringify({
   panels,
   gates: await Effect.runPromise(program),
   simulation: Effect.runSync(simulate),
   resumed,
   result,
   issues: findings,
   effect: Effect.isEffect(assign),
   advisories,
   keys: [original, edited].map(x => PrimaryKey.value(x)),
   deploy: { status: deploy.status, reached: deploy.reachability.reached },
   contention,
 }))
 `,
    ],
    { cwd: dir, encoding: "utf8", timeout: 12000 },
  )
  expect({ code: result.status, stderr: result.stderr }).toEqual({ code: 0, stderr: "" })
  const parsed = JSON.parse(result.stdout)
  expect(parsed).toMatchObject({
    panels: ["Empty", "Unassigned"],
    gates: {
      first: "Started",
      repeat: "AlreadyStarted",
      sameObject: false,
      saved: { seq: 1, mode: "open" },
      billingNow: { seq: 2, mode: "frozen" },
      searchNow: { seq: 1, mode: "open" },
    },
    simulation: { savedMode: "open", nextMode: "frozen", searchMode: "open" },
    resumed: { _tag: "Assigned", assignee: "Ada" },
    result: { receiptId: "charge-42-3500:shipment-42" },
    issues: [{ _tag: "ListenerAlwaysPreempted", context: [{ _tag: "ListenerAlwaysPreempted" }] }],
    effect: true,
    advisories: [{ _tag: "ListenerMustHaveSource", path: "", detail: "Pay" }],
    keys: ["signoff-7", "signoff-7"],
    deploy: { status: "Passed" },
    contention: {
      events: ["acquire:job-1", "release:job-1", "acquire:job-2", "release:job-2"],
      outcomes: ["Done", "Done"],
    },
  })
  expect(parsed.deploy.reached).toEqual(expect.arrayContaining(["Waiting", "Deployed", "Exhausted"]))
}, 15000)

it("bundles the browser-paired server recipe without host or Node imports", async () => {
  const dir = mkdtempSync(join(import.meta.dirname, "../.wave2f-browser-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const recipe = wave2fLessons
    .flatMap(({ lesson }) => lesson.proseSections)
    .flatMap(({ blocks }) => blocks)
    .find((block) => block._tag === "Code" && block.filename === "recipe-browser-server-page.ts")
  if (recipe?._tag !== "Code") throw new Error("Missing recipe-browser-server-page.ts snippet")
  const entry = join(dir, "recipe-browser-server-page.ts")
  writeFileSync(entry, recipe.code)
  const files = await bundleBrowser({ page: entry })
  expect(files.has("page.js")).toBe(true)
  for (const source of files.values())
    expect(source).not.toMatch(/from\s+["']node:|MOTIVE_GATEWAY_SECRET|@alchemy\.run\//iu)
}, 30000)

it("runs the browser recipe through a session gateway against the starter policy", () => {
  const dir = mkdtempSync(join(import.meta.dirname, "../.wave2f-live-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const radiantModules = join(dir, "node_modules/@radiantops")
  const effectModules = join(dir, "node_modules/@effect")
  mkdirSync(radiantModules, { recursive: true })
  mkdirSync(effectModules, { recursive: true })
  symlinkSync(join(workspace, "packages/motive-rpc"), join(radiantModules, "motive-rpc"), "dir")
  symlinkSync(
    join(workspace, "packages/motive-alchemy/node_modules/@effect/platform-node"),
    join(effectModules, "platform-node"),
    "dir",
  )
  const recipe = wave2fLessons
    .flatMap(({ lesson }) => lesson.proseSections)
    .flatMap(({ blocks }) => blocks)
    .find((block) => block._tag === "Code" && block.filename === "recipe-browser-server-page.ts")
  if (recipe?._tag !== "Code") throw new Error("Missing recipe-browser-server-page.ts snippet")
  writeFileSync(join(dir, "recipe-browser-server-page.ts"), recipe.code)
  writeFileSync(
    join(dir, "starter-ticket.ts"),
    readFileSync(join(workspace, "starters/ticket-alchemy/src/ticket.ts"), "utf8"),
  )
  writeFileSync(
    join(dir, "starter-policy.ts"),
    readFileSync(join(workspace, "starters/ticket-alchemy/src/policy.ts"), "utf8"),
  )
  const result = spawnSync(
    process.execPath,
    [
      "--no-warnings=ExperimentalWarning",
      "--input-type=module",
      "-e",
      `
 import { WebSocket as NodeWebSocket } from "@effect/platform-node/NodeWS"
 import { Statechart } from "@radiantops/motive"
 import * as MotiveAlchemy from "@radiantops/motive-alchemy"
 import { connect } from "@radiantops/motive-alchemy/client"
 import * as Node from "@radiantops/motive-alchemy/node"
 import { AccessDenied } from "@radiantops/motive-rpc"
 import { Effect, Option, Redacted } from "effect"
 import { authorize } from "./starter-policy.ts"
 import { TicketChart, TicketSurface, ticketId } from "./starter-ticket.ts"
 import { formatTicketStatus, mountTicketPage } from "./recipe-browser-server-page.ts"

 const rawToken = "a".repeat(64)
 const memberToken = Redacted.make(rawToken)
 const sessionCookie = "motive_session=valid-member"

 const app = MotiveAlchemy.make({
   name: "ticket",
   registrations: TicketChart.toLayer(),
   rpc: [
     MotiveAlchemy.expose(TicketSurface, {
       authorize: ({ payload }, headers) =>
         payload.instanceId === ticketId
           ? authorize(headers, memberToken)
           : Effect.fail(new AccessDenied()),
     }),
   ],
   beforeServe: Effect.gen(function* () {
     const ticket = (yield* TicketChart.client)(Statechart.id(ticketId))
     yield* ticket.start({ ticketId })
   }),
 })

 const waitFor = async (predicate, label) => {
   const deadline = Date.now() + 5000
   while (Date.now() < deadline) {
     if (predicate()) return
     await new Promise((resolve) => setTimeout(resolve, 15))
   }
   throw new Error("Timed out waiting for " + label)
 }

 const makeElements = () => {
   const listeners = new Set()
   const form = {
     addEventListener(type, fn) {
       if (type === "submit") listeners.add(fn)
     },
     removeEventListener(type, fn) {
       if (type === "submit") listeners.delete(fn)
     },
     submit() {
       for (const fn of listeners) fn({ preventDefault() {} })
     },
   }
   return {
     listeners,
     elements: {
       status: { textContent: "" },
       error: { textContent: "" },
       input: { value: "" },
       form,
     },
   }
 }

 const reordered = {
   pausedBeatsDelayedBanner: formatTicketStatus(
     { seq: 2, value: Option.some({ id: "42", who: "Sam" }) },
     { seq: 3, value: Option.some("Paused") },
   ),
   resumedBannerBeatsOldPause: formatTicketStatus(
     { seq: 4, value: Option.some({ id: "42", who: "Sam" }) },
     { seq: 3, value: Option.some("Paused") },
   ),
   resumedWorkingWaitsForBanner: formatTicketStatus(
     { seq: 3, value: Option.none() },
     { seq: 4, value: Option.some("Working") },
   ),
   mountedAssignedWaitsForBanner: formatTicketStatus(
     { seq: -1, value: Option.none() },
     { seq: 2, value: Option.some("Working") },
   ),
   bannerExitWaitsForNewStatus: formatTicketStatus(
     { seq: 3, value: Option.none() },
     { seq: 1, value: Option.some("Working") },
   ),
   initialUnassigned: formatTicketStatus(
     { seq: 1, value: Option.none() },
     { seq: 1, value: Option.some("Working") },
   ),
 }

 const output = await Effect.runPromise(
   Effect.scoped(
     Effect.gen(function* () {
       const server = yield* Node.serve(app, {
         host: "127.0.0.1",
         port: 0,
         storage: { kind: "sqlite", sqlitePath: ":memory:" },
       })
       const gateway = yield* Node.serveGateway({
         originUrl: server.url,
         allowInsecureLoopback: true,
         authenticateSession: ({ headers }) =>
           headers.cookie === sessionCookie
             ? Effect.succeed({ headers: { authorization: "Bearer " + rawToken } })
             : Effect.fail(new Node.SessionDenied()),
       })

       // Direct unauthenticated connection without the gateway fails the starter policy.
       const unauth = makeElements()
       const unmountUnauth = mountTicketPage(unauth.elements, { target: server.rpcUrl })
       yield* Effect.promise(() =>
         waitFor(() => unauth.elements.error.textContent.includes("AccessDenied"), "unauth direct"),
       )
       const directRejected = unauth.elements.error.textContent.includes("AccessDenied")
       yield* Effect.promise(() => unmountUnauth())

       // Simulate the browser's automatic same-origin Cookie + Origin headers on gateway upgrades.
       class BrowserSocket extends NodeWebSocket {
         constructor(url, protocols) {
           super(url, protocols, { headers: { Origin: gateway.url, Cookie: sessionCookie } })
         }
       }
       globalThis.WebSocket = BrowserSocket

       const main = makeElements()
       const unmount = mountTicketPage(main.elements, { target: gateway.rpcUrl })
       yield* Effect.promise(() =>
         waitFor(
           () => main.elements.status.textContent === "Unassigned" && main.listeners.size === 1,
           "initial",
         ),
       )
       const initial = main.elements.status.textContent

       // Pause and resume while unassigned: banner stays None so the positioned read must confirm Unassigned.
       const peer = (yield* connect([TicketSurface], gateway.rpcUrl)).Ticket(ticketId)
       yield* peer.send.Pause({ reason: "triage" })
       yield* Effect.promise(() =>
         waitFor(() => main.elements.status.textContent === "Paused", "unassigned pause"),
       )
       yield* peer.send.Resume()
       yield* Effect.promise(() =>
         waitFor(() => main.elements.status.textContent === "Unassigned", "unassigned resume"),
       )
       const resumedUnassigned = main.elements.status.textContent

       main.elements.input.value = "Sam"
       main.elements.form.submit()
       yield* Effect.promise(() =>
         waitFor(() => main.elements.status.textContent === "Assigned to Sam", "assign"),
       )
       const assigned = main.elements.status.textContent
       const assignError = main.elements.error.textContent

       yield* peer.send.Pause({ reason: "waiting" })
       yield* Effect.promise(() =>
         waitFor(() => main.elements.status.textContent === "Paused", "pause"),
       )
       const paused = main.elements.status.textContent

       yield* peer.send.Resume()
       yield* Effect.promise(() =>
         waitFor(() => main.elements.status.textContent === "Assigned to Sam", "assigned resume"),
       )
       const resumedAssigned = main.elements.status.textContent

       const denied = makeElements()
       const unmountDenied = mountTicketPage(denied.elements, { target: gateway.rpcUrl, id: "999" })
       yield* Effect.promise(() =>
         waitFor(() => denied.elements.error.textContent.includes("AccessDenied"), "denied error"),
       )
       const deniedErrorReported = denied.elements.error.textContent.includes("AccessDenied")
       yield* Effect.promise(() => unmountDenied())

       yield* Effect.promise(() => unmount())
       return {
         directRejected,
         initial,
         resumedUnassigned,
         assigned,
         assignError,
         paused,
         resumedAssigned,
         deniedErrorReported,
         listenersAfterUnmount: main.listeners.size,
         deniedListenersAfterUnmount: denied.listeners.size,
         reordered,
       }
     }),
   ),
 )
 console.log(JSON.stringify(output))
 `,
    ],
    { cwd: dir, encoding: "utf8", timeout: 25000 },
  )
  expect({ code: result.status, stderr: result.stderr }).toEqual({ code: 0, stderr: "" })
  expect(JSON.parse(result.stdout)).toEqual({
    directRejected: true,
    initial: "Unassigned",
    resumedUnassigned: "Unassigned",
    assigned: "Assigned to Sam",
    assignError: "",
    paused: "Paused",
    resumedAssigned: "Assigned to Sam",
    deniedErrorReported: true,
    listenersAfterUnmount: 0,
    deniedListenersAfterUnmount: 0,
    reordered: {
      pausedBeatsDelayedBanner: "Paused",
      resumedBannerBeatsOldPause: "Assigned to Sam",
      resumedWorkingWaitsForBanner: "Loading",
      mountedAssignedWaitsForBanner: "Loading",
      bannerExitWaitsForNewStatus: "Loading",
      initialUnassigned: "Unassigned",
    },
  })
}, 30000)

it("regenerates the package tables from every built public entry", async () => {
  const generatorPath = join(import.meta.dirname, "../scripts/generate-api-reference.ts")
  const generator: { generateApiReference(options: { repoRoot: string }): Promise<string> } = await import(
    generatorPath
  )
  expect(await generator.generateApiReference({ repoRoot: workspace })).toBe(
    readFileSync(join(root, "apiReferenceData.ts"), "utf8"),
  )
  expect(apiReferenceData.packageCount).toBe(11)
  const names = new Set<string>()
  let total = 0
  for (const pkg of apiReferenceData.packages) {
    expect(pkg.name).not.toBe("@radiantops/motive-site")
    expect(pkg.version).toBe(apiReferenceData.packages[0].version)
    for (const path of pkg.subpaths) {
      expect(path.specifier).not.toMatch(/internal|package[.]json/u)
      names.add(path.specifier)
      const symbols = path.symbols.map((item) => item.name)
      expect(symbols).toEqual([...new Set(symbols)].sort())
      total += symbols.length
    }
  }
  expect(names.size).toBe(apiReferenceData.subpathCount)
  expect(total).toBe(apiReferenceData.symbolCount)
  const entries = referencePackages.flatMap((pkg) => pkg.subpaths)
  const members = entries.flatMap((entry) => entry.symbols.flatMap((symbol) => symbol.members ?? []))
  expect(members.length).toBeGreaterThan(0)
  expect(members).toHaveLength(apiReferenceData.memberCount)
  const namespace = (name: string) => entries[0]!.symbols.find((symbol) => symbol.name === name)!.members!
  expect(namespace("Resource")).toContainEqual({ name: "orderedSettlement", kind: "function" })
  expect(namespace("Resource")).toContainEqual({ name: "SettlementCell", kind: "type" })
  expect(namespace("Statechart").map((m) => m.name)).toEqual(
    expect.arrayContaining(["make", "contract", "named", "id"]),
  )
  expect(namespace("Query").map((m) => m.name)).toEqual(
    expect.arrayContaining(["gen", "fn", "option", "substate", "each", "event"]),
  )
  for (const [module, safe] of [
    ["alchemy/client", true],
    ["alchemy/node", false],
    ["lint/graph", true],
    ["storage", false],
  ] as const) {
    expect(entries.find((entry) => entry.specifier === "@radiantops/motive-" + module)?.browserSafe).toBe(
      safe,
    )
  }
  const catalog = createSiteCatalog()
  for (const { href, title } of referenceDocLinks.values()) {
    const [id, anchor] = href.slice("/docs/".length).split("#")
    const lesson = catalog.getLesson(id!)!
    expect(lesson.title).toBe(title)
    expect([undefined, ...lesson.proseSections.map((section) => section.id)]).toContain(anchor)
  }
}, 60000)

it("compiles copied imports as values for every runtime testing namespace member", async () => {
  const { Locator, Play, Scene, Story, TestHost } = await import("@radiantops/motive-ui-effect/testing")
  const dir = mkdtempSync(join(import.meta.dirname, "../.wave2f-imports-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const rows = searchReferenceSymbols("", { specifier: "@radiantops/motive-ui-effect/testing" })
  const files: string[] = []
  // Enumerate actual JavaScript values so a mistaken type classification cannot skip the proof.
  for (const [name, namespace] of Object.entries({ Locator, Play, Scene, Story, TestHost })) {
    for (const key of Object.keys(namespace)) {
      const qualified = name + "." + key
      const row = rows.find((match) => match.name === qualified)
      // Effect's emitted JS also includes internal helpers absent from its declarations.
      if (!row) continue
      const file = join(dir, qualified + ".mts")
      writeFileSync(file, importLineFor(row.entry, row.symbol, row.member) + "\nvoid " + qualified + "\n")
      files.push(file)
    }
  }
  expect(files).toHaveLength(46)
  const program = ts.createProgram(files, {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
    verbatimModuleSyntax: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  })
  expect(
    ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
  ).toEqual([])
}, 30000)

it("keeps named and star type-only exports out of the core runtime", () => {
  const core = apiReferenceData.packages[0].subpaths[0]
  expect(core.specifier).toBe("@radiantops/motive")
  const file = join(workspace, "packages/motive/dist/Errors.d.ts")
  const program = ts.createProgram([file], { noLib: true, noResolve: true, types: [] })
  const checker = program.getTypeChecker()
  const errors = checker.getSymbolAtLocation(program.getSourceFile(file)!)!
  const names = checker.getExportsOfModule(errors).map((symbol) => symbol.getName())
  expect(names).toContain("ChartNotRegistered")
  // The explicit runtime re-export from Engine takes precedence over the type star.
  expect(core.symbols.find((item) => item.name === "Fault")?.kind).toBe("value")
  const erased = new Set([
    ...names,
    "ChangesError",
    "RootInstanceId",
    "ChangesHistoryGap",
    "ChartNotRegistered",
    "Frame",
  ])
  erased.delete("Fault")
  for (const name of erased)
    expect(core.symbols.find((item) => item.name === name)).toMatchObject({
      name,
      kind: expect.stringMatching(/^(type|interface)$/u),
    })
})

it("bundles the entire wave without host or editor dependencies", async () => {
  const files = await bundleBrowser({ wave: join(root, "index.ts") })
  expect(files.has("wave.js")).toBe(true)
}, 30000)

it("keeps the starter walkthrough with a single eight-topology proof matrix", () => {
  const blocks = deployment.lesson.proseSections.flatMap((section) => section.blocks)
  expect(blocks.filter((block) => block._tag === "Code")).toHaveLength(19)
  const tables = blocks.filter((block) => block._tag === "Table")
  expect(tables).toHaveLength(1)
  expect(tables[0]!.headers).toHaveLength(6)
  expect(tables[0]!.rows.map((row) => row.length)).toEqual(Array(8).fill(6))
  expect(tables[0]!.rows.map(([target, proof]) => [target, proof])).toEqual([
    ["Local SQLite `/local · /database`", "Verified live"],
    ["Docker SQLite `/docker`", "Verified live"],
    ["Docker PostgreSQL 18.4 `/docker`", "Verified live"],
    ["AWS Fargate + RDS `/aws`", "Preview"],
    ["Fly + Fly Postgres `/fly`", "Preview"],
    ["Fly + Neon `/fly · /neon`", "Preview"],
    ["E2B / Daytona / Modal `/sandbox`", "Preview"],
    ["Cloudflare Gateway `/cloudflare · /aws`", "Preview"],
  ])
  expect(blocks).toContainEqual(expect.objectContaining({ _tag: "Subheading", id: "standalone-starters" }))
  const binding = blocks.find(
    (block) => block._tag === "Paragraph" && block.text.includes("ArchiveAssignment"),
  )
  expect(binding).toMatchObject({ text: expect.stringContaining("Ticket example below") })
  const probes = blocks.findIndex((block) => block._tag === "Subheading" && block.text === "Startup probes")
  expect(blocks[probes + 1]).toMatchObject({
    _tag: "List",
    items: [
      { lead: "`GET /healthz`" },
      { lead: "`GET /readyz`", detail: expect.stringContaining("RecoveryReadiness.awaitReady") },
      { lead: "`/rpc`", detail: expect.stringMatching(/^and Workbench routes .*426 WebSocketRequired/u) },
    ],
  })
})

it("shows exact identifiers and authoritative destinations in the full palette", async () => {
  const catalog = createSiteCatalog()
  const index = buildSearchIndex(catalog)
  expect(
    catalog.getLesson("child-charts/ports")?.proseSections.find((s) => s.id === "beat-1")?.blocks[0]?._tag,
  ).toBe("Explorable")
  const expected = [
    ["Query.option", "/docs/data-and-queries/query-option#strict-vs-optional"],
    ["Port.make", "/docs/child-charts/ports#beat-1"],
    ["View.make", "/docs/views-and-rpc/overview#view-surface"],
    ["Statechart.make", "/docs/state-modeling/chart-and-instance#chart-definition"],
    ["WorkOutcomeNeedsHandler", "/docs/side-effects/activities-and-invoke#where-work-runs"],
  ] as const
  expect(querySearchIndex(index, "WorkOutcomeNe")[0]?.matchedIdentifier?.name).toBe(
    "WorkOutcomeNeedsHandler",
  )
  const props = { catalog, initialRoute: Option.getOrThrow(SiteRoute.parse("/docs")) }
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  const host = document.createElement("div")
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    vi.unstubAllGlobals()
    host.remove()
  })
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  vi.stubGlobal("fetch", async () => Response.json(index))
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  host.querySelector<HTMLButtonElement>(".ms-search-trigger")!.click()
  await expect.poll(() => host.querySelector<HTMLDialogElement>("dialog.ms-palette")?.open).toBe(true)
  const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!
  const selected = () => host.querySelector<HTMLElement>('.ms-palette [aria-selected="true"]')
  const details = new Map<string, string | undefined>()
  for (const [name, href] of expected) {
    const kind = name === "WorkOutcomeNeedsHandler" ? "diagnostic" : "symbol"
    expect(querySearchIndex(index, name.toLowerCase())[0]).toMatchObject({
      href,
      matchedIdentifier: { name, kind },
    })
    input.value = name
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await expect.poll(() => selected()?.dataset.href).toBe(href)
    const badge = selected()?.querySelector(".ms-palette-copy strong code.ms-palette-symbol")
    expect(badge?.textContent).toBe(name)
    expect(badge?.getAttribute("data-symbol-kind")).toBe(kind)
    expect(selected()?.querySelector("strong small")?.textContent).toBe(
      kind === "diagnostic" ? "Diagnostic" : "API",
    )
    details.set(name, selected()?.querySelector(".ms-palette-detail")?.textContent ?? undefined)
  }
  expect(details.get("Query.option")).toBe("Typestate Queries · Docs")
}, 30000)

it("keeps the platform guides on dedicated interactive labs without legacy browser beat listings", () => {
  const listings = wave2fLessons
    .slice(15)
    .flatMap(({ examples }) => examples.filter((e) => e.mode === "browser"))
  expect(listings).toEqual([])
})

it("renders all four new guides and their section links with the expanded catalog", async () => {
  const catalog = createSiteCatalog()
  for (const { lesson } of wave2fLessons.slice(15)) {
    const initialRoute = Option.getOrThrow(SiteRoute.parse("/docs/" + lesson.id))
    const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute }))
    expect(page.failures).toEqual([])
    const dom = new DOMParser().parseFromString(page.html, "text/html")
    for (const section of lesson.proseSections) expect(dom.getElementById(section.id)).not.toBeNull()
    for (const card of lesson.applications ?? [])
      expect(dom.querySelector('a[href="' + card.href + '"]')).not.toBeNull()
  }
})

it("distinguishes diagnostic names, ambiguous prefixes and plain prose", () => {
  const catalog = createSiteCatalog()
  const lesson = catalog.lessons[0]!
  const diagnostics = [
    "StepBudgetExceeded",
    "ReceiptExpired",
    "ChangesHistoryGap",
    "EventRefused",
    "AccessDenied",
    "InstanceParked",
    "StepDefect",
    "Conflict",
    "InputMalformed",
    "ListenerAlwaysPreempted",
    "InstanceEnded",
    "AlreadyStarted",
    ...Object.keys(rules),
  ]
  const example = {
    ...lesson.beats[0]!,
    sourceCode: diagnostics.join(" ") + " Port.activity Port.make",
    body: "A quiescent board",
  }
  const index = buildSearchIndex({ ...catalog, lessons: [{ ...lesson, beats: [example] }] })
  const record = index.records.find((r) => r.id === lesson.id + "#" + example.id)!
  const isolated = { version: 1, records: [record] } as const
  for (const name of diagnostics)
    expect(querySearchIndex(isolated, name)[0]?.matchedIdentifier).toEqual({ name, kind: "diagnostic" })
  expect(querySearchIndex(isolated, "port")[0]?.matchedIdentifier).toBeUndefined()
  expect(querySearchIndex(isolated, "port.m")[0]?.matchedIdentifier).toEqual({
    name: "Port.make",
    kind: "symbol",
  })
  expect(querySearchIndex(isolated, "quiescent")[0]?.matchedIdentifier).toBeUndefined()
})
