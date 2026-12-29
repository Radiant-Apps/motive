// From the repository root after pnpm run build: node packages/motive-workbench/test/chromium-workbench.ts
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { EventEmitter, once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { isBuiltin } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { setTimeout as delay } from "node:timers/promises"
import { checkMobileInspector, type Evidence } from "./chromium-labels.ts"
import { rolldown } from "rolldown"

import { channel, findChrome, type Send } from "../../../scripts/chromium.ts"
const chromeBin = await findChrome()
const started = performance.now()
const cleanup = new AsyncDisposableStack()
const host = "127.0.0.1"
const entry = (name: string) => join(import.meta.dirname, "workbench-chromium-" + name + ".ts")

async function bundle() {
  const elkWorker = fileURLToPath(
    new URL("./internal/elk-worker.js", import.meta.resolve("@radiantops/motive-layout-elkjs")),
  )
  const browser = await rolldown({
    input: { page: entry("page"), worker: entry("worker"), "internal/elk-worker": elkWorker },
    platform: "browser",
    // Mixing the root tsconfig's source aliases with package self-imports
    // installs two independent chart registries. Use built packages throughout.
    tsconfig: false,
    external(id) {
      if (isBuiltin(id) || id.startsWith("node:"))
        throw new Error("Node dependency in browser bundle: " + id)
      return false
    },
    onLog(level, log, handler) {
      if (log.code === "UNRESOLVED_IMPORT") throw new Error(log.message)
      handler(level, log)
    },
  })
  const modules = new Map<string, string>()
  try {
    const { output } = await browser.generate({ format: "es", entryFileNames: "[name].js" })
    for (const file of output) {
      assert.equal(file.type, "chunk")
      for (const name of [...file.imports, ...file.dynamicImports])
        assert(
          output.some((other) => other.fileName === name),
          "Unbundled browser import: " + name,
        )
      modules.set("/" + file.fileName, file.code)
    }
  } finally {
    await browser.close()
  }
  return modules
}

async function serve(modules: Awaited<ReturnType<typeof bundle>>) {
  const requests: (string | string[] | undefined)[] = []
  const missing: string[] = []
  const app = createServer(({ url = "", headers }, response) => {
    response.setHeader("Cache-Control", "no-store")
    if (url === "/") {
      response.setHeader("Content-Type", "text/html; charset=utf-8")
      response.end(`<!doctype html>
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Incident explorer</title><link rel="icon" href="data:,">
        <style>body{margin:0;color-scheme:light dark;background:Canvas}main{display:grid;min-height:100dvh}</style>
        <script type="module" src="/page.js"></script>`)
    } else if (modules.has(url)) {
      if (url === "/worker.js") requests.push(headers["sec-fetch-dest"])
      response.setHeader("Content-Type", "text/javascript")
      response.end(modules.get(url))
    } else {
      missing.push(url)
      response.writeHead(404).end()
    }
  })
  cleanup.defer(() => app[Symbol.asyncDispose]())
  app.listen(0, host)
  await once(app, "listening")
  return {
    url: "http://" + host + ":" + (app.address() as import("node:net").AddressInfo).port + "/",
    requests,
    missing,
  }
}

async function bounded<T>(name: string, operation: Promise<T>, ms = 8000) {
  let timer
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timeout waiting for " + name)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function until<T>(name: string, read: () => Promise<T> | T) {
  const deadline = performance.now() + 8000
  while (performance.now() < deadline) {
    const value = await read()
    if (value) return value as Exclude<Awaited<T>, false | 0 | "" | null | undefined>
    await delay(20)
  }
  throw new Error("Timeout waiting for " + name)
}

function launch(command: string, args: string[], stdio: ["ignore", "ignore", "pipe"]) {
  const child = spawn(command, args, { stdio })
  const exited = new Promise<
    { code: number | null; signal: NodeJS.Signals | null } | { error: Error; code?: never; signal?: never }
  >((resolve) => {
    child.once("error", (error) => resolve({ error }))
    child.once("exit", (code, signal) => resolve({ code, signal }))
  })
  cleanup.defer(async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM")
      if (!(await Promise.race([exited, delay(1500, false, { ref: false })]))) child.kill("SIGKILL")
    }
    await bounded(command + " exit", exited)
  })
  return { child, exited }
}

