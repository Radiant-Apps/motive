// From the repository root after pnpm run build: node packages/motive-workbench/test/chromium-diagram.ts
import assert from "node:assert/strict"
import { channel, findChrome, type Send } from "../../../scripts/chromium.ts"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { EventEmitter, once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire, isBuiltin } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { rolldown } from "rolldown"

import type { DiagramService } from "./diagram-page.ts"
import type { Protocol } from "devtools-protocol"
type Report = ReturnType<DiagramService["report"]>
type Pose = ReturnType<DiagramService["pose"]>
type Browser = Pick<Awaited<ReturnType<typeof chromium>>, "send" | "evaluate">
const chromeBin = await findChrome()
const started = performance.now()
const cleanup = new AsyncDisposableStack()
const host = "127.0.0.1"
const workerPath = "/internal/elk-worker.js"

async function bundle() {
  const provider = fileURLToPath(import.meta.resolve("@radiantops/motive-layout-elkjs/LayoutElkjs"))
  const worker = fileURLToPath(
    new URL("./internal/elk-worker.js", import.meta.resolve("@radiantops/motive-layout-elkjs")),
  )
  const require = createRequire(worker)
  assert.equal(require("elkjs/package.json").version, "0.12.2")
  const dispatcher = require.resolve("elkjs/lib/elk-worker.min.js")
  // Keep the relative URL emitted by tsc. Rolldown does not automatically
  // publish a Worker entry just because an application constructs its URL.
  const browser = await rolldown({
    input: { page: join(import.meta.dirname, "diagram-page.ts"), "internal/elk-worker": worker },
    platform: "browser",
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
  const modules = new Map<string, import("rolldown").OutputChunk>()
  try {
    const { output } = await browser.generate({ format: "es", entryFileNames: "[name].js" })
    for (const file of output) {
      assert.equal(file.type, "chunk")
      for (const name of [...file.imports, ...file.dynamicImports])
        assert(
          output.some((other) => other.fileName === name),
          "Unbundled browser import: " + name,
        )
      modules.set("/" + file.fileName, file)
    }
    const page = modules.get("/page.js")!
    const entry = modules.get(workerPath)!
    assert(page.moduleIds.includes(provider), "Expected the built package in the page")
    assert(!page.moduleIds.includes(dispatcher), "ELK must run off the page")
    assert.equal(entry.facadeModuleId, worker)
    assert(entry.moduleIds.includes(dispatcher), "Missing real ELK dispatcher from the worker")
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
      response.setHeader("Content-Type", "text/html")
      response.end(
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Manuscript</title><link rel="icon" href="data:,"><script type="module" src="/page.js"></script>',
      )
    } else if (modules.has(url)) {
      if (url === workerPath) requests.push(headers["sec-fetch-dest"])
      response.setHeader("Content-Type", "text/javascript")
      response.end(modules.get(url)!.code)
    } else {
      missing.push(url)
      response.writeHead(404).end()
    }
  })
  cleanup.defer(() => app[Symbol.asyncDispose]())
  app.listen(0, host)
  await once(app, "listening")
  return {
    url: "http://" + host + ":" + (app.address() as import("node:net").AddressInfo).port,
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
  const workers = new Set<string>()
  const acquired: string[] = []
  const modules = new Map<string, string>()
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
      } else if (method === "Target.attachedToTarget" && params.targetInfo.type === "worker") {
        workers.add(params.sessionId)
        acquired.push(params.targetInfo.targetId)
      } else if (method === "Debugger.scriptParsed" && params.isModule) {
        modules.set(sessionId, params.url)
      } else if (method === "Target.detachedFromTarget") {
        workers.delete(params.sessionId)
      } else if (method === "Runtime.exceptionThrown") {
        const details = params.exceptionDetails
        exceptions.push(details.exception?.description ?? details.text)
      } else if (method === "Log.entryAdded" && params.entry.level === "error") {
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
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })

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
  assert.equal(await evaluate("typeof window.acquire"), "function")
  // Ask Chromium about the script it parsed in the live dedicated worker.
  async function workerModule(session: string) {
    await call("Debugger.enable", {}, session)
    await call("Debugger.disable", undefined, session)
    return modules.get(session)
  }
  return { version, send, evaluate, workerModule, workers, acquired, exceptions }
}

function inspectDrawing() {
  const svg = document.querySelector("svg[data-motive-diagram]")!
  const frame = svg.getBoundingClientRect()
  const graph = svg.querySelector("[data-camera]")!.getBoundingClientRect()
  const text = [...svg.querySelectorAll("text")]
  const clip: string[] = []
  const collisions = []
  function contains(a: DOMRect, b: DOMRect) {
    return (
      b.top >= a.top - 0.5 &&
      b.left >= a.left - 0.5 &&
      b.right <= a.right + 0.5 &&
      b.bottom <= a.bottom + 0.5
    )
  }
  const labels = text.map((item) => {
    const state = item.closest("[data-state]")?.querySelector("rect")
    const label = item.closest("[data-route]")?.querySelector("rect")
    const bounds = item.getBoundingClientRect()
    const owner = label ?? state
    if (
      !bounds.width ||
      !bounds.height ||
      !contains(frame, bounds) ||
      (owner && !contains(owner.getBoundingClientRect(), bounds))
    )
      clip.push(item.textContent)
    return { bounds, value: item.textContent, route: item.closest("[data-route]") }
  })
  for (const [i, a] of labels.entries()) {
    for (const b of labels.slice(i + 1)) {
      if (
        a.bounds.left < b.bounds.right &&
        b.bounds.left < a.bounds.right &&
        a.bounds.top < b.bounds.bottom &&
        b.bounds.top < a.bounds.bottom
      )
        collisions.push([a.value, b.value])
    }
  }
  const paths = [...svg.querySelectorAll<SVGPathElement>("[data-route] path")]
  const markers = [...svg.querySelectorAll("[data-status]")].map((marker) => ({
    id: marker.closest<SVGElement>("[data-state]")!.dataset.state,
    bounds: marker.getBoundingClientRect(),
  }))
  const gaps = [...svg.querySelectorAll('[data-kind="Atomic"]')].flatMap((state) => {
    const marker = state.querySelector(":scope > [data-status]")
    const title = state.querySelector(":scope > text")
    return marker && title
      ? [marker.getBoundingClientRect().left - title.getBoundingClientRect().right]
      : []
  })
  const headers = [...svg.querySelectorAll<SVGElement>('[data-kind="Compound"]')].map((group) => ({
    id: group.dataset.state,
    title: group.querySelector(":scope > text")?.textContent,
    count: group.dataset.visits,
    shown: [...group.querySelectorAll(":scope > text")].map((t) => t.textContent),
    status: group.querySelector<SVGElement>(":scope > [data-status]")?.dataset.status,
  }))
  const crossings = new Set<string>()
  for (const path of paths) {
    const matrix = path.getScreenCTM()!
    const owner = path.closest<SVGElement>("[data-route]")!
    const length = path.getTotalLength()
    for (let d = 0; d <= length; d++) {
      const { x, y } = path.getPointAtLength(d).matrixTransform(matrix)
      for (const { id, bounds: b } of markers) {
        if (x > b.left && x < b.right && y > b.top && y < b.bottom)
          crossings.add(owner.dataset.route + " × " + id + " status")
      }
      for (const { bounds: b, value, route } of labels) {
        if (route !== owner && x > b.left && x < b.right && y > b.top && y < b.bottom)
          crossings.add(owner.getAttribute("data-route") + " × " + value)
      }
    }
  }
  return {
    crossings: [...crossings],
    headers,
    gaps,
    quiet: 1 - (graph.width * graph.height) / (frame.width * frame.height),
    fitted: contains(frame, graph),
    labels: labels.map((label) => label.value),
    invalid: /NaN|Infinity/.test(svg.outerHTML),
    paths: paths.length,
    empty: paths.filter((path) => !path.getAttribute("d") || path.getTotalLength() <= 0).length,
    clip,
    collisions,
    scroll:
      document.documentElement.scrollWidth > window.innerWidth ||
      document.documentElement.scrollHeight > window.innerHeight,
  }
}