async function chromium(directory: string, url: string) {
  const profile = join(directory, "chrome")
  const { child, exited } = launch(
    chromeBin,
    [
      "--headless=new",
      ...(process.platform === "linux" && (process.env.CI || process.env.MOTIVE_CHROME_NO_SANDBOX === "1")
        ? ["--no-sandbox"]
        : []),
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--no-default-browser-check",
      "--no-startup-window",
      "--disable-extensions",
      "--disable-background-networking",
    ],
    ["ignore", "ignore", "pipe"],
  )
  let stderr = ""
  child.stderr.on("data", (data) => {
    stderr = (stderr + data).slice(-4000)
  })
  const port = await until("DevToolsActivePort", async () => {
    assert(
      child.pid && child.exitCode === null && child.signalCode === null,
      "Chromium failed to start: " + stderr,
    )
    try {
      return Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0])
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error
    }
  })
  const response = await fetch("http://" + host + ":" + port + "/json/version", {
    signal: AbortSignal.timeout(5000),
  })
  const { webSocketDebuggerUrl, Browser: version } = (await response.json()) as {
    webSocketDebuggerUrl: string
    Browser: string
  }
  const ws = new WebSocket(webSocketDebuggerUrl)
  const loads = new EventEmitter()
  const exceptions: string[] = []
  cleanup.defer(async () => {
    if (ws.readyState === WebSocket.OPEN) {
      closeBrowser()
      await Promise.race([exited, delay(1500, undefined, { ref: false })])
    }
    ws.close()
  })
  const { call, close: closeBrowser } = channel(
    ws,
    (name, promise) => bounded(name, promise, 40_000),
    () => stderr,
    ({ sessionId, method, params }) => {
      if (method === "Page.loadEventFired") {
        loads.emit(sessionId)
      } else if (method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(params.type)) {
        exceptions.push(params.args.map((arg) => arg.value ?? arg.description).join(" "))
      } else if (method === "Runtime.exceptionThrown") {
        const details = params.exceptionDetails
        exceptions.push(details.exception?.description ?? details.text)
      } else if (method === "Log.entryAdded" && ["error", "warning"].includes(params.entry.level)) {
        exceptions.push(params.entry.text)
      }
    },
  )
  await bounded("CDP WebSocket", once(ws, "open"))

  const { targetId } = await call("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true })
  const send: Send = (method, params) => call(method, params, sessionId)
  await send("Runtime.enable")
  await send("Page.enable")
  await send("Log.enable")

  async function evaluate(expression: string, target = sessionId) {
    const { result, exceptionDetails } = await call(
      "Runtime.evaluate",
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      target,
    )
    if (exceptionDetails)
      throw new Error(
        expression + ": " + (exceptionDetails.exception?.description ?? exceptionDetails.text),
      )
    return result.value
  }

  const loaded = once(loads, sessionId)
  await send("Page.navigate", { url })
  await bounded("document load", loaded)
  assert.deepEqual(exceptions, [])
  const workers = await until("SharedWorker", async () => {
    assert.deepEqual(exceptions, [])
    const seen = (await call("Target.getTargets")).targetInfos.filter((t) => t.type === "shared_worker")
    return seen.length && seen
  })
  assert.deepEqual(
    workers.map((t) => t.url),
    [url + "worker.js"],
  )
  const worker = await call("Target.attachToTarget", { targetId: workers[0]!.targetId, flatten: true })
  await call("Runtime.enable", undefined, worker.sessionId)
  const wait = (expression: string) =>
    until(expression, async () => {
      assert.deepEqual(exceptions, [])
      return evaluate(expression)
    })
  await wait("!!window.proof")
  const deliveries = await until("Assigned delivery", () =>
    evaluate("self.deliveries.length && self.deliveries", worker.sessionId),
  )
  assert.deepEqual(deliveries, ["Ada Chen"])
  assert.deepEqual(await evaluate("indexedDB.databases().then(dbs => dbs.map(db => db.name))"), [
    "incidents",
  ])
  // The page and the worker also hold a lock each, to notice when the other goes.
  const locks: string[] = await evaluate("navigator.locks.query().then(({held}) => held.map(l => l.name))")
  assert.deepEqual(
    locks.filter((name) => !name.startsWith("motive-browser/")),
    ["incident-explorer"],
  )
  return { version, send, evaluate, wait, exceptions, deliveries }
}

const screenshots = process.env.MOTIVE_SCREENSHOT_DIR || (await mkdtemp(join(tmpdir(), "workbench-png-")))
await mkdir(screenshots, { recursive: true })

type Chrome = Awaited<ReturnType<typeof chromium>>
type WorkbenchEvidence = Evidence & {
  assignment: { seq: number; configuration: string[]; facets: Record<string, unknown> }[]
}
type UI = ReturnType<typeof driver>
function driver({ send, evaluate, wait }: Chrome) {
  const frames = () =>
    evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))")
  async function viewport(width: number, height: number, polarity: string, dpr = 1) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile: width <= 390,
    })
    await send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: polarity },
        { name: "prefers-reduced-motion", value: dpr === 2 ? "reduce" : "no-preference" },
      ],
    })
    await mouse("mouseMoved", { x: 1, y: 1 })
    await evaluate("window.scrollTo(0,0); document.fonts.ready.then(() => true)")
    await frames()
    await evaluate(`Promise.allSettled(document.getAnimations()
      .filter(a => a.effect?.getTiming().iterations !== Infinity && a.animationName !== "motive-wire-flow")
      .map(a => a.finished)).then(() => true)`)
  }
  async function capture(name: string, width?: number, height?: number) {
    const { data } = await send("Page.captureScreenshot", { format: "png", fromSurface: true })
    const png = Buffer.from(data, "base64")
    if (width !== undefined)
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], "PNG dimensions")
    await writeFile(join(screenshots, name + ".png"), png)
  }
  const mouse = (
    type: "mouseMoved" | "mousePressed" | "mouseReleased",
    point: { x: number; y: number },
    down = type === "mousePressed",
  ) =>
    send("Input.dispatchMouseEvent", {
      type,
      ...point,
      button: "left",
      buttons: down ? 1 : 0,
      clickCount: type === "mouseMoved" ? 0 : 1,
    })
  async function rect(selector: string) {
    const box = await evaluate(
      `document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().toJSON()`,
    )
    assert(box?.width && box.height, "Missing target " + selector)
    return box
  }
  async function click(selector: string) {
    const box = await rect(selector)
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    assert(
      await evaluate(
        `!!document.elementFromPoint(${point.x},${point.y})?.closest(${JSON.stringify(selector)})`,
      ),
      "Obscured " + selector,
    )
    await mouse("mousePressed", point)
    await mouse("mouseReleased", point)
    await frames()
  }
  async function key(key: string) {
    const codes: Record<string, string> = { "?": "Slash", s: "KeyS", j: "KeyJ", k: "KeyK" }
    const params = { key, code: codes[key] ?? key, modifiers: key === "?" ? 8 : 0 }
    // Only a key with text presses the focused button.
    await send(
      "Input.dispatchKeyEvent",
      key === "Enter" ? { type: "keyDown", text: "\r", ...params } : { type: "rawKeyDown", ...params },
    )
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...params })
    await frames()
  }
  return { frames, viewport, capture, mouse, rect, click, key, evaluate, wait, send }
}

const active = (phase: string) => ["", "Active", "Active.Work", "Active.Work." + phase, "Active.SLA"]
const events = ["Start", "Assign", "Pause", "Resume", "Resolve"]
const get = (selector: string) => "document.querySelector(" + JSON.stringify(selector) + ")"
const all = (selector: string) => "[...document.querySelectorAll(" + JSON.stringify(selector) + ")]"
const read = (ui: UI, selector: string) => ui.evaluate(get(selector) + "?.textContent")
const badge = ".mw-status .mw-badge"
const selected = '.mw-row[aria-selected="true"]'
const liveRow = '.mw-row[data-live="true"]'
const note = "Error rate back to baseline"
const noteField = '.mw-controls input[name="note"]'

async function position(ui: UI, seq: number, head: number, pinned: boolean) {
  const label = pinned ? `${head - seq} ${head - seq === 1 ? "step" : "steps"} back` : "LIVE"
  await ui.wait(
    `${get(badge)}.textContent === "${label}" && ${get(selected)}?.dataset.seq === "${seq}" && ${get(liveRow)}?.dataset.seq === "${head}"`,
  )
  await ui.wait(`${get(".mw-diary")}.getAttribute("aria-activedescendant") === ${get(selected)}.id`)
  assert.equal(await read(ui, ".mw-status .mw-seq"), "#" + seq)
  assert.equal(await read(ui, ".mw-transport .mw-badge"), label)
  assert.equal(await read(ui, ".mw-transport .mw-seq"), "#" + seq)
  assert.equal(await ui.evaluate(all(selected) + ".length"), 1)
  assert.equal(await ui.evaluate(get(selected) + '.getAttribute("aria-setsize")'), String(head))
  assert.match(await ui.evaluate("getComputedStyle(" + get(badge) + ").fontVariantNumeric"), /tabular-nums/)
}

async function choose(ui: UI, panel: string, event: string) {
  const selector = panel + " select"
  const tags = await ui.evaluate(all(selector + " option") + ".map(option => option.value)")
  const index = tags.indexOf(event)
  assert(index >= 0, `Expected ${event}, available: ${tags}`)
  await ui.evaluate(get(selector) + ".focus()")
  // Type-ahead keeps the select in the page instead of opening an OS menu.
  for (const letter of event.toLowerCase())
    await ui.send("Input.dispatchKeyEvent", { type: "char", key: letter, text: letter })
  await ui.frames()
  assert.equal(await ui.evaluate(get(selector) + ".value"), event)
}

async function inspectLive(ui: UI) {
  const { head, steps, snapshot, assignment }: WorkbenchEvidence = await ui.evaluate("proof.evidence()")
  assert.equal(head.chartName, "Incident")
  assert.equal(head.instanceId, "incident-42")
  assert.equal(head.status, "running")
  assert.equal(head.seq, 5)
  assert.equal(snapshot.seq, head.seq)
  assert.equal(snapshot.instanceId, head.instanceId)
  assert.equal(snapshot.chartName, head.chartName)
  const stored = head.head
  assert.equal(stored.status, snapshot.status)
  assert.deepEqual(Object.values(stored.states), snapshot.states)
  assert.deepEqual(snapshot.configuration, active("Monitoring"))
  assert.deepEqual(
    assignment.map((row) => [row.seq, row.configuration]),
    [
      [1, ["", "Unassigned"]],
      [2, active("Triage")],
    ],
  )
  assert.equal(assignment[0]!.facets.Active, undefined)
  assert.deepEqual(assignment[1]!.facets.Active, { _tag: "Active", assignee: "Ada Chen" })
  assert.deepEqual(
    steps.map((step) => step.event._tag),
    events,
  )
  assert.deepEqual(
    steps.map((step) => step.seq),
    [1, 2, 3, 4, 5],
  )
  const { single } = Object.values(stored.work)[0]!
  assert.equal(single.revision, 2)
  assert.equal(single.deadline, steps[1]!.occurredAt + 900_000)
  await position(ui, 5, 5, false)
  await ui.wait("!!" + get("svg[data-motive-diagram]"))
  assert.equal(await ui.evaluate(get(".mw-storage") + " === null"), true)
  assert.equal(await read(ui, ".mw-availability"), "Ready")
  assert.deepEqual(await ui.evaluate(all(".mw-outcome") + ".map(el => el.textContent)"), [
    "Root → Unassigned",
    "Unassigned → Triage + SLA",
    "Triage → Paused",
    "Paused → Triage",
    "Triage → Monitoring",
  ])
  assert.deepEqual(
    await ui.evaluate(
      all(".mw-row") +
        `.map(row => [
    Number(row.dataset.seq),row.querySelector(".mw-trigger").textContent,row.querySelector("time").textContent,
  ])`,
    ),
    steps.map((step) => [step.seq, step.event._tag, new Date(step.occurredAt).toISOString().slice(11, 23)]),
  )
  assert.equal(await read(ui, '.mw-tabs [aria-selected="true"]'), "State")
  assert.deepEqual(
    await ui.evaluate(all(".mw-tree .mw-link") + ".map(node => node.textContent)"),
    snapshot.states.map((state) => state._tag),
  )
  const outbox = ".mw-main > .mw-diary + .mw-outbox"
  assert(await ui.evaluate(get(outbox) + ".checkVisibility()"))
  assert.deepEqual(await ui.evaluate(all(outbox + " [data-status]") + ".map(el => el.dataset.status)"), [
    "pending",
    "delivering",
    "refused",
    "exhausted",
    "delivered",
  ])
  // Constrain the real list so this fixture overflows on every platform.
  const list = get(outbox + " .mw-list")
  await ui.evaluate(`${list}.style.maxBlockSize = '60px'; ${list}.focus()`)
  assert(
    await ui.evaluate(`document.activeElement === ${list} && ${list}.scrollHeight > ${list}.clientHeight`),
  )
  for (const [key, windowsVirtualKeyCode] of [
    ["End", 35],
    ["Home", 36],
    ["ArrowDown", 40],
    ["ArrowUp", 38],
  ] as const) {
    const params = { key, code: key, windowsVirtualKeyCode }
    await ui.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...params })
    await ui.send("Input.dispatchKeyEvent", { type: "keyUp", ...params })
    if (key === "End") await ui.wait(`${list}.scrollTop + ${list}.clientHeight >= ${list}.scrollHeight - 1`)
    if (key === "Home") await ui.wait(`${list}.scrollTop === 0`)
    await ui.frames()
    await position(ui, 5, 5, false)
  }
  await ui.evaluate(`${list}.blur(); ${list}.style.removeProperty("max-block-size")`)
  const state = await read(ui, ".mw-now")
  for (const text of [
    "Snapshot #5",
    "INC-42",
    "Ada Chen",
    "Latency recovered",
    "Active.SLA · Review",
    "Armed #2",
  ])
    assert(state.includes(text), text)
  assert.match(await read(ui, ".mw-countdown"), /^\d+m \d+s remaining$/)
  assert.match(await ui.evaluate(get(".mw-countdown") + ".title"), /^[1-9]\d+ ms$/)
  await ui.click(".mw-tabs button:nth-child(2)")
  await ui.wait(get(".mw-step"))
  assert.match(await read(ui, ".mw-step"), /Step #5.*Resolve/s)
  await ui.click(".mw-tabs button:nth-child(3)")
  await ui.wait(get(".mw-full"))
  const json = JSON.parse(await read(ui, ".mw-full"))
  assert.equal(json.seq, head.seq)
  assert.deepEqual(json.configuration, snapshot.configuration)
  assert.deepEqual(Object.values(json.facets), snapshot.states)
  assert.equal(json.timers[0].deadline, single.deadline)
  await ui.click(".mw-tabs button:nth-child(4)")
  await ui.wait(get(".mw-panel [data-status]"))
  assert.deepEqual(
    await ui.evaluate(all(".mw-panel [data-status]") + ".map(node => node.dataset.status)"),
    ["warning", "error"],
  )
  assert.match(await read(ui, ".mw-panel"), /incident.ts:41:7/)
  await ui.click(".mw-tabs button:first-child")
  await ui.wait(get(".mw-now"))
  return { head: head.seq, events, configuration: json.configuration, reviewArmedAt: single.revision }
}