async function prove(directory: string) {
  const server = await serve(await bundle())
  const { version, send, evaluate, workers, acquired, exceptions, workerModule } = await chromium(
    directory,
    server.url,
  )
  assert.equal(acquired.length, 0)
  const output =
    process.env.MOTIVE_SCREENSHOT_DIR ?? join(import.meta.dirname, "../.local/hop2-screenshots")
  await mkdir(output, { recursive: true })
  const captures = []
  const size = (width: number, height: number, dpr = 1) =>
    send("Emulation.setDeviceMetricsOverride", { width, height, mobile: false, deviceScaleFactor: dpr })
  await size(1440, 900)
  await evaluate("acquire().then(service => { window.service = service })")
  try {
    await until("worker acquisition", () => workers.size === 1)
    const [worker] = workers
    assert(worker)
    for (const [width, height] of [
      [1440, 900],
      [1280, 800],
      [390, 844],
    ] as const) {
      await size(width, height)
      const sample = await evaluate("service.layout()")
      if (captures.length === 0) {
        assert.equal(await workerModule(worker), server.url + workerPath)
        assert.equal(sample.adopted, true)
        assert.equal(sample.active, 6)
        console.log(JSON.stringify({ hydration: sample }))
      }
      for (const polarity of ["light", "dark"]) {
        await evaluate(`service.polarity("${polarity}")`)
        const semantics = await evaluate(`(${inspectSemantics.toString()})()`)
        checkSemantics(semantics)
        const stats: ReturnType<typeof inspectDrawing> = await evaluate(`(${inspectDrawing.toString()})()`)
        const { data } = await send("Page.captureScreenshot", { format: "png", fromSurface: true })
        const filename = `diagram-${width}x${height}-${polarity}.png`
        await writeFile(join(output, filename), Buffer.from(data, "base64"))
        captures.push({
          filename,
          zoom: sample.camera.zoom,
          lod: sample.lod,
          direction: sample.direction,
          minTarget: semantics.minTarget,
          ...stats,
        })
      }
    }
    // Badge visibility and entry status must not cause the title to jump
    // to a different run either side of an incoming edge.
    const positions = () =>
      evaluate(`["Legal","Editorial"].map(name=>{
      const group=document.querySelector('[data-state="state:Review.'+name+'"]')
      const title=group.querySelector(":scope > text").getBoundingClientRect()
      return [name,title.left,title.top,title.width]
    })`)
    const original = await positions()
    await evaluate('service.mode("model"); service.settled()')
    assert.deepEqual(await positions(), original)
    await evaluate('service.mode("observed"); service.scrub(16); service.settled()')
    assert.deepEqual(await positions(), original)
    const active = await evaluate(`(${inspectDrawing.toString()})()`)
    assert(active.gaps.length >= 2 && Math.min(...active.gaps) >= 8, JSON.stringify(active.gaps))
    assert.deepEqual(active.crossings, [])
    await evaluate("service.scrub(3); service.settled()")
    // The reflow viewport of a 640 CSS px window at 200% zoom.
    await size(320, 844, 2)
    const compact = await evaluate("service.layout()")
    const small = await evaluate(`(${inspectSemantics.toString()})()`)
    const bounds = await evaluate(`(${inspectDrawing.toString()})()`)
    console.log(
      JSON.stringify({
        width: 320,
        dpr: compact.camera.dpr,
        lod: compact.lod,
        scroll: bounds.scroll,
        minTarget: small.minTarget,
        badHits: small.badHits,
        clip: bounds.clip,
        crossings: bounds.crossings,
      }),
    )
    assert.equal(compact.camera.dpr, 2)
    assert.equal(bounds.scroll, false)
    assert.equal(bounds.fitted, true)
    assert.deepEqual(bounds.clip, [])
    assert.deepEqual(bounds.crossings, [])
    assert.deepEqual(bounds.collisions, [])
    checkSemantics(small)
    await size(1440, 900)
    await evaluate("service.layout()")
    await interactions({ send, evaluate, size })
    await size(1080, 620)
    await topology({ send, evaluate, output })
    await size(1440, 900)
    await branches({ send, evaluate, output })
  } finally {
    await evaluate("service.close()")
  }
  await until("worker disposal", () => workers.size === 0)
  assert.deepEqual(server.missing, [])
  assert.deepEqual(server.requests, ["worker"])
  assert.deepEqual(exceptions, [])
  console.log(
    JSON.stringify(
      captures.map(({ headers, labels, ...frame }) => ({
        ...frame,
        labels: labels.length,
        badges: headers.map((header) => header.shown.join(" ")),
      })),
    ),
  )
  for (const capture of captures) {
    assert.equal(capture.scroll, false)
    assert.equal(capture.invalid, false)
    assert.equal(capture.empty, 0)
    assert.equal(capture.fitted, true)
    assert(capture.quiet >= 0.25)
    assert(capture.paths > 0 && capture.labels.length > 0)
    assert.deepEqual(capture.crossings, [])
    assert.deepEqual(capture.collisions, [])
    assert.deepEqual(capture.clip, [])
    assert.equal(capture.gaps.length, 3)
    assert(Math.min(...capture.gaps) >= 8, JSON.stringify(capture.gaps))
    for (const name of ["Legal", "Editorial"]) {
      const header = capture.headers.find((row) => row.id === "state:Review." + name)
      assert(header)
      assert.equal(header.title, name)
      assert.equal(header.status, "entered")
      assert.deepEqual(header.shown, [name, "×14"])
    }
  }
  return { version, exceptions, count: captures.length, elapsedMs: Math.round(performance.now() - started) }
}