async function scrub(ui: UI) {
  const { left, width, top, height } = await ui.rect(".mw-track")
  const point = (ratio: number) => ({ x: left + width * ratio - 1, y: top + height / 2 })
  await ui.mouse("mousePressed", point(1))
  for (const ratio of [0.75, 0.5, 0.25]) {
    await ui.mouse("mouseMoved", point(ratio), true)
    await ui.frames()
    assert(await ui.evaluate('!!document.querySelector("[data-motive-chart][data-scrubbing]")'))
  }
  await ui.mouse("mouseReleased", point(0.25))
  await position(ui, 2, 5, true)
  assert(await ui.evaluate('!document.querySelector("[data-motive-chart][data-scrubbing]")'))
  await ui.wait(get(".mw-fork-here") + ".disabled === false")
  assert.equal(await read(ui, '.mw-tabs [aria-selected="true"]'), "Diff")
  assert.equal(await read(ui, ".mw-step h3"), "Step #2")
  const diff = await ui.evaluate(
    all(".mw-step [data-change]") +
      '.map(change => [change.dataset.change, ...[...change.querySelectorAll("code")].map(el => el.textContent)])',
  )
  assert.deepEqual(diff, [["Added", "Active.assignee", '"Ada Chen"']])
  assert.deepEqual(
    await ui.evaluate(
      all('[data-motive-chart] article[data-active="true"]') + ".map(el => el.dataset.semanticId)",
    ),
    active("Triage").map((path) => "state:" + path),
  )
  return diff
}

async function navigate(ui: UI) {
  await ui.evaluate(get(".mw-diary") + ".focus()")
  const keys: [string, number][] = [
    ["k", 4],
    ["ArrowUp", 3],
    ["j", 4],
    ["ArrowDown", 5],
    ["Home", 1],
    ["End", 5],
    ["Enter", 5],
    ["End", 5],
  ]
  for (const [key, seq] of keys) {
    await ui.key(key)
    await position(ui, seq, 5, key !== "End")
    if (seq === 1) {
      await ui.click(".mw-fork-here")
      await ui.wait("!!" + get(".mw-fork"))
      assert.equal((await ui.evaluate("proof.branch()")).baseSeq, 1)
      await ui.click('.mw-fork [aria-label="Close fork"]')
      await ui.wait("!" + get(".mw-fork"))
      await ui.evaluate(get(".mw-diary") + ".focus()")
    }
  }
  await ui.click(".mw-tabs button:first-child")
  const diff = await scrub(ui)
  await ui.click('[data-motive-chart] [data-anchor="state:Active"]')
  await ui.wait("!!" + get(".mw-anatomy"))
  await ui.key("s")
  await ui.wait("document.activeElement === " + get(".mw-controls select"))
  await ui.key("?")
  assert.equal(await read(ui, ".mw-keys"), undefined, "Do not steal a form keystroke")
  await ui.evaluate(get('.mw-controls [aria-label="Close controls"]') + ".focus()")
  await ui.key("?")
  const layers = () =>
    ui.evaluate(
      `[!!${get(".mw-keys")}, !${get(".mw-controls")}.hidden, !!${get(".mw-anatomy")}, ${get(badge)}.dataset.live === "true"]`,
    )
  assert.deepEqual(await layers(), [true, true, true, false])
  for (const expected of [
    [false, true, true, false],
    [false, false, true, false],
    [false, false, false, false],
    [false, false, false, true],
  ]) {
    await ui.key("Escape")
    assert.deepEqual(await layers(), expected)
  }
  await position(ui, 5, 5, false)
  return { keys: keys.map(([key]) => key), escape: ["shortcuts", "controls", "anatomy", "live"], diff }
}

async function counterfactual(ui: UI) {
  const before = await ui.evaluate("proof.evidence()")
  await scrub(ui)
  await ui.click(".mw-fork-here")
  await ui.wait("!!" + get(".mw-fork"))
  const initial = await ui.evaluate("proof.branch()")
  assert.equal(initial.baseSeq, 2)
  assert.equal(initial.forkSeq, 2)
  assert.deepEqual(initial.activeStates, active("Triage"))
  assert.deepEqual(await ui.evaluate(all(".mw-compare h3") + ".map(el => el.textContent)"), [
    "FORK @ #2 · SIMULATED",
    "LIVE @ #5",
  ])
  await choose(ui, ".mw-fork", "Cancel")
  await ui.click(".mw-fork button[type=submit]")
  await ui.wait(get(".mw-fork .mw-bar") + '.textContent.includes("Branch step #3")')
  const branch = await ui.evaluate("proof.branch()")
  assert.equal(branch.branchId, initial.branchId)
  assert.equal(branch.forkSeq, 3)
  assert.equal(branch.lastOutcome, "Handled")
  assert.equal(branch.lastEventTag, "Cancel")
  assert.equal(branch.status, "Done")
  assert.deepEqual(branch.activeStates, ["", "Cancelled"])
  assert.match(await read(ui, ".mw-compare section:first-child"), /Cancelled · unique/)
  assert.match(await read(ui, ".mw-compare section:last-child"), /Active.Work.Monitoring · unique/)
  assert.equal(await read(ui, ".mw-differences summary"), "5 facet changes · status differs")
  await ui.click(".mw-differences summary")
  const changes = await ui.evaluate(all(".mw-differences .mw-line") + ".map(row => row.textContent)")
  assert.deepEqual(changes, [
    "RemovedActive",
    "RemovedActive.Work",
    "RemovedActive.Work.Monitoring",
    "RemovedActive.SLA",
    "AddedCancelled",
  ])
  await ui.click(".mw-differences summary")
  await position(ui, 2, 5, true)
  assert.deepEqual(
    await ui.evaluate("proof.evidence()"),
    before,
    "A simulation must leave the whole checkpoint, native state and durable diary unchanged",
  )
  return {
    base: branch.baseSeq,
    fork: branch.forkSeq,
    status: branch.status,
    live: before.head.seq,
    changes,
  }
}

async function liveSend(ui: UI) {
  await ui.click('.mw-fork [aria-label="Close fork"]')
  await ui.wait("!" + get(".mw-fork"))
  await ui.evaluate(get(".mw-diary") + ".focus()")
  await ui.key("s")
  assert.equal(await read(ui, ".mw-controls .mw-target"), "Targets LIVE head (#5)")
  const statuses = await ui.evaluate(
    all(".mw-controls .mw-outbox [data-status]") + ".map(el => el.dataset.status)",
  )
  assert.deepEqual(statuses, ["pending", "delivering", "refused", "exhausted", "delivered"])
  assert.equal(await ui.evaluate(get(".mw-controls select") + ".value"), "Annotate")
  assert.equal(
    await ui.evaluate(get(noteField) + ".value"),
    note,
    "Keep a draft through inspection and simulation",
  )
  await ui.click(".mw-controls button[type=submit]")
  await ui.wait(get(".mw-controls .mw-target") + '.textContent === "Targets LIVE head (#6)"')
  await position(ui, 2, 6, true)
  assert.equal(await read(ui, ".mw-step h3"), "Step #2")
  assert.match(await read(ui, ".mw-step [data-change]"), /Active.assignee.*Ada Chen/s)
  const { head, snapshot, steps }: WorkbenchEvidence = await ui.evaluate("proof.evidence()")
  assert.equal(head.seq, 6)
  assert.equal(snapshot.seq, 6)
  assert.equal(snapshot.states.find((s) => s._tag === "Monitoring")!.note, note)
  assert.deepEqual(steps[5]!.event, { _tag: "Annotate", note })
  assert.equal(
    await ui.evaluate("document.activeElement.tagName"),
    "BUTTON",
    "The send receipt must preserve keyboard focus",
  )
  await ui.key("Escape")
  assert.equal(await ui.evaluate(get(".mw-controls") + ".hidden"), true)
  await ui.key("End")
  await position(ui, 6, 6, false)
  assert.equal(await read(ui, '[data-seq="6"] .mw-outcome'), "Monitoring · stayed")
  return { live: head.seq, pinned: 2, event: "Annotate", statuses }
}

async function inspectChange(ui: UI) {
  await ui.click(".mw-tabs button:nth-child(2)")
  const change = ".mw-step [data-change=Changed]"
  await ui.wait("!!" + get(change))
  assert.equal(await read(ui, change), `Monitoring.note: "Latency recovered" → "${note}"`)
  for (const width of [1440, 320]) {
    const height = width === 320 ? 700 : 960
    for (const theme of ["light", "dark"]) {
      await ui.viewport(width, height, theme)
      if (width === 320) {
        assert.equal(await ui.evaluate(get(".mw-main > .mw-outbox") + ".checkVisibility()"), false)
        await ui.click(".mw-pane-switch button:last-child")
      }
      await ui.evaluate(get(change) + '.scrollIntoView({block:"center",behavior:"instant"})')
      await ui.frames()
      const row = await ui.rect(change)
      assert(row.left >= 0 && row.right <= width && row.bottom <= height)
      assert(await ui.evaluate(get(change) + ".scrollWidth <= " + get(change) + ".clientWidth"))
      await ui.capture(`workbench-${width}x${height}-${theme}-diff`, width, height)
    }
  }
  await ui.viewport(1440, 900, "light")
  await ui.click(".mw-tabs button:first-child")
}

// A live update removes the button that opened Anatomy.
async function lostOpener(ui: UI) {
  await ui.click(".mw-tabs button:first-child")
  const opener = get('.mw-tree [aria-label="Inspect Active.Work.Monitoring"]')
  await ui.wait("!!" + opener)
  await ui.evaluate(opener + ".focus()")
  await ui.key("Enter")
  await ui.wait("document.activeElement === " + get(".mw-anatomy .mw-close"))
  await ui.evaluate("proof.cancel()")
  await ui.wait("!" + opener)
  await ui.key("Escape")
  await ui.wait("!" + get(".mw-anatomy"))
  const focus = await ui.evaluate("document.activeElement.textContent")
  assert.equal(focus, "State")
  return { focus }
}