try {
  const directory = await mkdtemp(join(tmpdir(), "motive-diagram-"))
  cleanup.defer(() => rm(directory, { recursive: true, force: true }))
  console.log(JSON.stringify(await prove(directory)))
} finally {
  await cleanup.disposeAsync()
}

function inspectSemantics() {
  const stage = document.querySelector("[data-stage]")!
  const articles = [...stage.querySelectorAll("article")]
  const buttons = [...document.querySelectorAll("button")]
  const anchors = [...stage.querySelectorAll<HTMLElement>("[data-anchor]")]
  const routes = [...stage.querySelectorAll<SVGElement>('[data-route^="transition:"]')]
  const name = (node: Element) => node.getAttribute("aria-label")
  const byId = (id: string | undefined) => anchors.filter((button) => button.dataset.anchor === id)
  const sizes = buttons.map((button) => button.getBoundingClientRect())
  return {
    articles: articles.length,
    routes: routes.length,
    missingNames: articles.filter((article) => !name(article)).length,
    order: anchors.map((button) => button.dataset.anchor),
    stateOrder: articles.map((article) => article.dataset.semanticId),
    badHierarchy: articles
      .filter((article) => {
        const path = article.dataset.statePath
        const parent = article.parentElement!.closest("article")
        return path ? parent?.dataset.statePath !== path.split(".").slice(0, -1).join(".") : !!parent
      })
      .map((article) => article.dataset.statePath),
    badAnchors: [
      ...routes.map((route) => route.dataset.route),
      ...articles.map((article) => article.dataset.semanticId),
    ].filter((id) => byId(id).length !== 1 || !name(byId(id)[0]!)),
    tabStops: anchors.filter((anchor) => anchor.tabIndex >= 0).length,
    badHits: anchors.flatMap((anchor) => {
      const box = anchor.getBoundingClientRect()
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return hit === anchor ? [] : [[anchor.dataset.anchor, hit?.getAttribute("data-anchor")]]
    }),
    labels: stage.querySelectorAll("[data-edge-label]").length,
    audibleLabels: stage.querySelectorAll("[data-edge-label]:not([aria-hidden=true])").length,
    hidden: stage.querySelector("svg")!.getAttribute("aria-hidden"),
    live: !!document.querySelector("[role=status][aria-live=polite]"),
    minTarget: Math.min(...sizes.flatMap((rect) => [rect.width, rect.height])),
    arrows: stage.querySelectorAll('[data-route="transition:Draft#1"] [data-arrow]').length,
    history: name(byId("transition:Review.Editorial.Previous#0")[0]!),
    ports: stage.querySelectorAll("[data-reentry-port]").length,
  }
}
function checkSemantics(result: ReturnType<typeof inspectSemantics>) {
  assert.equal(result.articles, 11)
  assert.equal(result.routes, 9)
  assert.equal(result.order.length, 20)
  assert.equal(result.missingNames, 0)
  assert.deepEqual(result.badHierarchy, [])
  assert.deepEqual(result.badAnchors, [])
  assert.equal(result.tabStops, 1)
  assert.deepEqual(result.badHits, [])
  assert.equal(result.labels, 9)
  assert.equal(result.audibleLabels, 0)
  assert.equal(result.hidden, "true")
  assert.equal(result.live, true)
  assert.equal(result.arrows, 2)
  assert.match(result.history!, /History default/)
  assert.equal(result.ports, 1)
  assert(result.minTarget >= 24, "Smallest target " + result.minTarget)
  assert.deepEqual(result.stateOrder, [
    "state:",
    "state:Draft",
    "state:Review",
    "state:Review.Legal",
    "state:Review.Legal.Screening",
    "state:Review.Legal.Cleared",
    "state:Review.Editorial",
    "state:Review.Editorial.Editing",
    "state:Review.Editorial.Previous",
    "state:Published",
    "state:Rejected",
  ])
}