// Installed in the page via CDP. Observe actual pointer boundaries and the
// changing DOM independently of the list's capture and selection handlers.
type Press = { originalSeq: number; start: number; at: number; appended: number[] }
type Trial = Press & { end: number; releasedAt: number; underneath: number; visible: number[] }
type Receipt = { position: { seq: number } }
type ColorPair = { kind: string; pair: number[] }
function startSampling() {
  const page = window as typeof window & {
    proof: { sample: () => Promise<Receipt> }
    hits: ReturnType<typeof sampling>
  }

  const list = document.querySelector<HTMLElement>(".mw-diary")!
  // The scrubber tracks the live head even when a pin puts the live row outside the virtual window.
  const track = document.querySelector<HTMLElement>(".mw-track")!
  const head = () => Number(track.getAttribute("aria-valuemax"))
  const samples: number[] = []
  const receipts: Promise<Receipt>[] = []
  const trial: Trial[] = []
  let press: Press | undefined
  let ready: { after: number; resolve: (point: { x: number; y: number }) => void } | undefined
  const timer = setInterval(() => {
    samples.push(performance.now())
    receipts.push(page.proof.sample())
  }, 100)
  const changed = new MutationObserver(() => {
    const seq = head()
    if (press && seq > (press.appended.at(-1) ?? press.start)) press.appended.push(seq)
    if (ready && seq >= 10 && seq > ready.after) {
      const { resolve } = ready
      ready = undefined
      // Center the press between ticks. Starting at the instant of an
      // append puts the third paint and release on the same frame.
      setTimeout(
        () => {
          const clip = list.getBoundingClientRect()
          const rows = [...list.querySelectorAll<HTMLElement>(".mw-row")].filter((row) => {
            const r = row!.getBoundingClientRect()
            return r.top >= clip.top && r.bottom <= clip.bottom
          })
          const row = rows[Math.floor(rows.length / 2)]
          const r = row!.getBoundingClientRect()
          resolve({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
        },
        Math.max(0, samples.at(-1)! + 50 - performance.now()),
      )
    }
  })
  changed.observe(track, { attributes: true, attributeFilter: ["aria-valuemax"] })
  list.addEventListener(
    "pointerdown",
    (event) => {
      press = {
        originalSeq: Number((event.target as Element).closest<HTMLElement>(".mw-row")!.dataset.seq),
        start: head(),
        at: Date.now(),
        appended: [],
      }
    },
    true,
  )
  document.addEventListener(
    "pointerup",
    (event) => {
      if (!press) return
      const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".mw-row")
      const clip = list.getBoundingClientRect()
      const visible = [...list.querySelectorAll<HTMLElement>(".mw-row")]
        .map((row) => ({ seq: Number(row.dataset.seq), box: row.getBoundingClientRect() }))
        .filter(({ box }) => box.bottom > clip.top && box.top < clip.bottom)
        .sort((a, b) => a.box.top - b.box.top)
        .map(({ seq }) => seq)
      trial.push({
        ...press,
        end: head(),
        releasedAt: Date.now(),
        underneath: Number(under?.dataset.seq),
        visible,
      })
      press = undefined
    },
    true,
  )
  page.hits = sampling()
  function sampling() {
    return {
      next: () =>
        new Promise<{ x: number; y: number }>((resolve) => {
          ready = { resolve, after: head() }
        }),
      // Appends seen while the pointer is still down.
      during: () => (press ? head() - press.start : 0),
      result: () => trial.at(-1),
      stop: async () => {
        clearInterval(timer)
        changed.disconnect()
        return { samples, receipts: await Promise.all(receipts) }
      },
    }
  }
}

async function stability(ui: UI) {
  const trials = []
  await ui.evaluate(get(".mw-diary") + ".focus()")
  await ui.evaluate(`(${startSampling.toString()})()`)
  for (let i = 0; i < 5; i++) {
    const { x, y } = await ui.evaluate("hits.next()")
    await ui.mouse("mousePressed", { x, y })
    await delay(300)
    // A busy machine can run the 100 ms ticks late, so hold until the rows have moved.
    await ui.wait("hits.during() >= 3")
    await ui.mouse("mouseReleased", { x, y })
    const hit: Trial = await ui.evaluate("hits.result()")
    // Rows can move between choosing the point and the press reaching the page.
    const { originalSeq } = hit
    assert(hit.releasedAt - hit.at >= 300)
    assert(hit.end - hit.start >= 3, JSON.stringify(hit))
    // Late ticks can share a paint, so check the rows on screen rather than one paint per row.
    assert(hit.visible.length > 1, JSON.stringify(hit))
    assert.deepEqual(
      hit.visible,
      hit.visible.map((_, n) => hit.visible[0]! + n),
      "The diary must show every step once, in order",
    )
    assert.equal(hit.visible.at(-1), hit.end)
    assert(hit.underneath > originalSeq, "The diary must scroll under the held pointer")
    await ui.wait(get(badge) + '.dataset.live === "false"')
    const picked = await ui.evaluate("Number(" + get(selected) + ".dataset.seq)")
    assert.equal(picked, originalSeq, "Release followed the moving row")
    assert.equal(await read(ui, ".mw-step h3"), "Step #" + originalSeq)
    trials.push({ ...hit, picked })
    await ui.key("End")
    await ui.wait(get(badge) + '.dataset.live === "true"')
  }
  const { samples, receipts }: { samples: number[]; receipts: Receipt[] } = await ui.evaluate("hits.stop()")
  const { head, steps, snapshot }: WorkbenchEvidence = await ui.evaluate("proof.evidence()")
  assert.equal(head.seq, 6 + samples.length)
  assert.equal(steps.length, head.seq)
  assert.equal(snapshot.states.find((s) => s._tag === "Monitoring")!.samples, samples.length)
  assert.deepEqual(
    receipts.map((r) => r.position.seq),
    steps.slice(6).map((row) => row.seq),
  )
  for (const hit of trials) {
    const commits = steps.slice(hit.start, hit.end)
    assert.deepEqual(
      commits.map((row) => row.seq),
      Array.from({ length: hit.end - hit.start }, (_, n) => hit.start + n + 1),
    )
    for (const row of commits) {
      assert.equal(row.event._tag, "Sample")
      // Every row here was painted during the hold. A late paint can show one saved just before it.
      assert(row.occurredAt <= hit.releasedAt)
    }
  }
  await position(ui, head.seq, head.seq, false)
  const intervalMs = (samples.at(-1)! - samples[0]!) / (samples.length - 1)
  const commitIntervalMs = (steps.at(-1)!.occurredAt - steps[6]!.occurredAt) / (samples.length - 1)
  assert(
    Math.abs(intervalMs - 100) <= 5 && Math.abs(commitIntervalMs - 100) <= 5,
    "Expected 10 Hz live commits",
  )
  return {
    intervalMs,
    commitIntervalMs,
    samples: samples.length,
    misTargeted: trials.filter((t) => t.originalSeq !== t.picked).length,
    trials: trials.map(({ originalSeq, picked, underneath, at, releasedAt, appended }) => ({
      originalSeq,
      picked,
      underneath,
      holdMs: releasedAt - at,
      commits: appended,
    })),
  }
}

function contrastRatio([r, g, b, a, r2, g2, b2, a2]: number[]) {
  if (a !== 255 || a2 !== 255) throw new Error("No opaque background")
  const linear = (byte: number) => {
    const x = byte / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  const luminance = (red: number, green: number, blue: number) =>
    0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
  const bg = luminance(r!, g!, b!)
  const fg = luminance(r2!, g2!, b2!)
  return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
}

// Run inside Chromium. Canvas converts the actual computed OKLCH colors
// to sRGB and composites transparent fills over the element's ancestors.
function measure(ratio: typeof contrastRatio) {
  const root = document.querySelector(".motive-wb")!
  const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect()
  const visible = (selector: string) =>
    [...root.querySelectorAll(selector)].filter((node) =>
      node.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    )
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  function paint(color: string) {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
  }
  const palette = ((window as Window & { palette?: Map<string, ColorPair> }).palette ??= new Map<
    string,
    ColorPair
  >())
  const pixel = () => ctx.getImageData(0, 0, 1, 1).data
  function contrast(node: Element, foreground = getComputedStyle(node).color, kind = "text") {
    const fills = []
    for (let el: Element | null = node; el; el = el.parentElement)
      fills.push(getComputedStyle(el).backgroundColor)
    ctx.clearRect(0, 0, 1, 1)
    fills.reverse().forEach(paint)
    // SVG text paints with fill. Composite the actual halo or the owner's
    // card and translucent handler chip before feeding the CVD strip.
    if (node instanceof SVGTextElement) {
      const style = getComputedStyle(node)
      const body = node.closest("[data-state]")?.querySelector(":scope > rect[data-node-hit]")
      if (style.stroke !== "none") paint(style.stroke)
      else if (body) paint(getComputedStyle(body).fill)
      const chip = node.closest("[data-edge-label]")?.querySelector("rect")
      if (chip) {
        const css = getComputedStyle(chip)
        ctx.globalAlpha = Number(css.fillOpacity)
        paint(css.fill)
        ctx.globalAlpha = 1
      }
      foreground = style.fill
    }
    const bg = pixel()
    paint(foreground)
    const pair = [...bg, ...pixel()]
    palette.set(kind + pair.join(","), { kind, pair })
    return ratio(pair)
  }
  const minContrast = (nodes: Element[]) => {
    if (!nodes.length) throw new Error("Missing text contrast sample")
    return Math.min(...nodes.map((node) => contrast(node)))
  }
  const texts = visible("*").filter((el) =>
    [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()),
  )
  const controls = visible(
    "button:not([data-anchor]),select,textarea,input,summary,[role=option],[role=slider],[role=separator]",
  )
  const textControls = controls.filter((node) => !node.matches("[data-camera-action]:not([data-zoom])"))
  const fonts = textControls.map((node) => Number.parseFloat(getComputedStyle(node).fontSize))
  const targets = controls.map((node) => node.getBoundingClientRect())
  const panel = box("[data-motive-chart] [data-stage]")
  const graph = box("[data-motive-chart] g[data-camera]")
  const occupied =
    Math.max(0, Math.min(graph.right, panel.right) - Math.max(graph.left, panel.left)) *
    Math.max(0, Math.min(graph.bottom, panel.bottom) - Math.max(graph.top, panel.top))
  const bars = [
    ...(innerWidth <= 768 ? [".mw-status-group", ".mw-status-actions"] : [".mw-status"]),
    ...(innerWidth <= 540 ? [".mw-transport-buttons", ".mw-track"] : [".mw-transport-bar"]),
  ]
  const track = root.querySelector(".mw-track")!
  const ink = getComputedStyle(root)
  const state = root.querySelector(".mw-fork")
    ? "Fork"
    : root.querySelector<HTMLElement>(".mw-controls")!.hidden
      ? "State"
      : "Send"
  const detail = box(
    state === "Fork"
      ? ".mw-step [data-change]"
      : state === "Send"
        ? ".mw-controls [data-status=delivered]"
        : ".mw-countdown",
  )
  return {
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
    reducedMotion:
      matchMedia("(prefers-reduced-motion: reduce)").matches &&
      visible("button").every((node) => getComputedStyle(node).transitionDuration === "0s"),
    polarity: ink.colorScheme,
    state,
    overflow: document.documentElement.scrollWidth - innerWidth,
    clipped: visible(".mw-outcome,.mw-trigger,.mw-seq")
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map((el) => el.textContent),
    stacked: root.querySelector(".mw-pane-switch")!.checkVisibility(),
    detailVisible: detail.height > 0 && detail.top >= 0 && detail.bottom <= innerHeight,
    bars: bars.map((selector) => box(selector).height),
    rows: [
      ...new Set(visible(".mw-row,.mw-bar,.mw-caption").map((el) => el.getBoundingClientRect().height)),
    ],
    controls: controls.length,
    fonts: [Math.min(...fonts), Math.max(...fonts)] as const,
    minTarget: [Math.min(...targets.map((r) => r.width)), Math.min(...targets.map((r) => r.height))],
    spinners: document
      .getAnimations()
      .filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity).length,
    quiet: 1 - occupied / (panel.width * panel.height),
    contrast: {
      primary: minContrast(visible("[data-motive-chart] [data-heading] strong,.mw-section h3")),
      secondary: minContrast(visible(".mw-meta,.mw-storage,.mw-outcome")),
      badge: minContrast(visible(".mw-badge,.mw-token")),
      button: minContrast(visible("button:not([data-anchor])")),
      text: minContrast([...texts, ...visible("input,select,textarea")]),
    },
    trackContrast: Math.min(
      ...["--mw-accent", "--mw-stroke"].map((token) =>
        contrast(track, ink.getPropertyValue(token), "track"),
      ),
    ),
  }
}

async function visual(ui: UI, width: number, height: number, polarity: string, state: string, dpr = 1) {
  await ui.viewport(width, height, polarity, dpr)
  const stats: ReturnType<typeof measure> = await ui.evaluate(
    `(${measure.toString()})(${contrastRatio.toString()})`,
  )
  const name = "workbench-" + width + "x" + height + "-" + polarity
  if (dpr === 1) await ui.capture(name + "-" + state.toLowerCase(), width, height)
  const evidence = JSON.stringify(stats)
  assert.deepEqual(
    [stats.width, stats.height, stats.polarity, stats.state],
    [width, height, polarity, state],
    evidence,
  )
  assert(stats.overflow <= 0, evidence)
  assert.deepEqual(stats.clipped, [], evidence)
  assert.equal(stats.dpr, dpr)
  assert.equal(stats.reducedMotion, dpr === 2)
  const narrow = width <= 768
  assert.equal(stats.stacked, narrow, evidence)
  if (!narrow) assert(stats.detailVisible, evidence)
  assert(
    [...stats.bars, ...stats.rows].every((px) => px >= 28 && px <= (narrow ? 38 : 36)),
    evidence,
  )
  assert(stats.controls > 0 && stats.fonts[0] >= 12 && stats.fonts[1] <= 13, evidence)
  assert(
    stats.minTarget.every((px) => px >= 24),
    evidence,
  )
  assert.equal(stats.spinners, 0, evidence)
  assert(stats.quiet < 1 && stats.quiet >= (width === 1440 ? 0.25 : 0), evidence)
  assert(
    Object.values(stats.contrast).every((ratio) => ratio >= 4.5),
    evidence,
  )
  assert(stats.trackContrast >= 3, evidence)
  return stats
}

// Vision emulation is a compositor effect, invisible to getComputedStyle.
// Once all six real captures are complete, pass the measured color pairs
// through Chromium as adjacent pixels, without text antialiasing.
async function vision(ui: UI) {
  const colors: ColorPair[] = await ui.evaluate(`(() => {
    const colors = [...window.palette.values()]
    const strip = document.createElement("canvas")
    strip.id = "contrast-strip"
    strip.width = 2
    strip.height = colors.length
    strip.style.cssText = "position:fixed;top:0;left:0;z-index:100"
    const data = new Uint8ClampedArray(colors.flatMap(row => row.pair))
    strip.getContext("2d").putImageData(new ImageData(data, 2), 0, 0)
    document.body.append(strip)
    return colors
  })()`)
  const results = []
  try {
    for (const type of ["none", "protanopia", "deuteranopia", "tritanopia"] as const) {
      await ui.send("Emulation.setEmulatedVisionDeficiency", { type })
      await ui.frames()
      const { data } = await ui.send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width: 2, height: colors.length, scale: 1 },
      })
      const pixels: number[] = await ui.evaluate(`(async () => {
        const png = new Image()
        png.src = "data:image/png;base64,${data}"
        await png.decode()
        const ctx = document.createElement("canvas").getContext("2d")
        ctx.canvas.height = png.height
        ctx.drawImage(png,0,0)
        return [...ctx.getImageData(0,0,2,png.height).data]
      })()`)
      const original = colors.flatMap((row) => row.pair)
      if (type === "none") assert.deepEqual(pixels, original)
      else assert.notDeepEqual(pixels, original, type + " did not affect the rendered pixels")
      const minimum = (kind: string) =>
        Math.min(
          ...colors.flatMap((row, index) =>
            row.kind === kind ? [contrastRatio(pixels.slice(index * 8, index * 8 + 8))] : [],
          ),
        )
      const text = minimum("text")
      const track = minimum("track")
      assert(text >= 4.5 && track >= 3, JSON.stringify({ type, text, track }))
      results.push({ type, text, track })
    }
  } finally {
    await ui.send("Emulation.setEmulatedVisionDeficiency", { type: "none" })
    await ui.evaluate('document.getElementById("contrast-strip").remove()')
  }
  return results
}

async function prove(directory: string) {
  const server = await serve(await bundle())
  const chrome = await chromium(directory, server.url)
  const ui = driver(chrome)
  try {
    await ui.viewport(1280, 800, "light")
    const incident = await inspectLive(ui)
    const layouts = [await visual(ui, 1280, 800, "light", "State")]
    await ui.evaluate(get(".mw-diary") + ".focus()")
    await ui.key("s")
    await choose(ui, ".mw-controls", "Annotate")
    await ui.click(noteField)
    await ui.send("Input.insertText", { text: note })
    await ui.frames()
    layouts.push(await visual(ui, 1280, 800, "dark", "Send"))
    for (const polarity of ["light", "dark"]) layouts.push(await visual(ui, 320, 700, polarity, "Send"))
    await ui.key("Escape")
    for (const polarity of ["light", "dark"]) {
      layouts.push(await visual(ui, 390, 844, polarity, "State"))
      layouts.push(await visual(ui, 320, 700, polarity, "State"))
      // 1280 × 800 physical pixels at twice the CSS pixel size.
      layouts.push(await visual(ui, 640, 400, polarity, "State", 2))
    }
    const glyphHits = await checkMobileInspector(ui)
    await ui.viewport(1440, 900, "light")
    const navigation = await navigate(ui)
    const branch = await counterfactual(ui)
    for (const polarity of ["light", "dark"]) layouts.push(await visual(ui, 320, 700, polarity, "Fork"))
    for (const polarity of ["light", "dark"]) layouts.push(await visual(ui, 1440, 900, polarity, "Fork"))
    const contrast = await vision(ui)
    const live = await liveSend(ui)
    await inspectChange(ui)
    const hits = await stability(ui)
    await ui.key("End")
    const escape = await lostOpener(ui)
    await ui.evaluate("proof.close()")
    assert.deepEqual(server.requests, ["sharedworker"])
    assert.deepEqual(server.missing, [])
    assert.deepEqual(chrome.exceptions, [])
    return {
      browser: chrome.version,
      deliveries: chrome.deliveries,
      incident,
      navigation,
      glyphHits,
      branch,
      live,
      hits,
      escape,
      layouts,
      contrast,
      screenshots,
      exceptions: chrome.exceptions,
    }
  } catch (error) {
    await ui.evaluate("window.hits?.stop()").catch(() => undefined)
    console.error(await ui.evaluate("document.body.innerText"))
    await ui.capture("failure")
    throw error
  }
}

let result
try {
  const directory = await mkdtemp(join(tmpdir(), "motive-workbench-"))
  cleanup.defer(() => rm(directory, { recursive: true, force: true }))
  result = await prove(directory)
} finally {
  await cleanup.disposeAsync()
}
console.log(JSON.stringify({ ...result, elapsedMs: Math.round(performance.now() - started) }, null, 2))