async function interactions({
  send,
  evaluate,
  size,
}: Browser & { size: (width: number, height: number, dpr?: number) => Promise<unknown> }) {
  const report = (): Promise<Report> => evaluate("service.report()")
  const settle = () => evaluate("service.settled()")
  const change = async (value: Parameters<DiagramService["change"]>[0]) => {
    await evaluate(`service.change(${JSON.stringify(value)})`)
    await settle()
  }
  const waitFor = async (name: string, predicate: (s: Report) => boolean) =>
    until(name, async () => {
      const value = await report()
      if (value.alert) throw new Error(value.alert)
      return predicate(value) && value
    })
  const key = async (key: string, code = key, modifiers = 0) => {
    const event = { key, code, modifiers, ...(key === "Tab" && { windowsVirtualKeyCode: 9 }) }
    await send("Input.dispatchKeyEvent", { type: "keyDown", ...event })
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...event })
  }
  const mouse = async (
    type: Protocol.Input.DispatchMouseEventRequest["type"],
    point: { x: number; y: number },
    pressed = false,
  ) => {
    await send("Input.dispatchMouseEvent", {
      type,
      ...point,
      button: type === "mouseMoved" && !pressed ? "none" : "left",
      buttons: pressed ? 1 : 0,
      clickCount: type === "mouseMoved" ? 0 : 1,
    })
  }
  const center = (selector: string) =>
    evaluate(
      `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    )
  const pointFor = (id: string) => center(`[data-anchor="${id}"]`)
  const move = (point: { x: number; y: number }) => mouse("mouseMoved", point)
  const down = (point: { x: number; y: number }) => mouse("mousePressed", point, true)
  const up = (point: { x: number; y: number }) => mouse("mouseReleased", point)
  const click = async (point: { x: number; y: number }) => {
    await move(point)
    await down(point)
    await up(point)
    await settle()
  }
  const world = (point: { x: number; y: number }) =>
    evaluate(
      `(()=>{const m=document.querySelector("[data-camera]").getScreenCTM().inverse();const {x,y}=new DOMPoint(${point.x},${point.y}).matrixTransform(m);return {x,y}})()`,
    )
  const assertQuiet = async () => {
    await settle()
    return waitFor("camera settle", (s) => !s.moving)
  }
  const article = "state:Review.Legal.Screening"
  const submit = "transition:Draft#1"
  const metrics: Record<string, unknown> = {}
  const hold = async (outcome: "success" | "failure", width: number) => {
    await evaluate(`service.hold("${outcome}")`)
    const before = (await report()).requests.length
    await size(width, 900)
    const value = await waitFor(
      "held " + outcome,
      (s) => s.requests.length > before && s.held.includes(s.requests.at(-1)!),
    )
    return value.requests.at(-1)!
  }
  const success = await hold("success", 1400)
  const failure = await hold("failure", 1360)
  await size(1440, 900)
  const current = await evaluate("service.layout()")
  assert(current.generation > failure)
  for (const stale of [failure, success]) {
    await evaluate(`service.release(${stale})`)
    await waitFor("stale delivery", (s) => s.delivered.includes(stale))
    await settle()
    const after = await report()
    assert.deepEqual(after.accepted, current.accepted)
    assert.deepEqual(after.camera, current.camera)
    assert.equal(after.alert, undefined)
  }
  metrics.fence = {
    success,
    failure,
    current: current.generation,
    accepted: current.accepted,
    delivered: (await report()).delivered,
  }
  const baseline = current.requests.length
  const semantics = await evaluate(`(${inspectSemantics.toString()})()`)
  checkSemantics(semantics)
  metrics.semantics = semantics
  const { nodes } = await send("Accessibility.getFullAXTree")
  const names = (role: string) =>
    nodes.filter((n) => !n.ignored && n.role?.value === role).map((n) => n.name?.value)
  const articles = names("article")
  const controls = names("button")
  const anchors = await evaluate(
    '[...document.querySelectorAll("[data-anchor]")].map(a=>a.getAttribute("aria-label"))',
  )
  assert.equal(articles.length, 11)
  assert(articles.every(Boolean))
  for (const name of anchors) assert.equal(controls.filter((label) => label === name).length, 1, name)
  metrics.accessibility = { namedArticles: articles.length, namedAnchors: anchors.length }

  await evaluate('service.mode("model")')
  await settle()
  assert.equal(await evaluate("document.querySelectorAll('[data-candidate=true]').length"), 5)
  assert.equal(await evaluate("document.querySelectorAll('[data-executed=true]').length"), 1)
  assert.equal(await evaluate("document.querySelectorAll('[data-visits]').length"), 0)
  const flow = () =>
    evaluate(`(() => {
      const wire = document.querySelector("[data-executed=true] > [data-wire]")
      const css = getComputedStyle(wire)
      return [css.animationName, css.animationDuration, css.animationIterationCount, css.strokeDasharray]
    })()`)
  assert.deepEqual(await flow(), ["motive-wire-flow", "0.5s", "2", "6px, 4px"])
  await evaluate('document.querySelector("[data-motive-chart]").setAttribute("data-scrubbing", "")')
  assert.equal((await flow())[0], "none")
  await evaluate('document.querySelector("[data-motive-chart]").removeAttribute("data-scrubbing")')
  assert.equal((await flow())[0], "motive-wire-flow")
  const labels = await evaluate(`(() => {
    const wires = [...document.querySelectorAll('[data-route]:not([data-routing="stay"]) [data-edge-label]')]
    const stay = document.querySelector('[data-routing="stay"] [data-edge-label] rect')
    const leaf = document.querySelector('[data-active=true][data-kind="Atomic"]')
    const attr = (selector, key) => leaf.querySelector(selector).getAttribute(key)
    return {
      halos: wires.every(label => !label.querySelector("rect") &&
        label.querySelector(":scope > text").getAttribute("paint-order") === "stroke fill"),
      capsule: Number(stay.getAttribute("rx")) * 2 === Number(stay.getAttribute("height")),
      body: attr("[data-node-hit]", "fill"),
      title: attr(":scope > text", "fill"),
      marker: attr("[data-status] circle", "stroke"),
      fired: document.querySelector("[data-executed=true] [data-edge-label] > text").getAttribute("fill")
    }
  })()`)
  assert.deepEqual(labels, {
    halos: true,
    capsule: true,
    body: "var(--motive-active)",
    title: "var(--motive-executed-ink)",
    marker: "var(--motive-executed-ink)",
    fired: "var(--motive-executed)",
  })
  await evaluate('service.mode("observed")')
  await settle()
  assert.equal(await evaluate("document.querySelectorAll('[data-candidate=true]').length"), 0)
  assert.equal(await evaluate("document.querySelectorAll('[data-visits]').length"), 19)
  const legend = await center("[data-legend-toggle]")
  const cameraAtRest = (await report()).camera
  await click(legend)
  assert.equal(await evaluate('document.querySelector("[data-legend]").hidden'), false)
  await click(legend)
  assert.equal(await evaluate('document.querySelector("[data-legend]").hidden'), true)
  assert.deepEqual((await report()).camera, cameraAtRest)
  assert.equal((await report()).cameraUpdates, current.cameraUpdates)
  const quiet = { x: 74, y: 120 }
  await move(await pointFor(article))
  await settle()
  assert.deepEqual((await report()).brushed.at(-1), { hoveredStateId: article })
  await move(quiet)
  await settle()
  assert.deepEqual((await report()).brushed.at(-1), {})
  await change({ brush: { hoveredTransitionId: submit } })
  const emphasis = (): Promise<[string, string][]> =>
    evaluate(
      `[...document.querySelectorAll("[data-emphasis]")].map(node=>[node.dataset.state||node.dataset.route,node.dataset.emphasis])`,
    )
  const routeBrush = await emphasis()
  assert(routeBrush.some(([id, level]) => id === submit && level === "primary"))
  assert(routeBrush.some(([id, level]) => id === article && level === "linked"))
  await change({ brush: { hoveredStateId: article } })
  const stateBrush = await emphasis()
  assert(stateBrush.some(([id, level]) => id === article && level === "primary"))
  assert(stateBrush.some(([id, level]) => id === submit && level === "linked"))
  await change({ brush: {} })
  metrics.brushing = { routeBrush, stateBrush }

  // Tab stops at the diagram once, on the way in and on the way back.
  const focused = () =>
    evaluate(`(()=>{const el=document.activeElement
      return el.dataset.anchor??(el.matches("[data-stage]")?"stage":el.matches("[data-legend-toggle]")?"legend":"outside")})()`)
  await evaluate('document.querySelector("[data-legend-toggle]").focus({preventScroll:true})')
  const tabs = []
  for (const shift of [0, 0, 8, 8]) {
    await key("Tab", "Tab", shift)
    tabs.push(await focused())
  }
  assert.deepEqual(tabs, ["state:", "outside", "state:", "legend"])

  await evaluate('document.querySelector("[data-stage]").focus({preventScroll:true})')
  for (const [k, index] of [
    ["Home", 0],
    ["ArrowDown", 1],
    ["ArrowRight", 2],
    ["ArrowUp", 1],
    ["ArrowLeft", 0],
    ["End", 19],
    ["Home", 0],
  ] as const) {
    await key(k)
    const value = await report()
    assert.equal(value.focus, semantics.order[index], k)
    assert.equal(value.focused.at(-1), value.focus)
    assert.equal(
      value.brushed.at(-1)![value.focus!.startsWith("state:") ? "hoveredStateId" : "hoveredTransitionId"],
      value.focus,
    )
  }
  await key("Enter")
  await key(" ", "Space")
  await key("Escape")
  await settle()
  const keyboard = await report()
  assert.deepEqual(keyboard.opened, ["state:", "state:"])
  assert.equal(keyboard.focus, null)
  assert.equal(keyboard.focused.at(-1), null)
  assert.deepEqual(keyboard.brushed.at(-1), {})
  metrics.keyboard = keyboard.focused

  const point = await pointFor(submit)
  await move(point)
  await settle()
  assert.deepEqual((await report()).brushed.at(-1), { hoveredTransitionId: submit })
  await down(point)
  await up(point)
  await settle()
  const clicked = await report()
  assert.deepEqual(clicked.opened, [...keyboard.opened, submit])
  // Hit the actual transparent stroke between boxes, away from its label.
  const line = await evaluate(`(()=>{
    for(const path of document.querySelectorAll('[data-hit-route="transition:Draft#1"]')){
      for(let d=20;d<path.getTotalLength()-14;d+=2){
        const {x,y}=path.getPointAtLength(d).matrixTransform(path.getScreenCTM())
        if(document.elementFromPoint(x,y)===path) return {x,y}
      }
    }
  })()`)
  assert(line, "No pointer target on the Submit route itself")
  await move(line)
  await down(line)
  const slight = { x: line.x + 3, y: line.y + 4 }
  await mouse("mouseMoved", slight, true)
  await up(slight)
  const touched = await assertQuiet()
  assert.deepEqual(touched.opened, [...clicked.opened, submit])
  assert.deepEqual(touched.camera, clicked.camera)
  await move(line)
  await down(line)
  const threshold = { x: line.x + 6, y: line.y }
  await mouse("mouseMoved", threshold, true)
  await up(threshold)
  const dragged = await assertQuiet()
  assert.deepEqual(dragged.opened, touched.opened)
  assert.equal(dragged.camera!.cx, touched.camera!.cx - 6)
  metrics.line = { slopClick: 5, dragThreshold: 6, opened: touched.opened.at(-1) }
  await move(point)
  await down(point)
  const drag = { x: point.x + 45, y: point.y - 27 }
  await mouse("mouseMoved", drag, true)
  assert.equal(
    await evaluate(
      'document.querySelector("[data-stage]").hasPointerCapture(service.report().captures.at(-1))',
    ),
    true,
  )
  await up(drag)
  const panned = await assertQuiet()
  assert.deepEqual(panned.opened, dragged.opened)
  assert.equal(panned.camera!.cx, dragged.camera!.cx - 45)
  assert.equal(panned.camera!.cy, dragged.camera!.cy + 27)
  assert.deepEqual(panned.captures, panned.lost)
  metrics.drag = {
    dx: 45,
    dy: -27,
    opens: panned.opened.length - dragged.opened.length,
    captures: panned.captures.length,
  }

  const pressed = await pointFor(article)
  const neighbor = "state:Review.Legal.Cleared"
  const adjacent = await pointFor(neighbor)
  await move(pressed)
  await down(pressed)
  // A re-hit on release would open a different state. Hold the captured
  // pointer fixed while a trackpad pan moves Cleared under it.
  await send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    ...pressed,
    deltaX: adjacent.x - pressed.x,
    deltaY: adjacent.y - pressed.y,
    buttons: 1,
  })
  await evaluate(
    `(async()=>{for(const step of [1,3,16]){service.scrub(step);await new Promise(r=>setTimeout(r,100))}})()`,
  )
  const underPointer = await evaluate(`document.elementFromPoint(${pressed.x},${pressed.y}).dataset.anchor`)
  assert.equal(underPointer, neighbor)
  await up(pressed)
  await settle()
  const held = await report()
  assert.deepEqual(held.opened, [...panned.opened, article])
  metrics.live = { holdMs: 300, mutations: 3, underPointer, opened: held.opened.at(-1) }
  await evaluate("service.scrub(3)")
  await move(quiet)
  await key("Escape")
  const focal = { x: 463, y: 241 }
  const wheel = async (modifiers: number, deltaY: number) => {
    const start = await world(focal)
    const before = await report()
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", ...focal, deltaX: 0, deltaY, modifiers })
    const after = await waitFor("wheel zoom", (s) => s.camera!.zoom !== before.camera!.zoom)
    const end = await world(focal)
    assert.equal(after.zoom, "Zoom " + Math.round(after.camera!.zoom * 100) + "%")
    const drift = Math.hypot(start.x - end.x, start.y - end.y)
    assert(drift < 0.01, "Wheel drift " + drift)
    return { drift, zoom: after.zoom }
  }
  metrics.wheel = await wheel(0, -100)
  metrics.trackpad = await wheel(2, 15)
  await key("0", "Digit0")
  const moving = await report()
  assert(moving.moving)
  const rested = await assertQuiet()
  assert.deepEqual(rested.camera, cameraAtRest)
  metrics.springFrames = rested.cameraUpdates - moving.cameraUpdates

  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  })
  await settle()
  const reduced = await report()
  assert.equal((await flow())[0], "none")
  await key("+", "Equal")
  const zoomed = await report()
  assert.equal(zoomed.moving, false)
  assert.equal(zoomed.zoom, "Zoom 125%")
  assert.equal(zoomed.cameraUpdates, reduced.cameraUpdates + 1)
  await key("-", "Minus")
  assert.equal((await report()).zoom, "Zoom 100%")
  await click(await center('[data-camera-action="in"]'))
  assert.equal((await report()).zoom, "Zoom 125%")
  await click(await center('[data-camera-action="fit"]'))
  assert.deepEqual((await report()).camera, cameraAtRest)
  metrics.reduced = {
    zoom: zoomed.zoom,
    updates: zoomed.cameraUpdates - reduced.cameraUpdates,
    moving: zoomed.moving,
  }
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  })
  await change({ motion: "reduced" })
  assert.equal((await flow())[0], "none")
  await evaluate('document.querySelector("[data-stage]").focus()')
  await key("+", "Equal")
  const explicit = await report()
  assert.equal(explicit.moving, false)
  assert.equal(explicit.zoom, "Zoom 125%")
  await key("0", "Digit0")
  const beforeTouch = await report()
  const touch = (
    type: Protocol.Input.DispatchTouchEventRequest["type"],
    touchPoints: Protocol.Input.TouchPoint[] = [],
  ) => send("Input.dispatchTouchEvent", { type, touchPoints })
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 })
  const fixed = await world({ x: 600, y: 350 })
  await touch("touchStart", [
    { x: 500, y: 350, id: 1 },
    { x: 700, y: 350, id: 2 },
  ])
  await touch("touchMove", [
    { x: 460, y: 340, id: 1 },
    { x: 760, y: 340, id: 2 },
  ])
  await touch("touchEnd")
  const pinched = await assertQuiet()
  const at = await world({ x: 610, y: 340 })
  const error = Math.hypot(fixed.x - at.x, fixed.y - at.y)
  assert(error < 0.01, "Two-finger focal drift " + error)
  assert(Math.abs(pinched.camera!.zoom - 1.5) < 0.0001)
  assert.equal(pinched.zoom, "Zoom 150%")
  const cancel = await pointFor(article)
  await touch("touchStart", [{ ...cancel, id: 3 }])
  await touch("touchCancel")
  await send("Emulation.setTouchEmulationEnabled", { enabled: false })
  const cancelled = await assertQuiet()
  assert.deepEqual(cancelled.opened, beforeTouch.opened)
  assert.deepEqual(
    cancelled.captures.toSorted((a, b) => a - b),
    cancelled.lost.toSorted((a, b) => a - b),
  )
  assert.deepEqual(cancelled.camera, pinched.camera)
  metrics.pinch = {
    drift: error,
    zoom: pinched.zoom,
    opens: cancelled.opened.length - beforeTouch.opened.length,
  }
  await click(await center('[data-camera-action="fit"]'))
  const timing: Awaited<ReturnType<DiagramService["benchmark"]>> = await evaluate("service.benchmark()")
  const budget = process.env.CI ? 16 : 4
  assert(
    timing.scrub !== undefined &&
      timing.pan !== undefined &&
      timing.scrub <= budget &&
      timing.pan <= budget,
    JSON.stringify(timing),
  )
  metrics.performance = timing
  metrics.extraLayouts = (await report()).requests.length - baseline
  assert.equal(metrics.extraLayouts, 0)
  console.log(JSON.stringify(metrics))

  // Escape takes precedence over clearing diagram focus on a wide canvas.
  await click(await center("[data-legend-toggle]"))
  await evaluate('document.querySelector("[data-anchor]").focus()')
  await key("Escape")
  await settle()
  assert.equal(await focused(), "legend")
  assert.equal(await evaluate('document.querySelector("[data-legend]").hidden'), true)

  await size(320, 844, 2)
  await evaluate("service.layout()")
  await send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] })
  await click(await center("[data-legend-toggle]"))
  assert.equal(await evaluate('document.querySelector("[data-stage]").inert'), true)
  // The two rings stay at opposite ends of their state boxes without color.
  const sides = await evaluate(`["Done", "Active"].map(name => {
    const item = [...document.querySelectorAll("[data-key-group] div")].find(el => el.lastChild.textContent === name)
    const marker = item.querySelector("circle").getBoundingClientRect()
    const box = item.querySelector("rect").getBoundingClientRect()
    return marker.left + marker.right < box.left + box.right ? "left" : "right"
  })`)
  assert.deepEqual(sides, ["left", "right"])
  await key("Tab")
  assert.equal(await evaluate('document.activeElement.matches("[data-legend]")'), true)
  await key("Escape")
  await settle()
  assert.equal(await focused(), "legend")
  assert.equal(await evaluate('document.querySelector("[data-stage]").inert'), false)
  await key("Tab")
  assert.equal(await focused(), "state:")
  await send("Emulation.setEmulatedMedia", { features: [] })

  await evaluate("service.showRecovery(); service.settled()")
  await evaluate("service.layout()")
  const anchor = await center("[data-internal-anchor] circle")
  const anchorPoint = { x: anchor.x, y: anchor.y + 1 }
  const hits = await evaluate(`document.elementsFromPoint(${anchorPoint.x},${anchorPoint.y})
    .filter(el => el.matches("[data-internal-anchor] circle, [data-node-hit]"))
    .map(el => el.closest("[data-route]")?.dataset.route ?? el.closest("[data-state]").dataset.state)`)
  assert.deepEqual(hits, ["transition:#1", "state:"])
  await click(anchorPoint)
  assert.equal((await report()).opened.at(-1), "transition:#1")
}

/** Check the branch and the state at the end of each arrow that is painted as executed. */
async function branches({ send, evaluate, output }: Browser & { output: string }) {
  await evaluate("service.prepareBranches()")
  const open = "transition:Request.Open#"
  const ledger = { "transition:Ledger#0": [] }
  const settled = { "transition:Request.Approved.Checking#0": ["1 state:Request.Approved.Small"] }
  const approved = (branch: number) => [branch + " state:Request.Approved"]
  const frames = [
    { index: 1, name: "stayed", expected: { [open + 2]: [] } },
    { index: 4, name: "first-target", expected: { [open + 0]: approved(0), ...settled, ...ledger } },
    { index: 6, name: "second-target", expected: { [open + 0]: ["1 state:Request.Rejected"], ...ledger } },
    { index: 8, name: "same-target-second", expected: { [open + 1]: approved(1), ...settled } },
    { index: 10, name: "same-target-first", expected: { [open + 1]: approved(0), ...settled } },
    { index: 11, name: "observed", expected: {} },
    { index: 12, name: "other-version", expected: {} },
    { index: 13, name: "self-target", expected: { "transition:Open#0": [] } },
    { index: 14, name: "escalated", expected: { "transition:Left#0": [] } },
    // The pointer is over the rule that ran, then over one that did not.
    {
      index: 4,
      name: "hover-executed",
      hovered: open + 0,
      expected: { [open + 0]: approved(0), ...settled, ...ledger },
    },
    {
      index: 4,
      name: "hover-unused",
      hovered: open + 1,
      expected: { [open + 0]: approved(0), ...settled, ...ledger },
    },
  ]
  for (const { index, name, hovered, expected } of frames) {
    for (const polarity of ["light", "dark"]) {
      const args = [index, polarity, hovered].map((arg) => JSON.stringify(arg)).join()
      assert.deepEqual(await evaluate(`service.branches(${args})`), expected, name)
      const { data } = await send("Page.captureScreenshot", { format: "png", fromSurface: true })
      await writeFile(join(output, `branch-${name}-${polarity}.png`), Buffer.from(data, "base64"))
    }
  }
}

async function topology({ send, evaluate, output }: Browser & { output: string }) {
  const capture = async (name: string) => {
    const { data } = await send("Page.captureScreenshot", { format: "png", fromSurface: true })
    await writeFile(join(output, `morph-${name}.png`), Buffer.from(data, "base64"))
  }
  const pose = (): Promise<Pose> => evaluate("service.pose()")
  const beat = (index: number, props = {}) => evaluate(`service.beat(${index},${JSON.stringify(props)})`)
  const mid = () => evaluate("new Promise(resolve=>setTimeout(()=>resolve(service.pose()),75))")
  // Step only the authored animation for reproducible mid-frame captures.
  // CDP screenshot latency must not decide which side of a fade we test.
  // The page's clock stands still too: the diagram notes its start time before
  // it draws the first frame, so a slow first frame would shift every step.
  const hold = () =>
    evaluate(`(() => {
    const original = window.requestAnimationFrame
    const start = performance.now()
    let next
    performance.now = () => start
    window.requestAnimationFrame = callback => {
      if (!document.querySelector("[data-diagram-morphing]")) return original(callback)
      next = callback
      return -1
    }
    window.stepMorph = ms => {
      if (ms >= 460) {
        window.requestAnimationFrame = original
        delete performance.now
        delete window.stepMorph
      }
      next(start + ms)
      return service.pose()
    }
  })()`)
  const step = (ms: number): Promise<Pose> => evaluate(`stepMorph(${ms})`)
  const rest = async (index: number) => {
    const frame = await until("authored settlement", async () => {
      const p = await pose()
      return !p.busy && !p.moving && !p.animations && p
    })
    assert.equal(frame.host, true)
    assert.equal(frame.accepted, 101 + index)
    assert.equal(frame.ghosts, 0)
    assert.equal(frame.shell, 0)
    assert.equal(frame.animations, 0)
    return frame
  }
  const between = (a: number[], m: number[], b: number[]) =>
    a.some((v, i) => m[i]! > Math.min(v, b[i]!) && m[i]! < Math.max(v, b[i]!))
  const check = (
    before: Pose,
    frame: Pose,
    after: Pose,
    select: (p: Pose) => Pick<Pose, "path" | "arrow" | "label"> | undefined = (p) => p,
  ) => {
    const edge = (pose: Pose) => {
      const line = select(pose)
      assert(line?.path && line.label)
      return { ...line, path: line.path, label: line.label }
    }
    assert(frame.busy && frame.moving, JSON.stringify(frame))
    assert.equal(frame.count, before.count)
    assert.equal(after.count, before.count + 1)
    assert(between(before.coords, frame.coords, after.coords), JSON.stringify({ before, frame, after }))
    assert.notDeepEqual(frame.camera, before.camera)
    assert.notDeepEqual(frame.camera, after.camera)
    for (const key of ["path", "arrow"] as const) {
      assert.notDeepEqual(edge(frame)[key], edge(before)[key])
      assert.notDeepEqual(edge(frame)[key], edge(after)[key])
    }
    const origin = (path: string) => path.slice(1).split(/[ L]/).slice(0, 2).map(Number)
    assert(
      between(origin(edge(before).path), origin(edge(frame).path), origin(edge(after).path)),
      JSON.stringify(frame),
    )
    assert(between(edge(before).label, edge(frame).label, edge(after).label), JSON.stringify(frame))
    assert.doesNotMatch(edge(frame).path, /NaN|Infinity/)
  }
  await evaluate("service.prepareLamps()")
  const two = await rest(0)
  await capture("01-cycle")
  await hold()
  const start = await beat(1)
  assert.deepEqual(start.first.coords, two.coords)
  assert.equal((await step(60)).bright, "0")
  const adding = await step(150)
  assert(Number(adding.bright) > 0 && Number(adding.bright) < 1, JSON.stringify(adding))
  await step(470)
  const three = await rest(1)
  check(two, adding, three)
  await capture("02-three")
  await hold()
  const wrapping = await beat(2)
  assert.deepEqual(wrapping.first.coords, three.coords)
  const retiring = await step(50)
  assert(retiring.ghosts >= 3)
  assert.notDeepEqual(retiring.coords, three.coords)
  const inside = await step(150)
  assert.equal(inside.ghosts, 0)
  assert.deepEqual(inside.wires, ["Brighten", "Dim"])
  // The chart still starts at Off, so its dot rides along. On's dot waits.
  assert.equal(inside.dots, 1)
  assert.equal(inside.state, "state:On.Dimmed")
  await capture("03-wrapping")
  assert.deepEqual((await step(165)).wires, ["Brighten", "Dim"])
  assert.equal((await step(260)).dots, 2)
  await step(470)
  const wrapped = await rest(2)
  check(three, inside, wrapped, (p) => p.brighten)
  const { first: merging } = await beat(3)
  assert(merging.ghosts >= 2)
  assert(merging.inert)
  const final = await rest(3)
  await capture("04-consolidated")

  await beat(4, { motion: "reduced" })
  const atomic = await rest(4)
  await hold()
  const opening = await beat(0)
  assert.deepEqual(opening.first.root, atomic.root)
  assert.equal(opening.first.opacity, 1)
  assert.equal(opening.first.shell, 1)
  const growing = await step(60)
  assert.equal(growing.children.length, 2)
  assert(growing.children.every((child) => child.opacity === 0))
  assert.equal(
    await evaluate(
      `getComputedStyle(document.querySelector('[data-state="state:"] > rect')).transitionDuration`,
    ),
    "0s",
  )
  const unfolding = await step(150)
  const [x, y, w, h] = unfolding.root
  for (const { box, opacity } of unfolding.children) {
    assert(opacity > 0 && opacity < 1)
    assert(box[0] >= x && box[1] >= y && box[0] + box[2] <= x + w && box[1] + box[3] <= y + h)
  }
  await capture("05-unfolding")
  await step(470)
  const expanded = await rest(0)
  assert.deepEqual(expanded.root, two.root)
  await hold()
  const closing = await beat(4)
  assert.deepEqual(closing.first.root, expanded.root)
  const retiringChildren = await step(50)
  assert(retiringChildren.ghosts >= 2 && retiringChildren.inert)
  assert(retiringChildren.exitOpacity > 0 && retiringChildren.exitOpacity < 1)
  assert.notDeepEqual(retiringChildren.root, expanded.root)
  const shrinking = await step(150)
  assert.equal(shrinking.ghosts, 0)
  for (const frame of [growing, shrinking]) {
    assert.equal(frame.opacity, 1)
    for (const index of [2, 3, 4] as const) {
      assert(frame.root[index] > atomic.root[index] && frame.root[index] < expanded.root[index])
    }
  }
  await step(470)
  assert.deepEqual((await rest(4)).root, atomic.root)

  await beat(5, { motion: "reduced" })
  const signal = await rest(5)
  await hold()
  await beat(3)
  const outgoing = await step(50)
  assert(outgoing.inert && outgoing.ghosts === 1 && outgoing.exitOpacity > 0)
  assert.equal(outgoing.opacity, 0)
  assert.deepEqual(outgoing.camera, signal.camera)
  const incoming = await step(210)
  assert.equal(incoming.ghosts, 0)
  assert(incoming.opacity > 0 && incoming.opacity < 1 && incoming.fitted, JSON.stringify(incoming))
  assert.equal(incoming.dots, 2)
  assert.match(incoming.scale!, /^scale\(0\.9/)
  assert.deepEqual(incoming.camera, final.camera)
  assert.deepEqual(incoming.coords, final.coords)
  await capture("06-dissolve")
  await step(470)
  const restored = await rest(3)
  assert.equal(restored.opacity, 1)
  assert.equal(restored.scale, "")
  const { first: removing } = await beat(0)
  await mid()
  assert(removing.ghosts >= 2 && removing.inert)
  const interrupt = await beat(2)
  assert.deepEqual(interrupt.first.coords, interrupt.before.coords)
  assert.deepEqual(interrupt.first.camera, interrupt.before.camera)
  assert(!interrupt.first.wires.includes("SwitchOn"))
  await mid()
  await beat(1)
  const retargeted = await rest(1)
  assert.deepEqual(retargeted.coords, three.coords)
  assert.deepEqual(retargeted.camera, three.camera)
  assert.equal(retargeted.count, restored.count + 1)
  await beat(0)
  await mid()
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  })
  await rest(0)
  for (const [index, props] of [
    [2, {}],
    [0, { motion: "reduced" }],
    [3, { continuity: "none" }],
  ] as const) {
    const { first } = await beat(index, props)
    assert.equal(first.busy, false)
    assert.equal(first.moving, false)
    assert.equal(first.ghosts, 0)
    assert.equal(first.accepted, 101 + index)
    await rest(index)
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
    })
  }
  // A Worker-owned topology change must keep the last picture until
  // the new generation is ready, then use the same authored transition.
  await evaluate('service.hold("success"); service.beat(1,{layout:null})')
  const generation = await until("pending authored layout", () => evaluate("service.report().held[0]"))
  assert(await evaluate('Boolean(document.querySelector("[data-pending-layout] svg[inert]"))'))
  await evaluate(`service.release(${generation})`)
  await until("worker morph", () => evaluate('Boolean(document.querySelector("[data-diagram-morphing]"))'))
  const worker = await evaluate("service.layout()")
  assert.equal(worker.generation, generation)
  await until("retired worker edges", async () => (await pose()).ghosts === 0)
  await beat(0)
  const disposed = await evaluate(`(async()=>{
    const host = document.querySelector("[data-diagram-morphing]")
    const before = host.querySelectorAll("[data-diagram-exit-ghost]").length
    const count = service.report().cameraUpdates
    host.remove()
    await service.settled()
    const after = host.querySelectorAll("[data-diagram-exit-ghost]").length
    const busy = host.matches("[data-diagram-morphing],[data-moving]")
    document.querySelector("#example").append(host)
    return {before,after,busy,updates:service.report().cameraUpdates-count}
  })()`)
  assert(disposed.before > 0)
  assert.equal(disposed.after, 0)
  assert.equal(disposed.busy, false)
  assert.equal(disposed.updates, 0)
  console.log(
    JSON.stringify({
      morph: {
        cycle: two.coords,
        three: three.coords,
        mid: inside.coords,
        wrapped: wrapped.coords,
        ghosts: merging.ghosts,
        settled: final.ghosts,
        wires: inside.wires,
        dissolve: [outgoing.opacity, incoming.opacity, restored.opacity],
        retargeted: retargeted.coords,
      },
    }),
  )
}
