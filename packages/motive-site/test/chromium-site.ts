// Run pnpm run build and pnpm --filter @radiantops/motive-site run build:site before this proof.
// Without arguments it runs every part. Name one or more parts to run only those.
// Set MOTIVE_CAPTURE_PAGES=1 to keep PNGs of passing page sweeps as well as failures.
import assert from "node:assert/strict"
import { channel, findChrome, type Send } from "../../../scripts/chromium.ts"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { EventEmitter, once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { availableParallelism, tmpdir } from "node:os"
import { join, relative } from "node:path"
import { setTimeout as delay } from "node:timers/promises"

import { type Evidence, checkMobileInspector } from "../../motive-workbench/test/chromium-labels.ts"
import { bounded, patience, soon, until } from "../../motive-workbench/test/chromium-wait.ts"
import { startStaticServer } from "../scripts/serve.ts"
import { freezeRecorder } from "./chromium-freeze.ts"
import { watchTurns } from "./chromium-turns.ts"
import type { TreeFrame } from "../src/demos/migrations/treeUpgrade.ts"
import type { MachineHandle } from "../src/machine/mount.ts"
import type { Protocol } from "devtools-protocol"
interface Vitals {
  lcpMs: number | null
  cls: number
  main?: boolean
  interactions: Record<number, number>
  slowest?: { ms: number; type: string; on: string; waited: number; worked: number }
  inputMs?: number
}
interface LayoutCommand {
  id: number
  graph: string
  complete: boolean
}
declare global {
  interface Window {
    __heard: string[]
    __layoutProof: { commands: LayoutCommand[]; generations: number[] }
    __paints: string[][]
    __loader?: {
      visible: boolean
      text: string
      tiles: number
      turning: number
      ends: number
      inside: boolean
      images: number
    }
    __vitals: Vitals
    __finishVitals: () => Vitals & { inpMs: number }
  }
}
const chromeBin = await findChrome()
const started = performance.now()
const cleanup = new AsyncDisposableStack()
const host = "127.0.0.1"
// Milliseconds of processor time on the page's main thread. A busy machine makes the clock run on
// while the page waits for its turn, but it adds little to the work the page does.
// The limits are where a visitor would call the page slow to appear, a click slow to answer, or a drag
// jerky, because it leaves little time to draw a frame. Even at low priority, on slow processors, the work
// stayed within them: 987 ms to load, 323 ms for an action and 10.4 ms for a move.
const limits = { loadMs: 2500, actionMs: 500, scrubMs: 12 }
// What a visitor may wait at most, by the clock. Only the part `speed` holds the site to these, because
// they need a quiet machine. Every release has to meet them.
const targets = { lcpMs: 2500, inpMs: 200, answerMs: 5000, scrubMs: 4, watchdogMs: 5000 }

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

async function chromium(directory: string, url: string, { clock = false } = {}) {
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
    signal: AbortSignal.timeout(patience),
  })
  const { webSocketDebuggerUrl, Browser: version } = (await response.json()) as {
    webSocketDebuggerUrl: string
    Browser: string
  }
  const ws = new WebSocket(webSocketDebuggerUrl)
  const loads = new EventEmitter()
  const pauses = new EventEmitter()
  const exceptions: string[] = []
  /** Addresses of the page's dedicated workers, while a check follows them. */
  const dedicated = new Map<string, string>()
  async function close() {
    if (ws.readyState === WebSocket.OPEN) {
      closeBrowser()
      await Promise.race([exited, delay(1500, undefined, { ref: false })])
    }
    ws.close()
  }
  cleanup.defer(close)
  async function shutdown() {
    await close()
    const status = await bounded("cold restart", exited)
    assert.equal(status.code, 0, stderr)
    assert.deepEqual(exceptions, [])
    // This is our private temporary profile. Preserve all origin data and
    // prevent the next process from reading the previous DevTools port.
    await rm(join(profile, "DevToolsActivePort"), { force: true })
  }
  const { call, close: closeBrowser } = channel(
    ws,
    (name, promise) => bounded(name, promise, 60_000),
    () => stderr,
    ({ sessionId, method, params }) => {
      if (method === "Debugger.paused") {
        pauses.emit(sessionId, params)
      } else if (method === "Page.loadEventFired") {
        loads.emit(sessionId)
      } else if (method === "Target.attachedToTarget") {
        const { sessionId: attached, targetInfo } = params
        if (targetInfo.type === "worker") dedicated.set(attached, targetInfo.url)
      } else if (method === "Target.detachedFromTarget") {
        dedicated.delete(params.sessionId)
      } else if (method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(params.type)) {
        exceptions.push(params.args.map((arg) => arg.value ?? arg.description).join(" "))
      } else if (method === "Runtime.exceptionThrown") {
        const details = params.exceptionDetails
        exceptions.push(details.exception?.description ?? details.text)
      } else if (method === "Log.entryAdded" && ["error", "warning"].includes(params.entry.level)) {
        const entry = params.entry
        // Chromium logs an error for the intentional 404 document itself.
        if (!(entry.source === "network" && entry.url === url + "/404" && entry.text.includes("404")))
          exceptions.push(entry.url + " " + entry.text)
      } else if (method === "Network.responseReceived") {
        const { response, type } = params
        if (
          response.status >= 400 &&
          !(type === "Document" && response.url === url + "/404" && response.status === 404)
        )
          exceptions.push(response.status + " " + response.url)
      } else if (method === "Network.loadingFailed" && !params.canceled) {
        exceptions.push(params.errorText)
      }
    },
  )
  await bounded("CDP WebSocket", once(ws, "open"))

  const { targetId } = await call("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true })
  const ask: Send = (method, params) => call(method, params, sessionId)
  const { watch, freezes: found } = freezeRecorder({
    call,
    send: ask,
    paused: () => once(pauses, sessionId).then(([event]) => event),
    url,
    directory: screenshots,
  })
  freezes.push(found)
  const send: Send = (method, params) =>
    watch(
      method +
        " " +
        (params && "expression" in params
          ? params.expression
          : params && "url" in params
            ? params.url
            : ""),
      ask(method, params),
    )
  await send("Runtime.enable")
  // The recorder can stop a frozen page only if its debugger was on before. A debugger can slow the page.
  if (!clock) await send("Debugger.enable")
  await send("Performance.enable", { timeDomain: clock ? "timeTicks" : "threadTicks" })
  await send("Page.enable")
  await send("Log.enable")

  async function evaluate(expression: string, target = sessionId) {
    const params = { expression, awaitPromise: true, returnByValue: true }
    const { result, exceptionDetails } = await (target === sessionId
      ? send("Runtime.evaluate", params)
      : call("Runtime.evaluate", params, target))
    if (exceptionDetails)
      throw new Error(
        expression + ": " + (exceptionDetails.exception?.description ?? exceptionDetails.text),
      )
    return result.value
  }

  await send("Network.enable")
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${recordLayouts.toString()})(); (${recordEvents.toString()})(); window.__motiveEnableWorkbenchProof = true
    document.addEventListener("readystatechange",()=>{
      if(document.readyState==="interactive")
        window.__parsedTheme = [document.documentElement.dataset.motiveTheme,document.documentElement.dataset.hydrated??null]
    })`,
  })
  /** Waiting longer cannot take back an error the page has reported. */
  function quiet() {
    try {
      assert.deepEqual(exceptions, [])
    } catch (error) {
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { fatal: true })
    }
  }
  const wait = (expression: string, ms?: number) =>
    until(
      expression,
      async () => {
        quiet()
        return evaluate(expression)
      },
      ms,
      () => saw(expression, evaluate),
    )
  async function loadDocument(path?: string) {
    const loaded = once(loads, sessionId)
    if (path === undefined) await send("Page.reload", { ignoreCache: true })
    else await send("Page.navigate", { url: url + path })
    await watch("the load of " + (path ?? "the same page"), bounded("document load", loaded, 60_000))
  }
  async function navigate(path?: string) {
    await loadDocument(path)
    await wait('document.documentElement?.dataset.hydrated === "true"')
  }
  const worker = () => soon(readWorker)
  async function readWorker() {
    const targets = (await call("Target.getTargets")).targetInfos
    const workers = targets.filter((t) => t.type === "shared_worker")
    assert(
      targets.some((t) => t.type === "worker"),
      "Expected a dedicated ELK worker",
    )
    assert.deepEqual(
      workers.map((t) => t.url),
      [url + "/assets/" + names["workbench-worker.js"]],
    )
    const session = await call("Target.attachToTarget", { targetId: workers[0]!.targetId, flatten: true })
    await call("Runtime.enable", undefined, session.sessionId)
    // Detach before reload, otherwise DevTools can keep this generation alive.
    await call("Target.detachFromTarget", session)
    // The homepage press leaves a journal behind for the next visit, named afresh for each run.
    const stored: string[] = await evaluate("indexedDB.databases().then(dbs=>dbs.map(db=>db.name))")
    const databases = stored.filter((name) => !name.startsWith("motive-press-"))
    assert(databases.includes("motive-site-workbench-2"))
    const held: string[] = await evaluate("navigator.locks.query().then(({held})=>held.map(l=>l.name))")
    // Each page load and each worker also holds a lock with a new name.
    const locks = held.filter((name) => !name.startsWith("motive-browser/"))
    // Its journal may stay, but the press itself must stop when the visitor leaves the homepage.
    assert.deepEqual(locks, ["motive-site-workbench"])
    return { url: workers[0]!.url, databases, locks }
  }
  return {
    version,
    call,
    send,
    evaluate,
    wait,
    exceptions,
    dedicated,
    loadDocument,
    navigate,
    worker,
    shutdown,
  }
}

/** The name of each script, stylesheet and data file in this build, by the name without its hash. */
type Manifest = Awaited<ReturnType<typeof import("../scripts/build-site.ts").buildSite>>["manifest"]
const { files: names }: Manifest = JSON.parse(
  await readFile(join(import.meta.dirname, "../dist-site/manifest.json"), "utf8"),
)

const screenshots =
  process.env.MOTIVE_SCREENSHOT_DIR ||
  process.env.CAPTURE_DIR ||
  (await mkdtemp(join(tmpdir(), "motive-site-png-")))
await mkdir(screenshots, { recursive: true })
const captureDir = process.env.CAPTURE_DIR || screenshots
await mkdir(captureDir, { recursive: true })
const hashes = new Map<string, string>()
const saved: unknown[] = []
/** What each page's recorder found. */
const freezes: unknown[][] = []

/** The parts of a condition that did not hold, each with what the page answered. */
async function saw(expression: string, evaluate: (expression: string) => Promise<unknown>) {
  const parts = [""]
  let depth = 0
  let quote
  for (let i = 0; i < expression.length; i++) {
    const char = expression[i]!
    if (quote) {
      if (char === "\\") parts[parts.length - 1] += expression[i++]!
      else if (char === quote) quote = undefined
    } else if ("\"'`".includes(char)) quote = char
    else if ("([{".includes(char)) depth++
    else if (")]}".includes(char)) depth--
    else if (depth === 0) {
      const operator = /^(?:&&|\|\||[!=]==?|[<>]=?(?!>))/.exec(expression.slice(i))?.[0]
      if (operator && expression[i - 1] !== "=") {
        parts.push("")
        i += operator.length - 1
        continue
      }
    }
    parts[parts.length - 1] += char
  }
  const lines = []
  for (const part of new Set(parts.map((text) => text.trim().replace(/^!+/, "")))) {
    if (/^(?:"[^"]*"|'[^']*'|[\d._]+|true|false|null|undefined|)$/.test(part)) continue
    const value = await evaluate(part).catch((error: unknown) =>
      error instanceof Error ? error.message : String(error),
    )
    lines.push("  " + part + " → " + String(JSON.stringify(value)).slice(0, 600))
  }
  return "The page shows:\n" + lines.join("\n")
}

/** What this process did last, to compare with what the page heard. */
const acts: string[] = []
function acted(act: string) {
  acts.push(Math.round(performance.now()) + " ms " + act)
  if (acts.length > 20) acts.shift()
}

/** Runs in every page. A click that the page never heard, or heard on another element, explains a state that never came. */
function recordEvents() {
  const heard: string[] = []
  window.__heard = heard
  for (const type of ["click", "keydown"])
    addEventListener(
      type,
      (event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        const on = target.closest("button,a,[data-action],[tabindex]") ?? target
        const lesson = document.querySelector<HTMLElement>(".ms-lesson")?.dataset.beat
        const at = Math.round(performance.now()) + " ms"
        heard.push(
          [
            at,
            type,
            event instanceof KeyboardEvent ? event.key : undefined,
            on.outerHTML?.slice(0, 140),
            lesson,
          ]
            .filter(Boolean)
            .join(" "),
        )
        if (heard.length > 20) heard.shift()
      },
      true,
    )
}

/** Runs in the page after a failure. */
function readTraces() {
  const lesson = document.querySelector<HTMLElement>(".ms-lesson")
  const texts = (selector: string) =>
    [...document.querySelectorAll(selector)].map((el) => el.textContent.trim())
  return {
    heard: window.__heard,
    at: [Math.round(performance.now()) + " ms", "scrolled " + Math.round(scrollY)],
    hidden: document.hidden,
    lesson: lesson && {
      ...Object.fromEntries(Object.entries(lesson.dataset)),
      seq: texts(".ms-lesson-seq"),
      status: texts(".ms-lesson-status"),
      active: [...lesson.querySelectorAll<SVGElement>('[data-state][data-active="true"]')].map(
        (el) => el.dataset.state,
      ),
      drawn: [...lesson.querySelectorAll<SVGElement>(".ms-lesson-drawing [data-state]")].map(
        (el) => el.dataset.state,
      ),
      busy: [...lesson.querySelectorAll("[data-pending-layout],[data-moving],[data-diagram-morphing]")].map(
        (el) => el.outerHTML.slice(0, 120),
      ),
      evidence: texts(".ms-lesson-evidence").map((text) => text.slice(-1500)),
    },
  }
}

type Chrome = Awaited<ReturnType<typeof chromium>>
type UI = ReturnType<typeof driver>
function driver({ send, evaluate: ask, wait }: Chrome) {
  let answers: [string, unknown][] = []
  async function evaluate(expression: string) {
    const value = await ask(expression)
    answers.push([expression, value])
    if (answers.length > 12) answers.shift()
    return value
  }
  /** Repeat a check that only reads the page until it holds. A failure lists what it last read. */
  const patient = async <T>(check: () => T | Promise<T>, ms?: number) => {
    try {
      return await soon(() => {
        answers = []
        return check()
      }, ms)
    } catch (error) {
      const lines = answers.map(
        ([text, value]) => `  ${text.slice(0, 160)} → ${String(JSON.stringify(value)).slice(0, 600)}`,
      )
      if (error instanceof Error) error.stack += "\nThe page last answered:\n" + lines.join("\n")
      throw error
    }
  }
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
    // A responsive panel can disappear mid-transition. Its old finished
    // promise can remain pending even after the panel leaves the layout.
    await wait(`!document.getAnimations().some(a =>
      a.playState === "running" && a.effect?.getTiming().iterations !== Infinity &&
      a.animationName !== "motive-wire-flow" && a.id !== "motive-beacon" &&
      a.effect?.target?.checkVisibility())`)
  }
  async function settleLesson() {
    // Let scroll selection, the UI patch and the first animation frame run.
    await frames()
    await wait(`!document.querySelector(".ms-lesson-drawing :is([data-pending-layout],[data-moving],[data-diagram-morphing],[data-diagram-exit-ghost])") &&
      !document.querySelector("motive-code-morph[data-gliding]") &&
      !document.querySelector(".ms-lesson")?.getAnimations({subtree:true}).some(a =>
        (a.pending || a.playState === "running") && a.effect?.getTiming().iterations !== Infinity &&
        a.animationName !== "motive-wire-flow")`)
  }
  async function capture(
    name: string,
    width?: number,
    height?: number,
    directory = screenshots,
    clip?: Protocol.Page.Viewport,
  ) {
    const failure = name.startsWith("failure-")
    if (name !== "scrolly-source" && !failure && (await evaluate('!!document.querySelector(".ms-lesson")')))
      await settleLesson()
    // Still wait for lesson layout and run all the viewport checks in visual().
    if (!failure && process.argv[2]?.startsWith("pages-") && process.env.MOTIVE_CAPTURE_PAGES !== "1")
      return false
    const { data } = await send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      ...(clip && { clip, captureBeyondViewport: true }),
    })
    const png = Buffer.from(data, "base64")
    if (width !== undefined)
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], "PNG dimensions")
    const path = join(directory, name + ".png")
    await writeFile(path, png)
    hashes.set(relative(screenshots, path), createHash("sha256").update(png).digest("hex"))
    return true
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
    const box = `document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().toJSON()`
    return until(
      selector + " to have a size",
      async () => {
        const found = await evaluate(box)
        return found?.width && found.height ? found : undefined
      },
      patience,
      () => saw(box, evaluate),
    )
  }
  /** Click a target once it holds still, is enabled and nothing covers it. */
  async function click(selector: string) {
    await rect(selector)
    await evaluate(get(selector) + '.scrollIntoView({block:"nearest",behavior:"instant"})')
    const point = await evaluate(`new Promise((done, fail) => {
      const selector = ${JSON.stringify(selector)}
      const deadline = performance.now() + ${patience}
      let anchor, still = 0, covered = 0
      const look = () => {
        const target = document.querySelector(selector)
        const box = target?.getBoundingClientRect()
        const at = box && { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        const hit = at && document.elementFromPoint(at.x, at.y)
        // An eased movement hardly moves in its first frames, so compare over several of them.
        if (!anchor || !at || Math.abs(at.x - anchor.x) > .5 || Math.abs(at.y - anchor.y) > .5) {
          anchor = at
          still = 0
        } else still++
        const moving = still < 5
        if (at && !moving && !target.disabled && hit?.closest(selector)) return done(at)
        // A bar at the edge of the window can lie over a target that just scrolled in. A visitor scrolls on.
        if (at && !moving && ++covered === 10) target.scrollIntoView({ block: "center", behavior: "instant" })
        if (performance.now() < deadline) return requestAnimationFrame(look)
        fail(new Error("Cannot click " + selector + ": " + (!at ? "it is gone" : moving ? "it keeps moving" :
          target.disabled ? "it is disabled" : "Obscured by " + (hit?.outerHTML.slice(0, 200) ?? "the edge of the window"))))
      }
      look()
    })`)
    acted(`click ${selector} at ${Math.round(point.x)},${Math.round(point.y)}`)
    await mouse("mousePressed", point)
    await mouse("mouseReleased", point)
    await frames()
  }
  async function key(key: string, modifiers = 0) {
    acted("key " + key)
    const codes: Record<string, string> = { "?": "Slash", " ": "Space", s: "KeyS", j: "KeyJ", k: "KeyK" }
    const params = {
      key,
      code: codes[key] ?? key,
      modifiers: key === "?" ? 8 : modifiers,
      ...(key === "Tab" && { windowsVirtualKeyCode: 9 }),
      ...(key === " " && { windowsVirtualKeyCode: 32 }),
      ...(key === "Enter" && { windowsVirtualKeyCode: 13 }),
      ...(key === "End" && { windowsVirtualKeyCode: 35 }),
      ...(key === "ArrowLeft" && { windowsVirtualKeyCode: 37 }),
      ...(key === "ArrowUp" && { windowsVirtualKeyCode: 38 }),
      ...(key === "ArrowRight" && { windowsVirtualKeyCode: 39 }),
      ...(key === "ArrowDown" && { windowsVirtualKeyCode: 40 }),
      ...(key === "Home" && { windowsVirtualKeyCode: 36 }),
      ...(key === "k" && { windowsVirtualKeyCode: 75 }),
    }
    const text = key === "Enter" ? "\r" : key === " " ? " " : undefined
    await send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      ...(text && { text }),
      ...params,
    })
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...params })
    await frames()
  }
  /**
   * Read the page before each frame until everything in `expected` is there at once, and return that
   * reading. A state that passes quickly is over before a command could come back to look again.
   */
  const moment = (read: string, expected: object, ms = patience) =>
    evaluate(`new Promise((done, fail) => {
      const expected = ${JSON.stringify(expected)}
      const read = ${read}
      const deadline = performance.now() + ${ms}
      const look = () => {
        const now = read()
        const wrong = Object.keys(expected).filter(key => JSON.stringify(now[key]) !== JSON.stringify(expected[key]))
        if (!wrong.length) return done(now)
        if (performance.now() < deadline) return requestAnimationFrame(look)
        fail(new Error("Never saw " + JSON.stringify(expected) + ". Wrong at the end: " + wrong + " in " + JSON.stringify(now)))
      }
      look()
    })`)
  return {
    frames,
    viewport,
    capture,
    settleLesson,
    mouse,
    rect,
    click,
    key,
    evaluate,
    wait,
    send,
    soon: patient,
    moment,
  }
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

async function position(ui: UI, seq: number, head: number, pinned: boolean) {
  const label = pinned ? `${head - seq} ${head - seq === 1 ? "step" : "steps"} back` : "LIVE"
  await ui.wait(
    `${get(badge)}.textContent === "${label}" && ${get(selected)}?.dataset.seq === "${seq}" && ${get(liveRow)}?.dataset.seq === "${head}"`,
  )
  await ui.wait(`${get(".mw-diary")}.getAttribute("aria-activedescendant") === ${get(selected)}.id`)
  await ui.soon(async () => {
    assert.equal(await read(ui, ".mw-status .mw-seq"), "#" + seq)
    assert.equal(await read(ui, ".mw-transport .mw-badge"), label)
    assert.equal(await read(ui, ".mw-transport .mw-seq"), "#" + seq)
    assert.equal(await ui.evaluate(all(selected) + ".length"), 1)
    assert.equal(await ui.evaluate(get(selected) + '.getAttribute("aria-setsize")'), String(head))
    assert.match(
      await ui.evaluate("getComputedStyle(" + get(badge) + ").fontVariantNumeric"),
      /tabular-nums/,
    )
  })
}

async function choose(ui: UI, panel: string, event: string) {
  const selector = panel + " select"
  await ui.soon(async () => {
    const tags = await ui.evaluate(all(selector + " option") + ".map(option => option.value)")
    const index = tags.indexOf(event)
    assert(index >= 0, `Expected ${event}, available: ${tags}`)
  })
  await ui.evaluate(get(selector) + ".focus()")
  // Type-ahead keeps the select in the page instead of opening an OS menu.
  for (const letter of event.toLowerCase())
    await ui.send("Input.dispatchKeyEvent", { type: "char", key: letter, text: letter })
  await ui.frames()
  await ui.soon(async () => {
    assert.equal(await ui.evaluate(get(selector) + ".value"), event)
  })
}

const proof = "window.__motiveWorkbenchProof"
const evidence = (ui: UI): Promise<Evidence> => ui.evaluate(proof + ".evidence()")
const scenarioButton = (id: string) => '[data-scenario-id="' + id + '"]'
const svg = "svg[data-motive-diagram]"

async function ready(ui: UI, id: string, instance: string, seq: number, { allowTimers = false } = {}) {
  await ui.wait(get(scenarioButton(id)) + '?.getAttribute("aria-pressed")==="true"')
  await ui.wait(get(".site-instance") + '?.dataset.instance==="' + instance + '" && !!' + proof)
  if (allowTimers) {
    await ui.wait(`${get(badge)}?.textContent === "LIVE" && Number(${get(liveRow)}?.dataset.seq) >= ${seq}`)
  }
  const liveSeq = allowTimers ? Number(await ui.evaluate(`${get(liveRow)}?.dataset.seq`)) : seq
  await position(ui, liveSeq, liveSeq, false)
  await ui.wait(get(svg) + '?.querySelectorAll("g[data-camera] [data-state]").length>1')
  await ui.rect(svg)
  const item = await ui.soon(async () => {
    assert.equal(await read(ui, ".site-instance"), "SharedWorker · IndexedDB · " + instance)
    const item = await evidence(ui)
    assert.equal(item.head.instanceId, instance)
    assert.equal(item.head.seq, liveSeq)
    assert(allowTimers ? item.head.seq >= seq : item.head.seq === seq)
    assert.equal(item.snapshot.seq, liveSeq)
    assert.deepEqual(
      item.steps.map((step) => step.seq),
      Array.from({ length: liveSeq }, (_, i) => i + 1),
    )
    return item
  })
  if (allowTimers) {
    for (const extra of item.steps.slice(seq)) {
      assert.equal(extra.event._tag, "Timer")
    }
  }
  return item
}

async function inspectLive(ui: UI) {
  const { head, steps, snapshot } = await ready(ui, "incident", "incident-42-v1", 5)
  assert.equal(head.chartName, "Incident")
  assert.equal(head.instanceId, "incident-42-v1")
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
  await ui.soon(async () => {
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
      steps.map((step) => [
        step.seq,
        step.event._tag,
        new Date(step.occurredAt).toISOString().slice(11, 23),
      ]),
    )
    assert.equal(await read(ui, '.mw-tabs [aria-selected="true"]'), "State")
    assert.deepEqual(
      await ui.evaluate(all(".mw-tree .mw-link") + ".map(node => node.textContent)"),
      snapshot.states.map((state) => state._tag),
    )
    const state = await read(ui, ".mw-now")
    for (const text of ["Snapshot #5", "INC-42", "Ada Chen", "Latency recovered", "Review", "Armed #2"])
      assert(state.includes(text), text)
    assert.match(await read(ui, ".mw-countdown"), /^\d+m \d+s remaining$/)
    assert.match(await ui.evaluate(get(".mw-countdown") + ".title"), /^[1-9]\d+ ms$/)
  })
  await ui.click(".mw-tabs button:nth-child(2)")
  await ui.soon(async () => {
    assert.match(await read(ui, ".mw-step"), /Step #5.*Resolve/s)
  })
  await ui.click(".mw-tabs button:nth-child(3)")
  const json = await ui.soon(async () => {
    const text = await read(ui, ".mw-full")
    assert.ok(text, "expected .mw-full JSON text")
    const json = JSON.parse(text)
    assert.equal(json.seq, head.seq)
    assert.deepEqual(json.configuration, snapshot.configuration)
    assert.deepEqual(Object.values(json.facets), snapshot.states)
    assert.equal(json.timers[0].deadline, single.deadline)
    return json
  })
  await ui.click(".mw-tabs button:first-child")
  const countdown = await checkCountdown(ui, single.deadline, steps[1]!.occurredAt)
  return {
    head: head.seq,
    events,
    configuration: json.configuration,
    reviewArmedAt: single.revision,
    countdown,
  }
}

async function checkCountdown(ui: UI, deadline: number, pinnedAt: number) {
  await ui.wait('!!document.querySelector(".mw-countdown")')
  const sample = () =>
    ui.evaluate(
      '({ text:document.querySelector(".mw-countdown").textContent, ms:parseInt(document.querySelector(".mw-countdown").title,10), time: Date.now() })',
    )
  const start = await sample()
  const live = await ui.soon(async () => {
    const live = await sample()
    assert.notEqual(start.text, live.text)
    assert(start.ms - live.ms >= 1800, JSON.stringify({ start, live }))
    assert(Math.abs(deadline - live.time - live.ms) < 1200, JSON.stringify({ deadline, live }))
    return live
  })
  await ui.click('.mw-row[data-seq="2"]')
  await position(ui, 2, 5, true)
  await ui.click(".mw-tabs button:first-child")
  const pinned = await ui.soon(async () => {
    const pinned = await sample()
    assert.equal(pinned.ms, deadline - pinnedAt)
    return pinned
  })
  // A pinned step must keep its time while the live one runs on.
  await delay(2500)
  const held = await sample()
  assert.equal(held.ms, pinned.ms)
  assert.equal(held.text, pinned.text)
  await ui.click('[aria-label="Return to live"]')
  await position(ui, 5, 5, false)
  await ui.click(".mw-tabs button:first-child")
  const resumed = await ui.soon(async () => {
    const resumed = await sample()
    assert(
      resumed.ms < live.ms && Math.abs(deadline - resumed.time - resumed.ms) < 1200,
      JSON.stringify({ deadline, live, resumed }),
    )
    return resumed
  })
  return { start, live, pinned, held, resumed }
}

async function scrub(ui: UI) {
  await ui.evaluate(get(".mw-track") + '.scrollIntoView({block:"nearest"})')
  const { left, width, top, height } = await ui.rect(".mw-track")
  const point = (ratio: number) => ({ x: left + width * ratio - 1, y: top + height / 2 })
  await ui.mouse("mousePressed", point(1))
  for (const ratio of [0.8, 0.6, 0.4, 0.2]) {
    await ui.mouse("mouseMoved", point(ratio), true)
    await ui.frames()
  }
  await ui.wait(get(".mw-status .mw-seq") + '.textContent==="#2"')
  await ui.evaluate(`(()=>{
    const label=document.querySelector(".mw-status .mw-seq")
    const seen=[label.textContent]
    const observer=new MutationObserver(()=>seen.push(label.textContent))
    observer.observe(label,{subtree:true,characterData:true,childList:true})
    window.__release=()=>{observer.disconnect();delete window.__release;return [...new Set(seen)]}
  })()`)
  await ui.mouse("mouseReleased", point(0.2))
  await ui.frames()
  assert.deepEqual(
    await ui.evaluate("window.__release()"),
    ["#2"],
    "A pending release must never bounce to the live head",
  )
  await position(ui, 2, 6, true)
  await ui.wait(get(".mw-fork-here") + ".disabled === false")
  return ui.soon(async () => {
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
  })
}

async function counterfactual(ui: UI) {
  const before = await evidence(ui)
  await scrub(ui)
  await ui.click(".mw-fork-here")
  await ui.wait("!!" + get(".mw-fork"))
  const initial = await ui.soon(async () => {
    const initial = await ui.evaluate(proof + ".branch()")
    assert.equal(initial.baseSeq, 2)
    assert.equal(initial.forkSeq, 2)
    assert.deepEqual(initial.activeStates, active("Triage"))
    assert.deepEqual(await ui.evaluate(all(".mw-compare h3") + ".map(el => el.textContent)"), [
      "FORK @ #2 · SIMULATED",
      "LIVE @ #6",
    ])
    return initial
  })
  await choose(ui, ".mw-fork", "Cancel")
  await ui.click(".mw-fork button[type=submit]")
  await ui.wait(get(".mw-fork .mw-bar") + '.textContent.includes("Branch step #3")')
  const branch = await ui.soon(async () => {
    const branch = await ui.evaluate(proof + ".branch()")
    assert.equal(branch.branchId, initial.branchId)
    assert.equal(branch.forkSeq, 3)
    assert.equal(branch.lastOutcome, "Handled")
    assert.equal(branch.lastEventTag, "Cancel")
    assert.equal(branch.status, "Done")
    assert.deepEqual(branch.activeStates, ["", "Cancelled"])
    assert.match(await read(ui, ".mw-compare section:first-child"), /Cancelled · unique/)
    assert.match(await read(ui, ".mw-compare section:last-child"), /Active.Work.Monitoring · unique/)
    assert.equal(await read(ui, ".mw-differences summary"), "5 facet changes · status differs")
    return branch
  })
  await ui.click(".mw-differences summary")
  const changes = await ui.soon(async () => {
    const changes = await ui.evaluate(all(".mw-differences .mw-line") + ".map(row => row.textContent)")
    assert.deepEqual(changes, [
      "RemovedActive",
      "RemovedActive.Work",
      "RemovedActive.Work.Monitoring",
      "RemovedActive.SLA",
      "AddedCancelled",
    ])
    return changes
  })
  await ui.click(".mw-differences summary")
  await position(ui, 2, 6, true)
  await ui.soon(async () => {
    assert.deepEqual(
      await evidence(ui),
      before,
      "A simulation must leave the whole checkpoint, native state and durable diary unchanged",
    )
  })
  return {
    base: branch.baseSeq,
    fork: branch.forkSeq,
    status: branch.status,
    live: before.head.seq,
    changes,
  }
}

async function liveSend(ui: UI, tag: string, fields: Record<string, string>, head: number) {
  await ui.evaluate(get(".mw-diary") + ".focus()")
  await ui.key("s")
  await ui.soon(async () => {
    assert.equal(await read(ui, ".mw-controls .mw-target"), "Targets LIVE head (#" + head + ")")
  })
  await choose(ui, ".mw-controls", tag)
  for (const [key, text] of Object.entries(fields)) {
    await ui.click('.mw-controls input[name="' + key + '"]')
    await ui.send("Input.insertText", { text })
    await ui.frames()
  }
  if (tag === "Annotate") await panelSizes(ui)
  await ui.click(".mw-controls button[type=submit]")
  await position(ui, head + 1, head + 1, false)
  await ui.key("Escape")
  return ui.soon(async () => {
    const item = await evidence(ui)
    assert.deepEqual(item.steps[head]!.event, { _tag: tag, ...fields })
    return item
  })
}

async function serveSite() {
  const rootDir = join(import.meta.dirname, "../dist-site")
  const manifest: Manifest = JSON.parse(await readFile(join(rootDir, "manifest.json"), "utf8"))
  const server = await startStaticServer({ rootDir, host, port: 0 })
  cleanup.defer(server.close)
  const { url } = server
  assert.deepEqual(await (await fetch(url + "/manifest.json")).json(), manifest)
  assert.equal(new Set(manifest.routes).size, manifest.routes.length)
  for (const path of ["/", "/docs", "/playground", "/workbench", "/404", ...flagships.keys()])
    assert(manifest.routes.includes(path), "Missing document " + path)
  const html = await (await fetch(url + "/playground")).text()
  assert.equal(html.split("container: playground / inline-size").length, 2)
  const search: { records: { href: string }[] } = await (
    await fetch(url + "/assets/" + names["search-index.json"])
  ).json()
  assert.equal(search.records.length, manifest.searchRecords)
  assert.equal(new Set(search.records.map((item) => item.href)).size, search.records.length)
  const types = await (await fetch(url + "/" + names["playground-types"] + "/manifest.json")).json()
  assert.equal(types.chunks.length, manifest.typeChunks)
  assert.equal(types.metrics.total.files, manifest.declarations)
  const declarations = new Set<string>()
  for (const chunk of types.chunks) {
    const { libraries } = await (await fetch(url + "/" + names["playground-types"] + "/" + chunk)).json()
    for (const { path } of libraries) if (path.endsWith(".d.ts")) declarations.add(path)
  }
  assert.equal(declarations.size, manifest.declarations)
  for (const file of ["/llms.txt", "/llms-full.txt"]) {
    const text = await (await fetch(url + file)).text()
    assert.match(text, /Motive 0\.1\.3/)
    assert.doesNotMatch(text, /Transitions\.make|StatechartProxy/)
  }
  assert.deepEqual(
    manifest.routes,
    manifest.pages.map((page) => page.path),
  )
  // A page that stays open across a release must never get one of these from another build. No file has a name
  // without a hash, so a page that asks for one gets a 404, and that fails the part.
  for (const { file } of manifest.assets)
    if (/\.(?:js|css|json)$|^playground-types\//u.test(file))
      assert.match(file, /^assets\/.+-[\w-]{8}\.\w+$|^playground-types\/[a-f0-9]{8}\//u)
  for (const name of [
    "site.js",
    "elk-worker.js",
    "workbench-worker.js",
    "press-worker.js",
    "mill-worker.js",
  ])
    assert(manifest.assets.some((asset) => asset.file === "assets/" + names[name]))
  for (const item of [...manifest.pages, ...manifest.assets]) {
    const { file, bytes } = item
    assert(bytes > 0 && bytes === (await stat(join(rootDir, file))).size, file)
    const path = "path" in item && typeof item.path === "string" ? item.path : "/" + file
    const response = await fetch(url + path)
    assert.equal(response.status, path === "/404" ? 404 : 200, path)
    assert.equal(response.headers.get("Cache-Control"), "no-store")
    assert.equal((await response.arrayBuffer()).byteLength, bytes)
    if (file.endsWith(".js")) assert.match(response.headers.get("Content-Type")!, /^text\/javascript/)
  }
  for (const path of ["/unpublished", "/docs/unknown", "/docs/start/unknown", "/docs/getting-started"]) {
    const unknown = await fetch(url + path)
    assert.equal(unknown.status, 404)
    assert.equal(await unknown.text(), await readFile(join(rootDir, "404.html"), "utf8"))
  }
  assert.equal((await fetch(url + "/%2E%2E%2Fpackage.json")).status, 400)
  assert.equal((await fetch(url + "/.gitignore")).status, 404)
  assert.equal((await fetch(url + "/workbench", { method: "POST" })).status, 405)
  const index = await fetch(url + "/workbench/", { method: "HEAD" })
  assert.equal(index.status, 200)
  assert.match(index.headers.get("Content-Type")!, /^text\/html/)
  assert.equal((await index.arrayBuffer()).byteLength, 0)
  const workers = new Map([
    ["worker", new Set<string>()],
    ["sharedworker", new Set<string>()],
  ])
  const missing: [string | undefined, number][] = []
  // Also cover imported worker modules, which use separate CDP sessions.
  server.server.on("request", (req, res) => {
    const dest = req.headers["sec-fetch-dest"]
    if (dest === "worker" || dest === "sharedworker") workers.get(dest)!.add(req.url!)
    res.on("finish", () => {
      if (res.statusCode >= 400 && !(req.url === "/404" && dest === "document" && res.statusCode === 404))
        missing.push([req.url, res.statusCode])
    })
  })
  return { url, manifest, workers, missing, server }
}

async function switchTo(ui: UI, id: string, instance: string, head: number) {
  await ui.click(scenarioButton(id))
  await ui.wait('location.search==="?scenario=' + id + '"')
  const item = await ready(ui, id, instance, head)
  await ui.soon(async () => {
    assert.equal(await read(ui, "[data-motive-chart] [data-heading] strong"), item.head.chartName)
  })
  if (id !== "incident") {
    await visual(ui, 320, 700, "dark")
    await visual(ui, 390, 844, "light")
    await ui.viewport(1440, 900, "light")
  }
  return item
}

async function forkBirth(ui: UI) {
  const before = await evidence(ui)
  await ui.evaluate(get(".mw-diary") + ".focus()")
  await ui.key("Home")
  await position(ui, 1, 6, true)
  await ui.click(".mw-fork-here")
  await ui.wait("!!" + get(".mw-fork"))
  await ui.soon(async () => {
    const initial = await ui.evaluate(proof + ".branch()")
    assert.equal(initial.baseSeq, 1)
    assert.deepEqual(initial.activeStates, ["", "Unassigned"])
  })
  await choose(ui, ".mw-fork", "Assign")
  await ui.click('.mw-fork input[name="assignee"]')
  await ui.send("Input.insertText", { text: "Alternate owner" })
  await ui.frames()
  await ui.click(".mw-fork button[type=submit]")
  await ui.wait(get(".mw-fork .mw-bar") + '.textContent.includes("Branch step #2")')
  await ui.soon(async () => {
    assert.deepEqual((await ui.evaluate(proof + ".branch()")).activeStates, active("Triage"))
    assert.deepEqual(await evidence(ui), before)
  })
  await ui.click('.mw-fork [aria-label="Close fork"]')
  await ui.evaluate(get(".mw-diary") + ".focus()")
  await ui.key("End")
  await position(ui, 6, 6, false)
}

async function scenarios(ui: UI, chrome: Chrome, sent: Evidence) {
  await ui.click('.mw-fork [aria-label="Close fork"]')
  const desk = await switchTo(ui, "desk", "desk-17-v1", 4)
  assert.deepEqual(desk.snapshot.configuration, [
    "",
    "Reviewing",
    "Reviewing.Legal",
    "Reviewing.Legal.Approved",
    "Reviewing.Editorial",
    "Reviewing.Editorial.Waiting",
  ])
  assert.equal(desk.steps[1]!.event._tag, "Legal/Approve")
  await chrome.navigate()
  assert.deepEqual(await ready(ui, "desk", "desk-17-v1", 4), desk)
  // #3 has only Suspended active. Resuming a fork from a lossy JSON
  // reconstruction would forget Legal's approval and fail this comparison.
  await ui.click('.mw-row[data-seq="3"]')
  await position(ui, 3, 4, true)
  await ui.click(".mw-fork-here")
  await ui.wait("!!" + get(".mw-fork"))
  await choose(ui, ".mw-fork", "Resume")
  await ui.click(".mw-fork button[type=submit]")
  await ui.wait(get(".mw-fork .mw-bar") + '.textContent.includes("Branch step #4")')
  await ui.soon(async () => {
    const branch = await ui.evaluate(proof + ".branch()")
    assert.deepEqual(branch.activeStates, desk.snapshot.configuration)
    assert.deepEqual(await evidence(ui), desk)
  })
  await ui.click('.mw-fork [aria-label="Close fork"]')
  await ui.evaluate(get(".mw-diary") + ".focus()")
  await ui.key("End")
  const published = await liveSend(ui, "Editorial/Approve", {}, 4)
  assert.deepEqual(published.snapshot.configuration, ["", "Published"])

  const ticket = await switchTo(ui, "ticket", "ticket-42-v1", 4)
  assert.equal(ticket.snapshot.states.at(-1)!.assignee, "Sam Rivera")
  const paused = await liveSend(ui, "Pause", { reason: "Pending review" }, 4)
  assert.deepEqual(paused.snapshot.configuration, ["", "Paused"])
  await ui.click(".site-instance-action")
  const reset = await ready(ui, "ticket", "ticket-42-v2", 4)
  assert.deepEqual(reset.snapshot.states, ticket.snapshot.states)
  await chrome.navigate()
  assert.deepEqual(await ready(ui, "ticket", "ticket-42-v2", 4), reset)
  const draft = await switchTo(ui, "send", "draft-18-v1", 5)
  assert.deepEqual(draft.snapshot.states.at(-1), {
    _tag: "Submitting",
    attempt: 2,
    key: "draft-A",
    text: "Ship the revised brief.",
  })
  await chrome.navigate()
  assert.deepEqual(await ready(ui, "send", "draft-18-v1", 5), draft)
  const confirmed = await liveSend(ui, "Confirm", { key: "draft-A" }, 5)
  assert.deepEqual(confirmed.snapshot.configuration, ["", "Acknowledged"])
  await ui.evaluate("history.back()")
  assert.deepEqual(await ready(ui, "ticket", "ticket-42-v2", 4), reset)
  const incident = await switchTo(ui, "incident", "incident-42-v1", 6)
  assert.deepEqual(incident, sent)
  return {
    desk: published.snapshot.configuration,
    ticket: reset.head.instanceId,
    send: confirmed.snapshot.configuration,
    incident: incident.head.seq,
  }
}

function contrastRatio([r, g, b, a, r2, g2, b2, a2]: number[] | Uint8ClampedArray) {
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
function measure(ratio: typeof contrastRatio, selector: string) {
  // BrowserRouter adds an off-screen status announcer as a sibling of the
  // app. It is clipped to a zero-area rect and has no painted background.
  const root = document.querySelector(selector ?? "[data-motive-site]")!
  const visible = (selector: string) =>
    [...root.querySelectorAll(selector)].filter((node) =>
      node.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    )
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!
  function paint(color: string, alpha = 1) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    ctx.restore()
  }
  const pixel = () => ctx.getImageData(0, 0, 1, 1).data
  const rects = visible("svg[data-motive-diagram] rect, .pg-topology rect")
  const parts = visible(".iso :is(path, ellipse, circle)") as SVGGeometryElement[]
  function contrast(node: Element, foreground = getComputedStyle(node).color) {
    const fills = []
    for (let el: Element | null = node; el; el = el.parentElement)
      fills.push(getComputedStyle(el).backgroundColor)
    if (node instanceof HTMLElement && node.dataset.sourceKey) {
      const row = node.closest("code")!.querySelector('[data-line="' + node.dataset.sourceLine + '"]')!
      fills.splice(1, 0, getComputedStyle(row).backgroundColor)
      fills.unshift(getComputedStyle(node, "::before").backgroundColor)
    }
    ctx.clearRect(0, 0, 1, 1)
    fills.reverse().forEach((color) => paint(color))
    if (node instanceof SVGTextElement) {
      // Resolve the actual backing shape under the center of this glyph run,
      // including labeled transitions painted over their enclosing state.
      const box = node.getBoundingClientRect()
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2
      for (const rect of rects) {
        if (!(node.compareDocumentPosition(rect) & Node.DOCUMENT_POSITION_PRECEDING)) continue
        const r = rect.getBoundingClientRect(),
          style = getComputedStyle(rect),
          fill = style.fill
        if (fill !== "none" && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
          paint(fill, Number(style.fillOpacity) * Number(style.opacity))
      }
      // A number can straddle the edge of the tape or slide past it. Its center can
      // miss the paper, but the nested SVG clips every visible glyph to this rect.
      const tape = node.closest<SVGSVGElement>("svg[data-tape]")
      if (tape) {
        const paper = tape.querySelector<SVGRectElement>(":scope > rect")!
        const bed = paper.getBBox()
        const view = tape.viewBox.baseVal
        if (
          getComputedStyle(tape).overflow !== "hidden" ||
          !(["x", "y", "width", "height"] as const).every((key) => bed[key] === view[key])
        )
          throw new Error("The paper must cover the tape viewport")
        const style = getComputedStyle(paper)
        if (style.fill !== "none" && paper.checkVisibility({ visibilityProperty: true }))
          paint(style.fill, Number(style.fillOpacity) * Number(style.opacity))
      }
      // Lettering cut into a drawing lies on whichever part was painted under it last.
      for (const part of node.closest(".iso") ? parts : []) {
        if (!(node.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_PRECEDING)) continue
        const { fill, opacity } = getComputedStyle(part)
        if (fill === "none" || fill.startsWith("url(")) continue
        const at = new DOMPoint(x, y).matrixTransform(part.getScreenCTM()!.inverse())
        if (part.isPointInFill(at)) paint(fill, Number(opacity))
      }
      foreground = getComputedStyle(node).fill
    }
    const bg = pixel()
    paint(foreground)
    if (bg[3] !== 255) throw new Error("Missing background for " + node.outerHTML.slice(0, 325))
    return ratio([...bg, ...pixel()])
  }
  // Monaco uses a virtual list, hidden textareas and synthetic controls.
  // Exclude its implementation details from the page's target-size audit.
  const pageElement = (node: Element) => !node.closest(".monaco-editor")
  // In forced colors the system supplies GrayText for disabled lifecycle commands
  // and the Error lab's inactive controls. Keep measuring their borders and targets.
  // The completion and Error probes check the system color directly.
  const forced = matchMedia("(forced-colors: active)").matches
  const texts = visible("*")
    .filter(pageElement)
    .filter((el) => !forced || !el.closest(".cl-lab button:disabled"))
    .filter((el) => !(forced && el.matches(".je button:disabled")))
    .filter(
      (el) =>
        !el.matches("style,script,option,.ms-source-rows :is(.ms-source,.ms-brush-token)") &&
        ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) ||
          el.matches("input,select,textarea")),
    )
  const controls = visible(
    "button,a[href],input,textarea,select,summary,[role=option],[role=slider],[role=separator],[role=row][data-seq]",
  ).filter(pageElement)
  const targets = controls.map((node) => node.getBoundingClientRect())
  const ratios = texts.map((el) =>
    el.matches("[data-pg-search]")
      ? contrast(el, getComputedStyle(el, "::placeholder").color)
      : contrast(el),
  )
  // Include icon-only controls and the native thumb accent in addition
  // to text, the Workbench track and the deployment selection markers.
  const controlRatios = controls.map((node) => {
    const style = getComputedStyle(node)
    if (
      node.matches(
        ":is(.ap-lab,.st-lab,.ao-lab,.cf-lab,.th-lab) button:enabled,.nt-lab :is(button,input),.cl-lab button,.je button[data-command],.je input",
      )
    )
      return contrast(node.parentElement!, style.borderTopColor)
    const icon = node.querySelector("svg[stroke=currentColor]")
    if (icon?.checkVisibility()) return contrast(icon, getComputedStyle(icon).stroke)
    return contrast(
      node,
      node.matches("input[type=range],input[type=checkbox]") && style.accentColor !== "auto"
        ? style.accentColor
        : style.color,
    )
  })
  const track = root.querySelector(".mw-track")
  const tab = root.querySelector(':is(.ms-iae-tabs,.ms-tabs) [aria-selected="true"]')
  const bar = root.querySelector(".ms-iae [data-highlight],.ms-host .ms-passage[data-lit]")
  const bad = (el: Element) => [
    el.localName,
    el instanceof SVGElement ? el.className.baseVal : el.className,
    el.textContent.slice(0, 35),
  ]
  const ink = track && getComputedStyle(track)
  return {
    width: innerWidth,
    height: innerHeight,
    polarity: getComputedStyle(document.documentElement).colorScheme,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    spinners: document
      .getAnimations()
      .filter(
        (a) =>
          a.playState === "running" &&
          a.effect?.getTiming().iterations === Infinity &&
          !(a.effect instanceof KeyframeEffect && a.effect.target?.closest(".monaco-editor")),
      ).length,
    minTarget: [Math.min(...targets.map((r) => r.width)), Math.min(...targets.map((r) => r.height))],
    textContrast: Math.min(...ratios),
    textCount: texts.length,
    controlCount: controls.length,
    controlContrast: Math.min(...controlRatios),
    faintControls: controls.filter((_, i) => controlRatios[i]! < 3).map(bad),
    planContrast:
      tab && bar
        ? Math.min(
            contrast(tab, getComputedStyle(tab).borderBottomColor),
            contrast(bar, getComputedStyle(bar).borderLeftColor),
          )
        : null,
    trackContrast: track
      ? Math.min(
          ...["--mw-accent", "--mw-stroke"].map((token) => contrast(track, ink!.getPropertyValue(token))),
        )
      : null,
    small: controls.filter((_, i) => targets[i]!.width < 24 || targets[i]!.height < 24).map(bad),
    clipped: visible(
      ".mw-trigger,.mw-outcome,.mw-seq,.ms-iae .ms-code-line,.ms-iae-tabs button,.ms-iae-badge,.ms-iae-fixed,.ms-iae-ledger dd,.ms-tabs button,.ms-host pre,.ms-outcomes dd,.ms-types-verdict,.ms-boundary-ledger code,.ms-engine-list code,.ms-metric-value,.ms-install > :first-child,.ms-doc-actions a,.ms-lesson-tabs button,.ms-lesson-playground,.ms-sidebar-link,.pg-tools button",
    )
      .filter((node) => {
        // display: contents removes the action wrapper's box on small screens.
        let parent = node.parentElement!
        while (getComputedStyle(parent).display === "contents") parent = parent.parentElement!
        return node.scrollWidth > node.clientWidth || node.clientHeight > parent.clientHeight
      })
      .map(bad),
    faint: texts.filter((_, i) => ratios[i]! < 4.5).map(bad),
  }
}
const viewports = [
  [1440, 900],
  [1280, 800],
  [390, 844],
  [320, 700],
] as const
const themes = ["light", "dark"]

// CI divides the long home and machine proofs by viewport. A local run still visits them all.
function viewportSlice<const T>(sizes: readonly T[]) {
  const shard = process.env.MOTIVE_VIEWPORT_SHARD
  if (!shard) return sizes
  assert(shard === "1" || shard === "2", "Expected viewport shard 1 or 2")
  return sizes.filter((_, i) => i % 2 === Number(shard) - 1)
}

async function checkFlightRecorder(ui: UI) {
  await ui.wait(get('[data-explorable="flight"] [data-command="submit"]:enabled') + " !== null")
  assert.equal(await ui.evaluate(all("[data-explorable]") + ".length"), 3)
  assert.equal(await ui.evaluate(all(".ms-lesson-panel, .ms-exercises") + ".length"), 0)
  assert.equal(await ui.evaluate(get('[data-explorable="flight"] a') + ".search"), "?example=review-01")
}

async function checkGuardLabs(ui: UI) {
  await ui.rect("[data-explorable=guard-fallback]")
  await ui.rect("[data-explorable=guard-proof]")
  await ui.soon(async () => {
    assert.equal(await read(ui, ".gd-path"), "DoorAccess → Operational → Locked")
    assert.equal(await ui.evaluate(all(".gd-cascade .gd-rule") + ".length"), 4)
    assert.equal(await read(ui, ".gd-code strong"), "yield* Unlocked")
  })
}

async function checkAtomicLabs(ui: UI) {
  await ui.soon(async () => {
    assert.equal(await read(ui, '[data-explorable="signal"] .as-path strong'), '["", "Stop"]')
    assert.equal(
      await read(ui, '[data-explorable="interlocking"] .as-path strong'),
      '["", "Northbound", "Northbound.Waiting", "Southbound", "Southbound.Waiting"]',
    )
  })
}

async function visual(
  ui: UI,
  width: number,
  height: number,
  polarity: string,
  capturePrefix: string | null = null,
) {
  await ui.viewport(width, height, polarity)
  await ui.wait(
    'document.documentElement.dataset.motiveTheme==="' +
      polarity +
      '" && document.documentElement.dataset.polarity==="' +
      polarity +
      '"',
  )
  const chart = await ui.evaluate("!!" + get(".site-workbench"))
  if (chart) {
    await ui.wait(
      get(".site-workbench") +
        '?.dataset.motiveTheme==="' +
        polarity +
        '" && getComputedStyle(' +
        get(".motive-wb") +
        ').colorScheme==="' +
        polarity +
        '"',
    )
    await ui.wait(get(svg) + '?.querySelectorAll("[data-state]").length>1')
    await ui.frames()
    await ui.rect(svg)
  } else {
    await ui.frames()
  }
  if (chart) await checkDiagramFit(ui, ".site-workbench")
  if (capturePrefix === "docs-activities") await checkFlightRecorder(ui)
  else if (capturePrefix === "docs-atomic-states") await checkAtomicLabs(ui)
  else if (capturePrefix === "docs-deployment") await ui.rect(".ms-iae")
  else if (capturePrefix === "docs-guards") await checkGuardLabs(ui)
  else if (capturePrefix === "docs-resources") await ui.rect('[data-explorable="DraftGrants"]')
  else if (capturePrefix === "docs-persistence") await ui.rect("[data-explorable=crash-boundary]")
  else if (capturePrefix === "docs-queries") await ui.rect('[data-explorable="absence-lab"]')
  else if (capturePrefix?.startsWith("docs-")) await checkDiagramFit(ui, ".ms-lesson-drawing")
  if (capturePrefix === "playground" && width >= 1280) await checkDiagramFit(ui, ".pg-topology")
  if (width >= 1280 && capturePrefix === "docs-crash-course") {
    await ui.soon(async () => {
      const zoom = await ui.evaluate(get(".ms-lesson-drawing [data-camera]") + ".getScreenCTM().a")
      assert(zoom >= 0.45, capturePrefix + " zoom " + zoom)
    })
  }
  if (width === 390 && capturePrefix === "docs-getting-started") {
    await ui.soon(async () => {
      const leaf = await ui.evaluate(
        all('.ms-lesson-drawing svg [data-state][data-active="true"]') +
          ".at(-1).getBoundingClientRect().toJSON()",
      )
      assert(leaf.top >= 0 && leaf.bottom <= height, capturePrefix + " initial state below fold")
    })
  }
  if (capturePrefix === "home") {
    await ui.soon(async () => {
      const header = await ui.rect(".ms-header")
      assert(header.height >= 48 && header.height <= 52)
      assert.deepEqual(await ui.evaluate(all(".ms-nav a") + ".map(a=>a.textContent)"), [
        "Docs",
        "Playground",
        "Workbench",
      ])
    })
    const repository = '.ms-footer a[href="https://github.com/Radiant-Apps/motive"]'
    await ui.evaluate(get(repository) + '.scrollIntoView({block:"center",behavior:"instant"})')
    await ui.frames()
    await ui.soon(async () => {
      assert.equal(await read(ui, repository), "GitHub")
      const box = await ui.rect(repository)
      assert(box.left >= 0 && box.right <= width && box.bottom < height)
      assert(await ui.evaluate(get(repository) + ".scrollWidth <= " + get(repository) + ".clientWidth"))
    })
    await ui.evaluate("window.scrollTo(0,0)")
    await ui.frames()
  }
  if (await ui.evaluate("!!" + get(".ms-header .ms-github"))) await checkHeaderRow(ui, width)
  if (capturePrefix)
    await ui.capture(capturePrefix + "-" + width + "x" + height + "-" + polarity, width, height)
  if (
    ((capturePrefix === "home" || capturePrefix === "docs-deployment") && width === 1440) ||
    (capturePrefix === "home" && polarity === "light" && (width === 1280 || width === 390)) ||
    (capturePrefix === "docs-deployment" && polarity === "light" && width === 390)
  ) {
    const [plan, name] = capturePrefix === "home" ? [".ms-host h2", "-host-"] : [".ms-iae", "-iae-"]
    await ui.evaluate(get(plan) + '.scrollIntoView({block:"start",behavior:"instant"})')
    await ui.frames()
    await ui.soon(async () => {
      assert((await ui.rect(plan)).top >= (await ui.rect(".ms-header")).bottom)
    })
    await ui.capture(capturePrefix + name + width + "x" + height + "-" + polarity, width, height)
    await ui.evaluate("window.scrollTo(0,0)")
    await ui.frames()
  }
  const stats: { mobileDiagram?: ReturnType<typeof readDiagram>; codeFrames?: number } = {}
  if (width === 390 && capturePrefix === "workbench") {
    stats.mobileDiagram = await ui.evaluate("(" + readDiagram.toString() + ")()")
    checkMobileLabels(stats.mobileDiagram!)
  }
  if (capturePrefix === "docs-deployment") {
    await ui.evaluate(all(".ms-source-fold") + ".forEach(fold => { fold.open = true })")
    await ui.frames()
    stats.codeFrames = await checkCodeWidth(ui, ".ms-prose .ms-code-scroll")
    assert(stats.codeFrames >= 18, "Visible deployment code frames " + stats.codeFrames)
    if (width === 1440 || width === 320) {
      for (const section of ["task-role-binding", "worker-caller", "browser-sessions", "sandbox-vault"]) {
        const heading = "#" + section + (section === "sandbox-vault" ? " h2" : "")
        const offset = (await ui.rect(heading)).top - (await ui.rect(".ms-header")).bottom - 22
        await ui.evaluate("window.scrollBy({top:" + offset + ",behavior:'instant'})")
        await ui.frames()
        await ui.soon(async () => {
          assert((await ui.rect(heading)).top >= (await ui.rect(".ms-header")).bottom)
        })
        await ui.capture("guide-" + section + "-" + width + "x" + height + "-" + polarity, width, height)
      }
      await ui.evaluate("window.scrollTo(0,0)")
      await ui.frames()
    }
  }
  if (width >= 1280) stats.codeFrames = await checkCodeWidth(ui)
  return {
    ...(await ui.soon(async () => {
      const stats: ReturnType<typeof measure> = await ui.evaluate(
        "(" + measure.toString() + ")(" + contrastRatio.toString() + ")",
      )
      const detail = (await ui.evaluate("location.pathname")) + " " + JSON.stringify(stats)
      assert.deepEqual([stats.width, stats.height, stats.polarity], [width, height, polarity], detail)
      assert.equal(stats.overflow, 0, detail)
      assert.equal(stats.spinners, 0, detail)
      assert.deepEqual(stats.clipped, [], detail)
      assert(
        stats.minTarget.every((n) => n >= 24),
        detail,
      )
      assert(stats.textCount > 0 && stats.textContrast >= 4.5, detail)
      assert(stats.controlCount > 0 && stats.controlContrast >= 3, detail)
      if (chart) assert(stats.trackContrast! >= 3, detail)
      if (capturePrefix === "home" || capturePrefix === "docs-deployment")
        assert(stats.planContrast! >= 3, detail)
      return stats
    })),
    ...stats,
  }
}

async function captures(ui: UI, prefix = "workbench") {
  const layouts = []
  for (const [w, h] of viewports)
    for (const polarity of themes) layouts.push(await visual(ui, w, h, polarity, prefix))
  await ui.viewport(1440, 900, "light")
  return layouts
}

// Observe actual requests and successful graph replies. Constructing the
// worker or registering the layered algorithm alone cannot satisfy this.
function recordLayouts() {
  const commands: LayoutCommand[] = []
  const generations: number[] = []
  window.__layoutProof = { commands, generations }
  window.Worker = class extends Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options)
      if (!new URL(url, location.href).pathname.startsWith("/assets/elk-worker-")) return
      const pending = new Map<number, LayoutCommand>()
      const post = this.postMessage.bind(this)
      this.postMessage = (message: { cmd: string; id: number; graph: { id: string } }, ...args) => {
        if (message.cmd === "layout") {
          const entry = { id: message.id, graph: message.graph.id, complete: false }
          pending.set(message.id, entry)
          commands.push(entry)
        }
        return Array.isArray(args[0]) ? post(message, args[0]) : post(message, args[0])
      }
      this.addEventListener("message", ({ data }) => {
        const request = pending.get(data.id)
        if (request && data.data?.children?.length && !data.error) {
          request.complete = true
          pending.delete(data.id)
        }
      })
    }
  }
  document.addEventListener("motive-layout-quiescent", (event) => {
    const { detail } = event as CustomEvent<{ generation: { value: number } }>
    generations.push(detail.generation.value)
  })
}

function readDiagram() {
  const svg = document.querySelector("svg[data-motive-diagram]")!
  const labels = (selector: string) =>
    [...svg.querySelectorAll(selector)].map((node) => {
      const text = node.querySelector(":scope > text")
      const rect = text?.getBoundingClientRect()
      const visible = text && rect && rect.width > 0 && rect.height > 0 && text.checkVisibility()
      return { name: visible ? text.textContent : "", height: rect?.height ?? 0 }
    })
  const states = labels("[data-state]")
  const transitions = labels("[data-edge-label]")
  const edges = svg.querySelectorAll("[data-route]:not([data-routing=initial])").length
  const zoom = svg.querySelector<SVGGraphicsElement>("[data-camera]")!.getScreenCTM()!.a
  return { states, transitions, edges, zoom }
}

function checkMobileLabels(diagram: ReturnType<typeof readDiagram>) {
  const { states, transitions, edges } = diagram
  assert(states.length > 0 && states.every((state) => state.name), JSON.stringify(diagram))
  assert.equal(transitions.length, edges)
  assert(transitions.length > 0 && transitions.every((t) => t.name), JSON.stringify(diagram))
  for (const name of ["Unassigned", "Triage", "Monitoring", "Paused", "SLA", "Cancelled"])
    assert(
      states.some((state) => state.name === name && state.height >= 9),
      JSON.stringify(states),
    )
  assert(
    transitions.every((label) => label.height >= 7),
    JSON.stringify(transitions),
  )
}

// The mark, the links and the controls share one row at every width.
async function checkHeaderRow(ui: UI, width: number) {
  await ui.soon(async () => {
    const rows: [number, number, number][] = await ui.evaluate(
      all(".ms-header :is(a, button)") +
        ".filter(el=>el.checkVisibility()).map(el=>{const r=el.getBoundingClientRect();return [r.top+r.height/2,r.left,r.right]})",
    )
    const middle = rows[0]![0]
    const detail = JSON.stringify(rows)
    assert(
      rows.every(([y, left, right]) => Math.abs(y - middle) <= 3 && left >= 0 && right <= width),
      detail,
    )
    const across = rows.toSorted((a, b) => a[1] - b[1])
    assert(
      across.every(([, left], i) => i === 0 || left >= across[i - 1]![2] - 1),
      detail,
    )
    const link = await ui.evaluate(`(el=>[el.href,el.target,el.rel,el.ariaLabel])(${get(".ms-github")})`)
    assert.deepEqual(link, [
      "https://github.com/Radiant-Apps/motive",
      "_blank",
      "noopener noreferrer",
      "Motive on GitHub",
    ])
  })
}

function observeFirstPaint(source: string) {
  if (source === "saved") localStorage.setItem("motive-site:theme", "dark")
  else localStorage.removeItem("motive-site:theme")
  if (source === "blocked") {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage unavailable", "SecurityError")
      },
    })
  }
  window.__paints = []
  requestAnimationFrame(function sample() {
    const site = document.querySelector("[data-motive-site]")
    if (site) {
      const style = getComputedStyle(site)
      window.__paints.push([style.colorScheme, style.backgroundColor])
    }
    // The tiles turn for less than five seconds, so look at them here, before each frame.
    const node = document.querySelector(".ms-loader")
    const plate = node?.querySelector<HTMLElement>(".ms-loader-plate")
    const running = node?.getAnimations({ subtree: true }).map((a) => a.effect!.getComputedTiming()) ?? []
    if (!window.__loader && plate?.checkVisibility({ opacityProperty: true }) && running.length > 40) {
      const box = plate.getBoundingClientRect()
      window.__loader = {
        visible: true,
        text: plate.innerText.trim(),
        tiles: node!.querySelectorAll("[data-lives]").length,
        turning: running.length,
        ends: Math.max(...running.map((t) => Number(t.endTime))),
        inside: box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth,
        images: document.querySelectorAll(".ms-stage img").length,
      }
    }
    if (window.__paints.length < 300) requestAnimationFrame(sample)
  })
}

// Serve the exact built HTML in two writes. Keep the hydration payload
// withheld until Chromium has actually reported first contentful paint.
async function checkFirstPaint(ui: UI, server: Awaited<ReturnType<typeof startStaticServer>>) {
  const html = await (await fetch(server.url + "/")).text()
  const split = html.indexOf('<script type="application/json" id="state">')
  assert(split > html.indexOf('id="app"'))
  let release: (() => void) | undefined
  const finish = () => {
    assert(release)
    release()
    release = undefined
  }
  const stream = createServer((req, res) => {
    if (req.url !== "/") {
      server.server.emit("request", req, res)
      return
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
    res.write(html.slice(0, split))
    release = () => res.end(html.slice(split))
  })
  stream.listen(0, host)
  await once(stream, "listening")
  const addr = stream.address()
  assert(addr && typeof addr !== "string")
  const origin = "http://" + host + ":" + addr.port
  const paints = []
  let identifier
  try {
    for (const [source, system, expected] of [
      ["saved", "light", "dark"],
      ["system", "dark", "dark"],
      ["default", "light", "light"],
      ["blocked", "dark", "dark"],
    ] as const) {
      await ui.viewport(1280, 800, system)
      const probe = await ui.send("Page.addScriptToEvaluateOnNewDocument", {
        source: "(" + observeFirstPaint.toString() + ")(" + JSON.stringify(source) + ")",
      })
      identifier = probe.identifier
      release = undefined
      if (source === "saved") await ui.send("Page.navigate", { url: origin + "/" })
      else await ui.send("Page.reload", { ignoreCache: true })
      await ui.wait(
        'document.readyState === "loading" && window.__paints?.length >= 2 && performance.getEntriesByName("first-contentful-paint").length === 1',
      )
      const fcp = await ui.evaluate(`({
        time: performance.getEntriesByName("first-contentful-paint")[0].startTime,
        hydrated: document.documentElement.dataset.hydrated ?? null,
        server: document.querySelector("[data-motive-site]").dataset.polarity,
        frame: window.__paints[0],
        engines: document.querySelectorAll('.ms-engines[data-phase="Running"] svg .iso-process[data-lit="true"]').length,
        target: document.querySelector("[data-host-target]")?.dataset.hostTarget,
      })`)
      const loader = await ui.wait("window.__loader")
      const seen = JSON.stringify(loader)
      assert(loader.visible && loader.inside && loader.tiles > 40 && loader.turning > 40, seen)
      assert.equal(loader.text, "LOADING MACHINE")
      // Motion a visitor cannot pause has to stop by itself within five seconds.
      assert(loader.ends <= 5000, seen)
      assert.equal(loader.images, 0)
      assert.equal(fcp.hydrated, null)
      // Hold hydration back until the worker has delivered a complete deck.
      if (source === "saved") await ui.wait("window.__motiveMill?.cut?.index.length > 0")
      assert.equal(fcp.server, "light")
      assert(fcp.engines > 0)
      assert.equal(fcp.target, "local")
      assert.equal(fcp.frame[0], expected)
      await ui.send("Page.removeScriptToEvaluateOnNewDocument", { identifier })
      identifier = undefined
      finish()
      await ui.wait(
        'document.documentElement.dataset.hydrated === "true" && document.querySelector("[data-motive-site]")?.dataset.polarity === ' +
          JSON.stringify(expected),
      )
      await ui.frames()
      assert.equal(await ui.evaluate('"__motiveMill" in window'), false)
      const frames = await ui.evaluate("window.__paints")
      for (const frame of frames) assert.deepEqual(frame, fcp.frame)
      const luma = await ui.evaluate(`(() => {
        const ctx = document.createElement("canvas").getContext("2d")
        ctx.fillStyle = window.__paints[0][1]
        ctx.fillRect(0,0,1,1)
        return Array.from(ctx.getImageData(0,0,1,1).data)
      })()`)
      assert.equal(luma[3], 255)
      const rgb = luma.slice(0, 3)
      assert(expected === "dark" ? Math.max(...rgb) < 45 : Math.min(...rgb) > 220)
      paints.push({ source, ...fcp, frames: frames.length, backgroundRgba: luma })
    }
  } finally {
    release?.()
    if (identifier) await ui.send("Page.removeScriptToEvaluateOnNewDocument", { identifier })
    // The last page may still be fetching its press worker. Leave before its server goes away.
    await ui.send("Page.navigate", { url: "about:blank" })
    await stream[Symbol.asyncDispose]()
  }
  return paints
}

async function checkCodeWidth(ui: UI, selector = ".ms-code-scroll"): Promise<number> {
  const frames = await ui.evaluate(
    all(selector) +
      `.filter(el=>el.checkVisibility()).map(el=>({
      client: el.clientWidth, scroll: el.scrollWidth, overflow: getComputedStyle(el).overflowX,
      plan: !!el.closest(".ms-iae"),
      lines: el.closest('.ms-lesson-source, :is([data-lesson="deployment/overview"], [data-lesson="child-charts/ports"]) .ms-prose') ? [...el.querySelectorAll(".ms-code-line")].map(row=>row.clientHeight) : null,
      preview: !!el.closest(".ms-lesson-preview"),
      lesson: el.closest("[data-lesson]")?.dataset.lesson,
      window: el.hasAttribute("data-long-preview") ? {
        height: el.clientHeight, total: el.scrollHeight,
        visible: [...el.querySelectorAll(".ms-code-line")].filter(row =>
          row.offsetTop >= el.scrollTop && row.offsetTop + row.offsetHeight <= el.scrollTop + el.clientHeight
        ).map(row => row.hasAttribute("data-highlight"))
      } : null
    }))`,
  )
  for (const { client, scroll, overflow, lines, plan, preview, lesson, window } of frames) {
    assert(client > 0, JSON.stringify(frames))
    if (lines) {
      assert.match(overflow, /^(auto|scroll)$/)
      if (plan) assert(scroll <= client, JSON.stringify(frames))
      if (!plan || client > 460)
        assert.equal(new Set(lines).size, 1, "Lesson source must keep one row per line")
      if (preview) {
        if (window) {
          assert(!flagships.has("/docs/" + lesson), lesson)
          assert.equal(window.total, lines.length * lines[0], lesson)
          assert(window.total > window.height, lesson)
          assert.equal(window.height, 9 * lines[0], lesson)
          assert.equal(window.visible.length, 9, lesson)
          assert(window.visible.includes(true), lesson)
        } else assert(lines.length >= 6 && lines.length <= 9, lesson)
      }
    } else assert(scroll <= client, JSON.stringify(frames))
  }
  return frames.length
}

async function checkWorkbenchLink(ui: UI, path: string) {
  await ui.soon(async () => {
    const lesson = await ui.evaluate(get("[data-lesson]") + "?.dataset.lesson")
    const docs = new Map([
      ["data-and-queries/query-option", "ticket"],
      ["resource-boundaries/scoped-acquisition-and-release", "send"],
      ["run-and-observe/persistence-and-recovery", "send"],
      ["observability/explorer", "ticket"],
      ["deployment/overview", "desk"],
    ])
    if (lesson === "deployment/overview")
      assert.equal(
        await ui.evaluate(
          all('#rpc-transport-and-operations a[href="/workbench?scenario=desk"]') + ".length",
        ),
        1,
      )
    const expected = path === "/404" ? [""] : docs.has(lesson) ? [docs.get(lesson)] : []
    const links = await ui.evaluate(
      all('main a[href^="/workbench"]') +
        '.map(a => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-label")])',
    )
    assert.deepEqual(
      links,
      path === "/"
        ? [
            ["Try the Workbench →", "/workbench?scenario=ticket", null],
            ["Live WorkbenchInspect a running machine, step by step.→", "/workbench", null],
          ]
        : path === "/docs/observability/explorer"
          ? [
              ["Open Workbench →", "/workbench?scenario=ticket", "Open Ticket in Workbench"],
              ["Ticket Workbench", "/workbench?scenario=ticket", null],
            ]
          : lesson === "recipes/build-a-machine"
            ? [
                ["Workbench ↗", "/workbench?scenario=ticket", null],
                ["Incident", "/workbench?scenario=incident", null],
                ["Ticket", "/workbench?scenario=ticket", null],
                ["Desk", "/workbench?scenario=desk", null],
                ["Lost Reply", "/workbench?scenario=send", null],
                ["Workbench", "/workbench?scenario=ticket", null],
                ["Incident SLA", "/workbench?scenario=incident", null],
                ["Workbench", "/workbench?scenario=incident", null],
                ["Review Desk", "/workbench?scenario=desk", null],
                ["Workbench", "/workbench?scenario=desk", null],
                ["Lost Reply", "/workbench?scenario=send", null],
                ["Workbench", "/workbench?scenario=send", null],
              ]
            : lesson === "recipes/overview"
              ? [["Live Workbench", "/workbench?scenario=ticket", null]]
              : expected.map((id) => [
                  id === "desk" ? "Open Desk in Workbench →" : "Open Workbench →",
                  id ? "/workbench?scenario=" + id : "/workbench",
                  id ? "Open " + id.charAt(0).toUpperCase() + id.slice(1) + " in Workbench" : null,
                ]),
      path,
    )
  })
}

// Read the actual code tokens, not the numbered lines or the copy button.
function readPlan() {
  const root = document.querySelector(".ms-iae")!
  const text = (selector: string) => [...root.querySelectorAll(selector)].map((el) => el.textContent)
  const panel = root.querySelector('[role="tabpanel"]')!
  const tab = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!
  const strip = root.querySelector('[role="tablist"]')!.getBoundingClientRect()
  const tabs = [...root.querySelectorAll<HTMLElement>('[role="tab"]')]
  const box = tab.getBoundingClientRect()
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
  const rect = (selector: string) => root.querySelector(selector)!.getBoundingClientRect()
  const stack = rect("[data-iae-target]")
  const server = rect("[data-iae-invariant]")
  const ledger = rect(".ms-iae-ledger")
  const guarantees = root.querySelectorAll(".ms-iae-guarantees dl > div")
  return {
    target: root.querySelector<HTMLElement>("[data-iae-target]")!.dataset.iaeTarget,
    linked:
      panel.id === tab.getAttribute("aria-controls") && panel.getAttribute("aria-labelledby") === tab.id,
    selected: tab.dataset.iaeTab,
    focused: document.activeElement === tab,
    inView: box.left >= strip.left - 1 && box.right <= strip.right + 1 && tab.contains(hit),
    rows: new Set(tabs.map((button) => button.offsetTop)).size,
    codeInView:
      strip.bottom <= ledger.top &&
      rect(".ms-iae-head").top <= strip.bottom &&
      Math.abs(server.top - rect(".ms-iae-head").bottom) < 1 &&
      rect("[data-iae-target] [data-highlight]").bottom <= innerHeight,
    serverVisible: root.querySelector("[data-iae-invariant] .ms-code-scroll")!.checkVisibility(),
    serverFirst: Math.abs(server.bottom - stack.top) < 1 && stack.bottom <= ledger.top + 1,
    sideBySide: server.left < stack.left && server.top === stack.top,
    rowsAligned: [...root.querySelectorAll(".ms-iae-resources li")].every((row, index) => {
      const entry = guarantees[index]!.getBoundingClientRect()
      const resource = row.getBoundingClientRect()
      return Math.abs(resource.top - entry.top) < 1 && Math.abs(resource.bottom - entry.bottom) < 1
    }),
    stops: text('[role="tab"][tabindex="0"]'),
    files: [...panel.querySelectorAll(".ms-code-scroll")].map((el) => el.getAttribute("aria-label")),
    invariant: text("[data-iae-invariant] .ms-source").join("\n"),
    source: text("[data-iae-target] .ms-source").join("\n"),
    highlight: text("[data-iae-target] [data-highlight] .ms-source").join("\n"),
    resources: text(".ms-iae-resources li").join("\n"),
    guarantees: Object.fromEntries(
      [...panel.querySelectorAll("dt")].map((term) => [
        term.textContent,
        term.nextElementSibling!.textContent,
      ]),
    ),
  }
}

async function checkDeployInstrument(ui: UI, chrome: Chrome) {
  const plans = [
    ["local", "Local SQLite", "Database.sqlite(", "SQLite file", ".motive/desk.sqlite"],
    ["docker", "Docker · PG 18.4", "Docker.postgres(", "Docker.Network", "PG 18.4"],
    ["aws", "AWS ECS + RDS", "Aws.rds(", "AWS.ECS", "RDS"],
    ["fly", "Fly.io", "Fly.postgres(", "Fly.Postgres", "Fly Postgres"],
    ["neon", "Fly + Neon", "Neon.postgres(", "Neon.Project", "directConnectionString"],
    ["sandbox", "Sandbox (E2B)", "Sandbox.ephemeralSqlite()", "E2B.Sandbox", "Ephemeral SQLite"],
    ["cloudflare", "Cloudflare Gateway", "Edge.gateway(", "Cloudflare.Worker", "RDS"],
  ] as const
  const samples = []
  const readCurrent = (): Promise<ReturnType<typeof readPlan>> =>
    ui.evaluate("(" + readPlan.toString() + ")()")
  const path = "/docs/deployment/overview"
  await ui.viewport(1440, 900, "light")
  await chrome.navigate("/")
  await ui.click(".ms-host .ms-beat-foot a")
  await ui.wait(
    'location.pathname === "/docs/deployment/overview" && location.hash === "#infrastructure-as-effects" && !!document.querySelector(".ms-lesson-article .ms-iae")',
  )
  await ui.wait(`(() => {
    const top = document.querySelector("#infrastructure-as-effects").getBoundingClientRect().top
    return top >= document.querySelector(".ms-header").getBoundingClientRect().bottom && top < innerHeight
  })()`)
  await checkWorkbenchLink(ui, path)
  const invariant = await ui.soon(async () => {
    const { invariant } = await readCurrent()
    for (const symbol of ["make", "expose", "inspect"]) assert(invariant.includes("Motive." + symbol + "("))
    assert(invariant.includes("export const app = Motive.make("))
    assert.doesNotMatch(invariant, /@alchemy\.run|@radiantops\/motive-alchemy\/|from "alchemy"/)
    assert(invariant.split("\n").every((line) => line.length <= 54))
    assert.equal((await readCurrent()).target, "docker")
    assert.equal(await read(ui, ".ms-code-head .ms-iae-fixed"), "0 lines changed in server.ts")
    assert.equal(await ui.evaluate(all(".ms-iae .ms-copy") + ".length"), 2)
    assert.deepEqual(
      await ui.evaluate(all('.ms-iae [role="tablist"] [role="tab"]') + ".map(tab => tab.textContent)"),
      plans.map(([, label]) => label),
    )
    return invariant
  })
  for (const [width, height] of viewports) {
    for (const theme of themes) {
      await ui.viewport(width, height, theme)
      await chrome.navigate(path)
      await ui.wait('document.documentElement.dataset.motiveTheme === "' + theme + '"')
      await ui.soon(async () => {
        if (width >= 390) assert((await ui.rect("[data-iae-target] .ms-code-head")).bottom <= height)
      })
      await ui.evaluate(get(".ms-iae") + '.scrollIntoView({block:"start",behavior:"instant"})')
      await ui.frames()
      // Check before click() can scroll a hidden target into the viewport.
      const stacked = await ui.soon(async () => {
        const stacked = (await ui.rect(".ms-iae")).width <= 862
        const initial = await readCurrent()
        assert.equal(initial.selected, "docker")
        assert(initial.inView, `Hidden target on ${path} at ${width}px`)
        assert.equal(initial.rows, width < 640 ? 2 : 1)
        return stacked
      })
      for (const [id, label, option, resource, storage] of plans) {
        const detail = [path, width, theme, id].join(" ")
        await ui.click('[data-iae-tab="' + id + '"]')
        const edge = id === "cloudflare"
        const plan = await ui.soon(async () => {
          const plan = await readCurrent()
          assert.deepEqual(
            [plan.target, plan.selected, plan.stops, plan.linked],
            [id, id, [label], true],
            detail,
          )
          assert.deepEqual(plan.files, ["server.ts", "alchemy.run.ts"])
          assert(plan.inView && plan.codeInView, detail)
          assert.equal(plan.serverVisible, !stacked, detail)
          assert(stacked ? plan.serverFirst : plan.sideBySide && plan.rowsAligned, detail)
          assert.equal(plan.invariant, invariant, detail)
          assert.match(plan.source, /Alchemy\.Stack\("Desk",/)
          assert(plan.source.includes("DeskLive.pipe(Layer.provide(host))"), detail)
          assert(plan.source.includes("yield* Desk.resource"), detail)
          assert(
            plan.source.split("\n").every((line) => line.length <= 54),
            detail,
          )
          assert(plan.highlight.includes("@radiantops/motive-alchemy/" + id), detail)
          assert(plan.highlight.includes("providers: Motive.providers("), detail)
          assert(plan.highlight.includes("const host = ") && plan.highlight.includes(option), detail)
          assert.doesNotMatch(plan.highlight, /\bstate\b|DeskLive|Alchemy\.Stack|\/platform"/)
          assert(plan.resources.split("\n").length <= 6, detail)
          assert.deepEqual(Object.keys(plan.guarantees), [
            "SqlClient",
            "Storage",
            "Replicas",
            "Fencing",
            "Wake",
            "Transport & Auth",
            "Secrets",
          ])
          assert(plan.guarantees.Secrets, detail)
          assert.equal(
            await read(ui, ".ms-iae-head [data-proof]"),
            ["local", "docker"].includes(id) ? "Verified live" : "Preview",
          )
          assert(!(await read(ui, ".ms-iae")).includes("Stays in Your Infrastructure"))
          if (width === 1440) {
            const explorer = await ui.rect(".ms-iae")
            assert(
              explorer.top >= (await ui.rect(".ms-header")).bottom && explorer.bottom <= height,
              detail + " " + JSON.stringify(explorer),
            )
          }
          assert(plan.resources.includes(resource), detail)
          assert(plan.guarantees.Storage!.includes(storage), detail)
          const sqlite = id === "local" || id === "sandbox"
          assert.equal(
            plan.guarantees.SqlClient,
            edge
              ? "One pool per origin runner"
              : sqlite
                ? "Shared SQLite connection"
                : "One shared pool per runner",
          )
          assert.equal(
            plan.guarantees.Replicas,
            edge
              ? "2 origin tasks · stateless edge"
              : sqlite
                ? "1 (SQLite single-writer)"
                : id === "neon"
                  ? "1 Fly runner"
                  : "2 Node runners",
          )
          assert.equal(
            plan.guarantees.Wake,
            edge
              ? "Origin runners only"
              : id === "local"
                ? "While the dev process runs"
                : sqlite
                  ? "Restart Node after resume"
                  : "SQL deadlines while runners are up",
          )
          assert.match(plan.guarantees.Fencing!, edge ? /SQL checks at the origin/ : /ownership checks/)
          assert.match(
            plan.guarantees["Transport & Auth"]!,
            edge
              ? /Authenticated WS \/rpc proxy/
              : id === "sandbox"
                ? /Private WS \/rpc · Policy required/
                : /WebSocket \/rpc \(deny by default\)/,
          )
          return plan
        })
        if (id === "docker") {
          for (const fact of [
            "Docker.Volume",
            "desk-pg18",
            "Docker.Container",
            "desk-app",
            "postgres:18.4",
            "RemovalPolicy.protect()",
            "Redacted",
          ])
            assert(plan.resources.includes(fact), fact)
          assert.equal(plan.guarantees.Storage, "PG 18.4 · /var/lib/postgresql")
          assert(!plan.resources.includes("/var/lib/postgresql"))
        }
        if (id === "neon") {
          assert(plan.highlight.includes("Fly.service("))
          assert(plan.highlight.includes('branchName: "production"'))
          assert(plan.resources.includes("Fly.Service"))
        }
        if (id === "sandbox") {
          assert(plan.highlight.includes("Sandbox.e2b(") && plan.highlight.includes("vault"))
          assert(plan.resources.includes("Pauses after 30 min"))
          assert(plan.resources.includes("Retained on pause"))
        }
        if (edge) {
          assert(plan.highlight.includes("const origin = Aws.fargate("))
          assert(plan.highlight.includes("Aws.rds("))
          assert(plan.highlight.includes("MOTIVE_GATEWAY_SECRET"))
          assert(plan.resources.includes("SecretsStore.Secret"))
          assert.match(plan.resources, /No D1\/DO/)
        }
        if (width >= 1280) await ui.soon(async () => assert((await checkCodeWidth(ui)) >= 3))
        const stats = await ui.soon(async () => {
          assert.equal(await checkCodeWidth(ui, ".ms-iae .ms-code-scroll"), stacked ? 1 : 2)
          const stats = await ui.evaluate(
            "(" + measure.toString() + ")(" + contrastRatio.toString() + ', ".ms-iae")',
          )
          const report = detail + " " + JSON.stringify(stats)
          assert.equal(stats.polarity, theme, report)
          assert.deepEqual(
            [stats.overflow, stats.spinners, stats.clipped, stats.small],
            [0, 0, [], []],
            report,
          )
          assert(stats.textContrast >= 4.5 && stats.planContrast >= 3, report)
          return stats
        })
        const name = "plan-" + id + "-" + width + "x" + height + "-" + theme
        await ui.capture(name, width, height)
        await ui.evaluate(get(".ms-iae-guarantees") + '.scrollIntoView({block:"end",behavior:"instant"})')
        await ui.frames()
        await ui.soon(async () => {
          const first = await ui.rect(".ms-iae-resources strong")
          const last = await ui.rect(".ms-iae-guarantees dl > div:last-child")
          assert(first.top >= (await ui.rect(".ms-iae-tabs")).bottom - 1, detail)
          assert(last.bottom <= height + 1, detail)
        })
        await ui.capture(name + "-ledger", width, height)
        await ui.evaluate(get(".ms-iae") + '.scrollIntoView({block:"start",behavior:"instant"})')
        await ui.frames()
        samples.push(stats)
      }
      for (const [key, id] of [
        ["ArrowRight", "local"],
        ["ArrowLeft", "cloudflare"],
        ["Home", "local"],
        ["ArrowRight", "docker"],
        ["End", "cloudflare"],
      ] as const) {
        await ui.key(key)
        await ui.soon(async () => {
          const plan = await readCurrent()
          assert.deepEqual(
            [plan.target, plan.selected, plan.focused, plan.inView],
            [id, id, true, true],
            path + " " + key,
          )
        })
      }
      await ui.key("Tab")
      const firstControl = stacked ? "[data-iae-invariant] > summary" : "[data-iae-invariant] .ms-copy"
      await ui.soon(async () => {
        assert(
          await ui.evaluate(`document.activeElement.matches("${firstControl}")`),
          "Tab leaves target strip",
        )
      })
      if (stacked) {
        const summary = "[data-iae-invariant] > summary"
        await ui.key("Enter")
        await ui.soon(async () => {
          assert((await readCurrent()).serverVisible)
          assert.equal(await checkCodeWidth(ui, ".ms-iae .ms-code-scroll"), 2)
        })
        await ui.key("Tab")
        await ui.soon(async () => {
          assert(await ui.evaluate('document.activeElement.matches("[data-iae-invariant] .ms-copy")'))
        })
        await ui.click(summary)
        await ui.soon(async () => {
          assert(!(await readCurrent()).serverVisible)
        })
      }
      if (width === 390 || width === 1440) {
        const trace = '[data-explorable="gateway-boundary"]'
        assert.equal(await ui.evaluate(all(trace + " button") + ".length"), 5)
        assert.doesNotMatch(await read(ui, ".ms-lesson-prose"), /Offline simulation|Local loopback/)
        await ui.click(trace + ' [data-scenario="oversized"]')
        await ui.wait(get(trace + ' [data-hop="2"][data-stop]') + " !== null")
        assert.equal(await read(ui, trace + ' [data-hop="1"] code'), "Browser.connect")
        assert.equal(
          await read(ui, trace + ' [data-hop="1"] > div:first-of-type'),
          "5 MiB RPC send on open socket",
        )
        assert.equal(await ui.evaluate(all(trace + ' [data-reached="false"]') + ".length"), 3)
        const badges = all(".ms-source-fold summary .ms-file-type")
        const visible = badges + '.every(el => el.textContent === "TS" && el.checkVisibility())'
        assert.equal(
          await ui.evaluate(badges + ".length"),
          await ui.evaluate(all(".ms-source-fold") + ".length"),
        )
        assert(await ui.evaluate(visible))
        await ui.evaluate(all(".ms-source-fold") + ".forEach(fold => { fold.open = true })")
        await ui.frames()
        assert(await ui.evaluate(visible))
        assert.equal(
          await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
          0,
        )
        assert.equal(await checkCodeWidth(ui, ".ms-prose .ms-code-scroll"), stacked ? 20 : 21)
        const tokens = await ui.evaluate(
          all(".ms-inline-code, .ms-cli-flag") +
            `.filter(el => ["--fail", "MOTIVE_DOCKER_SECRET_ROOT", "shardingConfig.shardLockExpiration"].includes(el.textContent))
            .filter(el => el.getClientRects().length === 1 && getComputedStyle(el).overflowWrap === "break-word")
            .map(el => el.textContent)`,
        )
        assert.deepEqual(tokens, [
          "shardingConfig.shardLockExpiration",
          "MOTIVE_DOCKER_SECRET_ROOT",
          "--fail",
        ])
        if (width === 390) {
          const overflowing = await ui.evaluate(
            all(".ms-prose figure .ms-code-scroll") +
              `.filter(el => el.scrollWidth > el.clientWidth)
                .map(el => getComputedStyle(el.querySelector("pre"), "::after").content)`,
          )
          assert(overflowing.length > 0)
          assert(overflowing.every((content: string) => content !== "none"))
          const scroller =
            all(".ms-prose figure .ms-code-scroll") + ".find(el => el.scrollWidth > el.clientWidth)"
          await ui.evaluate(`{ const el = ${scroller}; el.scrollLeft = el.scrollWidth }`)
          await ui.soon(async () => {
            const fades = await ui.evaluate(
              `["::before", "::after"].map(side => getComputedStyle(${scroller}.querySelector("pre"), side).content !== "none")`,
            )
            assert.deepEqual(fades, [true, false])
          })
        }
      }
    }
  }
  return {
    selections: samples.length,
    textContrast: Math.min(...samples.map((sample) => sample.textContrast)),
    uiContrast: Math.min(...samples.map((sample) => sample.planContrast)),
    minTarget: Math.min(...samples.flatMap((sample) => sample.minTarget)),
    overflow: Math.max(...samples.map((sample) => sample.overflow)),
    clipped: Math.max(...samples.map((sample) => sample.clipped.length)),
    spinners: Math.max(...samples.map((sample) => sample.spinners)),
  }
}

// The homepage press owns a lock and a worker. Neither may outlive the page or the machine.
async function checkPressLeaves(ui: UI, chrome: Chrome) {
  // A slow machine can take many seconds to load the page and ask. Letting go is quick.
  const press = (held: boolean) =>
    ui.wait(
      'navigator.locks.query().then(({held})=>held.some(l=>l.name==="motive-site:press-2")===' + held + ")",
    )
  await ui.viewport(1440, 900, "light")
  await chrome.navigate("/")
  await press(true)
  // Put the page away for the Back button, then bring it back.
  const turn = (type: string) =>
    ui.evaluate(`dispatchEvent(new PageTransitionEvent(${JSON.stringify(type)},{persisted:true}))`)
  await turn("pagehide")
  await press(false)
  // Interrupt the next bake between passes. Even a queued pass must leave the old canvas alone.
  await ui.evaluate(`new Promise(resolve => {
    const stage = document.querySelector(".ms-stage")
    const observer = new MutationObserver(() => {
      const canvas = stage.querySelector("canvas")
      if (!canvas) return
      observer.disconnect()
      const gl = canvas.getContext("webgl2")
      dispatchEvent(new PageTransitionEvent("pagehide", {persisted:true}))
      window.__oldDraws = 0
      for (const key of ["drawArrays", "drawElements"]) {
        const draw = gl[key].bind(gl)
        gl[key] = (...args) => { window.__oldDraws++; draw(...args) }
      }
      resolve()
    })
    observer.observe(stage, {childList:true})
    dispatchEvent(new PageTransitionEvent("pageshow", {persisted:true}))
  })`)
  assert.equal(await ui.evaluate(all(".ms-stage canvas") + ".length"), 0)
  await turn("pageshow")
  await press(true)
  await ui.wait(get("motive-machine") + "?.dataset.renderer !== undefined")
  assert.equal(await ui.evaluate(get("motive-machine") + ".dataset.renderer"), "webgl")
  assert.equal(await ui.evaluate(all(".ms-stage canvas") + ".length"), 1)
  assert.equal(await ui.evaluate("window.__oldDraws"), 0)
  // A stalled lock must never keep the first deck behind the loader.
  await ui.evaluate(`(() => {
    const machine = ${get("motive-machine")}
    const request = navigator.locks.request.bind(navigator.locks)
    navigator.locks.request = (...args) => new Promise(resolve => {
      window.__rendererAtPressRequest = machine.dataset.renderer
      window.__releasePress = () => {
        navigator.locks.request = request
        resolve(request(...args))
      }
    })
    machine.remove()
    document.querySelector("main").prepend(machine)
  })()`)
  await ui.wait(
    `${get("motive-machine")}.dataset.renderer === "webgl" && typeof window.__releasePress === "function"`,
    30_000,
  )
  await ui.soon(async () => {
    assert(await ui.evaluate(`${get("motive-machine")}.machine.stage().frames() > 0`))
  })
  await ui.wait(get(".ms-loader") + "?.checkVisibility() === false")
  await ui.wait(`getComputedStyle(${get(".ms-stage canvas")}).opacity === "1"`)
  assert.equal(await ui.evaluate("window.__rendererAtPressRequest"), "webgl")
  await ui.evaluate("window.__releasePress()")
  await ui.wait(`${get("motive-machine")}.machine.press?.status() === "running"`)
  // Take the machine off the page while its lock is still pending.
  await ui.evaluate(`(() => {
    const machine = ${get("motive-machine")}
    const request = navigator.locks.request.bind(navigator.locks)
    navigator.locks.request = (...args) => new Promise((resolve) => {
      setTimeout(() => machine.remove())
      setTimeout(() => {
        window.__asked = true
        resolve(request(...args))
      }, 300)
    })
    machine.remove()
    document.querySelector("main").prepend(machine)
  })()`)
  await ui.wait("window.__asked")
  await delay(500)
  await press(false)
  // Leave at awkward moments. The browser ends an open request just after its page has gone.
  for (const ms of [0, 15, 40, 80, 150, 400]) {
    await chrome.navigate("/")
    await delay(ms)
    await chrome.navigate("/docs")
    await press(false)
  }
}

/** Read one floor in the page: its instructions, whatever they touch, and where its parts are. */
function readMachine(
  points: Record<string, Parameters<NonNullable<ReturnType<MachineHandle["stage"]>>["project"]>>,
) {
  const host = document.querySelector<HTMLElement & { machine: MachineHandle }>("motive-machine")!
  const { controller, plant, stage } = host.machine
  const box = (node: Element) => node.getBoundingClientRect()
  const floor = Number(host.querySelector<HTMLElement>("[data-near]")!.dataset.cues)
  const shown = [...host.querySelectorAll("[data-near] .ms-cue .ms-chip")].filter((node) =>
    node.checkVisibility(),
  )
  const others = [
    ...host
      .querySelectorAll(".ms-pin")
      [floor]!.querySelectorAll(".ms-side > *, .ms-verdict, .ms-live-panel"),
  ]
  const meets = (a: DOMRect, b: DOMRect) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom && b.width > 0
  const canvas = box(host.querySelector(".ms-stage canvas")!)
  const { route, policy, socket } = controller.state()
  return {
    floor,
    opacity: shown.map((node) => getComputedStyle(node).opacity),
    touching: shown.flatMap((node, i) =>
      [...shown.slice(i + 1), ...others]
        .filter((other) => meets(box(node), box(other)))
        .map((other) => node.textContent + " × " + (other.className || other.localName)),
    ),
    outside: shown
      .filter((node) => {
        const { left, right, top, bottom } = box(node)
        const head = box(document.querySelector(".ms-header")!).bottom
        return left < 0 || right > innerWidth || top < head || bottom > innerHeight
      })
      .map((node) => node.textContent),
    lowest: Math.min(...shown.map((node) => box(node).height)),
    parts: Object.fromEntries(
      Object.entries(points).map(([name, [floor, point]]) => {
        const [x, y] = stage()!.project(floor, point)
        return [name, { x: x + canvas.left, y: y + canvas.top }]
      }),
    ),
    flips: controller.commits().filter(({ trigger }) => trigger === "Flip").length,
    route,
    policy,
    socket: socket.state,
    marbles: Math.max(...plant.balls.map(({ id }) => id)),
    frames: stage()!.frames(),
  }
}

/** What the press shows, what its journal says, and what the page reads out from it. */
function readPress() {
  const host = document.querySelector<HTMLElement & { machine: MachineHandle }>("motive-machine")!
  const { plant, press } = host.machine
  if (!press) throw new Error("Missing press")
  const said = (name: string) => host.querySelector(`[data-read="${name}"]`)!.textContent
  const { arm, feed } = plant.pose.press
  return {
    ...press.view(),
    ...press.report(),
    status: press.status(),
    generation: press.generation(),
    lift: Math.sin(arm) * 5.8,
    feed,
    cup: plant.balls.filter(({ floor }) => floor === 3).length,
    balls: plant.balls.length,
    said: {
      worker: said("worker"),
      stamp: host.querySelector('[data-label="stamp"]')!.textContent,
      delivery: said("delivery"),
      effects: said("effects"),
      journal: said("journal"),
      lit: host.querySelector<HTMLElement>('[data-excerpt="survive"] [data-lit]')?.dataset.on,
    },
  }
}

/** Tab through the drawer and on to the next floor, skipping the covered controls. */
async function checkDrawerTabs(ui: UI) {
  const layer = get('[data-cues="0"]')
  assert.equal(await ui.evaluate(layer + ".inert"), true)
  await ui.evaluate(get(".ms-live") + ".focus()")
  for (const selector of [
    '[data-drawer-action="pause"]',
    '[data-drawer-action="close"]',
    ".ms-drawer pre",
    '[data-show="compose"]',
  ]) {
    await ui.key("Tab")
    assert.equal(await ui.evaluate("document.activeElement === " + get(selector)), true, selector)
  }
  await ui.evaluate('scrollTo({top:0,behavior:"instant"})')
  await ui.frames()
}

/** Each instruction and the part it points at do the same thing, on a desktop and a phone. */
async function checkMachine(ui: UI, chrome: Chrome) {
  const points = {
    diverter: [0, [-7.6, 4.4, -8]],
    socket: [1, [-2.6, 3.4, 7]],
    dial: [2, [7.3, 3.4, 12.62]],
    switch: [3, [0.4, 4, 10.8]],
  }
  const see = (): Promise<ReturnType<typeof readMachine>> =>
    ui.evaluate("(" + readMachine.toString() + ")(" + JSON.stringify(points) + ")")
  const label = (name: string) => read(ui, '[data-label="' + name + '"]')
  const press = (): Promise<ReturnType<typeof readPress>> => ui.evaluate("(" + readPress.toString() + ")()")
  const machine = get("motive-machine") + ".machine"
  // The machine runs at most a twentieth of a second for each frame, so few frames make it slow.
  const slow = 55_000
  // The page reports its own workers as they start and as they die.
  const follow = (autoAttach: boolean) =>
    chrome.send("Target.setAutoAttach", { autoAttach, waitForDebuggerOnStart: false, flatten: true })
  const pressWorkers = () =>
    [...chrome.dedicated.values()].filter((address) => address.endsWith("/" + names["press-worker.js"]))
      .length
  /** Wait for the page to pass through a moment of the stroke, and act on it in that same frame. */
  const catchPress = (test: string, act: string) =>
    ui.evaluate(`new Promise((done, fail) => {
      const { plant, press } = ${machine}
      const late = setTimeout(() => fail(new Error(${JSON.stringify("Never saw " + test)} + ". Now " +
        JSON.stringify({ view: press.view(), pose: plant.pose.press }))), ${slow})
      const look = () => {
        const view = press.view(), pose = plant.pose.press, lift = Math.sin(pose.arm) * 5.8
        if (!(${test})) return requestAnimationFrame(look)
        clearTimeout(late)
        ${act}
        done(true)
      }
      look()
    })`)
  const pull = get('[data-do="power"]') + ".click()"
  /** The worker is gone, one impression is committed and unstruck, and the arm hangs over it. */
  async function dark(marked?: number) {
    await ui.wait(get("motive-machine") + '.dataset.press === "cut"')
    await ui.wait(`(({ arm, feed, power }) => !power && feed % 1 === 0 && Math.abs(Math.sin(arm) * 5.8 - 1) < .01)(
      ${machine}.plant.pose.press)`)
    const held = await press()
    const detail = JSON.stringify(held)
    assert.deepEqual(
      [held.state, held.effects, held.impression, held.frame, held.feed],
      ["Stamping", 0, held.stamped + 1, held.impression, held.impression],
      detail,
    )
    if (marked !== undefined) assert.equal(held.stamped, marked, detail)
    assert.deepEqual(
      held.said,
      {
        worker: "terminated",
        stamp: "Stamp #" + held.impression,
        delivery: "delivery " + held.delivery,
        effects: "0",
        journal: `seq ${held.seq} · Stamping #${held.impression}`,
        lit: "Stamping",
      },
      detail,
    )
    await ui.soon(async () => {
      assert.equal(await label("power"), "Close switch to restore")
      assert.equal(pressWorkers(), 0)
    })
    return held
  }
  /** The next worker finishes the held impression once, and the stream goes on. */
  async function light(held: ReturnType<typeof readPress>, close: () => Promise<unknown>) {
    // The next ball starts the next impression, so catch the moment before it.
    assert(held.delivery != null)
    const finished = ui.moment(
      `() => {
        const now = (${readPress.toString()})()
        const { worker, stamp, delivery, effects } = now.said
        return { ...now, said: [worker, stamp, delivery, effects] }
      }`,
      {
        state: "Ready",
        stamped: held.impression,
        impression: held.impression,
        generation: held.generation + 1,
        delivery: held.delivery + 1,
        effects: 1,
        said: [
          "gen " + (held.generation + 1),
          "Stamp #" + held.impression,
          `delivery ${held.delivery + 1}`,
          "1",
        ],
      },
      slow,
    )
    await close()
    const done = await finished
    await ui.soon(async () => {
      assert.equal(await label("power"), "Pull switch to cut power")
      assert.equal(pressWorkers(), 1)
    })
    await ui.wait(`${machine}.press.view().stamped > ${held.impression}`, slow)
    await ui.soon(async () => assert.equal((await press()).generation, done.generation))
  }
  /** Wait for the camera to catch up with the page, so a part stays where it is read. */
  const still = () =>
    ui.moment(
      `() => {
        const now = (${readMachine.toString()})(${JSON.stringify(points)})
        const last = window.__parts ?? []
        window.__parts = Object.values(now.parts).flatMap(({ x, y }) => [x, y])
        const held = window.__parts.every((value, i) => Math.abs(value - last[i]) < .25)
        window.__held = held ? (window.__held ?? 0) + 1 : 0
        return { still: window.__held >= 5, held: window.__held, parts: now.parts }
      }`,
      { still: true },
    )
  async function visit(floor: number) {
    await ui.evaluate(
      `scrollTo({top:${floor}&&${get('[data-floor="' + floor + '"]')}.offsetTop+8,behavior:"instant"})`,
    )
    await ui.wait(get('[data-cues="' + floor + '"][data-near]') + " !== null")
    await still()
    return ui.soon(async () => {
      const seen = await see()
      const detail = JSON.stringify(seen)
      assert.equal(seen.floor, floor, detail)
      assert.deepEqual([seen.touching, seen.outside], [[], []], detail)
      assert(seen.opacity.length > 0 && seen.opacity.every((value) => value === "1"), detail)
      return seen
    })
  }
  async function strike(part: string) {
    const { parts } = await still()
    await ui.mouse("mousePressed", parts[part])
    await ui.mouse("mouseReleased", parts[part])
    await ui.frames()
  }
  /** What the machine and one of its buttons show in the end. */
  const shows = <A>(read: (value: ReturnType<typeof readMachine>) => A, expected: A) =>
    ui.soon(async () => {
      const now = await see()
      assert.deepEqual([read(now), JSON.stringify(now)], [expected, JSON.stringify(now)])
    })
  const labelled = (name: string, text: string) =>
    ui.soon(async () => assert.equal(await label(name), text))
  const results = []
  await follow(true)
  for (const [width, height, theme] of viewportSlice([
    [1440, 900, "light"],
    [390, 844, "dark"],
  ])) {
    await ui.viewport(width, height, theme)
    await chrome.navigate("/docs")
    await ui.evaluate("localStorage.removeItem('motive-site:press-2')")
    await chrome.navigate("/")
    await ui.wait(get("motive-machine") + '?.dataset.decks === "4"', 30_000)
    const top = await visit(0)
    const lead = await ui.evaluate(
      `document.querySelector(".ms-hero h1").getBoundingClientRect().top - document.querySelector(".ms-stage").getBoundingClientRect().top`,
    )
    assert(lead >= 0 && lead < 120, "The first floor starts " + lead + "px below the canvas")
    // The browser scrolls before it asks a script, so the page alone must keep each tip on its part.
    const drift = await ui.evaluate(`(() => {
      const top = (selector) => document.querySelector(selector).getBoundingClientRect().top
      const tip = () => top("[data-near] .ms-tip") - top(".ms-stage canvas")
      const before = tip()
      scrollBy({ top: 240, behavior: "instant" })
      const after = tip()
      scrollBy({ top: -240, behavior: "instant" })
      return Math.abs(after - before)
    })()`)
    assert(drift < 0.1, "A scroll moved a label " + drift + "px from its part")
    assert(top.lowest >= (width > 760 ? 36 : 44), JSON.stringify(top))
    await ui.click('[data-do="flip"]')
    await shows((now) => now.flips, top.flips + 1)
    await strike("diverter")
    await shows((now) => now.flips, top.flips + 2)
    // Nobody has pressed Drop. The marbles that arrive now come from the clock.
    await ui.wait(
      `Math.max(...${get("motive-machine")}.machine.plant.balls.map(b=>b.id)) > ${top.marbles}`,
      slow,
    )
    await ui.click(".ms-live")
    await labelled("source", "Hide live code")
    if (width <= 760) await checkDrawerTabs(ui)
    else assert.equal(await ui.evaluate(get('[data-cues="0"]') + ".inert"), false)
    if (width > 760)
      await ui.soon(async () => {
        const pushed = await ui.evaluate(`(() => {
        const actions = document.querySelector(".ms-hero-actions").getBoundingClientRect()
        const drawer = document.querySelector(".ms-drawer").getBoundingClientRect()
        return { actionsRight: actions.right, drawerLeft: drawer.left, actionsLeft: actions.left }
      })()`)
        assert(
          pushed.actionsLeft >= 0 && pushed.actionsRight <= pushed.drawerLeft + 1,
          JSON.stringify(pushed),
        )
      })
    const paused = (text: string, value: string) =>
      ui.soon(async () => {
        assert.equal(await ui.evaluate(get('[data-drawer-action="pause"]') + ".textContent"), text)
        assert.equal(await ui.evaluate(get("motive-machine") + ".dataset.drawerPaused"), value)
      })
    await ui.click('[data-drawer-action="pause"]')
    await paused("Resume", "true")
    await ui.click('[data-drawer-action="pause"]')
    await paused("Pause", "false")
    await ui.click(".ms-live")
    await labelled("source", "Watch live TypeScript")
    await ui.wait(get('[data-cues="0"]') + ".inert === false")

    await visit(1)
    await ui.click('[data-do="snap"]')
    await labelled("snap", "Click to eject")
    // The tile has to come down before a click can land on it.
    await ui.wait(`${machine}.plant.pose.module.y < .05`, slow)
    await strike("socket")
    await shows((now) => now.socket, "Open")

    await visit(2)
    await ui.click('[data-do="turn"]')
    await labelled("turn", "Turn dial · Priority")
    await strike("dial")
    await shows((now) => now.policy, "Bounded")
    await ui.click('[data-policy="WeightedFair"]')
    await labelled("turn", "Turn dial · WFQ")

    // Nobody asks the press for anything. Each ball that lands buys one frame and one impression.
    await visit(3)
    await ui.soon(async () =>
      assert(!(await ui.evaluate("document.body.textContent.includes('Close this tab')"))),
    )
    const lit = await ui.evaluate(`new Promise((done, fail) => {
      const read = ${readPress.toString()}
      const lit = new Set()
      const first = read().stamped
      const late = setTimeout(() => end(fail, new Error("Fewer than three impressions: " + JSON.stringify(read()))), ${slow})
      // The light can move on twice between two frames, so follow each change.
      const observer = new MutationObserver(() => lit.add(read().said.lit))
      observer.observe(${get('motive-machine [data-excerpt="survive"]')}, { subtree: true, attributeFilter: ["data-lit"] })
      let over = false
      function end(settle, value) {
        over = true
        observer.disconnect()
        clearTimeout(late)
        settle(value)
      }
      function look() {
        if (over) return
        const now = read()
        lit.add(now.said.lit)
        if (now.cup > 4 || now.balls > 40) return end(fail, new Error("Too many balls: " + JSON.stringify(now)))
        if (now.stamped >= first + 3) return end(done, [...lit].sort())
        requestAnimationFrame(look)
      }
      look()
    })`)
    assert.deepEqual(lit, ["Ready", "Settled", "Stamping"])
    await ui.soon(async () => assert.equal(pressWorkers(), 1))

    // Pull the switch with the head on its way down, and again between two impressions.
    await catchPress('view.phase === "strike" && pose.feed % 1 === 0 && lift < .7', pull)
    await light(await dark(), () => ui.click('[data-do="power"]'))
    await catchPress('view.phase === "ready"', pull)
    await light(await dark(), () => ui.click('[data-do="power"]'))
    await ui.soon(async () => assert.equal((await press()).generation, 3))
    await catchPress("pose.feed % 1 > .2", pull)
    const held = await dark()
    // The keyboard's focus ring has to show in the blackout, whichever theme the page is in.
    const lampsOut = get(".ms-header") + '.hasAttribute("data-dark")'
    for (const [control, behind] of [
      [".ms-search-trigger", ".ms-header"],
      ['[data-do="power"]', ".ms-stage"],
    ] as const) {
      const ring = await ui.evaluate(
        "(" + focusRing.toString() + ")(" + contrastRatio.toString() + `,${get(control)},${get(behind)})`,
      )
      assert(ring >= 3, [theme, control, ring].join(" "))
      await ui.soon(async () => assert(await ui.evaluate(lampsOut)))
    }
    // Reduced motion shortens the floors without a scroll event. Unless the browser holds the last
    // floor in place, it leaves the view and the header's lamps come back on.
    await ui.evaluate('document.documentElement.style.overflowAnchor = "none"')
    const motion = (value: string) =>
      ui.send("Emulation.setEmulatedMedia", {
        features: [
          { name: "prefers-color-scheme", value: theme },
          { name: "prefers-reduced-motion", value },
        ],
      })
    await ui.evaluate(
      `scrollBy({top:${get("motive-machine")}.getBoundingClientRect().bottom-innerHeight*1.1,behavior:"instant"})`,
    )
    await ui.frames()
    await ui.soon(async () => assert(await ui.evaluate(lampsOut)))
    await motion("reduce")
    await ui.wait("!" + lampsOut)
    await motion("no-preference")
    await chrome.navigate()
    await ui.wait(get("motive-machine") + '?.dataset.decks === "4"', 30_000)
    // The page comes back to the same dark press, over the same impression.
    await visit(3)
    const { impression, seq } = await dark(held.stamped)
    assert.deepEqual([impression, seq], [held.impression, held.seq])
    await light(held, () => strike("switch"))

    // Past the last floor nothing is drawn, nothing drops and nothing is stamped.
    await ui.evaluate(get(".ms-footer") + '.scrollIntoView({block:"end",behavior:"instant"})')
    const asleep = `(({stage,plant,press})=>[stage().frames(),stage().running(),Math.max(...plant.balls.map(b=>b.id)),press.report().seq])(${machine})`
    await ui.wait(`!${machine}.stage().running()`)
    // An impression that was already under way may still finish. After that, nothing may move.
    const before = await ui.soon(async () => {
      const before = await ui.evaluate(asleep)
      await delay(4600)
      assert.deepEqual(await ui.evaluate(asleep), before)
      assert.equal(before[1], false)
      return before
    })
    results.push({ width, height, frames: before[0] })
  }
  await follow(false)
  // Reduced motion chooses the SVG renderer at mount even on a WebGL-capable browser.
  for (const theme of themes) {
    await ui.viewport(1440, 900, theme, 2)
    await chrome.navigate("/")
    await ui.wait(get("motive-machine") + '?.dataset.renderer === "svg"')
    await ui.wait(`document.documentElement.dataset.motiveTheme === "${theme}"`)
    await activeAudit(ui, "svg[data-tape]", false)
    await ui.viewport(390, 844, theme, 2)
    await ui.click(".ms-live")
    await checkDrawerTabs(ui)
    await ui.key("Escape")
    await ui.wait(get('[data-cues="0"]') + ".inert === false")
  }
  return results
}

function focusRing(ratio: typeof contrastRatio, node: HTMLElement, behind: Element) {
  node.focus({ preventScroll: true, focusVisible: true } as FocusOptions)
  const style = getComputedStyle(node)
  if (!node.matches(":focus-visible") || style.outlineStyle === "none") return 0
  const ctx = document.createElement("canvas").getContext("2d")!
  for (const [x, color] of [getComputedStyle(behind).backgroundColor, style.outlineColor].entries()) {
    ctx.fillStyle = color
    ctx.fillRect(x, 0, 1, 1)
  }
  return ratio(ctx.getImageData(0, 0, 2, 1).data)
}

async function checkSiteInteractions(ui: UI, chrome: Chrome) {
  await ui.viewport(1440, 900, "light")
  await chrome.navigate("/docs")
  // Command palette: open via trigger, filter, navigate to the Workbench
  await ui.click(".ms-search-trigger")
  await ui.wait(get(".ms-palette[open]") + " !== null")
  await ui.evaluate(
    `(() => { const el = document.querySelector(".ms-palette input"); el.value = "lost reply"; el.dispatchEvent(new Event("input", { bubbles: true })); })()`,
  )
  const destination = '.ms-palette [role="option"][data-href="/workbench?scenario=send"]'
  await ui.wait(get(destination + " mark") + " !== null")
  await ui.click(destination)
  await ui.wait('location.pathname + location.search === "/workbench?scenario=send"')
  await ui.wait(get(".site-workbench") + " !== null")
  const deployment = await checkDeployInstrument(ui, chrome)
  return { paletteVerified: true, deployment }
}

async function checkTheme(ui: UI, chrome: Chrome) {
  await ui.viewport(1280, 800, "light")
  await ui.wait('document.documentElement.dataset.motiveTheme==="light"')
  await ui.click("[data-theme-toggle]")
  await ui.wait(get(".motive-wb") + '.dataset.motivePolarity==="dark"')
  await ui.soon(async () => {
    assert.equal(await ui.evaluate('localStorage.getItem("motive-site:theme")'), "dark")
  })
  await chrome.navigate()
  await ui.soon(async () => {
    assert.deepEqual(await ui.evaluate("window.__parsedTheme"), ["dark", null])
  })
  await ready(ui, "incident", "incident-42-v1", 6)
  await ui.soon(async () => {
    assert.equal(await ui.evaluate(get("[data-motive-chart]") + ".dataset.motiveTheme"), "dark")
  })
  await ui.key("Tab")
  await ui.soon(async () => {
    assert(
      await ui.evaluate(
        'document.activeElement.matches(":focus-visible") && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2',
      ),
    )
  })
  // A second document on the same origin produces real storage events,
  // including key === null on clear. The browser profile belongs to this test.
  await ui.evaluate(
    'const peer = document.createElement("iframe"); peer.hidden = true; document.body.append(peer)',
  )
  await ui.evaluate('peer.contentWindow.localStorage.setItem("motive-site:theme", "light")')
  await ui.wait(get(".motive-wb") + '.dataset.motivePolarity==="light"')
  await ui.viewport(1280, 800, "dark")
  await ui.soon(async () => {
    assert.equal(await ui.evaluate("document.documentElement.dataset.motiveTheme"), "light")
  })
  await ui.evaluate("peer.contentWindow.localStorage.clear(); peer.remove()")
  await ui.wait(get(".motive-wb") + '.dataset.motivePolarity==="dark"')
  await ui.viewport(1280, 800, "light")
  await ui.wait(get(".motive-wb") + '.dataset.motivePolarity==="light"')
  await ui.soon(async () => {
    assert.equal(await ui.evaluate('localStorage.getItem("motive-site:theme")'), null)
  })
}

const flagships = new Map<string, [string, number]>([
  ["/docs/start/getting-started", ["getting-started", 12]],
  ["/docs/start/crash-course", ["crash-course", 5]],
  ["/docs/state-modeling/atomic-states", ["atomic-states", 0]],
  ["/docs/events-and-transitions/guards", ["guards", 0]],
  ["/docs/side-effects/activities-and-invoke", ["activities", 0]],
  ["/docs/resource-boundaries/scoped-acquisition-and-release", ["resources", 0]],
  ["/docs/run-and-observe/persistence-and-recovery", ["persistence", 0]],
  ["/docs/data-and-queries/query-option", ["queries", 0]],
  ["/docs/deployment/overview", ["deployment", 0]],
])

async function photo(ui: UI, name: string, width = 1440, height = 900, theme = "dark", pane?: string) {
  await ui.mouse("mouseMoved", { x: 1, y: 1 })
  await ui.evaluate("document.fonts.ready.then(() => true)")
  await ui.wait('document.documentElement.dataset.polarity === "' + theme + '"')
  await ui.frames()
  await ui.soon(async () => {
    assert.equal(
      await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
      0,
      name,
    )
  })
  const file = name + "-" + (width === 1440 ? "desktop" : "mobile") + (pane ? "-" + pane : "") + "-" + theme
  if (await ui.capture(file, width, height, captureDir)) saved.push(file + ".png")
}

async function cover(ui: UI, name: string) {
  await photo(ui, name)
  const light = ["home", "getting-started", "atomic-states", "playground", "workbench"].includes(name)
  if (light) {
    await ui.viewport(1440, 900, "light")
    await photo(ui, name, 1440, 900, "light")
  }
  if (light || name === "persistence") {
    await ui.viewport(390, 844, "dark")
    await photo(ui, name, 390, 844)
    if (name === "home") {
      await ui.viewport(390, 844, "light")
      await photo(ui, name, 390, 844, "light")
    }
    await ui.viewport(1440, 900, "dark")
  }
}

// Run in the actual sandbox frame, including when site isolation puts it in
// a separate renderer. Probe the inherited origin and CSP of a blob worker too.
async function sandboxAccess() {
  const denied = (read: () => unknown) => {
    try {
      read()
      return "allowed"
    } catch (error) {
      return error instanceof Error ? error.name : String(error)
    }
  }
  const url = new URL("/manifest.json", location.href).href
  const workerSource = `
    onmessage = async ({data}) => {
      const denied = ${denied.toString()}
      postMessage({
        origin: self.origin,
        db: denied(() => indexedDB.open("sandbox-probe")),
        fetch: await fetch(data).then(() => "allowed", error => error.name)
      })
    }`
  const blob = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }))
  const worker = new Worker(blob)
  try {
    return {
      origin: self.origin,
      dom: denied(() => parent.document),
      cookie: denied(() => document.cookie),
      local: denied(() => localStorage),
      session: denied(() => sessionStorage),
      db: denied(() => indexedDB.open("sandbox-probe")),
      fetch: await fetch(url).then(
        () => "allowed",
        (error) => error.name,
      ),
      worker: await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => resolve(data)
        worker.onerror = reject
        worker.postMessage(url)
      }),
    }
  } finally {
    worker.terminate()
    URL.revokeObjectURL(blob)
  }
}

async function checkSandbox(ui: UI, chrome: Chrome) {
  const frame = "iframe[data-pg-sandbox]"
  await ui.soon(async () =>
    assert.deepEqual(await ui.evaluate(all(frame) + ".map(f=>f.sandbox.value)"), ["allow-scripts"]),
  )
  const src = await ui.evaluate(get(frame) + ".src")
  const { targetInfos } = await chrome.call("Target.getTargets")
  const target = targetInfos.find((t) => t.type === "iframe" && t.url === src)
  const session =
    target && (await chrome.call("Target.attachToTarget", { targetId: target.targetId, flatten: true }))
  try {
    const args: Protocol.Runtime.EvaluateRequest = {
      expression: "(" + sandboxAccess + ")()",
      awaitPromise: true,
      returnByValue: true,
    }
    if (!session) {
      const { frameTree } = await ui.send("Page.getFrameTree")
      const child = frameTree.childFrames?.find((item) => item.frame.url === src)
      assert(child)
      const world = await ui.send("Page.createIsolatedWorld", {
        frameId: child.frame.id,
        worldName: "sandbox-test",
      })
      args.contextId = world.executionContextId
    }
    const { result, exceptionDetails } = session
      ? await chrome.call("Runtime.evaluate", args, session.sessionId)
      : await ui.send("Runtime.evaluate", args)
    assert.equal(exceptionDetails, undefined)
    assert.deepEqual(result.value, {
      origin: "null",
      dom: "SecurityError",
      cookie: "SecurityError",
      local: "SecurityError",
      session: "SecurityError",
      db: "SecurityError",
      fetch: "TypeError",
      worker: { origin: "null", db: "SecurityError", fetch: "TypeError" },
    })
    return result.value
  } finally {
    if (session) await chrome.call("Target.detachFromTarget", session)
  }
}

async function checkDiagramFit(ui: UI, container: string) {
  if (container === ".ms-lesson-drawing") await ui.settleLesson()
  const selector = container + " [data-stage] svg[data-motive-diagram] [data-state][data-active=true]"
  await ui.wait(
    "window.__layoutProof.commands.some(c=>c.complete) && " + get(selector) + "?.checkVisibility()",
  )
  await ui.frames()
  const states = await ui.soon(async () => {
    const states: { id: string; clipped: boolean }[] = await ui.evaluate(
      all(selector) +
        `.map(el=>{
    const stage = el.closest("[data-stage]").getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return {id:el.dataset.state,clipped: !r.width || !r.height || r.left < stage.left-1 ||
      r.right > stage.right+1 || r.top < stage.top-1 || r.bottom > stage.bottom+1}
  })`,
    )
    assert(states.length > 0, container)
    assert.deepEqual(
      states.filter((state) => state.clipped),
      [],
      container + " active states",
    )
    return states
  })
  return states.map((state) => state.id)
}

async function checkSimulator(ui: UI) {
  await ui.viewport(390, 844, "dark")
  await ui.soon(async () => {
    assert.deepEqual(await ui.evaluate(all(".pg-switch button") + ".map(el=>el.textContent)"), [
      "Code",
      "Simulator",
    ])
  })
  const pane = async (name: string, visible: string, hidden: string) => {
    await ui.wait(get(".pg-switch [aria-pressed=true]") + '.dataset.pgAction === "' + name + '"')
    await ui.soon(async () => {
      assert(
        await ui.evaluate(get(visible) + ".checkVisibility() && !" + get(hidden) + ".checkVisibility()"),
      )
    })
  }
  await pane("code", ".pg-source", ".pg-simulation")
  await ui.click('[data-pg-action="simulator"]')
  await pane("simulator", ".pg-simulation", ".pg-source")
  const active = await checkDiagramFit(ui, ".pg-topology")
  await photo(ui, "playground", 390, 844, "dark", "simulator")
  await ui.click('[data-pg-action="code"]')
  await pane("code", ".pg-source", ".pg-simulation")
  await ui.viewport(1440, 900, "dark")
  return active
}

async function selectExample(ui: UI, id: string, browser = true) {
  await ui.evaluate(`(() => {
    const el = document.querySelector("[data-pg-example]")
    el.value = "${id}"
    el.dispatchEvent(new Event("change", {bubbles:true}))
  })()`)
  await ui.wait('location.search === "?example=' + id + '"')
  await editorReady(ui, id, browser)
}

async function checkDecline(ui: UI, reason: string) {
  const submit = '[data-pg-event="SubmitOrder"]'
  await ui.evaluate(get(submit + " input[name=total]") + '.value = "501"')
  await ui.click(submit + " button")
  const reject = '[data-pg-outcome="reject"]'
  await ui.wait(get(reject + " button") + "?.disabled === false")
  await ui.soon(async () => {
    assert.equal(JSON.parse(await read(ui, ".pg-work code")).total, 501)
  })
  const payload = { _tag: "CardDeclined", reason }
  await ui.evaluate(get(reject + " textarea") + ".value = " + JSON.stringify(JSON.stringify(payload)))
  await ui.click(reject + " button")
  await ui.wait(get(".pg-running") + '?.dataset.status === "Error"')
  await ui.rect(".pg-inspect code")
  return ui.soon(async () => {
    assert.equal(await read(ui, ".pg-inspect strong"), "Declined")
    const field = await read(ui, ".pg-inspect code")
    assert.match(field, /^error = /)
    const error = JSON.parse(field.slice("error = ".length))
    assert.equal(error._tag, payload._tag)
    assert.equal(error.reason, reason)
    return error
  })
}

async function checkActivities(ui: UI) {
  const samples = [
    ["review-02", "resolve", ".pg-inspect", "Charged"],
    ["checkout-04", "resolve", ".pg-running", "Done"],
    ["checkout-04", "reject", ".pg-running", "Error"],
    ["draft-03", "resolve", ".pg-inspect", "revision-1"],
    ["draft-03", "reject", ".pg-inspect", "refusal-1"],
  ] as const
  let current
  for (const [id, outcome, selector, expected] of samples) {
    if (id === current) {
      await ui.click('[data-pg-action="reset"]')
      await editorReady(ui, id)
    } else await selectExample(ui, id)
    current = id
    if (id === "checkout-04") await ui.click('[data-pg-event="SubmitOrder"] button')
    const button = '[data-pg-outcome="' + outcome + '"] button'
    await ui.wait(get(button) + "?.disabled === false")
    await ui.click(button)
    await ui.wait(get(selector) + '?.textContent.includes("' + expected + '")')
    await ui.soon(async () => {
      assert.equal(await read(ui, ".pg-error"), undefined)
    })
  }
  return samples.map(([id, outcome, , expected]) => ({ id, outcome, expected }))
}

/** Run an endless loop in the playground. The site has to stop it after two seconds. */
async function stopEndlessLoop(ui: UI, limit = Infinity) {
  await ui.click(".monaco-editor .view-lines .view-line:nth-child(3)")
  await ui.send("Input.insertText", { text: "while (true) {}\n" })
  const start = performance.now()
  await ui.click('[data-pg-action="run"]')
  await ui.wait(
    get(".pg-error") +
      '?.textContent.includes("2 seconds") && !document.querySelector("iframe[data-pg-sandbox]")',
  )
  const timeoutMs = Math.round(performance.now() - start)
  assert(timeoutMs >= 1950 && timeoutMs < limit, "Watchdog took " + timeoutMs + "ms")
  return timeoutMs
}

async function editorReady(ui: UI, id: string, browser = true) {
  await ui.wait(get("main[data-playground]") + '?.dataset.playground === "' + id + '"')
  await ui.wait(get(".pg-ready") + '?.dataset.ready === "true"', 35000)
  await ui.soon(async () => {
    assert.equal(await read(ui, ".pg-ready"), "TypeScript ready")
    assert.equal(
      await ui.evaluate(
        all("style") +
          '.filter(el => el.textContent.includes("container: playground / inline-size")).length',
      ),
      1,
    )
    assert.equal(await ui.evaluate(get("[data-pg-example]") + ".value"), id)
  })
  await ui.wait(get(".monaco-editor .view-line") + "?.checkVisibility()")
  await ui.soon(async () => {
    assert.equal(
      await ui.evaluate('getComputedStyle(document.querySelector(".pg-workspace")).display'),
      "grid",
    )
  })
  if (browser) {
    await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
    await ui.wait(get(".pg-topology [data-active=true]") + "?.checkVisibility()")
  }
  await ui.soon(async () => {
    assert.equal(await ui.evaluate(get(".pg-error") + " === null"), true)
  })
}

async function checkMigrations(ui: UI) {
  const results = []
  const prepare = '[data-pg-action="prepare"]'
  const review = '.pg-topology [data-anchor^="transition:"][aria-label*="Review.Done"]'
  const readTrace = () =>
    ui.evaluate(
      all(".pg-trace li") +
        '.reverse().map(li => [li.querySelector("code").textContent, li.querySelector("strong").textContent])',
    )
  const prepared = [
    ["Start", "Account"],
    ["Migration.prepare", "Ledger"],
  ]
  for (const id of ["account-01", "account-02", "account-03"]) {
    await selectExample(ui, id)
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await ui.viewport(width, height, "dark")
      if (width === 390) await ui.click('[data-pg-action="simulator"]')
      await ui.wait(get(prepare) + "?.disabled === false")
      await ui.click(prepare)
      await ui.wait(get(".pg-inspect strong") + '?.textContent === "Ledger"')
      await ui.soon(async () => {
        assert.deepEqual(await readTrace(), prepared)
      })
      await ui.wait(get(review) + "?.checkVisibility()")
      await ui.click('.pg-topology [data-anchor="state:"]')
      const outgoing = await ui.soon(async () => {
        const outgoing = await ui.evaluate(all(".pg-inspect code") + ".map(row => row.textContent)")
        assert(outgoing.includes("Review.Done → stay"), JSON.stringify(outgoing))
        return outgoing
      })
      await ui.click(review)
      await ui.wait(get(".pg-inspect strong") + '?.textContent === "Review.Done"')
      const transition = await ui.soon(async () => {
        const transition = await read(ui, ".pg-inspect code")
        assert.equal(transition, "Ledger → stay")
        return transition
      })
      await ui.click('[data-pg-action="advance"]')
      await ui.wait(get(".pg-trace li code") + '?.textContent === "Advance clock"')
      const advanced = await ui.soon(async () => {
        const advanced = await readTrace()
        assert.deepEqual(advanced, [...prepared, ["Advance clock", "Ledger"]])
        return advanced
      })
      await ui.click('[data-pg-action="reset"]')
      await ui.wait(get(prepare) + "?.disabled === false")
      await ui.click(prepare)
      await ui.wait(get(".pg-trace li code") + '?.textContent === "Migration.prepare"')
      await ui.click('[data-pg-action="fireTimer"]')
      await ui.wait(get(".pg-trace li code") + '?.textContent === "Review.Done"')
      const fired = await ui.soon(async () => {
        const fired = await readTrace()
        assert.deepEqual(fired, [...prepared, ["Review.Done", "Ledger"]])
        return fired
      })
      results.push({ id, width, outgoing, transition, advanced, fired })
      await ui.click('[data-pg-action="reset"]')
      if (width === 390) await ui.click('[data-pg-action="code"]')
    }
    await ui.viewport(1440, 900, "dark")
  }
  return results
}

async function checkEditor(ui: UI, chrome: Chrome) {
  await editorReady(ui, "call-06")
  await ui.soon(async () => {
    assert.equal(
      await ui.evaluate(get(".pg-title a") + '.getAttribute("href")'),
      "/docs/start/getting-started#beat-6",
    )
    assert(
      await ui.evaluate(
        `performance.getEntriesByType("resource").some(e => e.name.endsWith("/${names["playground-types"]}/manifest.json"))`,
      ),
    )
  })
  await ui.click('form[data-pg-event="Connect"] button')
  await ui.wait(get('.pg-topology [data-state-path="Live"]') + '?.dataset.active === "true"')
  await ui.click('form[data-pg-event="Mute"] button')
  await ui.wait(get('.pg-topology [data-state-path="Muted"]') + '?.dataset.active === "true"')
  await ui.soon(async () => {
    assert.match(await read(ui, ".pg-trace"), /03Mute→Muted02Connect→Live01Start→Idle/)
  })
  await ui.click('[data-pg-action="reset"]')
  await ui.wait(get('.pg-topology [data-state-path="Idle"]') + '?.dataset.active === "true"')
  await ui.click(".pg-title a")
  await ui.wait(get(".ms-lesson") + '?.dataset.beat === "beat-6"')
  await ui.soon(async () => {
    assert.equal(await ui.evaluate("location.hash"), "#beat-6")
  })

  await chrome.navigate("/playground")
  await editorReady(ui, "call")
  const sandbox = await checkSandbox(ui, chrome)
  const desktop = await checkDiagramFit(ui, ".pg-topology")
  await cover(ui, "playground")
  const mobile = await checkSimulator(ui)
  const hangUp = '.pg-topology [data-anchor="transition:Connected#0"]'
  await ui.wait(get(hangUp) + "?.checkVisibility()")
  await ui.click(hangUp)
  await ui.wait(get(".pg-inspect strong") + '?.textContent === "HangUp"')
  const line = ".monaco-editor .view-lines .view-line:nth-child(3)"
  const transition = await ui.soon(async () => {
    const transition = await read(ui, ".pg-inspect")
    assert.match(transition, /Connected → Idle/)
    assert.doesNotMatch(transition, /\bConnect\b/)
    assert.equal((await read(ui, line)).trim(), "")
    return transition
  })
  await ui.click(line)
  await ui.send("Input.insertText", { text: 'const invalid: number = "wrong"\n' })
  await ui.wait(get(".pg-diagnostics") + '?.textContent.includes("TS2322")')
  await ui.soon(async () => {
    assert.match(await read(ui, ".pg-preview"), /Run your edits/)
  })
  await ui.click('[data-pg-action="restore"]')
  await ui.wait(get(".pg-diagnostics .pg-count") + '?.textContent === "0"')
  await editorReady(ui, "call")
  await ui.click('[data-pg-action="run"]')
  await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
  await ui.click('form[data-pg-event="Connect"] button')
  await ui.wait(get('.pg-topology [data-state-path="Connected"]') + '?.dataset.active === "true"')
  const timeoutMs = await stopEndlessLoop(ui)
  await ui.click('[data-pg-action="restore"]')
  await editorReady(ui, "call")
  await ui.click('[data-pg-event="Connect"] button')
  await ui.wait(get('.pg-topology [data-state-path="Connected"]') + '?.dataset.active === "true"')
  const drafts = []
  for (const id of ["draft-01", "draft-02"]) {
    await selectExample(ui, id)
    const diagnostics = await ui.soon(async () => {
      const diagnostics = await read(ui, ".pg-diagnostics .pg-count")
      assert.equal(diagnostics, "0", id + " " + (await read(ui, ".pg-diagnostics")))
      return diagnostics
    })
    drafts.push({ id, diagnostics })
  }
  const activities = await checkActivities(ui)
  await selectExample(ui, "checkout-04")
  const desktopDecline = await checkDecline(ui, "Issuer limit on desktop")
  await ui.click('[data-pg-action="reset"]')
  await editorReady(ui, "checkout-04")
  await ui.viewport(390, 844, "dark")
  await ui.click('[data-pg-action="simulator"]')
  const mobileDecline = await checkDecline(ui, "Issuer limit on mobile")
  await ui.click('[data-pg-action="code"]')
  await ui.viewport(1440, 900, "dark")
  const migrations = await checkMigrations(ui)
  const hosts = ["alchemy-host", "call-12"]
  for (const id of hosts) {
    await selectExample(ui, id, false)
    await ui.soon(async () => {
      assert.equal(await read(ui, ".pg-host h2"), "Host Runtime · Typecheck & Download")
      assert.equal(await ui.evaluate(get('.pg-simulation, [data-pg-action="run"]') + " === null"), true)
      assert.equal(
        await read(ui, ".pg-diagnostics .pg-count"),
        "0",
        id + " " + (await read(ui, ".pg-diagnostics")),
      )
    })
    await ui.rect('[data-pg-action="download"]')
  }
  await chrome.navigate("/playground?example=call-06")
  await editorReady(ui, "call-06")
  await ui.soon(async () => {
    assert.equal(await ui.evaluate(all(".monaco-editor") + ".length"), 1)
  })
  return {
    sandbox,
    timeoutMs,
    activities,
    drafts,
    transition,
    migrations,
    desktopDecline,
    mobileDecline,
    desktop,
    mobile,
    diagnostics: "TS2322",
    restored: true,
    events: ["Connect", "Mute"],
    hosts,
  }
}

const revealOffset = "Math.min(220, innerHeight * 0.25)"
async function scrollToBeat(ui: UI, selector: string) {
  await ui.evaluate(
    `window.scrollBy({top: ${get(selector)}.getBoundingClientRect().top - ${revealOffset}, behavior: "instant"})`,
  )
  await ui.wait(get(selector) + '?.dataset.selected === "true"')
  await ui.frames()
}

async function captureThemes(ui: UI, name: string, selector: string) {
  for (const theme of themes) {
    await ui.viewport(1440, 900, theme)
    if (selector.startsWith("#beat-")) await scrollToBeat(ui, selector)
    else await ui.evaluate(get(selector) + '.scrollIntoView({block:"center",behavior:"instant"})')
    await photo(ui, name, 1440, 900, theme)
  }
}

// Everything under the machine is static files. Each beat has to answer without a server.
async function checkHome(ui: UI, chrome: Chrome) {
  const targets = [
    ["local", "Local SQLite", "Database.sqlite("],
    ["docker", "Docker + Postgres", "Docker.postgres("],
    ["fly", "Fly.io", "Fly.postgres("],
    ["aws", "AWS ECS + RDS", "Aws.rds("],
  ] as const
  const samples: ReturnType<typeof measure>[] = []
  const stop = ".ms-engine-switch button"
  const states = () => ui.evaluate(all(".ms-engine-state strong") + ".map(el=>el.textContent)")
  const phase = (name: string) => ui.wait(get(".ms-engines") + '?.dataset.phase === "' + name + '"')
  const settled = (beat: string) =>
    "!" +
    get(beat) +
    '.getAnimations({subtree:true}).some(a => a.playState === "running" && a.effect.getTiming().iterations !== Infinity)'
  // A phase that ends by itself, read in one go before it does. Ask before the click that starts it.
  const passing = (beat: string, phase: string, shown: string) =>
    ui.moment(
      `() => {
        const phase = ${get(beat)}.dataset.phase
        const settled = ${settled(beat)}
        if (phase !== ${JSON.stringify(phase)} || !settled) return { phase, settled }
        const stats = (${measure.toString()})(${contrastRatio.toString()}, ${JSON.stringify(beat)})
        return { phase, settled, shown: ${shown}, stats }
      }`,
      { phase, settled: true },
    )
  const drawn = (id: string, fixed: boolean) =>
    ui.wait(
      `${get(".ms-types svg")}?.dataset.check === "${id}" && ${get(".ms-types svg")}.dataset.fixed === "${fixed}" && ${settled(".ms-types")}`,
    )
  const token = (name: string) =>
    ui.wait(`${get(".ms-boundary")}?.dataset.phase === "${name}" && ${settled(".ms-boundary")}`)
  const checked = (name: string) =>
    ui.wait(`${get(".ms-check")}?.dataset.phase === "${name}" && ${settled(".ms-check")}`)
  const host = (id: string) =>
    ui.wait(
      get(".ms-host-swap") +
        '?.dataset.hostTarget === "' +
        id +
        '" && ' +
        get('[data-tab="' + id + '"]') +
        '.getAttribute("aria-selected") === "true" && !' +
        get(".ms-host") +
        '.getAnimations({subtree:true}).some(a => a.playState === "running")',
    )
  function accept(root: string, detail: string, stats: ReturnType<typeof measure>) {
    const report = detail + " " + JSON.stringify(stats)
    assert.deepEqual([stats.overflow, stats.spinners, stats.clipped, stats.small], [0, 0, [], []], report)
    assert(stats.textContrast >= 4.5 && stats.controlContrast >= 3, report)
    if (root === ".ms-host") assert(stats.planContrast! >= 3, report)
    samples.push(stats)
  }
  const audit = (root: string, detail: string) =>
    ui.soon(async () =>
      accept(
        root,
        detail,
        await ui.evaluate(
          "(" + measure.toString() + ")(" + contrastRatio.toString() + "," + JSON.stringify(root) + ")",
        ),
      ),
    )
  await chrome.navigate("/")
  await ui.evaluate(`window.__app = ${get(".ms-host-app")}`)
  for (const [width, height] of viewportSlice(viewports)) {
    for (const theme of themes) {
      const detail = ["home", width, theme].join(" ")
      const size = width + "x" + height + "-" + theme
      await ui.viewport(width, height, theme)
      await ui.wait('document.documentElement.dataset.motiveTheme === "' + theme + '"')
      const show = async (beat: string, name: string) => {
        await ui.evaluate(get(beat + " h2") + '.scrollIntoView({block:"start",behavior:"instant"})')
        await ui.frames()
        await ui.capture("home-" + name + "-" + size, width, height)
      }
      // The compiler's answer and its repair take the same room, so nothing below them moves.
      const bench = (await ui.rect(".ms-types")).height
      for (const id of ["read", "enter", "finish"]) {
        await ui.click('.ms-types [data-tab="' + id + '"]')
        await drawn(id, false)
        await ui.soon(async () => {
          assert.equal(await read(ui, ".ms-types-count"), "1 errorTS2345", detail + " " + id)
        })
        await audit(".ms-types", detail + " " + id)
        await show(".ms-types", "types-" + id)
        await ui.click(".ms-types .ms-chip")
        await drawn(id, true)
        await audit(".ms-types", detail + " " + id + " fixed")
        await ui.soon(async () => {
          assert.equal((await ui.rect(".ms-types")).height, bench, detail + " " + id + " moved")
        })
        await show(".ms-types", "types-" + id + "-fixed")
      }
      await ui.click('.ms-types [data-tab="read"]')
      await drawn("read", false)
      await ui.key("ArrowLeft")
      await drawn("finish", false)
      await ui.soon(async () => {
        assert.equal(await ui.evaluate("document.activeElement.dataset.tab"), "finish", detail)
      })
      await ui.key("Home")
      await drawn("read", false)

      // Seven wells and ten channels light up, then the refund adds the eleventh.
      const plate = (await ui.rect(".ms-check")).height
      for (const [name, verdict, lit] of [
        ["Stuck", "Violated7 states · 10 transitions", 17],
        ["Passed", "Passed (exhaustive)7 states · 11 transitions", 18],
      ] as const) {
        await ui.click(".ms-check .ms-chip")
        await checked(name)
        await ui.soon(async () => {
          assert.equal(await read(ui, ".ms-check-count"), verdict, detail)
          assert.equal(await ui.evaluate(all(".ms-check [data-found]") + ".length"), lit, detail)
        })
        await audit(".ms-check", detail + " " + name)
        await show(".ms-check", "check-" + name.toLowerCase())
        await ui.soon(async () => {
          assert.equal((await ui.rect(".ms-check")).height, plate, detail + " " + name + " moved")
        })
      }
      await ui.click(".ms-check .ms-chip")
      await checked("Ready")
      await audit(".ms-check", detail + " ready")
      await ui.soon(async () => {
        assert.equal((await ui.rect(".ms-check")).height, plate, detail + " ready moved")
      })

      const boundary = (await ui.rect(".ms-boundary")).height
      const opened = passing(
        ".ms-boundary",
        "Running",
        get(".ms-boundary-ledger p:first-child code") + ".textContent",
      )
      await ui.click(".ms-boundary .ms-chip")
      const open = await opened
      assert.equal(open.shown, '{ key: "stripe-prod" }', detail)
      accept(".ms-boundary", detail + " token open", open.stats)
      await show(".ms-boundary", "boundary")
      await token("Released")
      await audit(".ms-boundary", detail + " token closed")
      await ui.soon(async () => {
        assert.equal((await ui.rect(".ms-boundary")).height, boundary, detail + " boundary moved")
      })

      await ui.evaluate(get(".ms-engines h2") + '.scrollIntoView({block:"start",behavior:"instant"})')
      const engines = await ui.rect(".ms-engines")
      await ui.soon(async () => {
        assert.deepEqual(await states(), ["Assigned", "Assigned", "Assigned"], detail)
      })
      const stopping = passing(
        ".ms-engines",
        "Stopped",
        all(".ms-engine-state strong") + ".map(el=>el.textContent)",
      )
      await ui.click(stop)
      const stopped = await stopping
      assert.deepEqual(stopped.shown, ["Stopped", "Stopped", "Stopped"], detail)
      accept(".ms-engines", detail + " stopped", stopped.stats)
      await phase("Restarted")
      await ui.soon(async () => {
        assert.deepEqual(await states(), ["Unassigned", "Assigned", "Assigned"], detail)
        assert.match(await read(ui, ".ms-engines [role=status]"), /runner 2 takes over/)
      })
      await delay(300)
      await audit(".ms-engines", detail + " restarted")
      await ui.soon(async () => {
        assert.equal((await ui.rect(".ms-engines")).height, engines.height, detail + " moved")
      })
      await ui.capture("home-engines-" + size, width, height)
      await ui.click(stop)
      await phase("Running")

      let tall
      for (const [id, label, storage] of targets) {
        await ui.click('[data-tab="' + id + '"]')
        await host(id)
        await ui.soon(async () => {
          assert.equal(await read(ui, '[data-tab="' + id + '"]'), label)
          const code = await read(ui, ".ms-host .ms-passage[data-lit]")
          assert(code.startsWith("const host = ") && code.includes(storage), detail + " " + code)
          assert.equal(await ui.evaluate(`window.__app === ${get(".ms-host-app")}`), true, "App redrawn")
        })
        await audit(".ms-host", detail + " " + id)
        // Every host keeps the same room for its code, so the rows under it hold still.
        const { height: room } = await ui.rect(".ms-host .ms-excerpt")
        tall ??= room
        if (width >= 1280) assert.equal(room, tall, detail + " " + id)
        await ui.evaluate(get(".ms-host h2") + '.scrollIntoView({block:"start",behavior:"instant"})')
        await ui.frames()
        await ui.capture("home-host-" + id + "-" + size, width, height)
      }
      for (const [key, id] of [
        ["ArrowRight", "local"],
        ["ArrowLeft", "aws"],
        ["Home", "local"],
        ["ArrowRight", "docker"],
        ["End", "aws"],
      ] as const) {
        await ui.key(key)
        await host(id)
        await ui.soon(async () => {
          assert.equal(await ui.evaluate("document.activeElement.dataset.tab"), id, detail + " " + key)
        })
      }
      for (const selector of [".ms-host .ms-excerpt pre", ".ms-host .ms-beat-foot a"]) {
        await ui.key("Tab")
        await ui.soon(async () => {
          assert.equal(await ui.evaluate("document.activeElement === " + get(selector)), true, detail)
        })
      }
    }
  }
  // A visitor who asked for less motion gets the same answers with nothing sliding.
  await ui.viewport(1440, 900, "dark", 2)
  await ui.click(".ms-types .ms-chip")
  await drawn("read", true)
  await ui.click(".ms-check .ms-chip")
  await checked("Stuck")
  await ui.click(".ms-boundary .ms-chip")
  await token("Released")
  await ui.click('[data-tab="fly"]')
  await ui.wait(get(".ms-host-swap") + '?.dataset.hostTarget === "fly"')
  await ui.soon(async () => {
    assert.deepEqual(
      await ui.evaluate(
        all(".ms-home *") +
          `.filter(el => {
          const { animationName, transitionDuration } = getComputedStyle(el)
          return animationName !== "none" || transitionDuration.split(",").some(t => parseFloat(t) > 0)
        }).map(el => el.className.baseVal ?? el.className)`,
      ),
      [],
    )
  })
  await ui.click(stop)
  await phase("Restarted")
  await ui.soon(async () => {
    assert.deepEqual(
      await ui.evaluate(
        'performance.getEntriesByType("resource").map(e=>new URL(e.name).pathname).filter(path=>path.startsWith("/api/"))',
      ),
      [],
      "The homepage called a server",
    )
  })
  return {
    samples: samples.length,
    textContrast: Math.min(...samples.map((sample) => sample.textContrast)),
    minTarget: Math.min(...samples.flatMap((sample) => sample.minTarget)),
  }
}

async function checkWaveLessons(ui: UI, chrome: Chrome) {
  const results = []
  for (const [id, beat, actions] of [
    ["state-modeling/compound-states", 3, ["Connect", "DropNetwork", "inside"]],
    ["state-modeling/parallel-states", 3, ["OpenDoor", "Pay", "Reset"]],
    [
      "completion-and-history/deep-history",
      2,
      [
        "Resume",
        "EditWorkspace",
        "BeginEditing",
        "RenameDraft",
        "EditBody",
        "WriteBody",
        "Pause",
        "Resume",
      ],
    ],
    [
      "time/restart-and-cancel",
      2,
      ["BeginWaiting", "CancelDeadline", "1600", "retired", "RestartDeadline"],
    ],
    ["multiplicity/dynamic-family-views", 1, ["finish-guide"]],
  ] as const) {
    await ui.viewport(1440, 900, "dark")
    await chrome.navigate("/docs/" + id)
    await ui.soon(async () => {
      assert.equal(await ui.evaluate(get("[data-lesson]") + ".dataset.lesson"), id)
    })
    if (beat > 1) await ui.click('[data-select-beat="beat-' + beat + '"]')
    await ui.wait(get(".ms-lesson") + '?.dataset.beat === "beat-' + beat + '"')
    if (id === "completion-and-history/deep-history") {
      await ui.wait(`Math.abs(${get("#beat-2")}.getBoundingClientRect().top - ${revealOffset}) < 2`)
      await ui.settleLesson()
      await ui.soon(async () => {
        assert.equal(await read(ui, ".ms-lesson-progress [aria-live]"), "2 of 2")
        const headerBottom = (await ui.rect(".ms-header")).bottom
        const stageTop = (await ui.rect(".ms-lesson-stage-head")).top
        assert(stageTop >= headerBottom, `Stage at ${stageTop} clipped by header at ${headerBottom}`)
      })
    } else {
      await ui.settleLesson()
    }
    const exercise = get('[data-exercise-beat="beat-' + beat + '"]')
    await ui.soon(async () => {
      assert.equal(await ui.evaluate(exercise + ".dataset.passed"), "false")
    })
    for (const action of actions) {
      const button = '.ms-lesson [data-action="' + action + '"]'
      await ui.wait(get(button) + "?.disabled === false")
      await ui.click(button)
    }
    await ui.wait(exercise + '.dataset.passed === "true"')
    await captureThemes(ui, "wave-" + id.split("/")[1], "#beat-" + beat)
    for (const [width, height] of viewports) {
      await ui.viewport(width, height, "dark")
      await ui.soon(async () => {
        assert.equal(
          await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
          0,
          id,
        )
      })
    }
    assert.deepEqual(chrome.exceptions, [])
    results.push({ id, beat, actions })
  }
  return results
}

async function persistenceFold(ui: UI) {
  await ui.viewport(390, 844, "dark")
  return ui.soon(async () => {
    const bottom = (await ui.rect("#order-42 h2")).bottom
    const limit = process.platform === "darwin" ? 810 : 840
    assert(bottom <= limit, "Order below mobile reading budget at " + bottom)
    return bottom
  })
}

async function checkBeatTab(ui: UI) {
  const heading = get('[data-select-beat="beat-3"]')
  assert(await ui.evaluate("document.activeElement === " + heading))
  assert.deepEqual(
    await ui.evaluate(
      all("[data-select-beat]") + ".filter(el => el.tabIndex === 0).map(el => el.dataset.selectBeat)",
    ),
    ["beat-3"],
  )
  await ui.key("Tab")
  await ui.settleLesson()
  assert(await ui.evaluate('document.activeElement.matches(".ms-lesson-tabs [aria-selected=true]")'))
  assert.equal(await ui.evaluate(get(".ms-lesson") + ".dataset.beat"), "beat-3")
  assert.equal(await ui.evaluate("location.hash"), "#beat-3")
  await ui.key("Tab", 8)
  await ui.wait("document.activeElement === " + heading)
}

async function checkStackedReading(ui: UI, chrome: Chrome) {
  for (const [width, height] of [
    [390, 844],
    [568, 320],
  ] as const) {
    await ui.viewport(width, height, "light", 2)
    await chrome.navigate("/docs/start/getting-started")
    await ui.wait(get(".ms-lesson-drawing [data-camera]") + " != null")
    await ui.evaluate(get('[data-select-beat="beat-1"]') + ".focus({preventScroll:true})")
    for (const [key, n] of [
      ["End", 12],
      ["Home", 1],
      ["ArrowDown", 2],
      ["ArrowDown", 3],
      ["ArrowUp", 2],
      ["ArrowDown", 3],
    ] as const) {
      await ui.key(key)
      await ui.wait(
        `document.activeElement.dataset.selectBeat === "beat-${n}" && location.hash === "#beat-${n}"`,
      )
    }
    await ui.settleLesson()
    const header = await ui.rect(".ms-header")
    const stage = await ui.rect(".ms-lesson-stage")
    const progress = await ui.rect(".ms-lesson-progress")
    assert(Math.abs(progress.top - (height === 320 ? header.bottom : stage.bottom)) < 1)
    assert(height - progress.bottom >= 200)
    assert(Math.abs((await ui.rect("#beat-3")).top - progress.bottom) < 1)
    await checkBeatTab(ui)
    await ui.evaluate(get("#beat-4") + '.scrollIntoView({block:"start",behavior:"instant"})')
    await ui.wait(get(".ms-lesson") + '?.dataset.beat === "beat-4"')
    await ui.capture("reading-" + width, width * 2, height * 2)
    if (height > 500) {
      // A focused tab in the pinned stage must not block scrolling back to the first step.
      await ui.evaluate(get('.ms-lesson-tabs [aria-selected="true"]') + ".focus()")
      await ui.evaluate("window.scrollTo(0, 0)")
      await ui.wait(get(".ms-lesson") + '?.dataset.beat === "beat-1"')
    }
  }
}

async function checkImportFold(ui: UI, chrome: Chrome) {
  await chrome.navigate("/docs/start/crash-course")
  await checkDiagramFit(ui, ".ms-lesson-drawing")
  await ui.click(".ms-lesson-preview button")
  const toggle = ".ms-lesson-source .ms-import-fold"
  const expanded = get(toggle) + '.getAttribute("aria-expanded")'
  await ui.evaluate(get(".ms-lesson-source .ms-code-scroll") + ".scrollTop = 0")
  await ui.wait(expanded + ' === "false"')
  const code = get(".ms-lesson-source code")
  assert.match(await ui.evaluate(code + ".querySelector('.ms-source').textContent"), /import \{ … \}/)
  await ui.click(toggle)
  await ui.wait(expanded + ' === "true"')
  await ui.settleLesson()
  const selection = await ui.evaluate(`(() => {
    const range = getSelection()
    range.selectAllChildren(${code})
    const text = range.toString()
    range.removeAllRanges()
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async value => { window.copied = value } } })
    return text
  })()`)
  assert.match(selection, /import \{\n  Activity,/)
  await ui.click(toggle)
  await ui.wait(expanded + ' === "false"')
  await ui.click(".ms-lesson .ms-copy")
  await ui.wait("!!window.copied")
  assert.equal(await ui.evaluate("window.copied"), selection)
  const position = () =>
    ui.evaluate(`(() => {
    const pane = document.querySelector(".ms-lesson-source .ms-code-scroll")
    const row = pane.querySelector("[data-reveal]")
    return { line: Number(row?.dataset.line), top: pane.scrollTop,
      inset: row?.getBoundingClientRect().top - pane.getBoundingClientRect().top,
      padding: parseFloat(getComputedStyle(pane).paddingTop) }
  })()`)
  await scrollToBeat(ui, "#beat-2")
  await ui.settleLesson()
  const later = await position()
  await scrollToBeat(ui, "#beat-1")
  await ui.settleLesson()
  const earlier = await position()
  assert.equal(earlier.line, 10)
  assert(earlier.inset >= 0 && earlier.inset <= earlier.padding + 1, JSON.stringify(earlier))
  assert(later.top > earlier.top, JSON.stringify({ later, earlier }))
}

async function checkActivityError(ui: UI, chrome: Chrome) {
  await chrome.navigate("/docs/side-effects/activity-error")
  const lab = '[data-explorable="activityError"]'
  const click = (id: string) => ui.click(lab + ' [data-command="' + id + '"]')
  const expectText = (text: string) =>
    ui.wait(get(lab + ' [role="status"]') + ".textContent.includes(" + JSON.stringify(text) + ")")
  await expectText("Payment → Charging")
  assert((await ui.rect(lab)).bottom <= 900)
  for (const [id, outcome] of [
    ["rate-limited", "Cooldown.reasonCount: 1"],
    ["card-declined", "NeedsNewCard.code"],
    ["multi-fail", "Cooldown.reasonCount: 2"],
    ["resource-unavailable", "Escalated (terminal)"],
    ["die", "Halted.incidentId"],
    ["mixed", "1: Die"],
  ] as const) {
    await click(id)
    await expectText(outcome)
  }
  await click("on")
  await click("rate-limited")
  await expectText("WaitRetry (Charge.Error held)")
  await click("retry")
  await expectText("Retired · attempt 2")
  await expectText("Payment → Cooldown")
}

async function checkLongPreview(ui: UI, chrome: Chrome) {
  const path = "/docs/recursive-systems/child-lifecycle-and-restart"
  const visible = () =>
    ui.evaluate(`(() => {
    const pane = document.querySelector("[data-long-preview]")
    const {top, bottom} = pane.getBoundingClientRect()
    return [...pane.querySelectorAll("[data-line]")].filter(row => {
      const rect = row.getBoundingClientRect()
      return rect.top >= top && rect.bottom <= bottom
    }).map(row => Number(row.dataset.line))
  })()`)
  await ui.send("Emulation.setScriptExecutionDisabled", { value: true })
  try {
    await chrome.loadDocument(path)
  } finally {
    await ui.send("Emulation.setScriptExecutionDisabled", { value: false })
  }
  await ui.evaluate("document.fonts.ready.then(() => true)")
  await ui.frames()
  assert.notEqual(await ui.evaluate("document.documentElement.dataset.hydrated"), "true")
  const initial = await visible()
  assert.deepEqual(initial, [24, 25, 26, 27, 28, 29, 30, 31, 32])
  await chrome.navigate(path)
  await ui.settleLesson()
  assert.deepEqual(await visible(), initial)
}

async function checkSourceAccess(ui: UI) {
  const token = ".ms-source-rows [data-brush-target]"
  const canvas = get("motive-code-morph")
  assert.equal(await ui.evaluate(canvas + '.getAttribute("aria-hidden")'), "true")
  assert(
    await ui.evaluate(`[${canvas}, ...${canvas}.querySelectorAll("*")].every(el =>
    el.tabIndex < 0 && getComputedStyle(el).pointerEvents === "none")`),
  )
  const { nodes } = await ui.send("Accessibility.getFullAXTree")
  const region = nodes.find((n) => n.role?.value === "region" && n.name?.value === "Source excerpt")
  assert(region)
  const tree = new Map(nodes.map((n) => [n.nodeId, n]))
  function text(node: Protocol.Accessibility.AXNode): string {
    if (!node.ignored && node.role?.value === "StaticText") return node.name?.value
    return (node.childIds ?? []).map((id) => text(tree.get(id)!)).join("")
  }
  const expected = await ui.evaluate(
    all(".ms-source-rows .ms-source") + '.map(el => el.textContent).join("")',
  )
  assert.match(expected, /class Call extends/)
  assert.equal(text(region).replaceAll(/\s/gu, ""), expected.replaceAll(/\s/gu, ""))

  // Begin inside a brushable identifier and drag past its inline boundary.
  const box = await ui.rect(token)
  const start = { x: box.left + 1, y: box.top + box.height / 2 }
  const selected = "Call extends State"
  const end = { x: box.left + (box.width * selected.length) / 4, y: start.y }
  await ui.mouse("mouseMoved", start)
  await ui.wait(get(token) + '.hasAttribute("data-brushed")')
  await ui.mouse("mousePressed", start)
  await ui.mouse("mouseMoved", end, true)
  await ui.mouse("mouseReleased", end)
  assert.equal(await ui.evaluate("getSelection().toString()"), selected)
  await ui.evaluate("getSelection().removeAllRanges(); document.activeElement.blur()")
  await ui.mouse("mouseMoved", { x: 1, y: 1 })
  await ui.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "forced-colors", value: "active" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  })
  await ui.evaluate(get(".ms-lesson-preview .ms-code-scroll") + ".focus({preventScroll:true})")
  await ui.key("Tab")
  await ui.wait(
    get(token) +
      ' === document.activeElement && !!document.querySelector("motive-code-morph [data-brushed]")',
  )
  await ui.capture("forced", 1440, 900)
  const paint = await ui.evaluate(`(() => {
    const node = document.querySelector("motive-code-morph [data-brushed]")
    const style = getComputedStyle(node)
    return { text: node.textContent, adjust: style.forcedColorAdjust,
      ink: style.color, background: style.backgroundColor,
      outline: getComputedStyle(document.activeElement).outlineWidth,
      decoration: getComputedStyle(document.querySelector("motive-code-morph [data-entering]")).textDecorationLine }
  })()`)
  assert.equal(paint.text, "Call")
  assert.equal(paint.adjust, "none")
  assert.notEqual(paint.ink, paint.background)
  assert(parseFloat(paint.outline) >= 2)
  assert.match(paint.decoration, /underline/)
  await ui.evaluate("document.activeElement.blur()")
  await ui.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  })
}

async function checkScrollytelling(ui: UI, chrome: Chrome) {
  const viewport = ".ms-lesson-drawing motive-diagram-viewport"
  const selected = (n: number) =>
    get(".ms-lesson") + '?.dataset.beat === "beat-' + n + '" && location.hash === "#beat-' + n + '"'
  const scroll = async (n: number) => {
    await scrollToBeat(ui, "#beat-" + n)
    await ui.wait(selected(n))
  }
  // Hold the original DOM object across reconciliation. A replacement node
  // with the same markup, a stationary token or a pane fade must all fail.
  const watch = (text: string, after?: string) =>
    ui.evaluate(`(() => {
      const canvas = document.querySelector("motive-code-morph")
      const node = [...canvas.children].find(el => el.textContent === ${JSON.stringify(text)} &&
        (!${JSON.stringify(after)} || el.previousElementSibling?.textContent === ${JSON.stringify(after)}))
      const key = node.dataset.sourceKey
      const frames = new Set()
      let diagramMorph = false, animations = 0, id
      const sample = () => {
        if (canvas.hasAttribute("data-gliding")) frames.add(getComputedStyle(node).transform)
        animations = Math.max(animations, canvas.getAnimations({subtree:true}).length)
        id = requestAnimationFrame(sample)
      }
      sample()
      const observer = new MutationObserver(() => {
        if (document.querySelector(".ms-lesson-drawing [data-diagram-morphing]")) diagramMorph = true
      })
      observer.observe(document, { subtree: true, attributeFilter: ["data-diagram-morphing"] })
      window.motionDone = () => {
        observer.disconnect()
        cancelAnimationFrame(id)
        return { text: node.textContent, retained: node.isConnected &&
          canvas.querySelector('[data-source-key="' + key + '"]') === node,
          frames: frames.size, animations, diagramMorph,
          target: document.querySelector('[data-brush-key="' + key + '"]')?.dataset.brushTarget }
      }
    })()`)
  const finish = async (reduced = false) => {
    await ui.settleLesson()
    const proof = await ui.evaluate("window.motionDone()")
    if (reduced) {
      assert.equal(proof.frames, 0)
      assert.equal(proof.animations, 0)
      assert(!proof.diagramMorph)
    } else assert(proof.retained && proof.frames > 3, JSON.stringify(proof))
    return proof
  }
  const contrast = async () => {
    const stats = await ui.evaluate(
      `(${measure.toString()})(${contrastRatio.toString()}, "motive-code-morph")`,
    )
    assert(stats.textCount > 0 && stats.textContrast >= 4.5, JSON.stringify(stats))
    return stats.textContrast
  }
  await ui.viewport(1440, 900, "light")
  await checkActivityError(ui, chrome)
  await checkLongPreview(ui, chrome)
  await chrome.navigate("/docs/start/getting-started")
  await checkDiagramFit(ui, ".ms-lesson-drawing")
  await ui.evaluate("window.lessonHost = " + get(viewport) + "; true")
  await scroll(2)
  await ui.settleLesson()
  await watch("Call", "class")
  await scroll(3)
  const preview = await finish()
  assert(preview.animations > 0)
  const lightContrast = await contrast()
  await ui.click('[data-action="Connect"]')
  await ui.wait(get('.ms-lesson-drawing [data-state="state:Live"]') + '?.dataset.active === "true"')
  await ui.settleLesson()
  await ui.capture("scrolly-call", 1440, 900)
  await scroll(4)
  await scroll(3)
  await ui.soon(async () => {
    assert.equal(await read(ui, ".ms-lesson-seq"), "#2")
    assert(await ui.evaluate("window.lessonHost === " + get(viewport)))
  })
  await ui.click(".ms-lesson-preview button")
  await ui.settleLesson()
  await watch("CallChart")
  await scroll(4)
  await ui.capture("scrolly-source", 1440, 900)
  const source = await finish()
  await ui.capture("scrolly-source-settled", 1440, 900)
  await checkImportFold(ui, chrome)
  await ui.viewport(1440, 900, "dark")
  await chrome.navigate("/docs/start/getting-started")
  await checkDiagramFit(ui, ".ms-lesson-drawing")
  await scrollToBeat(ui, "#beat-1")
  await ui.settleLesson()
  await watch("<")
  await scroll(2)
  const generic = await finish()
  assert(generic.animations > 0)
  const darkContrast = await contrast()
  await checkSourceAccess(ui)
  await scroll(3)
  await ui.click('[data-action="Connect"]')
  await scroll(6)
  await ui.settleLesson()
  await checkCallRules(ui, 6)
  await watch("HangUp", "(")
  await scroll(7)
  const wrapped = await finish()
  assert.equal(wrapped.target, "transition:Connected.Live#0")
  assert(wrapped.diagramMorph, JSON.stringify(wrapped))
  await checkCallRules(ui, 7)
  await ui.capture("scrolly-wrapped", 1440, 900)
  await watch("HangUp", "(")
  await scroll(8)
  const consolidated = await finish()
  assert.equal(consolidated.target, "transition:Connected#0")
  assert(consolidated.diagramMorph, JSON.stringify(consolidated))
  await checkCallRules(ui, 8)
  const lifted = '.ms-source-rows [data-brush-target="transition:Connected#0"]'
  const pos = await ui.rect(lifted)
  await ui.mouse("mouseMoved", { x: pos.left + pos.width / 2, y: pos.top + pos.height / 2 })
  await ui.wait(
    get('.ms-lesson-drawing [data-route="transition:Connected#0"]') + '?.dataset.emphasis === "primary"',
  )
  await ui.mouse("mouseMoved", { x: 1, y: 1 })
  await ui.wait("!" + get(lifted) + '.hasAttribute("data-brushed")')
  // Reverse an unfinished lift. The first frame after the patch starts
  // at the actual painted point, even though the owner's row has changed.
  const key = await ui.evaluate(get(lifted) + ".dataset.brushKey")
  const visual = get('motive-code-morph [data-source-key="' + key + '"]')
  await ui.evaluate("window.lifted = " + visual + "; true")
  await scroll(7)
  const reversal = await ui.evaluate(`new Promise(resolve => {
    const node = window.lifted
    const before = node.getBoundingClientRect()
    const moving = node.parentElement.hasAttribute("data-gliding")
    const observer = new MutationObserver(() => {
      observer.disconnect()
      requestAnimationFrame(() => {
        const after = node.getBoundingClientRect()
        resolve({ moving, retained: node === ${visual},
          jump: Math.hypot(after.x - before.x, after.y - before.y) })
      })
    })
    observer.observe(document.querySelector(".ms-lesson"), { attributeFilter: ["data-beat"] })
    document.querySelector("[data-next]").click()
  })`)
  assert(reversal.moving && reversal.retained && reversal.jump < 5, JSON.stringify(reversal))
  const landed = (n: number) =>
    ui.wait(
      `Math.abs(document.getElementById("beat-${n}").getBoundingClientRect().top - ${revealOffset}) < 2`,
    )
  await ui.wait(selected(8))
  await landed(8)
  await ui.settleLesson()
  for (const n of [6, 12, 3]) await scroll(n)
  await ui.settleLesson()
  await ui.soon(async () => {
    assert.equal(await read(ui, ".ms-lesson-seq"), "#2")
  })
  await ui.wait(get('.ms-lesson-drawing [data-state="state:Live"]') + '?.dataset.active === "true"')
  await ui.capture("scrolly-return", 1440, 900)
  await ui.click('[data-select-beat="beat-4"]')
  await ui.wait(selected(4))
  await landed(4)
  await ui.settleLesson()
  await ui.soon(async () => {
    assert(await ui.evaluate(selected(4)))
  })
  // Cross every intermediate beat during a long jump from the exercises.
  const jump = '[data-jump="beat-3"]'
  await ui.evaluate(get(jump) + '.scrollIntoView({block:"center",behavior:"instant"})')
  await ui.wait(selected(12))
  await ui.evaluate(`window.beatChanges = []
    new MutationObserver(() => window.beatChanges.push(document.querySelector(".ms-lesson").dataset.beat))
      .observe(document.querySelector(".ms-lesson"), {attributeFilter:["data-beat"]})`)
  await ui.click(jump)
  await landed(3)
  await ui.frames()
  await ui.soon(async () => {
    assert.deepEqual(await ui.evaluate("window.beatChanges"), ["beat-3"])
  })
  await checkBeatTab(ui)
  await ui.key("ArrowRight")
  await landed(4)
  await ui.soon(async () => {
    assert(await ui.evaluate(selected(4)))
  })
  // Verify BrowserRouter stays synchronized with scroll-driven beat changes
  // so re-clicking a previously deep-linked outline item still navigates.
  await chrome.navigate("/")
  await chrome.navigate("/docs/start/getting-started#beat-6")
  await ui.wait(selected(6))
  await landed(6)
  await ui.frames()
  await scroll(1)
  await ui.wait('window.location.hash === "#beat-1"')
  await ui.click(".ms-doc-nav .ms-on-page summary")
  await ui.click('.ms-doc-nav .ms-outline a[href="#beat-6"]')
  await ui.wait(selected(6))
  await ui.settleLesson()
  await ui.soon(async () => {
    assert.equal(await ui.evaluate("window.location.hash"), "#beat-6")
  })
  await scroll(4)
  await ui.settleLesson()
  await ui.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: "dark" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  })
  await watch("class")
  await ui.click("[data-next]")
  await ui.wait(selected(5))
  await landed(5)
  await finish(true)
  await ui.click(".ms-call-action")
  await ui.soon(async () => {
    assert.equal(
      await ui.evaluate("getComputedStyle(" + get(".ms-call-bar") + ").transitionDuration"),
      "0s",
    )
  })
  await ui.click(".ms-call-action")
  await ui.soon(async () => {
    assert.equal(await read(ui, ".ms-call strong"), "Muted · Mic off")
    assert(await ui.evaluate(get(".ms-call-action") + ".disabled"))
  })
  await ui.click('[data-action="HangUp"]')
  await ui.soon(async () => {
    assert.equal(await read(ui, ".ms-lesson-status [data-outcome]"), "Refused")
  })
  assert.deepEqual(chrome.exceptions, [])
  return { preview, source, generic, wrapped, consolidated, reversal, lightContrast, darkContrast }
}

async function checkCallRules(ui: UI, n: number) {
  const [mode, owners] = (
    [
      ["duplicate", ["Live", "Muted"]],
      ["wrapped", ["Connected.Live", "Connected.Muted"]],
      ["consolidated", ["Connected"]],
    ] as const
  )[n - 6]!
  await ui.wait(get("[data-morph-state]") + '?.dataset.morphState === "' + mode + '"')
  await ui.soon(async () => {
    assert.deepEqual(
      await ui.evaluate(
        all(".ms-lesson-preview [data-source-key]") +
          `.flatMap((token,i,tokens) =>
        token.textContent === "HangUp" && tokens[i-2]?.textContent === "on"
          ? [tokens.slice(i-2,i+4).map(el=>el.textContent).join("")] : [])`,
      ),
      owners.map(() => "on(HangUp,Idle)"),
    )
  })
  for (const owner of owners) {
    const id = "transition:" + owner + "#0"
    const token = get('.ms-source-rows [data-brush-target="' + id + '"]')
    const route = get('.ms-lesson-drawing [data-route="' + id + '"]')
    const anchor = get('.ms-lesson-drawing [data-anchor="' + id + '"]')
    await ui.evaluate(token + ".focus({preventScroll:true})")
    await ui.wait(route + '?.dataset.emphasis === "primary"')
    await ui.evaluate(token + ".blur()")
    await ui.wait("!" + token + '.hasAttribute("data-brushed")')
    await ui.evaluate(anchor + ".focus({preventScroll:true})")
    await ui.wait(token + '.hasAttribute("data-brushed")')
    await ui.evaluate(anchor + ".blur()")
    await ui.wait("!" + token + '.hasAttribute("data-brushed")')
  }
}

async function checkCallMonitor(ui: UI) {
  const levels = []
  for (const [level, reading, next] of [
    ["Idle", "Standby", "Connect"],
    ["Live", "-12 dB", "Mute"],
    ["Muted", "Mic off", "HangUp"],
    ["Idle", "Standby", "Connect"],
  ] as const) {
    if (levels.length) await ui.click(".ms-call-action")
    await ui.wait(get(".ms-call") + '?.dataset.level === "' + level + '"')
    await ui.soon(async () => {
      assert.equal(await read(ui, ".ms-call strong"), level + " · " + reading)
      assert.equal(await ui.evaluate(get(".ms-call-action") + ".dataset.callAction"), next)
      assert.equal(await ui.evaluate("!!" + get(".ms-call-slash")), level === "Muted")
      const heights = await ui.evaluate(
        all(".ms-call-bar") + '.map(bar=>Number(bar.getAttribute("height")))',
      )
      assert(heights.length > 1)
      assert.equal(Math.max(...heights), level === "Live" ? 30 : 2)
    })
    const leaf = level === "Idle" ? level : "Connected." + level
    await ui.wait(
      get('.ms-lesson-drawing [data-state="state:' + leaf + '"]') + '?.dataset.active === "true"',
    )
    if (levels.length < 3) await captureThemes(ui, "tactile-call-" + level.toLowerCase(), "#beat-8")
    levels.push(level)
  }
  return levels
}

async function checkCallProgram(ui: UI) {
  const log = '[role="log"][aria-label="Effect log"]'
  const status = '.ms-lesson-status [role="status"]'
  async function run() {
    await ui.click('[data-action="run"]')
    return ui.soon(async () => {
      assert.equal(await read(ui, status), "Step #2 · Handled")
      assert.equal(await ui.evaluate(all(log + " time") + ".length"), 1)
      assert.match(await read(ui, log + " time"), /^\d{2}:\d{2}:\d{2}\.\d{3} UTC$/)
      assert.equal(await read(ui, log + " code"), '["","Idle"] Handled ["","Connected","Connected.Live"]')
      const fiber = await read(ui, log + " span")
      assert.match(fiber, /^INFO · Fiber #\d+$/)
      return fiber
    })
  }
  const first = await run()
  await ui.click('[data-action="Mute"]')
  await ui.soon(async () => {
    assert.equal(await read(ui, status), "Step #3 · Handled")
    assert.equal(await ui.evaluate(get(".ms-call") + ".dataset.level"), "Muted")
    assert.equal(await read(ui, log + " span"), first)
  })
  assert.notEqual(await run(), first)
  await ui.click(".ms-lesson-status .ms-reset")
  await ui.soon(async () => {
    assert.equal(await read(ui, ".ms-lesson-seq"), "#1")
    assert.equal(await read(ui, log), "Run the program to see the Effect log.")
  })
}

async function checkCall(ui: UI) {
  const stages = []
  const selected = ".ms-lesson-beats [data-selected=true]"
  const hint = "#beat-3 .ms-lesson-note"
  const active = (path: string) =>
    get('.ms-lesson-drawing svg [data-state="state:' + path + '"]') + '?.dataset.active === "true"'
  await ui.evaluate(get(".ms-lesson") + '.scrollIntoView({block:"start",behavior:"instant"})')
  await ui.frames()
  for (let n = 1; n <= 12; n++) {
    if (n > 1) await ui.click(".ms-lesson [data-next]")
    const id = "beat-" + n
    await ui.wait(get(".ms-lesson") + '?.dataset.beat === "' + id + '"')
    const program = "call-" + String(n).padStart(2, "0")
    await ui.soon(async () => {
      assert.equal(await ui.evaluate(get(selected) + ".id"), id)
      assert.equal(await ui.evaluate(get(".ms-lesson-playground") + ".search"), "?example=" + program)
    })
    await ui.wait('!!document.querySelector(".ms-lesson-drawing svg[data-motive-diagram]")')
    if (n <= 2) {
      await ui.soon(async () => {
        assert.equal(await read(ui, ".ms-call strong"), n === 1 ? "Call · Ready" : "Idle · Standby")
        assert(await ui.evaluate(get(".ms-call-action") + ".disabled"))
      })
    }
    if (n === 3) {
      await ui.soon(async () => {
        assert.match(await read(ui, hint), /Send Connect/)
        assert(await ui.evaluate(active("Idle")))
        assert.equal(await read(ui, ".ms-lesson-seq"), "#1")
      })
      await ui.click('[data-action="Connect"]')
      await ui.soon(async () => {
        assert.match(await read(ui, hint), /once more/)
        assert(await ui.evaluate(active("Live")))
        assert.equal(await read(ui, ".ms-lesson-status [data-outcome]"), "Handled")
        assert.equal(await read(ui, ".ms-lesson-seq"), "#2")
      })
      await ui.click('[data-action="Connect"]')
      await ui.soon(async () => {
        assert.match(await read(ui, hint), /refused/)
        assert.equal(await read(ui, ".ms-lesson-status [data-outcome]"), "Refused")
        assert.equal(await read(ui, ".ms-lesson-seq"), "#2")
        assert(await ui.evaluate(active("Live")))
        assert.equal(await ui.evaluate(get('[data-exercise-beat="beat-3"]') + ".dataset.passed"), "true")
      })
    }
    if (n >= 6 && n <= 8) await checkCallRules(ui, n)
    const monitor = n === 8 ? await checkCallMonitor(ui) : undefined
    if (n === 6) {
      await ui.click('[data-action="Connect"]')
      await ui.click('[data-action="Mute"]')
      await ui.soon(async () => {
        assert(await ui.evaluate(active("Muted")))
      })
      await scrollToBeat(ui, "#beat-6")
      const diff = ".ms-lesson-preview [data-changed] .ms-source"
      await ui.soon(async () => {
        assert.match(
          await ui.evaluate(all(diff) + '.map(line=>line.textContent).join(" ")'),
          /on\(Unmute, Live\)/,
        )
      })
      for (const target of [".ms-lesson-drawing svg[data-motive-diagram]", diff]) {
        await ui.soon(async () => {
          const rect = await ui.rect(target)
          assert(
            rect.top >= (await ui.rect(".ms-header")).bottom && rect.bottom <= 900,
            target + " outside the viewport",
          )
        })
      }
      await ui.settleLesson()
      await checkDiagramFit(ui, ".ms-lesson-drawing")
      await photo(ui, "getting-started-call-beat6")
      await ui.click(".ms-lesson-preview button")
      await ui.soon(async () => {
        assert.equal(await ui.evaluate(get(".ms-lesson-panel") + ".dataset.panel"), "Source")
      })
      await ui.click(".ms-lesson-tabs button:last-child")
      await ui.soon(async () => {
        assert.match(await read(ui, ".ms-lesson-evidence"), /Connect.*Mute/s)
      })
      await ui.click(".ms-lesson-tabs button:first-child")
    }
    if (n === 12) await checkCallProgram(ui)
    stages.push({ id, program, monitor, title: await read(ui, selected + " h2") })
  }
  await ui.soon(async () => {
    assert.equal(await ui.evaluate(get(".ms-lesson [data-next]") + ".disabled"), true)
  })
  await ui.click('[data-select-beat="beat-6"]')
  await ui.wait(active("Muted"))
  await ui.click(".ms-lesson-playground")
  return stages
}

async function checkSearch(ui: UI, chrome: Chrome) {
  await ui.viewport(1440, 900, "dark")
  await chrome.navigate("/")
  const lessonRequests = String.raw`performance.getEntriesByType("resource").map(e=>new URL(e.name).pathname).filter(path=>/\/chunks\/(call|checkout|atomic|guards|queries|resources|activities|migrations|persistence|deployment)-/.test(path))`
  await ui.soon(async () => {
    assert.deepEqual(await ui.evaluate(lessonRequests), [])
    assert.equal(
      await ui.evaluate(
        `performance.getEntriesByType("resource").some(e=>e.name.endsWith("/assets/${names["search-index.json"]}"))`,
      ),
      false,
    )
  })
  await ui.key("k", 4)
  await ui.wait('document.activeElement?.matches(".ms-palette[open] [role=combobox]")')
  await ui.send("Input.insertText", { text: "Query.option" })
  const target = "/docs/data-and-queries/query-option#strict-vs-optional"
  const result = '.ms-palette [role=option][data-href="' + target + '"]'
  await ui.wait(get(result + " .ms-palette-excerpt mark") + '?.textContent === "Query.option"')
  await ui.wait(
    `performance.getEntriesByType("resource").some(e=>e.name.endsWith("/assets/${names["search-index.json"]}"))`,
  )
  const { detail, excerpt } = await ui.soon(async () => {
    const detail = await read(ui, result + " .ms-palette-detail")
    const excerpt = await read(ui, result + " .ms-palette-excerpt")
    assert.equal(detail, "Typestate Queries · Docs")
    assert.match(excerpt, /requires proof/)
    assert.equal(
      await ui.evaluate(
        all(".ms-palette [role=option]") +
          '.filter(el=>el.textContent.includes("Strict reads vs. Query.option")).length',
      ),
      1,
    )
    assert.match(excerpt, /Query\.option\(Assigned\)/)
    assert.doesNotMatch(excerpt, /`|import |export |yield\*/)
    assert.equal(await ui.evaluate(get(".ms-palette [role=option]") + ".dataset.href"), target)
    return { detail, excerpt }
  })
  await ui.rect(result + " mark")
  await ui.soon(async () => {
    assert.deepEqual(await ui.evaluate(lessonRequests), [])
  })
  await photo(ui, "search-modal")
  await ui.click(result)
  await ui.wait('location.pathname + location.hash === "' + target + '"')
  await ui.wait(get("#strict-vs-optional [data-explorable=absence-lab]") + " !== null")
  const loaded = await ui.soon(async () => {
    const loaded = await ui.evaluate(lessonRequests)
    assert.equal(loaded.length, 1)
    assert.match(loaded[0], /\/queries-/)
    return loaded
  })
  // Published crash anchors are now article sections. Keep search and
  // same-page beat replacement coverage on a lesson with a live cursor.
  const recovery = "/docs/run-and-observe/persistence-and-recovery#beat-2"
  await ui.key("k", 4)
  await ui.wait('document.activeElement?.matches(".ms-palette[open] [role=combobox]")')
  await ui.send("Input.insertText", { text: "Crash after commit, before delivery" })
  await ui.click('.ms-palette [role=option][data-href="' + recovery + '"]')
  await ui.wait('location.pathname + location.hash === "' + recovery + '"')
  await ui.rect("#beat-2 [data-explorable=crash-boundary]")
  const beatTarget = "/docs/run-and-observe/model-checking#beat-2"
  async function searchBeat() {
    await ui.key("k", 4)
    await ui.wait('document.activeElement?.matches(".ms-palette[open] [role=combobox]")')
    await ui.send("Input.insertText", { text: "Keep the witness" })
    const hit = '.ms-palette [role=option][data-href="' + beatTarget + '"]'
    await ui.wait(get(hit) + '?.getAttribute("aria-selected") === "true"')
    await ui.key("Enter")
  }
  await searchBeat()
  const entries: { step: string; beat: string; index: number; key: string }[] = []
  async function entry(step: string, beat: string) {
    await ui.wait(`location.hash === "#${beat}" && ${get(".ms-lesson")}?.dataset.beat === "${beat}"`)
    await ui.frames()
    const state = await ui.soon(async () => {
      assert.equal(
        await ui.evaluate("location.pathname + location.hash"),
        beatTarget.replace("beat-2", beat),
      )
      assert.equal(await ui.evaluate(get('[aria-current="step"]') + ".dataset.selectBeat"), beat)
      const state = await ui.evaluate(`({
      index: history.state["effect/ui"].index, key: history.state["effect/ui/scroll"]
    })`)
      assert(Number.isInteger(state.index) && state.key)
      return state
    })
    entries.push({ step, beat, ...state })
    return state
  }
  const first = await entry("search", "beat-2")
  const length = await ui.evaluate("history.length")
  await ui.click('[data-select-beat="beat-1"]')
  assert.deepEqual(await entry("replace", "beat-1"), first)
  await ui.soon(async () => {
    assert.equal(await ui.evaluate("history.length"), length)
  })
  await searchBeat()
  const second = await entry("search again", "beat-2")
  assert.equal(second.index, first.index + 1)
  assert.notEqual(second.key, first.key)
  await ui.evaluate("history.back()")
  assert.deepEqual(await entry("back", "beat-1"), first)
  await ui.evaluate("history.forward()")
  assert.deepEqual(await entry("forward", "beat-2"), second)
  await ui.click(".ms-lesson [data-prev]")
  assert.deepEqual(await entry("previous", "beat-1"), second)
  await ui.click(".ms-lesson [data-next]")
  assert.deepEqual(await entry("next", "beat-2"), second)
  await chrome.navigate()
  assert.deepEqual(await entry("reload", "beat-2"), second)
  await ui.click(".ms-lesson-sidebar .ms-on-page summary")
  await ui.click('.ms-lesson-sidebar .ms-outline a[href="#beat-1"]')
  assert.equal((await entry("outline", "beat-1")).index, second.index + 1)
  await ui.click('.ms-lesson-sidebar .ms-outline a[href="#the-three-answers"]')
  await ui.wait('location.hash === "#the-three-answers"')
  await ui.soon(async () => {
    const prose = await ui.rect("#the-three-answers")
    assert(prose.top >= (await ui.rect(".ms-header")).bottom && prose.top < 900)
    assert.equal(await ui.evaluate(get(".ms-lesson") + ".dataset.beat"), "beat-1")
  })
  await ui.click("[data-theme-toggle]")
  await ui.wait(get("[data-lesson]") + '?.dataset.polarity === "light"')
  await ui.soon(async () => {
    assert.equal(await ui.evaluate('localStorage.getItem("motive-site:theme")'), "light")
  })
  await ui.evaluate('localStorage.removeItem("motive-site:theme")')
  return { target, detail, excerpt, loaded, entries }
}

async function checkMobileEvidence(
  ui: UI,
  chrome: Chrome,
  path: string,
  name: string,
  width: number,
  height: number,
  input: string,
) {
  await ui.viewport(width, height, "dark")
  await chrome.navigate(path)
  const more = get(".ms-more-reads")
  await ui.wait(more + "?.checkVisibility()")
  await ui.evaluate("document.fonts.ready.then(() => true)")
  await ui.frames()
  await ui.evaluate(get(".ms-lesson") + '.scrollIntoView({block:"start",behavior:"instant"})')
  await ui.evaluate(`{ const panel = ${get(".ms-lesson-panel")}; panel.scrollTop = panel.scrollHeight }`)
  await ui.frames()
  const { x, y, extra } = await ui.soon(async () => {
    const button = await ui.rect(".ms-more-reads")
    const x = button.left + button.width / 2
    const y = button.top + button.height / 2
    const extra = Number((await read(ui, ".ms-more-reads")).match(/^\+(\d+)/)[1])
    const header = await ui.rect(".ms-header")
    const tabs = await ui.rect(".ms-lesson-tabs")
    const panel = await ui.rect(".ms-lesson-panel")
    assert(extra > 0)
    assert(tabs.top >= header.bottom && tabs.bottom <= panel.top)
    assert(button.top >= panel.top && button.bottom <= panel.bottom)
    assert(await ui.evaluate(`document.elementFromPoint(${x},${y}) === ${more}`))
    return { x, y, extra }
  })
  const visible = await ui.evaluate(
    all(".ms-lesson-configuration .ms-lesson-readouts dt") + ".map(el => el.textContent)",
  )
  assert.equal(visible.length, 6)
  assert.equal(extra, 4)
  const file = name + "-" + width + "x" + height
  const capture = async (when: string) => {
    if (input !== "tap") return
    const directory = join(captureDir, "evidence")
    await mkdir(directory, { recursive: true })
    await ui.capture(file + "-" + when, width, height, directory)
  }
  await capture("before")
  if (input === "tap") {
    await ui.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] })
    await ui.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  } else {
    await ui.evaluate(more + ".focus()")
    await ui.key(input === "Space" ? " " : input)
  }
  await ui.wait(get(".ms-lesson-panel") + '?.dataset.panel === "Evidence"')
  // Wait for smooth scrolling to finish, including the no-motion case.
  let previous: number | undefined
  let stable = 0
  await until("Evidence scroll settled", async () => {
    await ui.frames()
    const current = await ui.evaluate("scrollY")
    stable = current === previous ? stable + 1 : 0
    previous = current
    return stable >= 3
  })
  const tab = '.ms-lesson-tabs [aria-selected="true"]'
  const result = await ui.soon(async () => {
    assert.equal(await read(ui, tab), "Evidence")
    assert(await ui.evaluate("document.activeElement === " + get(tab)))
    const header = (await ui.rect(".ms-header")).bottom
    const focus = await ui.rect(tab)
    const panel = await ui.rect(".ms-lesson-panel")
    const rows = await ui.evaluate(
      all(".ms-lesson-evidence .ms-lesson-readouts > div") +
        `.filter(el => !${JSON.stringify(visible)}.includes(el.querySelector("dt").textContent)).map(el => {
    const {top,bottom,left,width} = el.getBoundingClientRect()
    return {label:el.querySelector("dt").textContent,top,bottom,
      visible:el.checkVisibility() && el.contains(document.elementFromPoint(left + width/2, (top+bottom)/2))}
  })`,
    )
    const result = { file, input, header, focus: [focus.top, focus.bottom], rows }
    assert(
      focus.top >= header && focus.bottom <= height,
      "Evidence focus outside sticky-header clearance " + JSON.stringify(result),
    )
    assert.equal(rows.length, extra)
    for (const row of rows)
      assert(
        row.visible &&
          row.top >= Math.max(header, panel.top) &&
          row.bottom <= Math.min(height, panel.bottom),
        "Evidence readout clipped " + JSON.stringify(result),
      )
    return result
  })
  await capture("after")
  return result
}

async function checkWorkbenchFocus(ui: UI, chrome: Chrome) {
  const controls: {
    theme: string
    key: string
    name: string
    top: number
    bottom: number
    header: number
    height: number
    visible: boolean
  }[] = []
  for (const [width, height] of [
    [320, 700],
    [390, 844],
  ] as const) {
    for (const theme of themes) {
      await ui.viewport(width, height, theme)
      await chrome.navigate("/workbench")
      await ready(ui, "incident", "incident-42-v1", 5)
      await ui.wait('document.documentElement.dataset.polarity === "' + theme + '"')
      const scenarios = ["Incident", "Ticket", "Desk", "Lost Reply", "Reset instance"]
      const status = ["Model", "Observed", "Send"]
      async function capture(name: string) {
        const file = name + "-320x700"
        if (width !== 320 || theme !== "dark" || saved.includes(file + ".png")) return
        await ui.capture(file, width, height, captureDir)
        saved.push(file + ".png")
      }
      async function traverse(expected: string[], reverse = false) {
        for (let i = 0; i < 64 && expected.length; i++) {
          await ui.key("Tab", reverse ? 8 : 0)
          const control = await ui.evaluate(`(() => {
            const el = document.activeElement
            if (el.matches(".mw-diary")) return { name: "Diary" }
            if (!el.matches(".site-scenario-bar button, .mw-status-actions button")) return null
            const { top, bottom, left, width } = el.getBoundingClientRect()
            const x = left + width / 2, y = (top + bottom) / 2
            const hit = document.elementFromPoint(x, y)
            const name = el.closest(".site-scenario-bar") ? el.textContent.trim() : el.textContent.trim().split(" ")[0]
            return { name, width: innerWidth, height: innerHeight,
              header: document.querySelector(".ms-header").getBoundingClientRect().bottom,
              top, bottom, x, y, visible: hit?.closest("button") === el, hit: hit?.localName }
          })()`)
          if (!control) continue
          assert.equal(control.name, expected.shift())
          if (control.name === "Diary") continue
          const step = { theme, key: reverse ? "Shift+Tab" : "Tab", ...control }
          assert(
            control.top >= control.header && control.bottom <= control.height && control.visible,
            "Occluded Workbench focus " + JSON.stringify(step),
          )
          controls.push(step)
          if (reverse && control.name === "Reset instance") await capture("workbench-reset-shift-tab")
          if (!reverse && control.name === "Send") await capture("workbench-send")
        }
        assert.deepEqual(expected, [], "Tab did not reach the Workbench controls")
      }
      await traverse([...scenarios, "Model"])
      await traverse(scenarios.toReversed(), true)
      // Step out of the bar so Incident receives forward focus too.
      await ui.key("Tab", 8)
      await traverse([...scenarios, ...status, "Diary"])
      await traverse([...scenarios, ...status].reverse(), true)
    }
  }
  return controls
}

async function checkLessonHistory(ui: UI, chrome: Chrome) {
  await ui.viewport(1440, 900, "dark")
  const entries: { move: string; url: string; beat: string; selected: string; link: string }[] = []
  for (const [path, prefix, step, action, event, outcome] of [
    ["/docs/start/getting-started", "call", 6, "Connect", "Connect", "Handled"],
    ["/docs/run-and-observe/model-checking", "model-checking", 2, "Charge.Done", "resolve Charge", "Step"],
  ] as const) {
    async function check(move: string, index: number) {
      const hash = index === 1 ? "" : "#beat-" + index
      await ui.wait("location.hash === " + JSON.stringify(hash))
      await ui.frames()
      const entry = await ui.soon(async () => {
        const entry = await ui.evaluate(`({
        url: location.pathname + location.search + location.hash,
        beat: document.querySelector(".ms-lesson").dataset.beat,
        selected: document.querySelector('[aria-current="step"]').dataset.selectBeat,
        link: document.querySelector(".ms-lesson-playground").getAttribute("href")
      })`)
        assert.deepEqual(
          entry,
          {
            url: path + hash,
            beat: "beat-" + index,
            selected: "beat-" + index,
            link: "/playground?example=" + prefix + "-0" + index,
          },
          "Lesson history " + move + " " + JSON.stringify(entry),
        )
        return entry
      })
      entries.push({ move, ...entry })
    }
    await chrome.navigate(path)
    await check("open", 1)
    await ui.click(".ms-lesson-sidebar .ms-on-page summary")
    await ui.click('.ms-lesson-sidebar .ms-outline a[href="#beat-' + step + '"]')
    await check("outline", step)
    // Re-centering a sticky stage can scroll back into the preceding beat.
    await ui.wait(
      get("#beat-" + step) + ".getBoundingClientRect().top <= Math.min(240, innerHeight * 0.27)",
    )
    await ui.click('[data-action="' + action + '"]')
    await ui.soon(async () => {
      assert.equal(await ui.evaluate(get(".ms-lesson") + ".dataset.beat"), "beat-" + step)
      assert.equal(await read(ui, ".ms-lesson-seq"), "#2")
    })
    await ui.evaluate("history.back()")
    await check("back", 1)
    await ui.evaluate("history.forward()")
    await check("forward", step)
    await ui.soon(async () => {
      assert.equal(await read(ui, ".ms-lesson-seq"), "#2")
    })
    await ui.click(".ms-lesson-tabs button:last-child")
    await ui.soon(async () => {
      assert.equal(await read(ui, ".ms-lesson-trace li:last-child code"), event)
      assert.equal(await read(ui, ".ms-lesson-trace li:last-child [data-outcome]"), outcome)
    })
    await ui.evaluate("history.back()")
    await check("back again", 1)
    await chrome.navigate()
    await check("reload", 1)
  }
  return entries
}

async function checkRead(ui: UI, chrome: Chrome) {
  await ui.viewport(1440, 900, "dark")
  await chrome.navigate("/docs/resource-boundaries/scoped-acquisition-and-release#beat-2")
  await ui.wait(get("#beat-2") + ".getBoundingClientRect().top <= Math.min(240, innerHeight * 0.27)")
  await ui.wait(all(".ms-prose td code") + ".every(el => el.getClientRects().length === 1)")
  const grant = '[data-explorable="DraftGrants"]'
  const desk = '[data-explorable="DraftPublication"]'
  const step = async (lab: string, id: string, expected: string) => {
    await ui.click(lab + ' [data-command="' + id + '"]')
    return ui.soon(async () => {
      const text = await read(ui, lab + " .sd-result")
      assert(text.includes(expected), text)
      return text
    })
  }
  const results: Record<string, string> = {}
  for (const [id, expected] of [
    ["cancel", "Cancelled"],
    ["complete", "Succeeded"],
    ["crash", "Lost on crash"],
  ] as const) {
    await step(grant, "acquire", "Acquired")
    if (id === "cancel") await photo(ui, "resources-in-flight")
    const result = await step(grant, id, expected)
    results[id] = result
    if (id === "cancel") await photo(ui, "resources-cancelled")
    assert(!result.includes("Running"))
    await step(grant, "replay", "duplicate ignored")
    await step(grant, "reset", "Absent")
  }
  const missing = await step(grant, "missing", "Unavailable")
  assert(!missing.includes("Running"))
  results.missing = missing
  await step(grant, "replay", "duplicate ignored")
  results.abandon = await step(desk, "stage", "abandon")
  results.reject = await step(desk, "reject", "Blocked")
  results.publish = await step(desk, "publish", "Erased by Acknowledge")
  results.stale = await step(desk, "stale", "older write ignored")
  return results
}

async function checkCouncil(ui: UI, chrome: Chrome) {
  await ui.viewport(1280, 800, "light")
  await chrome.navigate("/docs/resource-boundaries/scoped-acquisition-and-release")
  await ui.frames()
  await ui.rect('[data-explorable="DraftGrants"]')
  await ui.capture("resource-preview")
  const rail = ".ms-lesson-sidebar"
  for (const id of [
    "actions/entry",
    "multiplicity/dynamic-family-views",
    "observability/explorer",
    "lint/overview",
  ]) {
    const path = "/docs/" + id
    await ui.evaluate(get(rail + ' a[href="' + path + '"]') + ".click()")
    await ui.wait(get("[data-lesson]") + "?.dataset.lesson===" + JSON.stringify(id))
    await ui.frames()
    await ui.soon(async () => {
      const current = await ui.rect(rail + " [aria-current=page]")
      const bounds = await ui.rect(rail)
      assert(current.top >= bounds.top && current.bottom <= bounds.bottom, path)
    })
  }
  await ui.capture("sidebar-lint")
  await ui.viewport(1440, 900, "light")
  await chrome.navigate("/docs/deployment")
  await ui.evaluate(get(".ms-iae") + '.scrollIntoView({block:"center",behavior:"instant"})')
  await ui.frames()
  await ui.capture("deployment-plan")
  await captureThemes(ui, "deployment-plan", ".ms-iae")
  await ui.viewport(1440, 900, "light")
  await ui.soon(async () => {
    assert((await ui.rect(".ms-iae")).width > 1050)
    assert.equal(await ui.evaluate("new Set(" + all("[data-iae-tab]") + ".map(b=>b.offsetTop)).size"), 1)
  })
  await chrome.navigate("/docs/start/getting-started")
  await ui.evaluate("scrollBy(0,300)")
  await ui.frames()
  await ui.soon(async () => {
    assert.equal((await ui.rect(".ms-lesson-progress")).top, (await ui.rect(".ms-header")).bottom)
  })
  await checkPagerOverlay(ui)
  await ui.capture("sticky-pager")
  await ui.viewport(390, 844, "dark")
  await chrome.navigate("/workbench")
  await ui.wait('!!document.querySelector(".mw-status .mw-badge")')
  await ui.soon(async () => {
    assert.equal(
      await ui.evaluate(
        all('.motive-wb .mw-badge[data-live="true"]') + ".filter(b=>b.checkVisibility()).length",
      ),
      1,
    )
  })
  await ui.wait('!!document.querySelector(".motive-wb [data-camera]")')
  await ui.capture("workbench-live")
}

async function checkCurriculum(ui: UI, chrome: Chrome) {
  await ui.viewport(1440, 900, "dark")
  await ui.wait(get(".motive-wb") + '.dataset.motivePolarity === "dark"')
  const diagrams: Record<string, string[]> = { workbench: await checkDiagramFit(ui, ".site-workbench") }
  const sidebar: Record<string, { top: number; bottom: number; scroll: number }> = {}
  const mobileEvidence = []
  const inactiveContrast: Record<string, number> = {}
  const zoom: Record<string, number> = {}
  let persistenceBottom
  await cover(ui, "workbench")
  await chrome.navigate("/")
  await cover(ui, "home")
  await ui.click('.ms-nav a[href="/docs"]')
  await ui.wait(get(".ms-curriculum") + " !== null")
  const rail = ".ms-lesson-sidebar motive-doc-sections"
  await ui.soon(async () => {
    const links: string[] = await ui.evaluate(all(".ms-guide-list a") + ".map(el => el.pathname)")
    assert.equal(new Set(links.filter((path) => path.split("/").length === 4)).size, 116)
    for (const path of flagships.keys()) assert(links.includes(path), path)
    assert.equal(
      await ui.evaluate(all(".ms-lesson-sidebar motive-doc-sections [data-section] > h2 > a") + ".length"),
      26,
    )
    assert.equal(await ui.evaluate(all(rail + " > [data-section]") + ".length"), 26)
    assert.equal(await ui.evaluate(all(rail + " .ms-upcoming") + ".length"), 0)
  })
  await ui.viewport(390, 844, "dark")
  await ui.click(".ms-lesson-drawer > summary")
  await ui.click('.ms-lesson-drawer a[href="/docs/start/getting-started"]')
  await ui.wait(get(".ms-lesson") + '?.dataset.beat === "beat-1"')
  await ui.evaluate(get(".ms-lesson") + '.scrollIntoView({block:"start",behavior:"instant"})')
  await ui.click(".ms-lesson [data-next]")
  await ui.click(".ms-lesson-tabs button:nth-child(2)")
  await ui.rect(".ms-lesson-source [data-changed]")
  await ui.click(".ms-lesson-tabs button:last-child")
  await ui.rect(".ms-lesson-evidence")
  await ui.viewport(1440, 900, "dark")
  for (const [path, [name, count]] of flagships) {
    await chrome.navigate(path)
    await ui.soon(async () => {
      assert.equal(await ui.evaluate(get("[data-lesson]") + ".dataset.lesson"), path.slice(6))
      assert.equal(await ui.evaluate(all("[data-select-beat]") + ".length"), count)
      assert.equal(await ui.evaluate(all(".ms-exercises li") + ".length > 0"), count > 0)
      assert((await ui.evaluate(get(".ms-lesson-sidebar [aria-current=page]") + ".pathname")) === path)
    })
    if (["persistence", "deployment"].includes(name)) {
      // The sidebar scrolls to the current lesson a moment after the page hydrates.
      await ui.wait(get(".ms-lesson-sidebar") + ".scrollTop > 0")
      const current = await ui.soon(async () => {
        const rail = await ui.rect(".ms-lesson-sidebar")
        const current = await ui.rect(".ms-lesson-sidebar [aria-current=page]")
        assert(current.top >= rail.top && current.bottom <= Math.min(rail.bottom, 900), path)
        return current
      })
      sidebar[name] = {
        top: current.top,
        bottom: current.bottom,
        scroll: await ui.evaluate(get(".ms-lesson-sidebar") + ".scrollTop"),
      }
    }
    if (name === "guards") {
      await checkGuardLabs(ui)
      await cover(ui, name)
      continue
    }
    if (name === "deployment") {
      await cover(ui, name)
      await ui.rect('[data-explorable="gateway-boundary"]')
      continue
    }
    if (name === "persistence") {
      await ui.rect('#beat-2 [data-explorable="crash-boundary"]')
      persistenceBottom = await persistenceFold(ui)
      await ui.viewport(1440, 900, "dark")
      await cover(ui, name)
      continue
    }
    if (name === "queries") {
      const lab = '[data-explorable="absence-lab"]'
      assert((await ui.rect(lab)).bottom <= 900)
      await cover(ui, name)
      const result = lab + ' [data-read="optionalAssignee"] code'
      for (const [step, expected] of [
        ["Start", "Some(None)"],
        ["Assign", 'Some(Some("Sam"))'],
        ["Pause", "None"],
        ["Resume", 'Some(Some("Sam"))'],
        ["Resolve", "None"],
        ["Assign", 'Some(Some("Sam"))'],
      ] as const) {
        await ui.click(lab + ' [data-command="' + step + '"]')
        await ui.soon(async () => assert.equal(await read(ui, result), expected))
      }
      continue
    }
    if (name === "resources") {
      await cover(ui, name)
      // Keep the overflow-readout checks on a stepped lesson with ten readings.
      for (const [width, height] of [
        [390, 844],
        [320, 700],
      ] as const)
        for (const input of ["tap", "Enter", "Space"])
          mobileEvidence.push(
            await checkMobileEvidence(
              ui,
              chrome,
              "/docs/multiplicity/keys-and-incarnation-identity",
              "keys",
              width,
              height,
              input,
            ),
          )
      await ui.viewport(1440, 900, "dark")
      continue
    }
    if (name === "atomic-states") {
      await checkAtomicLabs(ui)
      await cover(ui, name)
      continue
    }
    if (name === "activities") {
      await checkFlightRecorder(ui)
      assert((await ui.rect('[data-explorable="flight"]')).bottom <= 900)
      await cover(ui, name)
      continue
    }
    diagrams[name] = await checkDiagramFit(ui, ".ms-lesson-drawing")
    zoom[name] = await ui.evaluate(get(".ms-lesson-drawing [data-camera]") + ".getScreenCTM().a")
    await ui.soon(async () => {
      const visible = await ui.evaluate(`(() => {
      const panel = document.querySelector(".ms-lesson-panel").getBoundingClientRect()
      const visible = [...document.querySelectorAll(".ms-lesson-preview .ms-code-line")].filter(el => {
        const r = el.getBoundingClientRect()
        return r.height > 0 && r.top >= panel.top && r.bottom <= Math.min(innerHeight, panel.bottom)
      }).length
      return visible
    })()`)
      assert(visible >= 6, path + " only shows " + visible + " source lines")
      assert.equal(visible, await ui.evaluate(all(".ms-lesson-preview .ms-code-line") + ".length"), path)
    })

    await cover(ui, name)
  }
  // Use a stepped lesson for inactive contrast and both keyboard directions.
  await chrome.navigate("/docs/state-modeling/compound-states")
  await ui.wait(get(".ms-lesson") + '?.dataset.beat === "beat-1"')
  for (const theme of themes) {
    await ui.viewport(1440, 900, theme)
    const inactive = await activeAudit(ui, '.ms-lesson-beats section[data-selected="false"]')
    inactiveContrast[theme] = inactive.textContrast
  }
  await ui.viewport(1440, 900, "dark")
  for (const [control, key, end] of [
    ["next", "ArrowRight", 3],
    ["prev", "ArrowLeft", 1],
  ] as const) {
    await ui.evaluate(get("[data-" + control + "]") + ".focus()")
    await ui.key(key)
    await ui.wait(get(".ms-lesson") + '.dataset.beat === "beat-2"')
    await ui.key(key)
    await ui.wait('document.activeElement.matches("[data-select-beat=beat-' + end + ']")')
  }
  await chrome.navigate("/docs/start/getting-started")
  await ui.soon(async () => {
    assert.deepEqual(
      await ui.evaluate(
        'performance.getEntriesByType("resource").map(e=>e.name).filter(url=>/monaco|playground-editor|playground-types/.test(url))',
      ),
      [],
    )
  })
  const beats = await checkCall(ui)
  const editor = await checkEditor(ui, chrome)
  const resources = await checkRead(ui, chrome)
  const history = await checkLessonHistory(ui, chrome)
  const search = await checkSearch(ui, chrome)
  return {
    history,
    resources,
    lessons: [...flagships.keys()],
    diagrams,
    zoom,
    persistenceBottom,
    inactiveContrast,
    mobileEvidence,
    sidebar,
    beats,
    editor,
    search,
  }
}

const captureRoutes = new Map([
  ["/", "home"],
  ...Array.from(flagships, ([path, [name]]) => [path, "docs-" + name] as const),
  ["/docs", "docs"],
  ["/playground", "playground"],
  ["/404", "not-found"],
])

async function crawl(ui: UI, chrome: Chrome, manifest: Manifest, routes: string[]) {
  const results = []
  for (const path of routes) {
    await chrome.navigate(path)
    await ui.soon(async () => {
      if (path === "/walkthroughs") {
        assert.equal(await ui.evaluate("location.pathname"), "/docs/recipes/build-a-machine")
        assert.equal(await ui.evaluate(get("main") + "?.dataset.lesson"), "recipes/build-a-machine")
      } else assert.equal(await ui.evaluate("location.pathname"), path)
      assert(await ui.evaluate('!!document.querySelector("main") && !!document.title'))
    })
    if (path === "/workbench") await ready(ui, "incident", "incident-42-v1", 5, { allowTimers: true })
    else await ui.soon(async () => assert(await read(ui, "main h1")))
    if (path === "/docs/observability") {
      await ui.soon(async () => {
        assert.equal(
          await ui.evaluate(get('.ms-lesson-sidebar [aria-current="page"]') + "?.pathname"),
          path + "/overview",
        )
      })
    }
    const prefix = captureRoutes.get(path) ?? "route-" + path.slice(1).replaceAll("/", "--")
    if (path === "/playground") {
      // The previous route ends at phone width, with the simulator hidden.
      await ui.viewport(1440, 900, "light")
      await editorReady(ui, "call")
    }
    await ui.soon(async () => {
      const invalid = await ui.evaluate(
        all('a[href^="/docs"]') +
          ".map(a => a.pathname).filter(path => !" +
          JSON.stringify(manifest.routes) +
          ".includes(path))",
      )
      assert.deepEqual(invalid, [], "Unpublished docs links on " + path)
    })
    if (path !== "/workbench") await checkWorkbenchLink(ui, path)
    const samples = []
    for (const [w, h] of viewports)
      for (const theme of themes) {
        const sample = await visual(ui, w, h, theme, prefix)
        if (w === 1440 && featuredLessons.has(path))
          await photo(ui, featuredLessons.get(path)!, w, h, theme)
        const keyboard = await keyboardAudit(ui, theme)
        samples.push({ ...sample, keyboard })
      }
    results.push({
      path,
      viewports: samples.length,
      combinations: samples.map(
        ({
          width,
          height,
          polarity,
          textContrast,
          textCount,
          controlCount,
          controlContrast,
          keyboard,
          planContrast,
          trackContrast,
          clipped,
          minTarget,
          overflow,
          spinners,
          codeFrames,
        }) => ({
          width,
          height,
          polarity,
          textContrast,
          textCount,
          controlCount,
          controlContrast,
          keyboard,
          planContrast,
          trackContrast,
          clipped: clipped.length,
          minTarget,
          overflow,
          spinners,
          codeFrames,
        }),
      ),
      minTarget: Math.min(...samples.flatMap((s) => s.minTarget)),
      spinners: Math.max(...samples.map((s) => s.spinners)),
      minContrast: Math.min(...samples.map((s) => s.textContrast)),
      maxOverflow: Math.max(...samples.map((s) => s.overflow)),
    })
  }
  return results
}

/** The page's own counters, in seconds of processor time on its main thread. */
async function measured(ui: UI) {
  const { metrics } = await ui.send("Performance.getMetrics")
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
}

// The track coalesces pointer input to display frames. Time the browser's
// scripting, style and layout work. The sum is conservative because layout
// forced by script can overlap. Exclude the idle wait for the next vsync
// and the transport time of the DevTools connection.
async function scrubCost(ui: UI, limit = limits.scrubMs) {
  const track = ".mw-track"
  const { x, y, width, height } = await ui.rect(track)
  const point = (seq: number) => ({ x: x + ((seq - 1) / 4) * width - 1, y: y + height / 2 })
  const total = async () => {
    const work = await measured(ui)
    return (work.ScriptDuration! + work.RecalcStyleDuration! + work.LayoutDuration!) * 1000
  }
  const samples = []
  await ui.mouse("mousePressed", point(5))
  for (let i = 0; i < 132; i++) {
    const seq = i % 2 === 0 ? 2 : 3
    const before = await total()
    await ui.mouse("mouseMoved", point(seq), true)
    const phase = seq === 2 ? "Triage" : "Paused"
    await ui.wait(
      get(track) +
        '.getAttribute("aria-valuenow")==="' +
        seq +
        '" && ' +
        get(selected) +
        '?.dataset.seq==="' +
        seq +
        '" && ' +
        get(".mw-step h3") +
        '?.textContent==="Step #' +
        seq +
        '" && !!' +
        get('svg [data-active="true"][data-state$=".' + phase + '"]'),
    )
    await ui.evaluate("document.querySelector('svg [data-camera]').getScreenCTM().a")
    const cost = (await total()) - before
    if (i >= 12) samples.push(cost)
  }
  await ui.mouse("mouseReleased", point(5))
  await position(ui, 5, 5, false)
  const p95 = samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]
  assert(p95 !== undefined && p95 > 0 && p95 <= limit, "Scrub scripting and layout p95 " + p95 + "ms")
  return { samples: samples.length, p95Ms: p95 }
}

async function panelSizes(ui: UI) {
  for (const polarity of themes) {
    await visual(ui, 320, 700, polarity)
    await visual(ui, 1280, 800, polarity)
  }
  await ui.viewport(1440, 900, "light")
}
// Exercise real keyboard traversal under reduced motion on each layout.
// Check the painted focus indicator against the surrounding surface.
async function keyboardAudit(ui: UI, polarity: string) {
  await ui.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: polarity },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  })
  // Start again from the brand each time, because reading the proof moves the focus.
  return ui.soon(async () => {
    await ui.evaluate(get(".ms-brand") + ".focus({preventScroll:true})")
    await ui.key("Tab")
    const result: ReturnType<typeof focusProof> = await ui.evaluate(
      "(" + focusProof.toString() + ")(" + contrastRatio.toString() + ")",
    )
    assert(
      result.visible &&
        result.contentFocus &&
        result.contrast >= 3 &&
        result.reduced &&
        !result.motion.length,
      JSON.stringify(result),
    )
    return result
  })
}

function focusProof(ratio: typeof contrastRatio) {
  const node = document.activeElement
  if (!(node instanceof HTMLElement)) throw new Error("Expected a focused control")
  const style = getComputedStyle(node)
  const box = node.getBoundingClientRect()
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = getComputedStyle(document.querySelector(".ms-header")!).backgroundColor
  ctx.fillRect(0, 0, 2, 1)
  ctx.fillStyle = style.outlineColor
  ctx.fillRect(1, 0, 1, 1)
  const contrast = ratio(ctx.getImageData(0, 0, 2, 1).data)
  const visible =
    node.matches(":focus-visible") &&
    style.outlineStyle !== "none" &&
    parseFloat(style.outlineWidth) >= 2 &&
    box.top >= 0 &&
    box.bottom <= innerHeight &&
    node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
  const motion = [...document.querySelectorAll("[data-motive-site] *")]
    .filter((el) => {
      if (el.closest(".monaco-editor") || !el.checkVisibility()) return false
      const css = getComputedStyle(el)
      return (
        css.scrollBehavior === "smooth" ||
        css.animationName !== "none" ||
        css.transitionDuration.split(",").some((t) => parseFloat(t) > 0)
      )
    })
    .map((el) => (el instanceof SVGElement ? el.className.baseVal : el.className))
  node.blur()
  // In the same keyboard modality, sample the page content as well as navigation.
  const main = [
    ...document.querySelectorAll<HTMLElement>(
      "main :is(button:enabled,a[href],summary,input:enabled,select:enabled)",
    ),
  ].find((el) => el.tabIndex >= 0 && el.checkVisibility() && !el.closest(".monaco-editor"))
  main?.focus({ preventScroll: true })
  const contentFocus =
    main &&
    main.matches(":focus-visible") &&
    getComputedStyle(main).outlineStyle !== "none" &&
    parseFloat(getComputedStyle(main).outlineWidth) > 0
  main?.blur()
  return { visible, contrast, reduced, motion, contentFocus, control: main?.className }
}

const featuredLessons = new Map([
  ["/docs/capacity-and-settlement/contention-and-weighted-capacity", "wave2d-capacity"],
  ["/docs/recursive-systems/statechart-contract", "wave2d-contract"],
  ["/docs/operations/incidents-and-parking", "wave2e-incidents"],
  ["/docs/understand/honest-comparison", "wave2f-honest-comparison"],
  ["/docs/reference/overview", "wave2f-reference"],
  ["/docs/views-and-rpc/overview", "wave2f-views-rpc"],
  ["/docs/effect-ui/overview", "wave2f-effect-ui"],
  ["/docs/lint/overview", "wave2f-lint"],
])

async function press(ui: UI, selector: string) {
  await ui.wait(get(selector) + "?.checkVisibility() && !" + get(selector) + ".disabled")
  await ui.evaluate(get(selector) + '.scrollIntoView({block:"center",behavior:"instant"})')
  await ui.frames()
  await ui.click(selector)
}
// Count the receipts in IndexedDB itself, whatever the page says about them.
function storedMigrations() {
  const settled = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  return indexedDB.databases().then((found) =>
    Promise.all(
      found
        .filter(({ name }) => name?.startsWith("motive-demo-"))
        .map(async ({ name }) => {
          const db = await settled(indexedDB.open(name!))
          const rows = await settled(
            db.transaction("migration_receipts").objectStore("migration_receipts").getAll(),
          )
          db.close()
          return rows.length
        }),
    ),
  )
}

function migrationTargets() {
  const controls = document.querySelectorAll(
    "a[href], button, input, select, textarea, summary, [role=button], [role=link], [tabindex='0']",
  )
  const targets = [...controls]
    .filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .map((el) => {
      const { width, height } = el.getBoundingClientRect()
      return { label: el.getAttribute("aria-label") ?? el.textContent.slice(0, 45), width, height }
    })
  return {
    count: targets.length,
    minWidth: Math.min(...targets.map((r) => r.width)),
    minHeight: Math.min(...targets.map((r) => r.height)),
    small: targets.filter((r) => r.width < 24 || r.height < 24),
  }
}

async function checkMigrationCopies(ui: UI) {
  const { migrations } = await import("../dist/lessons/migrations.js")
  const hashes: Record<string, string> = {}
  await ui.evaluate(`Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: async value => { window.copied = value } } }); true`)
  for (const section of migrations.lesson.proseSections) {
    for (const block of section.blocks) {
      if (block._tag !== "Code") continue
      const { filename, code } = block
      assert(filename)
      const pane = '.ms-code-scroll[aria-label="' + filename + '"]'
      const lines = await ui.evaluate(all(pane + " .ms-source") + ".map(el=>el.textContent)")
      assert.equal(lines.join("\n"), code)
      await ui.evaluate("window.copied = null")
      await press(ui, ".ms-code-frame:has(" + pane + ") .ms-copy")
      await ui.wait("!!window.copied")
      const copied = await ui.evaluate("window.copied")
      assert.equal(copied, code)
      hashes[filename] = createHash("sha256").update(copied).digest("hex")
    }
  }
  return hashes
}

async function migrationProof(ui: UI, chrome: Chrome) {
  const path = "/docs/versioning-and-migrations/migrations"
  const bench = '[data-explorable="migration-bench"]'
  const tree = '[data-explorable="tree-upgrade"]'
  let copies: Record<string, string> | undefined
  const receipts = "(" + storedMigrations.toString() + ")()"
  const loaded = () =>
    ui.evaluate('performance.getEntriesByType("resource").some(e=>e.name.includes("/chunks/treeUpgrade-"))')
  const evidence = async (): Promise<TreeFrame> => JSON.parse(await read(ui, ".mig-details pre"))
  const layouts = []
  const auditTargets = async () => {
    const targets = await ui.evaluate("(" + migrationTargets.toString() + ")()")
    assert.deepEqual(targets.small, [])
    return targets
  }
  const overflow = async () => {
    assert.equal(
      await ui.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"),
      0,
    )
    assert.deepEqual(
      await ui.evaluate(
        all(".mig-pane,.mig-tag,.mig-json,.ms-table-scroll,.ms-table-scroll td") +
          ".filter(el=>el.checkVisibility() && el.scrollWidth>el.clientWidth).map(el=>el.className || el.tagName)",
      ),
      [],
    )
  }
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [390, 844],
    [320, 844],
  ] as const) {
    for (const theme of themes) {
      await ui.viewport(width, height, theme, 2)
      await chrome.navigate(path)
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      await ui.wait("document.documentElement.dataset.polarity===" + JSON.stringify(theme))
      const audits: ReturnType<typeof measure>[] = []
      async function picture(step: string, selector?: string, block = "start") {
        if (selector === ".mig-output" && width >= 700) selector = bench
        if (selector) {
          await ui.evaluate(get(selector) + '.scrollIntoView({block:"' + block + '",behavior:"instant"})')
          await ui.frames()
        }
        await overflow()
        await ui.capture([width, theme, step].join("-"), width * 2, height * 2, captureDir)
        if (selector && !selector.startsWith(".ms-"))
          audits.push(await activeAudit(ui, selector === ".mig-output" ? bench : selector))
        const panels = await ui.evaluate(
          all(".ms-prose .ms-code-scroll") +
            ".filter(el=>el.checkVisibility()).map(el=>{const s=getComputedStyle(el);return [s.whiteSpace,s.overflowX,s.fontVariantLigatures]})",
        )
        for (const panel of panels) assert.deepEqual(panel, ["pre", "auto", "none"])
      }
      async function choose(group: string, value: string, expected: string) {
        const buttons = ".mig-" + group + " button"
        const index = await ui.evaluate(
          all(buttons) + ".findIndex(el=>el.textContent===" + JSON.stringify(value) + ")",
        )
        assert(index >= 0, group + " " + value)
        const selector = buttons + ":nth-child(" + (index + 1) + ")"
        await press(ui, selector)
        await ui.wait(get(selector) + '.getAttribute("aria-pressed")==="true"')
        await ui.soon(async () =>
          assert((await read(ui, ".mig-output")).includes(expected), await read(ui, ".mig-output")),
        )
        await overflow()
      }
      await picture("01-intro")
      await picture("01-steps", ".ms-prose ol", "center")
      await picture("01-companions", ".ms-prose .ms-source-fold", "center")
      await picture("01-source", ".ms-prose section > figure")
      await picture("01-table", ".ms-table-scroll")
      await picture("01-running", ".ms-table-scroll tbody tr:nth-child(2)", "center")
      await picture("01-provider", ".ms-table-scroll tbody tr:nth-child(6)", "center")
      await picture("01-traps", ".ms-callout", "center")
      assert.equal(
        await ui.evaluate(
          all(".ms-prose figure .ms-source") + '.every(el=>getComputedStyle(el).whiteSpace==="pre")',
        ),
        true,
      )
      assert.equal(
        await ui.evaluate(
          all(".mig button") +
            ".every(el=>el.getBoundingClientRect().height>=38 && el.scrollWidth<=el.clientWidth)",
        ),
        true,
      )
      const prose = await ui.evaluate(
        '(() => { const text = document.querySelector(".ms-lesson-article").cloneNode(true); text.querySelectorAll("code,pre,figure").forEach(el=>el.remove()); return text.textContent })()',
      )
      assert.doesNotMatch(prose, /\u2014|the guides|Statechart/iu)
      assert.match(await read(ui, bench), /entries: 1/)
      assert.match(await read(ui, ".mig-output"), /entries: 0/)
      assert.match(await read(ui, bench), /Live Obligations/)
      assert.deepEqual(await ui.evaluate(all(".mig-label") + ".map(el=>el.textContent)"), [
        "Disposition",
        "V1 state",
        "Disposition",
      ])
      const [input, output] = await Promise.all([ui.rect(".mig-pane"), ui.rect(".mig-output")])
      assert.equal(input.top === output.top, width >= 700)
      await picture("02-prepared", bench)
      if (width < 700) await picture("02-controls", ".mig-timer", "center")
      if (width < 700) await picture("03-prepared-output", ".mig-output")
      await choose("timer", "replace", "11:12:00Z")
      await picture("04-replaced", ".mig-output")
      await choose("timer", "omit", "MigrationSourceTimerMustBeDispositioned")
      const address = await read(ui, ".mig-output pre")
      assert.equal(address, JSON.stringify(JSON.parse(address), null, 2))
      assert.equal(JSON.parse(address).occurrence, "ReviewSla")
      assert.equal(await read(ui, ".mig-tag"), "MigrationSourceTimerMustBeDispositioned")
      await picture("05-missing-timer", ".mig-output")
      await choose("timer", "cancel", "Suppressed during restore")
      await choose("activity", "cancel", "Stop(EnrichCard)")
      await picture("06-cancelled", ".mig-output")
      await choose("timer", "retain", "10:30:00Z")
      await choose("activity", "omit", "MigrationSourceActivityMustBeDispositioned")
      await picture("06-missing-activity", ".mig-output")
      await choose("activity", "replace", "MigrationRunningActivityCannotReplace")
      await picture("07-running-refusal", ".mig-output")
      await choose("status", "Retrying", "empty retry journal")
      await picture("08-retrying", bench)
      if (width < 700) await picture("08-retrying-output", ".mig-output")
      await choose("activity", "cancel", "Cancelled")
      assert.doesNotMatch(await read(ui, ".mig-output"), /Stop\(/)
      await choose("activity", "retain", "10:13:00Z")
      await choose("status", "Running", "Retained (same Ref)")
      await choose("preset", "Paused (deep history)", "Prepared V2")
      assert.match(await read(ui, bench), /Ready.Deferred/)
      assert.match(await read(ui, bench), /History Bookmark/)
      assert.doesNotMatch(await read(ui, bench), /Live Obligations/)
      await picture("09-paused", bench)
      await choose("history", "History.carry", "MigrationHistoryMustMatchDestination")
      await picture("10-bookmark", bench)
      if (width < 700) await picture("10-bookmark-output", ".mig-output")
      await choose("history", "Copy array (bug)", "MigrationHistoryMustMatchSource")
      await picture("11-copied-history", bench)
      await choose("history", "History.clear", "Prepared V2")
      await choose("preset", "Round 0 draft", "MigrationRejected")
      assert.match(await read(ui, ".mig-output"), /remains at seq\u00a0#1/)
      assert.match(await read(ui, bench), /Migration guard: rejects when round < 1/)
      assert.doesNotMatch(await read(ui, bench), /Live Obligations|History Bookmark/)
      await picture("12-rejected", bench)
      if (width < 700) await picture("12-rejected-output", ".mig-output")
      await choose("preset", "Deferred (active work)", "Prepared V2")
      await choose("timer", "cancel", "Suppressed during restore")
      await press(ui, bench + " .mig-head button")
      await ui.wait(get(".mig-output") + '.textContent.includes("10:30:00Z")')
      assert.equal(await loaded(), false)
      assert.deepEqual(await ui.evaluate(receipts), [])
      assert.equal(await read(ui, ".mig-order span:first-child"), "Bottom-up order")
      assert.equal(await read(ui, ".mig-order span:last-child"), "Decision → Node → Graph")
      const committed = async (value: string) => {
        assert.equal(await read(ui, ".mig-order span:first-child"), "Committed this pass")
        assert.equal(await read(ui, ".mig-order span:last-child"), value)
      }
      assert.equal(await read(ui, ".mig-clock strong"), "Decision · ReviewSla")
      assert.equal(await read(ui, ".mig-clock [role=status]"), "Decision leaf · V1 timer armed")
      await picture("13-preview", tree)
      const action = async (id: string, phase: TreeFrame["phase"]) => {
        await press(ui, '[data-demo-action="' + id + '"]')
        await ui.wait(
          get(tree) +
            ".dataset.phase === " +
            JSON.stringify(phase) +
            " || " +
            get(tree) +
            '.dataset.phase==="failed"',
        )
        assert.equal(await ui.evaluate(get(tree) + ".dataset.phase"), phase, await read(ui, tree))
        await overflow()
      }
      const reset = async () => {
        await action("reset", "preview")
        await ui.wait(receipts + ".then(rows=>rows.length===0)")
      }
      await action("upgrade", "migrated")
      assert.equal(await loaded(), true)
      const direct = await evidence()
      assert.deepEqual(
        direct.commit?.committed.map((c) => c.chartName),
        ["Decision", "Node", "Graph"],
      )
      assert.deepEqual(direct.after, direct.before)
      await committed("Decision → Node → Graph")
      await picture("14-upgraded", tree)
      await reset()
      await action("interrupt", "interrupted")
      const leaf = await evidence()
      assert.deepEqual(
        leaf.rows?.map((row) => [row.chartName, row.seq, row.fence?.status]),
        [
          ["Decision", 2, "closed"],
          ["Node", 1, "open"],
          ["Graph", 1, "open"],
        ],
      )
      assert.deepEqual(leaf.before, leaf.after)
      assert.deepEqual(await ui.evaluate(receipts), [1])
      await committed("Decision")
      await picture("15-interrupted", tree)
      await action("retry", "migrated")
      const resumed = await evidence()
      assert.equal(resumed.commit?.epoch, leaf.epoch)
      assert.deepEqual(
        resumed.commit?.committed.map((c) => c.chartName),
        ["Node", "Graph"],
      )
      assert.deepEqual(resumed.after, leaf.before)
      assert.deepEqual(resumed.rows?.[0]?.migrations, leaf.rows?.[0]?.migrations)
      assert(resumed.rows?.every((r) => r.fence?.status === "closed" && r.migrations.length === 1))
      await committed("Node → Graph")
      await picture("16-resumed", tree)
      await action("retry", "replayed")
      const retry = await evidence()
      assert.equal(retry.commit?.root._tag, "AlreadyMigrated")
      assert.equal(retry.commit.epoch, leaf.epoch)
      assert.deepEqual(retry.commit.committed, [])
      assert.deepEqual(await ui.evaluate(receipts), [3])
      await committed("AlreadyMigrated · committed: []")
      assert.equal(await read(ui, '[data-node="Graph"] .mig-receipt'), "AlreadyMigrated")
      await picture("17-replayed", tree)
      await ui.wait(get(".mig-clock") + '.textContent.includes("Review overdue")', 16000)
      const { fired } = await evidence()
      assert.deepEqual(fired, {
        firingCount: 1,
        state: "Paused",
        reason: "Review overdue",
        seq: 3,
        timers: [],
      })
      await picture("18-fired", tree)
      assert.match(await read(ui, ".mig-clock"), /0 timers left/)
      assert.match(await read(ui, ".mig-order"), /committed: \[\]/)
      await press(ui, ".mig-details summary")
      await ui.wait(get(".mig-details") + ".open")
      await picture("19-evidence", ".mig-details")
      assert.equal(
        await ui.evaluate(`[...document.querySelectorAll(".mig pre")].every(el => {
          const style = getComputedStyle(el)
          return style.whiteSpace === "pre" && style.overflowX === "auto"
            && el.clientHeight % parseFloat(style.lineHeight) === 0
        })`),
        true,
      )
      // Include all copy controls and the collapsed mobile navigation in the page audit.
      await ui.evaluate('document.querySelectorAll("details:not([open])").forEach(el=>{el.open=true})')
      await ui.frames()
      const pageTargets = await auditTargets()
      copies ??= await checkMigrationCopies(ui)
      await overflow()
      await press(ui, ".mig-details summary")
      await reset()
      const primary = '[data-demo-action="upgrade"]'
      await ui.evaluate(get(primary) + ".focus({preventScroll:true})")
      await ui.key("Tab")
      assert.equal(await ui.evaluate("document.activeElement.dataset.demoAction"), "interrupt")
      assert.equal(
        await ui.evaluate(
          "document.activeElement.matches(':focus-visible') && getComputedStyle(document.activeElement).outlineStyle!=='none'",
        ),
        true,
      )
      await ui.key("Enter")
      await ui.wait(get(tree) + '.dataset.phase==="interrupted"')
      await reset()
      layouts.push({
        width,
        height,
        theme,
        dpr: 2,
        pageTargets,
        epoch: leaf.epoch,
        resumed: resumed.commit?.committed.map((c) => c.chartName),
        replay: retry.commit.root._tag,
        deadline: leaf.before?.iso,
        retained: resumed.after?.iso,
        fired,
        ...accessibility(audits),
      })
    }
  }
  const widths = [
    350, 375, 412, 480, 520, 559, 560, 600, 640, 680, 699, 700, 720, 760, 800, 820, 900, 960, 1024, 1100,
    1200, 1280, 1366,
  ]
  const additionalTargets = []
  for (const theme of themes) {
    for (const width of widths) {
      await ui.viewport(width, 900, theme, 2)
      await ui.wait("document.documentElement.dataset.polarity===" + JSON.stringify(theme))
      await overflow()
      additionalTargets.push({ width, theme, ...(await auditTargets()) })
      assert.equal(
        await ui.evaluate(all(".mig button") + ".every(el=>el.scrollWidth<=el.clientWidth)"),
        true,
        "wide control at " + width,
      )
    }
  }
  const { identifier } = await ui.send("Page.addScriptToEvaluateOnNewDocument", {
    source: 'Object.defineProperty(window,"indexedDB",{ get(){throw new Error("blocked")} })',
  })
  try {
    await chrome.navigate(path)
    await ui.wait(get(tree) + '.dataset.phase==="unavailable"')
    assert.equal(await ui.evaluate(all(tree + " button:enabled") + ".length"), 0)
    await overflow()
  } finally {
    await ui.send("Page.removeScriptToEvaluateOnNewDocument", { identifier })
  }
  return { layouts, copies, additionalWidths: widths, additionalTargets, blocked: true }
}

function savedCall() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("motive-site-playground-v1")
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const read = db.transaction("sessions").objectStore("sessions").get("call")
      read.onerror = () => reject(read.error)
      read.onsuccess = () => resolve(read.result ?? null)
      db.close()
    }
  })
}

async function editPlayground(ui: UI, text: string) {
  await press(ui, ".monaco-editor .view-lines .view-line:nth-child(3)")
  const select = {
    key: "a",
    code: "KeyA",
    windowsVirtualKeyCode: 65,
    modifiers: process.platform === "darwin" ? 4 : 2,
  }
  await ui.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...select })
  await ui.send("Input.dispatchKeyEvent", { type: "keyUp", ...select })
  await ui.send("Input.insertText", { text })
}

async function checkPagerOverlay(ui: UI) {
  // A painted strip above the pager can cover descenders even when the boxes have a gap.
  await ui.soon(async () => {
    assert.equal(
      await ui.evaluate(
        'getComputedStyle(document.querySelector(".ms-lesson-progress"),"::before").content',
      ),
      "none",
    )
  })
}

async function checkSupervision(ui: UI, chrome: Chrome) {
  await chrome.navigate("/docs/supervision/required-and-optional-defect-dispositions")
  const panel = '[data-page-layout="reference"] [data-explorable="defect-dispositions"]'
  const run = (id: string) => press(ui, panel + ' [data-command="' + id + '"]')
  const result = (text: string) =>
    ui.wait(get(panel + ' [role="status"]') + "?.textContent.includes(" + JSON.stringify(text) + ")")
  await result("Running · Publishing")
  for (const [policy, outcome] of [
    ["exact", "Halted"],
    ["guarded", "IndexOffline"],
    ["parallel", "exactHits: 1"],
  ] as const) {
    await run(policy)
    await run("publish")
    await result(outcome)
  }
  await run("unhandled")
  await run("index")
  await result("InstanceParked")
  assert.equal(await ui.evaluate(get(panel + " a") + ".pathname"), "/docs/operations/incidents-and-parking")
  assert.equal(
    await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
    0,
  )
}

// Measure the text itself. A clipped wire can fit its parent even when a UUID does not.
function wireLayoutFailures() {
  const failures = []
  const range = document.createRange()
  for (const wire of document.querySelectorAll(".vr-wire")) {
    if (!wire.checkVisibility()) continue
    if (!wire.childElementCount) failures.push("Missing wire lines")
    if (wire.scrollWidth > wire.clientWidth || wire.scrollHeight > wire.clientHeight)
      failures.push("Wire overflow")
    for (const line of wire.children) {
      const box = line.getBoundingClientRect()
      const style = getComputedStyle(line)
      const hanging = Number.parseFloat(style.paddingInlineStart)
      range.selectNodeContents(line)
      const fragments = [...range.getClientRects()]
      if (
        style.display !== "block" ||
        style.whiteSpace !== "pre-wrap" ||
        style.overflowWrap !== "anywhere" ||
        !hanging ||
        !fragments.length ||
        fragments.some(
          (rect) =>
            rect.left < box.left + (rect.top > fragments[0]!.top + 1 ? hanging : 0) - 1 ||
            rect.right > box.right + 1 ||
            rect.top < box.top - 1 ||
            rect.bottom > box.bottom + 1,
        )
      )
        failures.push(line.textContent)
    }
  }
  return failures
}

// Read the stores independently of the two tab clients and the inspector.
async function engineRows() {
  const name = (await indexedDB.databases()).find((db) => db.name?.startsWith("motive-docs-engines-"))?.name
  if (!name) return []
  const request = <T>(r: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
  const db = await request(indexedDB.open(name))
  try {
    const names = ["heads", "steps", "receipts", "duties"]
    const tx = db.transaction(names)
    return await Promise.all(names.map((store) => request(tx.objectStore(store).count())))
  } finally {
    db.close()
  }
}

async function checkEngines(ui: UI, chrome: Chrome) {
  await chrome.navigate("/docs/run-and-observe/engines")
  const memory = '[data-explorable="commit-bench"]'
  const worker = '[data-explorable="worker-succession"]'
  const run = async (panel: string, cmd: string, proof: string) => {
    await press(ui, panel + ' [data-command="' + cmd + '"]')
    await ui.wait(get(panel + " [aria-busy=false]") + "?.innerText.includes(" + JSON.stringify(proof) + ")")
    assert.equal(
      await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
      0,
    )
  }
  const stores = "(" + engineRows.toString() + ")()"
  assert.deepEqual(await ui.evaluate(stores), [])
  assert.equal(await ui.evaluate(all(".ms-prose > section > figure") + ".length"), 4)
  assert.equal(await ui.evaluate(all(".ms-source-fold:not([open])") + ".length"), 3)
  await run(memory, "hold", "Index returns immediately")
  await run(memory, "hold", "Simulate a slow index")
  await run(memory, "birth", "Started #1")
  await run(memory, "publish", "IndexRequested × 1 · held")
  await run(memory, "replay", "CommandReceipt")
  await run(memory, "conflict", "Conflict")
  await press(ui, memory + " .eng-compare summary")
  await run(memory, "before", "No new duty")
  await run(memory, "handoff", "StaleProviderEpoch")
  assert.match(String(await read(ui, memory + " .eng-compare")), /StaleEpochOrSequence/u)
  await run(memory, "after", "IndexRequested · pending")
  await press(ui, memory + " .eng-compare summary")
  await run(memory, "close", "InstanceNotStarted")
  assert.match(String(await read(ui, memory + " .eng-compare[open]")), /Published #2/u)
  assert.match(String(await read(ui, memory + " .eng-bridge")), /Memory reopened empty/u)
  await run(worker, "connect", "Draft #1")
  await run(worker, "keyed", "Handled #2 · CommandReceipt")
  assert.deepEqual(await ui.evaluate(stores), [1, 2, 1, 1])
  const history = String(await read(ui, worker + " ol:last-child"))
  assert.match(
    history,
    /Response · Step · dropped.*Retiring.*RetireAck.*Request · Send.*Response · Receipt/u,
  )
  const ids = () => ui.evaluate(all(worker + " details:first-of-type dd") + ".map(x=>x.textContent)")
  const welcome = await ids()
  await run(worker, "reload", "Tab A reloaded")
  assert.deepEqual(await ids(), welcome)
  assert.equal(
    await ui.evaluate(all(worker + " dd") + '.filter(x=>x.textContent==="Published #2").length'),
    2,
  )
  await run(worker, "interrupt", "GenerationOutcomeUnknown")
  await run(worker, "inspect", "interrupted #3")
  await run(worker, "clear", "GenerationProtocolFailure · StoreLost")
  assert.deepEqual(await ui.evaluate(stores), [0, 0, 0, 0])
  const changed = String(await read(ui, worker + " .eng-changed"))
  assert.equal(changed.length, 8)
  assert.ok(String(await read(ui, worker + " [data-mismatch=true]")).includes(changed))
  await run(worker, "rebuild", "Draft #1")
  assert.deepEqual(await ui.evaluate(stores), [1, 1, 0, 0])
  await run(worker, "Reset", "Connect tabs to start")
  await ui.wait(stores + ".then(rows=>!rows.length)")
}

async function checkCommittedInspection(ui: UI, chrome: Chrome) {
  await chrome.navigate("/docs/observability/committed-inspection-and-provenance")
  const inspect = '[data-explorable="cold-read-inspector"]'
  const guard = '[data-explorable="coherence-guard"]'
  async function act(panel: string, id: string, proof: string) {
    await press(ui, panel + ' [data-command="' + id + '"]')
    await ui.wait(get(panel + " [aria-busy=false]") + "?.innerText.includes(" + JSON.stringify(proof) + ")")
  }
  await act(inspect, "compare", "skips Label [1]")
  await act(inspect, "next", "delivering")
  await act(inspect, "next", "exhausted")
  await act(inspect, "headCheckpoint", "Option.some(InspectHead #2)")
  await act(inspect, "rpc", "Head #2")
  await act(inspect, "404", "undefined")
  await act(inspect, "browser", "Option.none()")
  assert.match(await read(ui, inspect + " .ci-status"), /Cold read · no chart registration/u)
  await act(inspect, "99", "parked")
  await act(inspect, "outboxPending", "Pick [0]")
  await act(guard, "advance", "InvalidWindow")
  assert.match(await read(ui, guard + " dl"), /Ticket\/42 #2/u)
  assert.match(await read(ui, guard + " dl"), /Held \(#2\) · matchesChart: true/u)
  assert.match(await read(ui, guard + " dl"), /Held \(#2\) · 1 candidate/u)
  assert.match(await read(ui, guard + " .ci-visible"), /Assigned #2/u)
  await act(guard, "publishing-1", "InvalidWindow")
  await act(guard, "refresh", "UnknownState")
  assert.match(await read(ui, guard + " .ci-visible"), /Assigned #2/u)
  await act(guard, "helpdesk-v2", "ChartMismatch")
  assert.match(await read(ui, guard + " .ci-visible"), /Assigned #3/u)
  assert.match(await read(ui, guard + " .ci-visible"), /Rules unavailable for this build/u)
  await act(guard, "helpdesk-2", "Show #3")
  await act(guard, "advance", "InvalidWindow")
  await act(guard, "refresh", "Show #4")
  assert.equal(
    await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
    0,
  )
}

async function checkViewsRpc(ui: UI, chrome: Chrome) {
  await chrome.navigate("/docs/views-and-rpc/overview")
  const gate = '[data-explorable="operator-surface-gate"]'
  const customer = '[data-explorable="customer-view-boundary"]'
  const keyed = '[data-explorable="keyed-sends"]'
  const reply = get(gate + " .vr-reply")
  const check = async (proof: string) => {
    await ui.wait(reply + "?.innerText.includes(" + JSON.stringify(proof) + ")")
    assert.deepEqual(await ui.evaluate("(" + wireLayoutFailures.toString() + ")()"), [])
    assert.equal(
      await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
      0,
    )
  }
  const call = (id: string) => press(ui, gate + ' [data-command="' + id + '"]')
  const committed = get(keyed + " .vr-status span") + '?.textContent === "Committed #2"'
  await ui.wait(committed)
  assert.equal(await read(ui, customer + " h3"), "Customer View Boundary")
  assert.equal(await read(ui, gate + " h3"), "Surface Boundaries & Incident Redaction")
  assert.equal(await ui.evaluate(get(customer + " [data-active=true]")), null)
  await press(ui, customer + " [data-command=resolve]")
  await ui.wait(get(customer + " .vr-wire") + '?.textContent.includes("EventRefused")')
  assert.equal(await ui.evaluate(get(customer + " .vr-actions") + ".dataset.refused"), "true")
  assert.equal(await ui.evaluate(get(customer + " [data-active=true]") + ".dataset.command"), "resolve")
  await press(ui, customer + " [data-command=policy]")
  await ui.wait(get(customer + " .vr-reply") + '?.innerText.includes("Open stream stays live")')
  assert.equal(await read(ui, keyed + " .vr-reply h4"), "Request")
  assert.match(String(await read(ui, keyed + " .vr-metadata")), /PrimaryKey: cred-7/u)
  assert.match(String(await read(ui, keyed + " .vr-status")), /^HTTP 200/u)
  assert.deepEqual(
    await ui.evaluate(all(keyed + " .vr-requests button:enabled") + ".map(el => el.dataset.command)"),
    ["replay", "reuse", "tamper"],
  )
  for (const [id, status] of [
    ["replay", "Cached receipt (no new commit)"],
    ["reuse", "HTTP 409"],
    ["tamper", "HTTP 400"],
  ] as const) {
    await press(ui, keyed + ' [data-command="' + id + '"]')
    await ui.wait(get(keyed + " .vr-status") + "?.textContent.includes(" + JSON.stringify(status) + ")")
    assert.equal(await ui.evaluate(get(keyed + " [data-active=true]") + ".dataset.command"), id)
    await check("InstanceParked")
  }
  assert.equal(await ui.evaluate(get(keyed + " [data-command=reset]")), null)
  assert.equal(
    await ui.evaluate(
      all("#transports-and-keys td code") +
        '.find(el => el.textContent === "/statecharts/<name>").getClientRects().length',
    ),
    1,
  )
  await check("InstanceParked")
  assert.equal(await ui.evaluate(get(gate + " .vr-pills")), null)
  await call("headCheckpoint")
  await check("Show full payload")
  const height = get(gate + " .vr-operations") + ".offsetHeight"
  const initialHeight = await ui.evaluate(height)
  assert.match(String(await read(ui, gate + " .vr-payload > .vr-wire .vr-highlight")), /internalNote/u)
  assert.equal(await read(ui, gate + " summary h4 span:first-child"), "StatechartInspect/headCheckpoint")
  await press(ui, gate + " summary")
  await check("Collapse")
  await call("call-parkJournal")
  await check("StatechartInspect/parkJournal")
  await call("incident")
  await check("AccessDenied")
  assert.equal(await ui.evaluate(height), initialHeight)
  assert.deepEqual(await ui.evaluate(all(gate + " .vr-pills button") + ".map(el => el.textContent)"), [
    "incident",
    "listParked",
  ])
  await call("redact")
  await check("[redacted]")
  await check("Show full payload")
  assert.match(String(await read(ui, gate + " .vr-payload > .vr-wire .vr-highlight")), /\[redacted\]/u)
  await press(ui, gate + " summary")
  await check("Collapse")
  await call("call-listParked")
  await check("StatechartOps/listParked")
  await check("Show full payload")
  await press(ui, gate + " summary")
  await check("Collapse")
  await press(ui, gate + " summary")
  await check("Show full payload")
  const destination = gate + " .vr-payload > .vr-wire .vr-highlight"
  assert.match(String(await read(ui, destination)), /"destination": "\[redacted\]"/u)
  await call("redact")
  await check('"destination": "Outcome"')
  assert.match(String(await read(ui, destination)), /"destination": "Outcome"/u)
}

async function docsGeometry(ui: UI, chrome: Chrome) {
  const clearance = []
  const sidebar = []
  for (const [width, height] of [
    [390, 844],
    [320, 700],
  ] as const) {
    await ui.viewport(width, height, "light")
    if (width === 390) {
      await checkEngines(ui, chrome)
      await checkCommittedInspection(ui, chrome)
      await checkViewsRpc(ui, chrome)
    }
    await chrome.navigate("/docs/run-and-observe/model-checking")
    await ui.wait(get(".ms-lesson-configuration .ms-lesson-paths code") + "?.checkVisibility()")
    await ui.evaluate("document.fonts.ready.then(()=>true)")
    await ui.frames()
    assert(
      await ui.evaluate(`(() => {
        const panel = document.querySelector(".ms-lesson-panel")
        const inspector = panel.querySelector(".ms-lesson-configuration")
        const pager = document.querySelector(".ms-lesson-progress")
        return panel.scrollHeight <= panel.clientHeight &&
          inspector.getBoundingClientRect().bottom <= pager.getBoundingClientRect().top
      })()`),
      "Clipped Active leaves inspector at " + width,
    )
    await press(ui, ".ms-lesson [data-next]")
    await ui.wait(`(() => {
      const step = document.querySelector("#beat-2")
      return Math.abs(step.getBoundingClientRect().top - parseFloat(getComputedStyle(step).scrollMarginTop)) < 1
    })()`)
    await ui.evaluate(get(".ms-lesson") + '.scrollIntoView({block:"start",behavior:"instant"})')
    await ui.settleLesson()
    assert.equal(await ui.evaluate(get(".ms-lesson") + ".dataset.beat"), "beat-2")
    await chrome.navigate("/docs/recipes/overview")
    await ui.wait(get("#dynamic-watchers [data-explorable]") + " != null")
    assert.equal(await ui.evaluate(all("article [data-explorable]") + ".length"), 1)
    assert.equal(await ui.evaluate(all("article .ms-lesson-progress, article .ms-eyebrow") + ".length"), 0)
    assert.equal(await ui.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
    await checkSupervision(ui, chrome)
    await chrome.navigate("/docs/supervision/retry-policies-and-exhaustion")
    await ui.evaluate("document.fonts.ready.then(()=>true)")
    await ui.frames()
    assert.equal(await ui.evaluate(all(".ms-lesson-progress") + ".length"), 0)
    assert.equal(await ui.evaluate(all("[data-explorable]") + ".length"), 2)
    assert.equal(await ui.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
    assert.deepEqual(
      await ui.evaluate(`(() => {
        const article = document.querySelector(".ms-lesson-article")
        const id = [...article.querySelectorAll(".ms-inline-code")].find(
          el => el.textContent === "ActivityInterruptedWithoutCancellation")
        const bounds = id.closest("li").getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(id.closest("li"))
        return {
          diagnosticFits: [...range.getClientRects()].every(r => r.left >= bounds.left - 1 && r.right <= bounds.right + 1),
          clipped: [...article.querySelectorAll(".ms-table-scroll,.ms-code-scroll,.rp-lab button")]
            .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)
        }
      })()`),
      { diagnosticFits: true, clipped: [] },
    )
    await chrome.navigate("/docs/data-and-queries/query-gen")
    await ui.evaluate("document.fonts.ready.then(()=>true)")
    await ui.frames()
    assert.equal(await ui.evaluate(all(".ms-lesson-progress,.ms-eyebrow") + ".length"), 0)
    assert.equal(await ui.evaluate(all('[data-explorable="query-gen"]') + ".length"), 1)
    assert.equal(await ui.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
    assert.deepEqual(
      await ui.evaluate(
        all(".ms-table-scroll,.ms-code-scroll,.qg-instrument,.qg-instrument button") +
          ".filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)",
      ),
      [],
    )
    for (const path of [
      "/docs/understand/macrostep",
      "/docs/supervision/activity-defect",
      "/docs/time/timer-inputs",
    ]) {
      await chrome.navigate(path)
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      await ui.frames()
      const { bottom } = await ui.rect(".ms-lesson-intro .ms-deck")
      const { top } = await ui.rect(".ms-lesson-progress")
      await checkPagerOverlay(ui)
      assert(top >= bottom + 4, path + " at " + width + " gap " + (top - bottom))
      clearance.push({ path, width, height, bottom, top, gap: top - bottom })
    }
  }
  await ui.viewport(1440, 900, "dark")
  await checkEngines(ui, chrome)
  await checkCommittedInspection(ui, chrome)
  await checkViewsRpc(ui, chrome)
  await checkSupervision(ui, chrome)
  const capacity = "/docs/capacity-and-settlement"
  const first = capacity + "/contention-and-weighted-capacity"
  for (const path of [
    "/docs/reference/overview",
    "/docs/understand/honest-comparison",
    "/docs/operations/incidents-and-parking",
    capacity,
    first,
  ]) {
    await chrome.navigate(path)
    await ui.evaluate(
      'Promise.all([document.fonts.ready,customElements.whenDefined("motive-doc-sections")]).then(()=>true)',
    )
    await ui.frames()
    const { rail, href, link } = await ui.soon(async () => {
      const rail = await ui.rect(".ms-lesson-sidebar")
      const current = '.ms-lesson-sidebar [aria-current="page"]'
      const href = await ui.evaluate(get(current) + ".pathname")
      assert.equal(href, path === capacity ? first : path)
      const link = await ui.rect(current)
      assert(
        link.top >= rail.top - 1 && link.bottom <= rail.bottom + 1,
        JSON.stringify({ path, rail, link }),
      )
      return { rail, href, link }
    })
    sidebar.push({ path, href, rail: [rail.top, rail.bottom], link: [link.top, link.bottom] })
  }
  return { clearance, sidebar }
}

async function zoomAccessibility(ui: UI, chrome: Chrome) {
  // At 200% a 1280 × 900 desktop has a 640 × 450 CSS viewport with two device pixels per CSS pixel.
  await ui.viewport(640, 450, "dark", 2)
  const results = []
  for (const path of ["/", "/docs/start/getting-started", "/playground", "/docs/reference/overview"]) {
    await chrome.navigate(path)
    if (path === "/playground") await editorReady(ui, "call", false)
    await ui.evaluate("document.fonts.ready.then(()=>true)")
    await ui.frames()
    const metrics = await ui.soon(async () => {
      const metrics = await ui.evaluate(
        "[innerWidth,innerHeight,devicePixelRatio,document.documentElement.scrollWidth-document.documentElement.clientWidth]",
      )
      assert.deepEqual(metrics, [640, 450, 2, 0], path)
      return metrics
    })
    const { nodes } = await ui.send("Accessibility.getFullAXTree")
    const role = (name: string) => nodes.filter((n) => !n.ignored && n.role?.value === name)
    const property = (n: Protocol.Accessibility.AXNode, name: string) =>
      n.properties?.find((p) => p.name === name)?.value.value
    assert.equal(role("main").length, 1, path)
    const navigation = role("navigation").length
    const buttons = role("button")
    const statuses = role("status").filter((n) =>
      ["polite", "assertive"].includes(property(n, "live")),
    ).length
    assert(navigation && statuses && buttons.length, path)
    assert(
      buttons.every((n) => n.name?.value.trim()),
      path + " unnamed button",
    )
    // CDP returns breadth-first nodes. Walk child IDs for the actual reading order.
    const tree = new Map(nodes.map((n) => [n.nodeId, n]))
    const headings: number[] = []
    function visit(node: Protocol.Accessibility.AXNode | undefined) {
      assert(node)
      if (!node.ignored && node.role?.value === "heading") {
        const level = property(node, "level")
        assert(
          node.name?.value.trim() && level >= 1 && level <= (headings.at(-1) ?? 0) + 1,
          path + " " + node.name?.value,
        )
        headings.push(level)
      }
      for (const child of node.childIds ?? []) visit(tree.get(child))
    }
    visit(nodes[0])
    assert.equal(headings.filter((n) => n === 1).length, 1, path)
    assert(headings.includes(2), path)
    results.push({
      path,
      width: metrics[0],
      height: metrics[1],
      dpr: metrics[2],
      overflow: metrics[3],
      main: 1,
      navigation,
      headings,
      buttons: buttons.length,
      statuses,
    })
  }
  return results
}

async function playgroundControls(ui: UI, chrome: Chrome) {
  await ui.viewport(1440, 900, "dark")
  await chrome.navigate("/playground")
  await editorReady(ui, "call")
  const diagnostics: Record<string, string> = {}
  const cases = {
    CS1: 'class Player extends State.Atomic<Player>()("Player") {}\nconst Late = Schema.TaggedStruct("Late", {})',
    CS2: 'class Child extends State.Atomic<Child>()("Child") {}\nclass Parent extends State.Compound<Parent>()("Parent") { static states = States.make(() => [Child]) }',
    CS3: 'const Other = Component.make(() => { class Player extends State.Atomic<Player>()("Player") {} return Player })',
    CS4: 'const $Playback = Playback; export class Player extends $Playback.as<Player>()("Other") {}',
    CS5: 'class PlayerRoot extends State.Atomic<PlayerRoot>()("PlayerRoot") {}',
    CS6: 'class Player extends State.Atomic<Player>()("Player") { static readonly rules = [] }',
  }
  for (const [code, source] of Object.entries(cases)) {
    await editPlayground(
      ui,
      'import { Component, State, States } from "@radiantops/motive"\nimport { Schema } from "effect"\n\n' +
        source,
    )
    diagnostics[code] = await ui.wait(
      all(".pg-diagnostics li button") +
        '.find(n=>n.checkVisibility() && n.textContent.startsWith("motive-lint · ' +
        code +
        ' ·"))?.innerText',
    )
  }
  await chrome.navigate("/playground?example=timers-and-arm-02")
  await editorReady(ui, "timers-and-arm-02")
  const clock: { example: string; now: number; seq: number; timers: string[] }[] = []
  const event = (tag: string) => press(ui, '[data-pg-event="' + tag + '"] button')
  const check = async (now: number, seq: number, remaining: number) => {
    await ui.wait(get(".pg-stepping code") + '?.textContent==="' + now + ' ms"')
    await ui.wait(get('.pg-topology [data-state-path="Waiting"]') + '?.dataset.active==="true"')
    await ui.soon(async () => {
      assert.equal(await read(ui, ".pg-time strong"), "Live at #" + seq)
    })
    const timers = await ui.evaluate(
      all(".pg-events > .pg-clock:not(.pg-stepping) code") + ".map(n=>n.textContent)",
    )
    if (remaining) {
      assert.equal(timers.length, 1)
      assert(timers[0].endsWith(" · " + remaining / 1000 + " s"), timers[0])
    } else assert.deepEqual(timers, [])
    clock.push({ example: await ui.evaluate(get("[data-pg-example]") + ".value"), now, seq, timers })
  }
  await event("BeginWaiting")
  await check(0, 2, 1600)
  const quick = '[data-pg-action="advance-ms"][data-ms="800"]'
  await press(ui, quick)
  await check(800, 2, 800)
  await press(ui, quick)
  await check(1600, 3, 0)
  await selectExample(ui, "restart-and-cancel-02")
  await event("BeginWaiting")
  await check(0, 2, 1600)
  await event("CancelDeadline")
  await check(0, 3, 0)
  const input = "form[data-pg-advance] input"
  for (const ms of [1600, 137]) {
    await press(ui, input)
    await ui.evaluate(get(input) + ".select()")
    await ui.send("Input.insertText", { text: String(ms) })
    await press(ui, "form[data-pg-advance] button")
    await check(ms === 1600 ? 1600 : 1737, 3, 0)
  }
  return { diagnostics, clock }
}

// The checker's answer sits beside the editor. Its witness loads into the timeline, and a repair clears it.
async function checkStuckOrder(ui: UI, chrome: Chrome) {
  const panel = ".pg-checks-panel"
  const verdict = (text: string) =>
    ui.wait(get(panel + " .pg-verdict") + '?.textContent === "' + text + '"')
  const samples = []
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    const mobile = width < 700
    const pane = async (id: string) => mobile && (await press(ui, '[data-pg-action="' + id + '"]'))
    for (const theme of themes) {
      const size = width + "x" + height + "-" + theme
      await ui.viewport(width, height, theme)
      await chrome.navigate("/playground?example=stuck-order")
      await editorReady(ui, "stuck-order", !mobile)
      await verdict("Violated")
      await ui.soon(async () => {
        assert.equal(await read(ui, panel + " header span"), "7 states · 10 transitions", size)
        assert.deepEqual(await ui.evaluate(all(panel + " li") + ".map(li=>li.textContent)"), [
          "resolve Charge",
          'reject Reserve "SoldOut"',
        ])
      })
      samples.push(await activeAudit(ui, panel))
      await ui.capture("playground-check-" + size, width, height)
      await press(ui, '[data-pg-action="witness"]')
      await ui.wait(get(".pg-time strong") + '?.textContent === "Live at #3"')
      for (const path of ["Fulfilling.Payment.Paid", "Fulfilling.Stock.SoldOut"])
        await ui.wait(get('.pg-topology [data-state-path="' + path + '"]') + '?.dataset.active === "true"')
      await ui.capture("playground-witness-" + size, width, height)

      await pane("code")
      const { source, refund } = await ui.soon(async () => {
        const source = await read(ui, ".pg-code > pre")
        const refund = "// always(Refunding)"
        assert.equal(source.split(refund).length, 2)
        return { source, refund }
      })
      await editPlayground(ui, source.replace(refund, refund.slice(3)))
      await ui.wait(get(panel) + "?.dataset.stale !== undefined")
      samples.push(await activeAudit(ui, panel))
      await press(ui, '[data-pg-action="run"]')
      await verdict("Passed")
      await ui.soon(async () => {
        assert.equal(await read(ui, panel + " header span"), "7 states · 11 transitions", size)
        assert.equal(await ui.evaluate(all(panel + " li") + ".length"), 0)
      })
      await pane("code")
      samples.push(await activeAudit(ui, panel, false))
      await ui.capture("playground-check-passed-" + size, width, height)
      // The next visit starts from the example again.
      await press(ui, '[data-pg-action="restore"]')
      await verdict("Violated")
    }
  }
  return { samples: samples.length, textContrast: Math.min(...samples.map((s) => s.textContrast)) }
}

async function keyboardFork(ui: UI) {
  await checkDiagramFit(ui, ".pg-topology")
  // Start on the simulator toolbar, then use the real tab order through the diagram and timeline.
  await ui.evaluate(get('[data-pg-action="reset"]') + ".focus()")
  let tabs = 0
  async function tabTo(selector: string) {
    do {
      await ui.key("Tab")
      assert(++tabs <= 24, "Tab order never reached " + selector)
    } while (!(await ui.evaluate("document.activeElement.matches(" + JSON.stringify(selector) + ")")))
  }
  const camera = get(".pg-stage [data-camera]") + ".getScreenCTM().a"
  const zoom: Record<string, number> = { initial: await ui.evaluate(camera) }
  for (const action of ["out", "actual", "in", "fit"]) {
    await tabTo('[data-camera-action="' + action + '"]')
    await ui.key("Enter")
    await ui.wait('!document.querySelector(".pg-stage [data-moving]")')
    zoom[action] = await ui.evaluate(camera)
  }
  assert.equal(zoom.actual, 1)
  assert(zoom.out! < zoom.initial! && zoom.in! > zoom.actual!, JSON.stringify(zoom))
  assert(Math.abs(zoom.fit! - zoom.initial!) < 0.001, JSON.stringify(zoom))
  await tabTo("[data-pg-step]")
  const slider = []
  for (const [key, step] of [
    ["ArrowLeft", 1],
    ["ArrowRight", 2],
    ["Home", 1],
    ["End", 2],
    ["Home", 1],
  ] as const) {
    await ui.key(key)
    const text = step === 1 ? "Pinned at #1 · Live at #2" : "Live at #2"
    await ui.wait(get(".pg-time strong") + ".textContent===" + JSON.stringify(text))
    await ui.soon(async () => {
      assert.equal(await ui.evaluate(get("[data-pg-step]:focus") + "?.value"), String(step), key)
    })
    slider.push({ key, step })
  }
  await tabTo('[data-pg-action="fork"]')
  await ui.key("Enter")
  await ui.wait(get(".pg-time strong") + '.textContent==="Fork from #1"')
  return { tabs, zoom, slider }
}

async function playgroundProof(ui: UI, chrome: Chrome, width: number, height: number) {
  const mobile = width < 700
  const theme = width === 320 ? "light" : "dark"
  const action = (id: string) => press(ui, '[data-pg-action="' + id + '"]')
  const storage = "(" + savedCall.toString() + ")()"
  const runtime = '[data-pg-runtime="indexeddb"]'
  const identity = get("[data-pg-instance]") + ".dataset.pgInstance"
  const simulator = async () => {
    if (mobile) await action("simulator")
    await ui.wait(get(".pg-running") + '?.dataset.status==="Running"')
  }
  await ui.viewport(width, height, theme)
  await chrome.navigate("/playground")
  await editorReady(ui, "call", !mobile)
  await ui.wait(get('[data-pg-action="run"]') + "?.disabled === false")
  await ui.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: theme },
      { name: "forced-colors", value: "active" },
    ],
  })
  await ui.frames()
  const download = await ui.rect('[data-pg-action="download"]')
  const lesson = await ui.rect(".pg-title a")
  assert(
    download.right <= lesson.left || download.bottom <= lesson.top,
    JSON.stringify({ download, lesson }),
  )
  await ui.rect('[data-pg-action="run"] svg')
  await ui.rect(".pg-ts")
  const checkPane = async (pane: string) => {
    assert(
      await ui.evaluate(`(() => {
        const selected = document.querySelector('.pg-switch [aria-pressed="true"]')
        const active = getComputedStyle(selected)
        const inactive = getComputedStyle(document.querySelector('.pg-switch [aria-pressed="false"]'))
        return selected.dataset.pgAction === "${pane}" && active.textDecorationLine === "underline" &&
          active.backgroundColor !== inactive.backgroundColor && active.color !== inactive.color
      })()`),
      "Forced colors must distinguish " + pane + " at " + width,
    )
  }
  if (mobile) {
    await checkPane("code")
    await ui.capture("playground-code-forced-" + width, width, height)
  }
  await simulator()
  if (mobile) await checkPane("simulator")
  await checkDiagramFit(ui, ".pg-topology")
  await ui.capture("playground-simulator-forced-" + width, width, height)
  await ui.viewport(width, height, theme)
  await press(ui, runtime)
  const instance = await ui.soon(async () => {
    const instance = await ui.evaluate(identity)
    assert(instance)
    return instance
  })
  const original = await ui.wait(storage + ".then(record=>record?.sourceCode)")
  if (mobile) await action("code")
  await editPlayground(ui, original.replace("static rules", "static readonly rules"))
  await ui.wait(get(".pg-diagnostics") + '.textContent.includes("motive-lint · CS6")')
  const lint = await read(ui, ".pg-diagnostics li button span")
  await ui.soon(async () => {
    assert.equal(await read(ui, ".pg-count"), "1")
  })
  const edited = "// Saved edit\n" + original
  await editPlayground(ui, edited)
  await ui.wait(get(".pg-count") + '.textContent==="0"')
  await action("run")
  await simulator()
  await press(ui, '[data-pg-event="Connect"] button')
  await ui.wait(get(".pg-time strong") + '?.textContent==="Live at #2"')
  const saved = await ui.wait(storage + ".then(record=>record?.commands.length===1 && record)")
  assert.equal(saved.instanceId, instance)
  // Monaco reindents multiline input. Compare the exact saved bytes again after reload.
  assert.equal(saved.sourceCode.replace(/^ +/gm, "").trim(), edited.replace(/^ +/gm, "").trim())
  assert.equal(saved.commands[0].tag, "Connect")
  const trace = await ui.soon(async () => {
    const trace = await read(ui, ".pg-trace")
    assert.match(trace, /02Connect→Connected\.Live01Start→Idle/)
    return trace
  })
  await chrome.navigate()
  await editorReady(ui, "call", !mobile)
  await ui.soon(async () => {
    assert.match((await read(ui, ".monaco-editor .view-lines")).replaceAll("\u00a0", " "), /Saved edit/)
  })
  await simulator()
  await ui.soon(async () => {
    assert.equal(await ui.evaluate(identity), instance)
    assert.equal(await read(ui, ".pg-trace"), trace)
    assert.equal((await ui.evaluate(storage)).sourceCode, saved.sourceCode)
    assert.equal(await read(ui, ".pg-time strong"), "Live at #2")
  })
  const keyboard = await keyboardFork(ui)
  for (const event of ["Connect", "HangUp"]) {
    const button = '[data-pg-fork-event="' + event + '"] button'
    await ui.wait(get(button) + "?.disabled === false")
    await ui.click(button)
  }
  await ui.wait(get("[data-pg-instance]") + '.textContent.endsWith("Fork #3")')
  const forkIdentity = await read(ui, "[data-pg-instance]")
  const branches = await ui.soon(async () => {
    const branches = await ui.evaluate(all(".pg-branches code") + ".map(n=>n.textContent)")
    assert.deepEqual(branches, ["Live #2 · Connected.Live", "Fork #3 · Idle"])
    assert.equal(await read(ui, ".pg-events h3"), "Send event")
    assert.match(await read(ui, ".pg-inspector summary"), /^Workbench inspector/)
    const send = await ui.rect(".pg-events")
    const inspector = await ui.rect(".pg-inspector summary")
    assert(send.bottom <= inspector.top, JSON.stringify({ send, inspector }))
    return branches
  })
  for (const polarity of themes) {
    await ui.viewport(width, height, polarity)
    await checkDiagramFit(ui, ".pg-topology")
    await ui.soon(async () => {
      const title = await ui.rect(".pg-events h3")
      const panel = await ui.rect(".pg-simulation")
      assert(title.top >= panel.top && title.bottom <= panel.bottom, JSON.stringify({ title, panel }))
    })
    const file = "playground-fork-" + (mobile ? width + "x" + height : "desktop") + "-" + polarity
    await ui.capture(file, width, height)
  }
  await press(ui, ".pg-inspector summary")
  const tabs: Record<string, number> = {}
  for (const id of ["now", "diff", "json"]) {
    await ui.key("Tab")
    await ui.soon(async () => {
      assert.equal(await ui.evaluate("document.activeElement.dataset.pgAction"), id)
    })
    await ui.key("Enter")
    await ui.soon(async () => {
      assert.equal(
        await ui.evaluate(get('[data-pg-action="' + id + '"]') + '.getAttribute("aria-pressed")'),
        "true",
      )
    })
    const selector = id === "json" ? ".pg-history pre" : ".pg-history .pg-facts"
    await ui.rect(selector)
    const value = await read(ui, selector)
    if (id === "json") assert.match(JSON.stringify(JSON.parse(value)), /Idle/)
    else assert.match(value, id === "now" ? /Active states.*Idle/s : /TriggerHangUp/)
    tabs[id] = value.length
  }
  await action("diff")
  const audits = []
  for (const polarity of themes) {
    await ui.viewport(width, height, polarity)
    audits.push(await activeAudit(ui, ".pg-simulation"))
  }
  await action("close-fork")
  await ui.wait(get(".pg-time strong") + '.textContent==="Live at #2"')
  await ui.soon(async () => {
    assert.equal(await read(ui, ".pg-trace"), trace)
    assert.deepEqual((await ui.evaluate(storage)).commands, saved.commands)
  })
  await action("clear-saved")
  await ui.wait(storage + ".then(record=>record===null)")
  await chrome.navigate()
  await editorReady(ui, "call", !mobile)
  await ui.soon(async () => {
    assert.doesNotMatch(await read(ui, ".monaco-editor .view-lines"), /Saved.edit/)
  })
  await simulator()
  await ui.soon(async () => {
    assert.equal(
      await ui.evaluate(get('[data-pg-runtime="memory"]') + '.getAttribute("aria-pressed")'),
      "true",
    )
    assert.equal(await read(ui, ".pg-time strong"), "Live at #1")
  })
  return {
    audits,
    instance,
    trace,
    sourceRevision: saved.sourceRevision,
    lint,
    keyboard,
    forkIdentity,
    branches,
    tabs,
    cleared: true,
  }
}

async function exactSearch(ui: UI, chrome: Chrome, width: number, height: number) {
  const hits: Record<string, { rank: number; badge: string; target: string }> = {}
  for (const [query, target, name, theme] of [
    ["Query.option", "/docs/data-and-queries/query-option#strict-vs-optional", "query-option", "dark"],
    ["Port.make", "/docs/child-charts/ports#beat-1", "port-make", "dark"],
    ["View.make", "/docs/views-and-rpc/overview#view-surface", "view-make", "light"],
  ] as const) {
    await ui.viewport(width, height, theme)
    await chrome.navigate("/")
    await ui.key("k", 4)
    await ui.wait('document.activeElement?.matches(".ms-palette[open] [role=combobox]")')
    await ui.send("Input.insertText", { text: query })
    const first = ".ms-palette [role=option]"
    await ui.wait(get(first) + "?.dataset.href===" + JSON.stringify(target))
    const badge = first + " small"
    await ui.soon(async () => {
      assert.equal(await read(ui, badge), "API")
    })
    await ui.rect(badge)
    await ui.soon(async () => {
      assert.equal(await read(ui, first + " mark"), query)
    })
    await photo(ui, "search-" + name, width, height, theme)
    await ui.key("Enter")
    await ui.wait("location.pathname+location.hash===" + JSON.stringify(target))
    if (name === "query-option")
      await ui.wait(get("#strict-vs-optional [data-explorable=absence-lab]") + " !== null")
    else if (name === "view-make")
      await ui.wait(get('#view-surface [data-explorable="customer-view-boundary"]') + " !== null")
    else await ui.wait(get("#beat-1 [data-explorable=gateway-layers]") + " !== null")
    hits[query] = { rank: 1, badge: "API", target }
  }
  return hits
}

// These are short, scripted lab visits. For fewer than 50 interactions
// INP is the longest interaction. Include first-input even below the 16 ms
// reporting floor of the Event Timing observer.
function observeVitals() {
  let start: number | undefined,
    previous = 0,
    score = 0
  const metrics: Vitals = (window.__vitals = { lcpMs: null, cls: 0, interactions: {} })
  const observers: (() => void)[] = []
  for (const type of ["largest-contentful-paint", "layout-shift", "event", "first-input"]) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) throw new Error("Missing " + type)
    const collect = (entries: PerformanceEntry[]) => {
      for (const entry of entries) {
        if (type === "largest-contentful-paint") {
          const e = entry as LargestContentfulPaint
          metrics.lcpMs = e.startTime
          if (e.element?.closest("main")) metrics.main = true
        } else if (type === "layout-shift") {
          const e = entry as PerformanceEntry & { hadRecentInput: boolean; value: number }
          if (e.hadRecentInput) continue
          if (start === undefined || e.startTime - previous >= 1000 || e.startTime - start >= 5000) {
            start = e.startTime
            score = 0
          }
          previous = e.startTime
          score += e.value
          metrics.cls = Math.max(metrics.cls, score)
        } else {
          const e = entry as PerformanceEventTiming & { interactionId: number }
          if (!e.interactionId && type !== "first-input") continue
          const id = e.interactionId
          metrics.interactions[id] = Math.max(metrics.interactions[id] ?? 0, e.duration)
          if (e.duration > (metrics.slowest?.ms ?? 0))
            metrics.slowest = {
              ms: e.duration,
              type: e.name,
              on:
                e.target instanceof Element
                  ? (e.target.closest("button,a,input,[role]")?.textContent.trim().slice(0, 40) ?? "")
                  : "",
              waited: Math.round(e.processingStart - e.startTime),
              worked: Math.round(e.processingEnd - e.processingStart),
            }
        }
      }
    }
    const observer = new PerformanceObserver((list) => collect(list.getEntries()))
    observer.observe({ type, buffered: true, ...(type === "event" && { durationThreshold: 16 }) })
    observers.push(() => collect(observer.takeRecords()))
  }
  window.__finishVitals = () => {
    observers.forEach((flush) => flush())
    return { ...metrics, inpMs: Math.max(...Object.values(metrics.interactions)) }
  }
  document.addEventListener(
    "click",
    (event) => {
      if (
        event.isTrusted &&
        event.target instanceof Element &&
        event.target.closest(".ms-engine-switch button,.ms-call-action")
      )
        metrics.inputMs = event.timeStamp
    },
    true,
  )
}
async function measureVisit(driven: UI, chrome: Chrome, path: string) {
  const spent = async () => (await measured(driven)).ThreadTime! * 1000
  const actions: number[] = []
  const timed =
    <T extends unknown[]>(act: (...args: T) => Promise<unknown>) =>
    async (...args: T) => {
      const before = await spent()
      await act(...args)
      actions.push(Math.round(((await spent()) - before) * 10) / 10)
    }
  const ui = { ...driven, click: timed(driven.click), key: timed(driven.key) }
  await ui.viewport(1440, 900, "dark")
  await ui.send("Page.addScriptToEvaluateOnNewDocument", { source: "(" + observeVitals.toString() + ")()" })
  await chrome.navigate(path)
  await ui.evaluate("document.fonts.ready.then(()=>true)")
  // The browser stops looking for the main content at the first action.
  await ui.wait("window.__vitals.main")
  await ui.frames()
  // The browser is new, so this thread has done nothing but load the page.
  const loadMs = Math.round(await spent())
  let insightMs
  if (path === "/") {
    // The first answer under the machine: what each engine keeps when its process stops.
    await ui.evaluate(get(".ms-engines h2") + '.scrollIntoView({block:"start",behavior:"instant"})')
    await ui.click(".ms-engine-switch button")
    await ui.wait(get(".ms-engine-state[data-lost]") + "?.checkVisibility()")
    const kept = await ui.rect('[data-engine="cluster"] .ms-engine-state')
    assert(kept.top >= 0 && kept.bottom <= 900, JSON.stringify(kept))
  } else if (path === "/docs/start/getting-started") {
    // The initial atomic call has no event. Include reaching the first
    // interactive example in both navigation-relative budgets.
    await press(ui, '[data-select-beat="beat-3"]')
    const readout =
      all(".ms-lesson-configuration dt") +
      '.find(dt=>dt.textContent==="snapshot.at(Live)")?.nextElementSibling'
    await ui.wait(readout + '?.textContent==="None"')
    // It is in view. Centring it would scroll on to another step, which has another action.
    await ui.click('.ms-call-action[data-call-action="Connect"]')
    await ui.wait(readout + '?.textContent==="Some" && ' + readout + "?.checkVisibility()")
    const meter = await ui.rect('.ms-call[data-level="Live"] svg')
    assert(meter.top >= 0 && meter.bottom <= 900, JSON.stringify(meter))
    await ui.soon(async () => assert.equal(await read(ui, ".ms-call strong"), "Live · -12 dB"))
  } else if (path === "/docs/understand/honest-comparison") {
    const growth = '[data-explorable="growth"]'
    await press(ui, growth + ' [data-command="Assign"]')
    await ui.wait(get(growth + " .hc-data") + '?.textContent.includes("Ada")')
  } else if (path === "/docs/versioning-and-migrations/migrations") {
    await press(ui, ".mig-timer button:nth-child(2)")
    await ui.wait(get(".mig-output") + '.textContent.includes("11:12:00Z")')
    await press(ui, '[data-demo-action="upgrade"]')
    await ui.wait(get(".mig-live") + '.dataset.phase==="migrated"')
  } else if (path === "/playground") {
    await editorReady(ui, "call")
    await press(ui, '[data-pg-event="Connect"] button')
    await ui.wait(get(".pg-time strong") + '?.textContent==="Live at #2"')
  } else if (path === "/workbench") {
    await ready(ui, "incident", "incident-42-v1", 5)
    await press(ui, '.mw-row[data-seq="2"]')
    await ui.wait(get(selected) + '?.dataset.seq==="2"')
  } else {
    await press(ui, ".ms-search-trigger")
    await ui.rect(".ms-palette[open] input")
  }
  await ui.frames()
  if (path === "/" || path === "/docs/start/getting-started")
    insightMs = await ui.evaluate("performance.now()")
  if (path === "/")
    // The model checker runs in the page, so its own clicks count towards the slowest one.
    for (const phase of ["Stuck", "Passed"]) {
      await ui.click(".ms-check .ms-chip")
      await ui.wait(get(".ms-check") + '?.dataset.phase === "' + phase + '"')
      await ui.frames()
    }
  await ui.wait("window.__vitals.lcpMs && Object.keys(window.__vitals.interactions).length")
  // Observe late shifts past the 500 ms recent-input exclusion.
  await delay(650)
  const metrics = {
    path,
    loadMs,
    actions,
    ...((await ui.evaluate("window.__finishVitals()")) as Vitals & { lcpMs: number; inpMs: number }),
    insightMs,
  }
  const detail = JSON.stringify(metrics)
  assert(metrics.lcpMs > 0 && metrics.inpMs >= 0, detail)
  assert(metrics.cls >= 0 && metrics.cls <= 0.1, detail)
  return metrics
}

const visited = [
  "/",
  "/docs/start/getting-started",
  "/docs/versioning-and-migrations/migrations",
  "/workbench",
  "/playground",
  "/docs/understand/honest-comparison",
  "/docs/reference/overview",
]

async function coldVisits(directory: string, url: string) {
  const samples = []
  for (const path of visited)
    samples.push(
      await coldly(directory, url, {}, async (ui: UI, browser) => {
        const metrics = await measureVisit(ui, browser, path)
        const { loadMs, actions } = metrics
        const detail = JSON.stringify(metrics)
        assert(loadMs > 0 && loadMs <= limits.loadMs, detail)
        assert(actions.length > 0 && Math.max(...actions) <= limits.actionMs, detail)
        return metrics
      }),
    )
  return samples
}

/** Use a new browser, with an empty cache and nothing stored. */
async function coldly<T>(
  directory: string,
  url: string,
  options: { clock?: boolean },
  use: (ui: UI, browser: Chrome) => Promise<T>,
) {
  const browser = await chromium(await mkdtemp(join(directory, "cold-")), url, options)
  const ui = driver(browser)
  try {
    return await use(ui, browser)
  } catch (error) {
    console.error(error)
    await explain(ui, browser, "cold")
    throw error
  } finally {
    await browser.shutdown()
  }
}

/** A free machine shows a click on an empty page within two frames. */
const mostEmptyMs = 32

/**
 * Open an empty page in a browser of its own. Each call clicks there twenty times and gives how long the
 * slowest click took to show. That time is the machine's: its processors, and its graphics if others use them.
 */
async function emptyPage(directory: string, url: string) {
  const browser = await chromium(await mkdtemp(join(directory, "empty-")), url, { clock: true })
  const ui = driver(browser)
  await ui.viewport(1440, 900, "light")
  await ui.evaluate(`(() => {
    document.body.innerHTML = '<button style="position:fixed;inset:0;width:100%;height:100%">0</button>'
    const button = document.querySelector("button")
    window.shown = []
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === "click") window.shown.push(e.duration)
    }).observe({ type: "event", durationThreshold: 16 })
    button.onclick = () => (button.style.background = ++button.textContent % 2 ? "teal" : "white")
  })()`)
  return async () => {
    await ui.evaluate("window.shown.length = document.querySelector('button').textContent = 0")
    for (let i = 0; i < 20; i++) {
      for (const type of ["mousePressed", "mouseReleased"] as const)
        await ui.send("Input.dispatchMouseEvent", { type, x: 700, y: 400, button: "left", clickCount: 1 })
      await delay(30)
    }
    await ui.frames()
    await delay(200)
    assert.equal(await read(ui, "button"), "20", "A click on the empty page got lost")
    // A click that takes less than 16 ms is not listed.
    return ui.evaluate("Math.max(16, ...window.shown)")
  }
}

/**
 * Hold the site to what a visitor may wait, by the clock. This measures one page at a time and nothing
 * runs beside it. It fails if the machine is too busy, because then the clock says little about the site.
 */
async function checkSpeed({ directory, url }: { directory: string; url: string }) {
  const turns = watchTurns()
  cleanup.defer(() => turns.stop())
  const missed: string[] = []
  const machine: ({ when: string; emptyMs: number } & Omit<ReturnType<typeof turns.read>, "busy">)[] = []
  const clickEmpty = await emptyPage(directory, url)
  const quiet = async (when: string) => {
    const emptyMs = await clickEmpty()
    const { busy, ...found } = turns.read()
    machine.push({ when, emptyMs, ...found })
    if (emptyMs > mostEmptyMs)
      busy.push(`a click on an empty page took ${emptyMs} ms to show, more than ${mostEmptyMs} ms`)
    if (busy.length)
      throw new Error(
        `This machine is too busy to measure the speed of the site (${when}): ${busy.join(", and ")}. Nothing was proved. Run it again on a quiet machine.`,
      )
  }
  await delay(3000)
  await quiet("before the start")
  const step = async <T>(name: string, measure: (ui: UI, browser: Chrome) => Promise<[T, string[]]>) => {
    const measured = coldly(directory, url, { clock: true }, measure)
    // Rule out a busy machine before blaming the page, also when the page never got there.
    await measured.catch(() => undefined)
    await quiet(name)
    const [found, over] = await measured
    console.log(
      name.padEnd(38),
      JSON.stringify(found),
      over.length ? "OVER THE LIMIT: " + over.join(", ") : "",
    )
    for (const what of over) missed.push(name + " " + what)
    return found
  }
  const over = (what: string, value: number, limit: number) =>
    value <= limit ? [] : [`${what} ${value} ms, at most ${limit} ms`]
  const under = (what: string, value: number, limit: number) =>
    value < limit ? [] : [`${what} ${value} ms, under ${limit} ms`]
  const visits = []
  for (const path of visited)
    visits.push(
      await step(path, async (ui: UI, browser) => {
        const { lcpMs, inpMs, slowest, inputMs, insightMs, cls } = await measureVisit(ui, browser, path)
        const found = { path, lcpMs, inpMs, slowest, inputMs, insightMs, cls }
        const problems = [...over("LCP", lcpMs, targets.lcpMs), ...over("INP", inpMs, targets.inpMs)]
        if (insightMs !== undefined) {
          assert(inputMs !== undefined && inputMs > 0 && insightMs >= inputMs, JSON.stringify(found))
          problems.push(
            ...under("first input after", inputMs, targets.answerMs),
            ...under("first answer after", insightMs, targets.answerMs),
          )
        }
        return [found, problems]
      }),
    )
  const scrub = await step("dragging along the Workbench's track", async (ui: UI, browser) => {
    await ui.viewport(1440, 900, "light")
    await browser.navigate("/workbench")
    await ready(ui, "incident", "incident-42-v1", 5)
    const found = await scrubCost(ui, Infinity)
    return [found, over("p95", found.p95Ms, targets.scrubMs)]
  })
  const watchdog = await step("stopping an endless loop", async (ui: UI, browser) => {
    await ui.viewport(1440, 900, "dark")
    await browser.navigate("/playground")
    await editorReady(ui, "call")
    const timeoutMs = await stopEndlessLoop(ui)
    return [{ timeoutMs }, under("took", timeoutMs, targets.watchdogMs)]
  })
  if (missed.length) throw new Error("The site is too slow:\n  " + missed.join("\n  "))
  return { visits, scrub, watchdog, machine }
}

async function activeAudit(ui: UI, selector: string, controls = true) {
  await ui.mouse("mouseMoved", { x: 1, y: 1 })
  await ui.frames()
  const { stats, detail } = await ui.soon(async () => {
    const stats: ReturnType<typeof measure> = await ui.evaluate(
      "(" + measure.toString() + ")(" + contrastRatio.toString() + "," + JSON.stringify(selector) + ")",
    )
    const detail = selector + " " + JSON.stringify(stats)
    assert.equal(stats.overflow, 0, detail)
    return { stats, detail }
  })
  if (controls) assert(stats.controlCount > 0 && stats.controlContrast >= 3, detail)
  assert(stats.textCount > 0 && stats.textContrast >= 4.5, detail)
  assert.deepEqual(stats.small, [], detail)
  return stats
}
async function trackB(ui: UI, chrome: Chrome) {
  const results = []
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 700],
  ] as const) {
    const playground = await playgroundProof(ui, chrome, width, height)
    results.push({ width, height, playground })
  }
  return results
}

function accessibility(
  samples: (Pick<
    ReturnType<typeof measure>,
    | "textCount"
    | "controlCount"
    | "minTarget"
    | "textContrast"
    | "controlContrast"
    | "planContrast"
    | "trackContrast"
    | "overflow"
  > & { keyboard?: ReturnType<typeof focusProof> })[],
) {
  const layouts = samples.flatMap((sample) => (sample.keyboard ? [sample.keyboard] : []))
  return {
    layouts: layouts.length,
    activeLayouts: samples.length - layouts.length,
    textSamples: samples.reduce((n: number, s) => n + s.textCount, 0),
    targets: samples.reduce((n: number, s) => n + s.controlCount, 0),
    minTarget: [0, 1].map((i) => Math.min(...samples.map((s) => s.minTarget[i]!))),
    minTextContrast: Math.min(...samples.map((s) => s.textContrast)),
    minControlContrast: Math.min(
      ...samples.flatMap((s) =>
        [s.controlContrast, s.planContrast, s.trackContrast].filter((v) => v != null),
      ),
    ),
    focusChecks: layouts.filter((s) => s.visible).length,
    contentFocusChecks: layouts.filter((s) => s.contentFocus).length,
    minFocusContrast: Math.min(...layouts.map((s) => s.contrast)),
    reducedMotionChecks: layouts.filter((s) => s.reduced && !s.motion.length).length,
    overflowCount: samples.filter((s) => s.overflow > 0).length,
    undersizedTargets: samples.filter((s) => s.minTarget.some((n) => n < 24)).length,
    lowContrastLayouts: samples.filter((s) => s.textContrast < 4.5 || s.controlContrast < 3).length,
  }
}

/** The routes are the longest part, so they are shared out. */
const shares = 8
const shared =
  (n: number) =>
  ({ manifest }: Site) =>
    manifest.routes.filter((_, i) => i % shares === n)

/** Parts that must run alone, so only when somebody asks for them by name. */
const alone = { speed: checkSpeed }
/** Parts that run apart from each other, each with a browser and an origin of its own. */
type Site = Awaited<ReturnType<typeof serveSite>> & {
  directory: string
  chrome: Chrome
  ui: UI
  reopen: () => Promise<Site>
}
async function checkEventSchemas(ui: UI, chrome: Chrome) {
  const path = "/docs/events-and-transitions/event-schemas"
  const admission = "[data-explorable=event-admission]"
  const routing = "[data-explorable=event-routing]"
  const control = (lab: string, id: string) => lab + ' [data-command="' + id + '"]'
  const results = []
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    for (const theme of [...themes, "forced"]) {
      await ui.viewport(width, height, theme === "forced" ? "light" : theme)
      if (theme === "forced")
        await ui.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: "light" },
            { name: "forced-colors", value: "active" },
            { name: "prefers-reduced-motion", value: "reduce" },
          ],
        })
      await chrome.navigate("/docs")
      await chrome.navigate(path + "#decoded-values")
      await ui.wait(get(admission + " textarea") + "?.checkVisibility()")
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
      assert.equal(await ui.evaluate(all("#reserved-prefixes-and-namespaces tbody tr") + ".length"), 13)
      assert.equal(await ui.evaluate(all("article figure") + ".length"), 5)
      if (width === 1440) {
        const invoice = "#public-vs-private details"
        await ui.evaluate(get(invoice) + ".open = true")
        assert.equal(await checkCodeWidth(ui, "article .ms-code-scroll"), 3)
        await ui.evaluate(get(invoice) + ".open = false")
        assert.equal((await ui.rect("#decoded-values .ms-callout")).width, (await ui.rect(admission)).width)
      } else {
        const row = "#reserved-prefixes-and-namespaces tbody tr:first-child"
        assert.equal(
          (await ui.rect(row + " td:first-child")).top,
          (await ui.rect(row + " td:last-child")).top,
        )
      }
      const callout = "#decoded-values .ms-callout"
      assert((await ui.rect(callout)).bottom <= (await ui.rect(admission)).top)
      assert((await ui.rect(admission)).bottom <= (await ui.rect("#decoded-values table")).top)
      const audits = [await activeAudit(ui, "article"), await activeAudit(ui, callout, false)]
      if (theme === "forced") {
        assert.equal(await ui.evaluate("getComputedStyle(" + get(callout) + ").borderStyle"), "solid")
      }
      const focus: number[] = []
      await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
      await ui.frames()
      await ui.capture(["event-schemas", width + "x" + height, theme, "page"].join("-"), width, height)
      if (width === 1440) assert((await ui.rect("#defining-events figure")).bottom <= height)
      async function capture(lab: string, state: string) {
        audits.push(await activeAudit(ui, lab))
        if (theme === "forced" && state !== "editor") {
          const badge = "getComputedStyle(" + get(lab + " .ev-outcome") + ")"
          assert.equal(await ui.evaluate(badge + ".borderWidth"), "1px")
          assert.equal(await ui.evaluate(badge + ".borderStyle"), "solid")
        }
        assert.deepEqual(
          await ui.evaluate(
            all(lab + " *") +
              ".filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.outerHTML.slice(0,120))",
          ),
          [],
        )
        const name = ["event-schemas", width + "x" + height, theme, state].join("-")
        await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        await ui.frames()
        const box = await ui.rect(lab)
        const extent = Math.ceil(box.height) + 24
        await ui.capture(name, width, extent, screenshots, {
          x: 0,
          y: Math.floor(box.top) - 12,
          width,
          height: extent,
          scale: 1,
        })
        const header = (await ui.rect(".ms-header")).height
        const space = height - header
        if (width === 1440) assert(box.height <= space, name + " height " + box.height)
        const top =
          box.height > space && state !== "editor"
            ? box.bottom - height + 12
            : box.top - header - Math.max(12, (space - box.height) / 2)
        await ui.evaluate("window.scrollTo({top:" + top + ",behavior:'instant'})")
        await ui.frames()
        await ui.capture(name + "-viewport", width, height)
      }
      async function tabTo(from: string, to: string) {
        await ui.evaluate(
          get(from) + '.scrollIntoView({block:"center",behavior:"instant"});' + get(from) + ".focus()",
        )
        await ui.key("Tab")
        await ui.wait("document.activeElement === " + get(to))
        const ring: ReturnType<typeof focusProof> = await ui.evaluate(
          "(" + focusProof.toString() + ")(" + contrastRatio.toString() + ")",
        )
        assert(ring.visible && ring.contrast >= 3, JSON.stringify(ring))
        focus.push(ring.contrast)
        await ui.evaluate(get(to) + ".focus({preventScroll:true})")
      }
      const send = async (id: string, expected: string[]) => {
        if (id !== "current") await press(ui, control(admission, id))
        await press(ui, control(admission, "send"))
        await ui.soon(async () =>
          assert.deepEqual(
            await ui.evaluate(all(admission + " [data-result]") + ".map(el=>el.dataset.result)"),
            expected,
          ),
        )
      }
      await tabTo(control(admission, "private"), admission + " textarea")
      if (theme === "forced") {
        const editor = "getComputedStyle(document.activeElement)"
        assert.equal(await ui.evaluate(editor + ".outlineOffset"), "2px")
        assert.equal(await ui.evaluate(editor + ".borderWidth"), "3px")
      }
      await capture(admission, "editor")
      await send("current", ["Pass", "Pass", "Pass", "Refused"])
      assert.match(await read(ui, admission + ' [data-stage="3"]'), /DateTime.Utc.*2026-05-01/u)
      assert.match(await read(ui, admission), /No rule handles AuthorizePayout while in Draft/u)
      await capture(admission, "refused")
      await ui.evaluate(get(admission + " textarea") + ".select()")
      await ui.send("Input.insertText", { text: "{" })
      await ui.wait(get(admission + " textarea") + '.getAttribute("aria-invalid")==="true"')
      await send("current", ["Fail", "Skipped", "Skipped", "Skipped"])
      await send("missing", ["Fail", "Skipped", "Skipped", "Skipped"])
      await capture(admission, "stage1-missing-tag")
      await send("private", ["Pass", "Fail", "Skipped", "Skipped"])
      assert.match(await read(ui, admission), /EventTagMustBelongToChartAlphabet/u)
      await send("bad", ["Pass", "Pass", "Fail", "Skipped"])
      assert.match(await read(ui, admission), /field: amountCents/u)
      assert.equal((await read(ui, admission)).match(/MalformedEvent/gu)?.length, 1)
      await capture(admission, "malformed")
      await send("submit", ["Pass", "Pass", "Pass", "Handled"])
      assert.match(await read(ui, admission), /maya@acme.co/u)
      await send("payout", ["Pass", "Pass", "Pass", "Handled"])
      assert.match(await read(ui, admission + " .ev-summary"), /Scheduled.*seq 2 → 3.*auditCount 1/su)
      assert.match(
        await read(ui, admission + ' [data-stage="4"]'),
        /flaggedLarge: true.*auditCount: 0 → 1/su,
      )
      await capture(admission, "scheduled")
      await send("current", ["Pass", "Pass", "Pass", "Receipt"])
      assert.match(await read(ui, admission), /original receipt/u)
      await ui.evaluate(get(admission + " textarea") + ".select()")
      await ui.send("Input.insertText", {
        text: await ui.evaluate(get(admission + " textarea") + '.value.replace("125000","125001")'),
      })
      await send("current", ["Pass", "Pass", "Pass", "Fail"])
      assert.match(await read(ui, admission), /Conflict.*different payload/su)
      await capture(admission, "conflict")
      await press(ui, control(admission, "reset"))
      assert.match(await read(ui, admission + " .ev-summary"), /Draft.*seq 1.*auditCount 0/su)
      await tabTo(control(routing, "reset"), control(routing, "wire"))
      for (const mode of ["wire", "simulator"]) {
        await press(ui, control(routing, mode))
        await press(ui, control(routing, "bare"))
        assert.match(
          await read(ui, routing),
          mode === "wire" ? /EventTagMustBelongToChartAlphabet/u : /AmbiguousEventAddress/u,
        )
        await capture(routing, mode + "-bare")
        await press(ui, control(routing, "legal"))
        assert.match(await read(ui, routing + " .ev-trace"), /Approve.*true.*SAM/su)
        assert.match(await read(ui, routing + " .ev-regions"), /Pending.*Cleared by SAM/su)
        await press(ui, control(routing, "finance"))
        assert.match(await read(ui, routing + " .ev-regions"), /Cleared by ADA.*Cleared by SAM/su)
        assert.equal(await read(ui, routing + " .ev-outcome"), mode === "wire" ? "Handled" : "Step")
        await capture(routing, mode + "-cleared")
        await press(ui, control(routing, "reset"))
        assert.match(await read(ui, routing + " .ev-regions"), /Pending.*Pending/su)
      }
      results.push({ width, height, theme, audits, focus })
    }
  }
  await ui.viewport(1440, 900, "light")
  for (const [id, tag] of [
    ["event-schemas-01", "Refresh"],
    ["event-schemas-02", "ChangeMessage"],
  ] as const) {
    await chrome.navigate("/playground?example=" + id)
    await editorReady(ui, id)
    await ui.wait(get('[data-pg-event="' + tag + '"]') + "?.checkVisibility()")
    const anchor = "#beat-" + id.slice(-1)
    await chrome.navigate(path + anchor)
    await ui.wait(get(anchor) + "?.checkVisibility()")
    await ui.soon(async () => {
      const top = (await ui.rect(anchor)).top
      assert(top >= (await ui.rect(".ms-header")).bottom && top < 900)
    })
  }
  return { path, results }
}

async function checkDataAndFacets(ui: UI, chrome: Chrome) {
  const path = "/docs/data-and-queries/data-and-facets"
  const tree = '[data-explorable="deployment-facets"]'
  const seeds = '[data-explorable="parallel-seeds"]'
  const control = (lab: string, action: string) => lab + ' [data-command="' + action + '"]'
  const send = async (lab: string, action: string) => {
    await press(ui, control(lab, action))
    await ui.frames()
  }
  const row = (name: string) => read(ui, tree + ' [data-state="' + name + '"]')
  const results = []
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 700],
  ] as const) {
    for (const theme of [...themes, "forced"]) {
      await ui.viewport(width, height, theme === "forced" ? "light" : theme)
      if (theme === "forced")
        await ui.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: "light" },
            { name: "forced-colors", value: "active" },
            { name: "prefers-reduced-motion", value: "reduce" },
          ],
        })
      await chrome.navigate("/docs")
      await chrome.navigate(path)
      await ui.wait(get(seeds + " .df-shapes") + "?.checkVisibility()")
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
      assert.equal(await ui.evaluate(all("article .ms-eyebrow, .ms-lesson-progress") + ".length"), 0)
      assert.equal(await ui.evaluate(all("article figure") + ".length"), 7)
      assert.equal(await ui.evaluate(all("article table") + ".length"), 3)
      for (const id of [
        "beat-1",
        "beat-2",
        "beat-3",
        "state-scoped-lifetimes",
        "startup-seeding",
        "state-owns-the-lifetime",
        "initialization-covers-the-active-path",
        "schemas-defaults-and-types",
        "supplying-data-on-transitions",
      ])
        await ui.rect("#" + id)
      const audits: ReturnType<typeof measure>[] = []
      const rings: number[] = []
      async function capture(state: string, selector: string, focus?: string) {
        const lab = selector.startsWith(tree) ? tree : seeds
        await ui.evaluate(get(selector) + '.scrollIntoView({block:"center",behavior:"instant"})')
        await ui.evaluate(
          'scrollBy({top:-document.querySelector(".ms-header").offsetHeight/2,behavior:"instant"})',
        )
        await ui.frames()
        assert.deepEqual(
          await ui.evaluate(
            all("article *") +
              '.filter(el=>el.checkVisibility() && el.clientWidth && el.scrollWidth>el.clientWidth+1 && !el.matches(".ms-code-scroll") && !el.closest("thead,.ms-sr-only")).map(el=>[el.className,el.textContent.slice(0,40)])',
          ),
          [],
        )
        audits.push(
          await activeAudit(ui, selector.startsWith(tree) || selector.startsWith(seeds) ? lab : "article"),
        )
        if (focus) {
          const button = control(lab, focus)
          await ui.evaluate(get(button) + ".focus({preventScroll:true})")
          await ui.key("Tab", 8)
          await ui.key("Tab")
          assert.equal(await ui.evaluate("document.activeElement === " + get(button)), true)
          const ratio = await ui.evaluate(
            "(" +
              focusRing.toString() +
              ")(" +
              contrastRatio.toString() +
              "," +
              get(button) +
              "," +
              get(lab) +
              ")",
          )
          assert(ratio >= 3, JSON.stringify({ theme, button, ratio }))
          rings.push(ratio)
          const rect = await ui.rect(button)
          assert(rect.top > (await ui.rect(".ms-header")).bottom && rect.bottom < height)
        }
        const name = [width + "x" + height, theme, state].join("-") + (focus ? "-focus-visible" : "")
        await ui.capture(name, width, height)
      }
      const transitions = await read(ui, "#supplying-data-on-transitions")
      assert.match(transitions, /\.update\(Canary,/u)
      assert.doesNotMatch(transitions, /\.updateState/u)
      await capture("opening", "article h1")
      await capture("preflight", tree + " .df-buttons", "RecordCheck")
      await send(tree, "RecordCheck")
      assert.match(await row("Preflight"), /checksPassed: 1.*Updated/u)
      for (const action of ["StartRollout", "BumpCanary", "MuteAlerts"]) await send(tree, action)
      assert.match(await row("Canary"), /retries: 1/u)
      await capture("canary", tree + " .df-tree")
      await send(tree, "Promote")
      assert.match(await row("Canary"), /Option.none\(\).*Exited/u)
      assert.match(await row("Telemetry"), /alertsMuted: true.*Survived/u)
      assert.match(await row("Full"), /sam.*Entered fresh/u)
      await capture("promoted", tree + " .df-tree")
      await send(tree, "Rollback")
      assert.match(await row("RolledBack"), /p99 latency spike/u)
      assert.match(await row("Telemetry"), /Exited/u)
      await send(tree, "RetryRollout")
      assert.match(await row("Canary"), /retries: 0.*Entered fresh/u)
      assert.match(await row("Telemetry"), /alertsMuted: false/u)
      await send(tree, "Promote")
      await send(tree, "Complete")
      assert.match(await row("Live"), /sam/u)
      await send(tree, "Reset")
      assert.match(await row("Preflight"), /checksPassed: 0/u)
      await capture("seed-table", "#initialization-covers-the-active-path .ms-table-scroll")
      await capture("startup", seeds + " .df-faults", "billing-v19")
      await capture("constructor", seeds + " .df-shapes")
      await send(seeds, "billing-v19")
      const snapshot = () => read(ui, seeds + " [data-snapshot]")
      assert.match(await snapshot(), /billing-worker/u)
      assert.doesNotMatch(await snapshot(), /changeTicket/u)
      assert.equal(await ui.evaluate(all(control(seeds, "Promote")) + ".length"), 0)
      assert.match(await snapshot(), /Traffic.*\{\}.*Canary/su)
      for (const [action, law] of [
        ["Omit init", "Assembly · InitiallyEnteredStatesNeedSeeds"],
        ["Drop Telemetry seed", "Boot · SimulatorDefect"],
        ["Seed RolledBack", "Boot · SeedMustBeInitiallyEntered"],
        ["Duplicate Canary", "Boot · DuplicateSeed"],
        ["Omit input schema", "Assembly · InitRequiresInput"],
      ] as const) {
        await send(seeds, action)
        const feedback = await read(ui, seeds + " .df-feedback")
        assert(feedback.includes(law), feedback)
        assert.equal(
          await ui.evaluate(get(control(seeds, "billing-v19")) + ".getAttribute('aria-pressed')"),
          "true",
        )
        assert.match(await snapshot(), /No snapshot/u)
        assert.match(
          await snapshot(),
          law.startsWith("Assembly") ? /Assembly failed before boot/u : /Boot aborted before Snapshot #1/u,
        )
        if (action === "Drop Telemetry seed") {
          assert.match(feedback, /dashboardUrl/u)
          assert.doesNotMatch(feedback, /InitiallyEnteredStatesNeedSeeds/u)
          await capture("missing-seed", seeds + " .df-tuple")
        }
      }
      await capture("fault-reset", seeds + " .df-faults", "Reset")
      await ui.key("Enter")
      await ui.wait(get(seeds + " [data-snapshot]") + '?.textContent.includes("Snapshot #1")')
      assert.match(await snapshot(), /billing-worker/u)
      await send(seeds, "10..50%")
      const shapes = () => read(ui, seeds + " .df-shapes")
      assert.match(
        await shapes(),
        /"minPercent": 5.*"maxPercent": 20.*Boot constructor input · #1.*"minPercent": 10.*"maxPercent": 50.*"retries": 1.*canary.span === 40.*"maxErrorBps": "10"/su,
      )
      await capture("billing-bumped", seeds + " .df-shapes")
      await send(seeds, "api-v42")
      assert.match(await shapes(), /canary.span === 15.*"maxErrorBps": "25"/su)
      await send(seeds, "10..50%")
      assert.match(await shapes(), /canary.span === 40.*"maxErrorBps": "25"/su)
      const before = await snapshot()
      await send(seeds, "80..20%")
      assert.equal(await snapshot(), before)
      assert.match(
        await read(ui, seeds + " [data-rejected=true]"),
        /BumpCanary\(80\.\.20%\).*\["maxPercent"\].*unchanged at #2/su,
      )
      await capture("rejected", seeds + " .df-window", "80..20%")
      await capture("shapes", seeds + " .df-shapes")
      await ui.evaluate(all("article .ms-source-fold") + ".forEach(fold => { fold.open = true })")
      await ui.frames()
      assert.equal(
        await ui.evaluate(all("article .ms-code-scroll") + ".filter(el => el.checkVisibility()).length"),
        7,
      )
      await capture("producer-table", "#supplying-data-on-transitions .ms-table-scroll")
      const programs = ["data-and-facets-01", "data-and-facets-02", "data-and-facets-03"]
      for (const id of programs) {
        await chrome.navigate("/playground?example=" + id)
        await editorReady(ui, id, width >= 700)
        if (width < 700) await press(ui, '[data-pg-action="simulator"]')
        const active = (state: string) =>
          ui.wait(get('.pg-topology [data-state-path="' + state + '"]') + '?.dataset.active === "true"')
        await active("Collecting")
        await press(ui, '[data-pg-event="FinishPacking"] button')
        await active("Ready")
        await ui.wait(get(".pg-time strong") + '?.textContent === "Live at #2"')
        await ui.capture([width + "x" + height, theme, id].join("-"), width, height)
      }
      results.push({
        programs,
        width,
        height,
        theme,
        minRing: Math.min(...rings),
        text: Math.min(...audits.map((a) => a.textContrast)),
        controls: Math.min(...audits.map((a) => a.controlContrast)),
      })
    }
  }
  return { path, results }
}

async function checkPorts(ui: UI, chrome: Chrome) {
  const path = "/docs/child-charts/ports"
  const lab = "#beat-1 [data-explorable=gateway-layers]"
  const ready = () => ui.wait(get(lab + ' [aria-busy="false"]') + " != null")
  const choose = async (id: string) => {
    await press(ui, lab + ' [data-command="' + id + '"]')
    await ready()
  }
  const results = []
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    for (const theme of [...themes, "forced"]) {
      await ui.viewport(width, height, theme === "forced" ? "light" : theme)
      if (theme === "forced")
        await ui.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: "light" },
            { name: "forced-colors", value: "active" },
            { name: "prefers-reduced-motion", value: "reduce" },
          ],
        })
      // Enter from a separate document so repeat hash visits also exercise initial scrolling.
      await chrome.navigate("/docs")
      await chrome.navigate(path + "#beat-1")
      await ready()
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      await ui.soon(async () => {
        const top = (await ui.rect(lab)).top
        assert(top >= (await ui.rect(".ms-header")).bottom && top < height / 2)
      })
      assert.equal(await read(ui, "#handlers h2"), "Complete Port bindings")
      assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
      assert.equal(await ui.evaluate(all("#handlers tbody tr") + ".length"), 6)
      for (const selector of ["#handlers", "#when-to-use-a-port", ".ms-pagination"])
        assert.equal((await ui.rect(selector)).right, (await ui.rect(lab)).right)
      assert.equal(await ui.evaluate(all("article figure") + ".filter(el=>el.checkVisibility()).length"), 3)
      assert.equal(await checkCodeWidth(ui, "article .ms-code-scroll"), 3)
      if (width === 390) {
        assert.equal(
          await ui.evaluate(all("article .ms-code-scroll") + ".every(el=>el.scrollWidth>el.clientWidth)"),
          true,
        )
        assert.equal(
          (await ui.rect(".pt-switch button")).top,
          (await ui.rect(".pt-switch button:last-child")).top,
        )
      }
      const audits: ReturnType<typeof measure>[] = []
      async function capture(state: string, panel?: string) {
        await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        await ui.frames()
        assert.deepEqual(await ui.evaluate(all("article [role=alert]") + ".map(el=>el.innerText)"), [])
        assert.deepEqual(
          await ui.evaluate(
            all("article *") +
              '.filter(el=>el.checkVisibility() && el.clientWidth && el.scrollWidth>el.clientWidth+1 && !el.matches(".ms-code-scroll") && !el.closest("thead,.ms-sr-only")).map(el=>[el.className,el.textContent.slice(0,40)])',
          ),
          [],
        )
        audits.push(await activeAudit(ui, panel ?? "article", panel !== "#handlers"))
        const region = panel && (await ui.rect(panel))
        const y = region ? Math.floor(region.top) - 12 : 0
        const extent = region
          ? Math.ceil(region.height) + 24
          : await ui.evaluate("document.documentElement.scrollHeight")
        const name = [width + "x" + height, theme, state].join("-")
        await ui.capture(name, width, extent, screenshots, { x: 0, y, width, height: extent, scale: 1 })
        if (panel) {
          await ui.evaluate(get(panel) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.frames()
        }
        await ui.capture(name + "-viewport", width, height)
      }
      const stats = () => ui.evaluate(all(lab + " .pt-stats dd") + ".map(el=>el.textContent)")
      const receipts = () =>
        ui.evaluate(
          all(lab + " [data-stage]") +
            '.map(row=>[row.dataset.stage,row.querySelector("code").textContent])',
        )
      function pair(rows: string[][], prefix: string) {
        assert.equal(rows.length, 4)
        for (const part of ["Deposit-2500", "Balance-7500"])
          assert.deepEqual(
            rows.filter(([, detail]) => detail === prefix + "-" + part).map(([stage]) => stage),
            ["issued", "accepted"],
          )
      }
      await capture("page")
      await capture("bindings", "#handlers")
      if (theme === "forced") {
        if (width === 1440) audits.push(await activeAudit(ui, ".ms-lesson-sidebar"))
        audits.push(await activeAudit(ui, ".ms-pagination"))
        await capture("pagination", ".ms-pagination")
      }
      const actions = () =>
        ui.evaluate(all(lab + " .pt-orders button:enabled") + ".map(el=>el.textContent)")
      pair(await receipts(), "order-101")
      assert.deepEqual(await stats(), ["1", "order-101", "None"])
      assert.deepEqual(await actions(), ["Interrupt order-101", "Start order-102"])
      await capture("default", lab)
      await choose("order-102")
      const both = await receipts()
      pair(both.slice(4), "order-102")
      assert.deepEqual(await stats(), ["2", "order-101, order-102", "None"])
      await capture("scoped", lab)
      assert.deepEqual(await actions(), ["Interrupt order-101", "Interrupt order-102"])
      await choose("order-101")
      assert.deepEqual(await stats(), ["2", "order-102", "Closed order-101"])
      assert.deepEqual(await receipts(), both)
      assert.deepEqual(await actions(), ["Restart order-101", "Interrupt order-102"])
      await capture("interrupt", lab)
      await choose("order-101")
      pair((await receipts()).slice(8), "order-101.2")
      assert.deepEqual(await stats(), ["3", "order-102, order-101.2", "Closed order-101"])
      await choose("order-102")
      assert.deepEqual(await actions(), ["Interrupt order-101.2", "Restart order-102"])
      await choose("Sandbox")
      assert.deepEqual(await receipts(), [])
      await choose("order-101")
      pair(await receipts(), "sandbox")
      assert.deepEqual(await stats(), ["Static (shared record)", "None", "None"])
      await capture("sandbox", lab)
      await choose("Per-Instance")
      assert.deepEqual(await receipts(), [])
      await choose("reset")
      assert.deepEqual(await stats(), ["1", "order-101", "None"])
      pair(await receipts(), "order-101")
      assert.deepEqual(chrome.exceptions, [])
      results.push({ width, height, theme, audits })
    }
  }
  return { path, results }
}

async function checkApprovalFactories(ui: UI, chrome: Chrome) {
  const path = "/docs/components/parameterized-component-factories"
  const modes = '[data-explorable="approval-modes"]'
  const reviewers = '[data-explorable="approval-reviewers"]'
  const order = (name: string) => '[data-order="' + name + '"]'
  const results = []
  const palette = () =>
    ui.evaluate(
      all(".ap-lab button[data-command=urgent], #runtime-state-data p a") +
        ".map(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])",
    )
  let forcedPalette: unknown
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    for (const theme of ["dark", "light", "forced"]) {
      await ui.viewport(width, height, theme === "forced" ? "light" : theme)
      if (theme === "forced")
        await ui.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: "light" },
            { name: "forced-colors", value: "active" },
            { name: "prefers-reduced-motion", value: "reduce" },
          ],
        })
      await chrome.navigate(path)
      await ui.wait(get(reviewers) + " !== null")
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      await ui.frames()
      assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
      assert.equal(
        await ui.evaluate(all("article .ms-eyebrow, article details, .ms-exercises") + ".length"),
        0,
      )
      assert.equal(await ui.evaluate(all("article figure .ms-code-frame") + ".length"), 2)
      assert.doesNotMatch(await read(ui, "article"), /\u2014/u)
      const digest = await ui.evaluate(get(".ap-digest code") + ".title")
      assert.match(digest, /^[a-f0-9]{64}$/u)
      const prefix = width + "x" + height + "-" + theme
      const audits: ReturnType<typeof measure>[] = []
      if (theme === "forced") {
        forcedPalette ??= await palette()
        assert.deepEqual(
          await ui.evaluate(
            all(".ap-tree > div:not([data-child],.ap-absent), .ms-lesson-sidebar .ms-doc-section a") +
              '.filter(el => getComputedStyle(el).borderInlineStartWidth !== "0px").map(el => el.textContent)',
          ),
          [],
        )
      }
      assert.equal(
        await ui.evaluate(
          all("article .ms-code-scroll") +
            `.every(el => {
            const lines = [...el.querySelectorAll(".ms-code-line")]
            if (!lines.every(line => line.clientHeight === parseFloat(getComputedStyle(line).lineHeight))) return false
            if (el.scrollWidth === el.clientWidth) return true
            el.scrollLeft = el.scrollWidth
            const reachable = el.scrollLeft + el.clientWidth === el.scrollWidth
            el.scrollLeft = 0
            return reachable && getComputedStyle(el).overflowX === "auto"
          })`,
        ),
        true,
      )
      const capture = async (state: string, panel?: string) => {
        await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        await ui.frames()
        const name = prefix + "-" + state
        const overflow = await ui.evaluate(
          all("article,article *") +
            '.filter(el=>el.clientWidth && el.checkVisibility() && el.scrollWidth>el.clientWidth+1 && !el.closest("thead,.ms-sr-only") && !el.matches(".ms-code-scroll")).map(el=>[el.className,el.textContent.slice(0,45),el.scrollWidth-el.clientWidth])',
        )
        assert.deepEqual(overflow, [], name)
        if (theme !== "forced" || panel === modes || panel === reviewers)
          audits.push(await activeAudit(ui, panel ?? "article", state !== "table" && state !== "recovery"))
        if (theme === "forced") {
          assert.equal(
            await ui.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"),
            0,
          )
          // Chromium can paint an opaque backplate over a HighlightText label in forced colors.
          assert.deepEqual(
            await ui.evaluate(
              all('.ap-actions button:enabled:is([data-command$="-approve"],[data-command$="-confirm"])') +
                '.filter(el=>getComputedStyle(el).forcedColorAdjust!=="none").map(el=>el.textContent)',
            ),
            [],
          )
        }
        // captureBeyondViewport can reset Chromium's forced palette while matchMedia still reports active.
        // Photograph tall panels in overlapping viewport slices without changing device metrics.
        const box = panel && (await ui.rect(panel))
        const tall = box && box.height + 120 > height
        if (panel) {
          await ui.evaluate(
            get(panel) +
              '.scrollIntoView({block:"' +
              (tall ? "start" : "center") +
              '",behavior:"instant"})',
          )
        }
        const stride = height - 140
        const slices = tall ? Math.ceil(box.height / stride) : 1
        for (let i = 0; i < slices; i++) {
          if (i) await ui.evaluate("window.scrollBy({top:" + stride + ",behavior:'instant'})")
          await ui.frames()
          if (theme === "forced") {
            assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), true, name)
            assert.deepEqual(await palette(), forcedPalette, name)
          }
          await ui.capture(i ? name + "-" + (i + 1) : name, width, height)
        }
      }
      const click = async (command: string, selector: string, text: string) => {
        await ui.click('.ap-lab [data-command="' + command + '"]')
        await ui.wait(get(selector) + ".textContent.includes(" + JSON.stringify(text) + ")")
        assert.equal(await ui.evaluate(get(".ap-digest code") + ".title"), digest)
        assert.match(await read(ui, ".ap-digest strong"), /Unchanged/)
      }
      const first = order("PO-1042"),
        second = order("PO-1043")
      const standard = order("standard"),
        escalated = order("escalated")
      await capture("intro")
      await capture("table", ".ms-table-scroll")
      await capture("modes", modes)
      assert.equal(await read(ui, standard + " .ap-absent"), "No Escalated state")
      assert.doesNotMatch(await read(ui, standard + " .ap-tree"), /OrderApproval\.Escalated/u)
      assert.equal(await ui.evaluate(all(".ap-gate button") + ".length"), 1)
      const column = await ui.rect(".ms-table-scroll")
      for (const selector of [".ms-callout", ".ms-callout[data-tone=warning]", modes, reviewers]) {
        const box = await ui.rect(selector)
        assert.equal(box.left, column.left, selector)
        assert.equal(box.width, column.width, selector)
      }
      assert.equal(
        await ui.evaluate(
          all(".ms-callout code") +
            `.some(el => {
              if (el.textContent !== "CheckpointIncompatible") return false
              const range = document.createRange()
              range.selectNodeContents(el)
              return new Set([...range.getClientRects()].map(r => r.top)).size === 1
            })`,
        ),
        true,
      )
      await ui.evaluate(get('[data-command="standard-reset"]') + ".focus()")
      await ui.key("Tab", 8)
      await ui.wait(get('[data-command="urgent"]') + ".matches(':focus-visible')")
      await capture("focus", modes)
      assert.equal(await read(ui, standard + " .ap-accepts code"), "Approve")
      assert.equal(await read(ui, escalated + " .ap-accepts code"), "Approve, Confirm")
      if (width === 1440)
        assert.equal(
          (await ui.rect(standard + " .ap-accepts")).top,
          (await ui.rect(escalated + " .ap-accepts")).top,
        )
      await click("standard-approve", standard, "State.done(OrderApproval)")
      await click("escalated-approve", escalated + " .ap-status", "OrderApproval.Escalated")
      await click("urgent", ".ap-probe", "SchemaError")
      assert.match(await read(ui, ".ap-probe"), /✕ SchemaError/u)
      assert.equal(await ui.evaluate("getComputedStyle(" + get(".ap-probe") + ").borderStyle"), "solid")
      assert.match(await read(ui, ".ap-probe"), /Expected "standard" \| "escalated"/u)
      assert.match(await read(ui, standard + " .ap-status"), /DoneFulfilled#2/u)
      assert.match(await read(ui, escalated + " .ap-status"), /RunningOrderApproval.Escalated#2/u)
      await capture("invalid", modes)
      await click("escalated-confirm", escalated, "State.done(OrderApproval)")
      assert.match(await read(ui, escalated + " .ap-status"), /DoneFulfilled#3/u)
      assert.doesNotMatch(await read(ui, ".ap-probe"), /SchemaError/u)
      await capture("done", modes)
      await click("urgent", ".ap-probe", "SchemaError")
      await click("standard-reset", standard + " .ap-status", "Pending")
      assert.doesNotMatch(await read(ui, ".ap-probe"), /SchemaError/u)
      assert.equal(await read(ui, escalated + " .ap-status"), "DoneFulfilled#3")
      await capture("factory-source", "#validated-factory-overloads figure")
      await capture("links", "#runtime-state-data p:has(a)")
      await capture("reviewers", reviewers)
      assert.equal(await read(ui, first + " dd:last-child"), "Unsettled")
      await click("PO-1042-Ada", first + " dd", "Ada")
      await click("PO-1042-approve", first + " .ap-status", "Escalated")
      assert.equal(await read(ui, first + " dd"), '"Ada"')
      assert.equal(await read(ui, first + " button[aria-current]"), "Assign Ada")
      assert.equal(await read(ui, first + " dd:last-child"), "Unsettled")
      await click("PO-1043-Ada", second + " dd", "Ada")
      await click("PO-1042-Grace", first + " dd", "Grace")
      assert.equal(await read(ui, first + " button[aria-current]"), "Assign Grace")
      assert.equal(await read(ui, second + " button[aria-current]"), "Assign Ada")
      await capture("reassigned", reviewers)
      await click("PO-1042-confirm", first + " dd:last-child", '{"reviewer":"Grace"}')
      assert.equal(await ui.evaluate(all(first + " button[aria-current]") + ".length"), 0)
      assert.equal(await read(ui, '[data-command="PO-1042-Ada"]'), "Probe Assign Ada")
      await capture("receipt", reviewers)
      await click("PO-1042-Ada", first, "AlreadyTerminal")
      assert.match(await read(ui, first + " .ap-step"), /Assign rejected/u)
      assert.match(await read(ui, first + " [data-rejected]"), /AlreadyTerminal/u)
      assert.equal(await read(ui, first + " dd:last-child"), '{"reviewer":"Grace"}')
      assert.equal(await read(ui, first + " .ap-status"), "DoneFulfilled#5")
      assert.equal(await read(ui, second + " .ap-status"), "RunningOrderApproval.Pending#2")
      assert.equal(await read(ui, second + " dd"), '"Ada"')
      await capture("terminal", reviewers)
      await capture("reviewer-source", "#runtime-state-data figure")
      await click("PO-1042-reset", first, "Unassigned")
      assert.equal(await read(ui, second + " dd"), '"Ada"')
      await capture("recovery", '#pure-deterministic-factories [data-tone="warning"]')
      results.push({ width, height, theme, digest, audits, palette: await palette() })
    }
  }
  return { path, results }
}

async function checkVersioning(ui: UI, chrome: Chrome) {
  const path = "/docs/versioning-and-migrations/overview"
  const lab = '[data-explorable="release-activation"]'
  const wire = '[data-explorable="rolling-release"]'
  const choose = (panel: string, id: string) => press(ui, panel + ' [data-command="' + id + '"]')
  const has = (panel: string, text: string) =>
    ui.wait(get(panel) + "?.innerText.includes(" + JSON.stringify(text) + ")")
  const results = []
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    for (const theme of themes) {
      await ui.viewport(width, height, theme)
      await chrome.navigate(path)
      await has(lab, "CheckpointIncompatible (BeforeCommit)")
      await has(wire, "200 ms → 400 ms → 800 ms → … → 51.2 s → 60 s (cap)")
      await has(wire, "V1 recipient could not decode the incoming V2 Send payload")
      await has(wire, 'phase: "BeforeCommit"')
      await has(wire, "Migration.readsMessages returned false")
      await has(wire, "Delivery retries without parking")
      await has(wire, "V2-capable recipient returns")
      await has(wire + ' [aria-current="true"]', "V2 → V1 false")
      await has("#lineage > figure", "Migration.versioned")
      assert.equal(await ui.evaluate(all(".ms-source-fold:not([open])") + ".length"), 3)
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      await ui.wait("document.documentElement.dataset.polarity===" + JSON.stringify(theme))
      const pictures: string[] = []
      const audits = []
      async function check() {
        await ui.frames()
        const overflow = await ui.evaluate(
          all("article, article *") +
            `.filter(el =>
          el.clientWidth && el.checkVisibility() && el.scrollWidth > el.clientWidth + 1 &&
          !el.closest(".ms-sr-only,thead")).map(el=>[el.className,el.textContent.slice(0,40),el.scrollWidth-el.clientWidth])`,
        )
        assert.equal(
          await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
          0,
        )
        assert.deepEqual(overflow, [])
        assert.equal(await ui.evaluate(get(lab + " [role=alert]") + "?.textContent || ''"), "")
        assert.doesNotMatch(await read(ui, "article"), /\u2014/u)
      }
      async function capture(state: string, panel?: string) {
        await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        await ui.frames()
        const region = panel && (await ui.rect(panel))
        const y = region ? Math.floor(region.top) - 12 : 0
        const extent = region
          ? Math.ceil(region.height) + 24
          : await ui.evaluate("document.documentElement.scrollHeight")
        const name = [width + "x" + height, theme, state].join("-")
        await ui.capture(name, width, extent, screenshots, { x: 0, y, width, height: extent, scale: 1 })
        pictures.push(name + ".png")
        await check()
      }
      await capture("page")
      await capture("activation", lab)
      await capture("routing", wire)
      audits.push(await activeAudit(ui, "article"))
      for (const key of ["stable", "unmarked", "field", "type", "topology", "control"]) {
        if (key !== "stable") await choose(lab, key)
        await ui.wait(get(lab) + ".dataset.revision === " + JSON.stringify(key))
        if (key !== "control") {
          await has(lab, "CheckpointIncompatible (Read)")
          await has(lab, "CheckpointIncompatible (BeforeCommit)")
          await has(lab, "V1 checkpoint #1")
          await ui.wait(get(lab + " .rel-diagnosis") + "?.checkVisibility()")
          assert.equal(
            await ui.evaluate(all(lab + " .rel-diff dt") + ".length"),
            key === "topology" ? 7 : key === "unmarked" ? 6 : 5,
          )
          assert.equal(await ui.evaluate(get(lab + ' [data-command="dispatch"]') + ".disabled"), true)
          if (key === "type") {
            await has(lab, "Canonical manifest Same")
            await has(lab + " .rel-diagnosis", "string schema rejected units: 2")
            await has(lab + " .rel-diagnosis", "order-2-type")
            await capture("field-type", lab)
          }
          await choose(lab, "migrate")
          await has(lab, "Migrated #1 → #2")
          if (key === "topology") await has(lab, "Packed.Sealed")
          if (key === "type") {
            await has(lab, "order-2-type")
            await capture("migration", lab)
          }
        } else await has(lab, "Running #1")
        await has(lab, "Deadline and Ref retained")
        await choose(lab, "dispatch")
        await has(lab, key === "control" ? "Shipped #2" : "Shipped #3")
        await check()
      }
      await choose(lab, "reset")
      await has(lab, "Running #1")
      await choose(wire, "compatible")
      await has(wire, "Delivered")
      await choose(wire, "exclusive")
      await has(wire, "CheckpointIncompatible")
      await choose(wire, "listed")
      await has(wire, "Contract failure")
      await choose(wire, "forward")
      await has(wire, "order-1")
      await choose(wire, "ChildOutcome")
      await has(wire, "SchemaError")
      await choose(wire, "unlisted")
      await has(wire, "BeforeCommit")
      await has(wire, "The child has already ended. Its outcome stays pending")
      await has(wire + ' [aria-current="true"]', "V1 → V2 false")
      await check()
      for (const duty of ["Stop", "Expiry"]) {
        await choose(wire, duty)
        await has(wire, "No sender stamp")
        assert.doesNotMatch(await read(ui, wire + " pre"), /sender/u)
      }
      assert.equal(typeof JSON.parse(await read(ui, wire + " pre")).generation, "string")
      audits.push(await activeAudit(ui, wire))
      await ui.evaluate(all("article details") + ".forEach(el=>el.open=true)")
      await check()
      audits.push(await activeAudit(ui, "article"))
      results.push({ width, height, theme, pictures, audits })
    }
  }
  return { path, results }
}

async function checkIncidents(ui: UI, chrome: Chrome) {
  const samples = []
  const path = "/docs/operations/incidents-and-parking"
  const bench = '[data-explorable="supervision"]'
  const consolePanel = '[data-explorable="recovery"]'
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [390, 844],
    [320, 844],
  ] as const) {
    for (const theme of themes) {
      await ui.viewport(width, height, theme, 2)
      await chrome.navigate(path)
      await ui.wait(get(bench) + "?.checkVisibility() && " + get(consolePanel) + "?.checkVisibility()")
      await ui.wait(get(consolePanel) + ".getAttribute('aria-busy') === 'false'")
      assert.equal(
        await ui.evaluate(get('[data-command="summary"]') + ".getAttribute('aria-pressed')"),
        "true",
      )
      const original = await read(ui, ".ip-summary .ip-id")
      assert.match(original, /^incident-[0-9a-f-]{36}$/u)
      assert.equal(await read(ui, '[data-command="current"] .ip-id'), original)
      assert.match(
        await read(ui, ".ip-summary"),
        /origin: Activity.*seq\s#1.*Die.*Payload-free Evidence.*duties.*Outcome.*Failed/su,
      )
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      await ui.frames()
      const clicks: string[] = []
      const pictures: string[] = []
      const overflow: number[] = []
      let minWidth = Infinity
      let minHeight = Infinity
      const check = async () => {
        await ui.frames()
        const excess = await ui.evaluate(
          "document.documentElement.scrollWidth - document.documentElement.clientWidth",
        )
        const targets = await ui.evaluate(`(() => {
          const controls = [...document.querySelectorAll('a[href],button,input,select,textarea,summary,[role="button"],[role="link"],[tabindex="0"]')]
            .filter(el => el.checkVisibility({visibilityProperty:true}))
          const boxes = controls.map(el => el.getBoundingClientRect())
          return {
            width: Math.min(...boxes.map(r => r.width)),
            height: Math.min(...boxes.map(r => r.height)),
            small: controls.filter((_, i) => boxes[i].width < 24 || boxes[i].height < 24)
              .map(el => el.outerHTML.slice(0, 140))
          }
        })()`)
        assert.deepEqual(targets.small, [])
        minWidth = Math.min(minWidth, targets.width)
        minHeight = Math.min(minHeight, targets.height)
        overflow.push(excess)
        assert.equal(excess, 0, [width, theme, clicks.at(-1)].join(" "))
        assert.deepEqual(chrome.exceptions, [])
        assert.equal(await ui.evaluate(get(".ip-instrument [role=alert]") + "?.textContent || ''"), "")
      }
      // Keep the actual viewport for short states. Include the entire region
      // when mobile stacking, long source or expanded evidence extends below it.
      const capture = async (name: string, selector?: string) => {
        const file = [width + "x" + height, theme, name].join("-")
        const region = selector && (await ui.evaluate(get(selector) + ".getBoundingClientRect().toJSON()"))
        if (width === 1440 && selector === consolePanel && !name.includes("archive"))
          assert(region.height + 110 <= height, name + " exceeds viewport: " + region.height)
        if (region && region.height + 110 > height) {
          const y = Math.max(0, Math.floor(region.top + (await ui.evaluate("scrollY"))) - 12)
          const extent = Math.ceil(region.height) + (y ? 24 : 0)
          await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
          await check()
          await ui.capture(file, 2 * width, 2 * extent, screenshots, {
            x: 0,
            y,
            width,
            height: extent,
            scale: 1,
          })
        } else {
          if (selector)
            await ui.evaluate(get(selector) + ".scrollIntoView({behavior:'instant',block:'center'})")
          await check()
          await ui.capture(file, 2 * width, 2 * height)
        }
        pictures.push(file + ".png")
      }
      const click = async (parent: string, action: string) => {
        const selector = parent + ' [data-command="' + action + '"]'
        assert.equal(await ui.evaluate(get(selector) + ".getAttribute('aria-disabled')"), null, action)
        await press(ui, selector)
        clicks.push(action)
        await ui.frames()
        await ui.wait(get(parent) + ".getAttribute('aria-busy') === 'false'")
        await check()
        assert.equal(
          await ui.evaluate("document.activeElement === " + get(selector)),
          true,
          action + " lost focus",
        )
      }
      const trigger = (action: string) => click(bench, action)
      const operate = (action: string) => click(consolePanel, action)
      const status = async (name: string) => assert.equal(await read(ui, ".ip-result summary"), name)
      const token = () => ui.evaluate(get(".ip-inspect .ip-id") + ".title")
      const archive = async (id: string) => {
        await operate("incident")
        assert.equal(await read(ui, ".ip-lookup"), "ops.incident(target, archivedId) → Archived")
        assert.equal(await token(), id)
        await operate("raw")
        assert.equal(await ui.evaluate(get(".ip-summary")), null)
        const json = ".ip-record .ip-diagnostic"
        assert.equal(JSON.parse(await read(ui, json)).incidentId, id)
        assert(
          await ui.evaluate(
            "((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto' && el.clientHeight <= 22 * parseFloat(getComputedStyle(document.documentElement).fontSize))(" +
              get(json) +
              ")",
          ),
        )
      }
      const expand = async (selector: string, name?: string) => {
        await press(ui, selector + " summary")
        await check()
        assert(await ui.evaluate(get(selector) + ".open"))
        if (name === "code-interrupt-parked" && width >= 768)
          assert(
            await ui.evaluate(
              "((el) => el.scrollWidth <= el.clientWidth)(" + get(selector + " .ms-code-scroll") + ")",
            ),
          )
        if (name) await capture(name, selector)
        await press(ui, selector + " summary")
        await check()
      }
      assert.equal(await ui.evaluate(get("[data-lesson]") + ".dataset.polarity"), theme)
      await capture("01-introduction")
      const minTarget = await ui.evaluate(
        'Math.min(...Array.from(document.querySelectorAll(".ip-instrument button"), b => b.getBoundingClientRect().height))',
      )
      assert(minTarget >= 38)
      await ui.soon(async () => {
        assert.equal(
          await ui.evaluate(
            all(".ms-lesson-prose .ms-code-scroll pre") +
              ".every(el=>{const style=getComputedStyle(el);return style.whiteSpace==='pre' && style.overflowX==='auto' && style.fontVariantLigatures==='none'})",
          ),
          true,
        )
      })
      assert.equal(await ui.evaluate(all(".ms-source-fold:not([open])") + ".length"), 4)
      assert.equal(await ui.evaluate(all("#operator-gotchas li") + ".length"), 4)
      assert.match(await read(ui, consolePanel + " + .ms-callout"), /Cluster vs. Memory/u)
      const outcomes = all('#operator-recovery td[data-column="Outcome"] code')
      assert.equal(
        await ui.evaluate(
          outcomes + ".find(el => el.textContent === 'ReplayCommitted').getClientRects().length",
        ),
        1,
      )
      await capture("01-full-page", "body")
      for (const id of [
        "three-failure-paths",
        "only-roots-park",
        "what-parking-blocks-and-holds",
        "operator-recovery",
        "sanitizing-boundaries",
        "operator-gotchas",
      ])
        await capture("section-" + id, "#" + id)
      await capture("05-default", consolePanel)
      await expand("#only-roots-park .ms-source-fold", "code-order-supervision")
      await capture("02-ready", bench)
      await trigger("decline")
      assert.match(await read(ui, ".ip-readout"), /Address rejected.*LabelFailed/su)
      await capture("02-declined", bench)
      await trigger("Reset")
      await trigger("emit")
      assert.match(await read(ui, ".ip-readout"), /Running.*Exhausted/su)
      await capture("02-exhausted", bench)
      await trigger("die")
      assert.match(await read(ui, ".ip-readout"), /NeedsReview.*Escalated \(Child\).*incident-/su)
      await capture("03-supervised", bench)
      await trigger("omits")
      await trigger("die")
      assert.match(await read(ui, ".ip-readout"), /Fulfilling.*Parked.*origin: "Child"/su)
      await capture("04-parked", bench)
      await trigger("handles")
      await trigger("Reset")
      await expand("#operator-recovery .ms-source-fold", "code-operator-recovery")
      await expand("#operator-recovery .ms-source-fold:last-of-type", "code-interrupt-parked")
      const redrive = get('[data-command="redrive"]')
      const activeFill = await ui.evaluate("getComputedStyle(" + redrive + ").backgroundColor")
      const resolved = async () => {
        assert.equal(await ui.evaluate(redrive + ".getAttribute('aria-disabled')"), "true")
        assert.notEqual(await ui.evaluate("getComputedStyle(" + redrive + ").backgroundColor"), activeFill)
        assert.equal(await ui.evaluate("getComputedStyle(" + redrive + ").cursor"), "not-allowed")
        assert.match(await read(ui, ".ip-record"), /Archived incident.*duties \(recorded at park\)/su)
      }
      for (const command of ["fix", "queue"]) {
        const control = get('[data-command="' + command + '"]')
        assert(
          await ui.evaluate(
            "((button) => {const range = document.createRange(); range.selectNodeContents(button.firstChild); return range.getClientRects().length === 1 && button.scrollWidth <= button.clientWidth})(" +
              control +
              ")",
          ),
          command + " wraps at " + width,
        )
      }
      await operate("snapshot")
      await status("client.snapshot → InstanceParked")
      await capture("05-snapshot", consolePanel)
      assert.equal(await token(), original)
      await expand(".ip-result details")
      await operate("send")
      await status('client.send.AddNote({ text: "rush" }) → InstanceParked')
      await capture("05-fence", consolePanel)
      await operate("timeline")
      await status("client.timeline() → 1 retained row")
      await capture("05-timeline", consolePanel)
      await expand(".ip-result details")
      await operate("incident")
      assert.equal(await read(ui, ".ip-lookup"), "ops.incident(target, selectedId) → Active")
      await capture("05-incident", consolePanel)
      await operate("queue")
      await operate("queue")
      await operate("stale")
      await operate("redrive")
      await status("ParkIncidentConflict")
      assert.equal(await token(), original)
      await capture("06-conflict", consolePanel)
      await operate("current")
      await operate("redrive")
      await status("StillParked")
      assert.notEqual(await token(), original)
      assert.equal(await ui.evaluate(get('[data-command="stale"] .ip-id') + ".title"), original)
      assert.match(await read(ui, ".ip-held"), /rush.*signature.*Queued behind park/su)
      await capture("07-held", consolePanel)
      await operate("stale")
      await archive(original)
      await capture("07-rotated-archive", consolePanel)
      await operate("summary")
      await operate("current")
      const current = await token()
      assert.notEqual(current, original)
      await operate("fix")
      await operate("redrive")
      await status("ReplayCommitted")
      assert.match(await read(ui, ".ip-held"), /Drained in order/u)
      assert.match(await read(ui, ".ip-timeline"), /VerifyCustoms.Defect.*ReadyToShip/su)
      assert.equal(await read(ui, ".ip-notes .ip-diagnostic"), '["rush","signature"]')
      await resolved()
      await capture("08-recovered", consolePanel)
      await archive(current)
      await capture("08-archive", consolePanel)
      await operate("summary")
      await operate("snapshot")
      await status("client.snapshot → ReadyToShip (seq #5)")
      await operate("send")
      await status('client.send.AddNote({ text: "rush" }) → Handled')
      await operate("Reset")
      await operate("redrive")
      await operate("interrupt")
      await status("Interrupted")
      assert.match(await read(ui, ".ip-held"), /Dropped on interrupt/u)
      await resolved()
      await capture("09-interrupted", consolePanel)
      await archive(await token())
      await capture("09-archive", consolePanel)
      await operate("summary")
      await operate("snapshot")
      await status("client.snapshot → Interrupted (seq #2)")
      await operate("timeline")
      await status("client.timeline() → 2 retained rows")
      await operate("Reset")
      await expand("#sanitizing-boundaries .ms-source-fold", "code-sanitized-activity")
      // Include links inside the mobile drawer and the collapsed page outline.
      await ui.evaluate(
        all(".ms-lesson-drawer, .ms-on-page, .ms-upcoming") + ".forEach(el => el.open = true)",
      )
      await check()
      samples.push({
        width,
        height,
        theme,
        dpr: 2,
        minTarget,
        pageMinTarget: [minWidth, minHeight],
        initialIncidentId: original,
        clicks,
        pictures,
        maxOverflow: Math.max(...overflow),
        checks: overflow.length,
      })
    }
  }
  return { samples, exceptions: chrome.exceptions }
}

async function checkTopology({ ui, chrome }: Site) {
  const path = "/docs/understand/state-topology-and-history"
  const draft = "[data-explorable=draft-session]"
  const desk = "[data-explorable=release-desk]"
  const results = []
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 800],
  ] as const) {
    for (const theme of [...themes, "forced"]) {
      const prefix = ["topology", width + "x" + height, theme].join("-")
      const media = async () => {
        await ui.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: theme === "dark" ? "dark" : "light" },
            { name: "forced-colors", value: theme === "forced" ? "active" : "none" },
            { name: "prefers-reduced-motion", value: "reduce" },
          ],
        })
        await ui.frames()
      }
      await ui.viewport(width, height, theme === "dark" ? "dark" : "light")
      await media()
      await chrome.navigate(path)
      await ui.wait(get(draft) + "?.checkVisibility()")
      await ui.evaluate("document.fonts.ready.then(()=>true)")
      const audits: Array<ReturnType<typeof measure> & { state: string }> = []
      async function capture(state: string, panel?: string) {
        await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        await ui.frames()
        const name = prefix + "-" + state
        assert.equal(await ui.evaluate("matchMedia('(forced-colors:active)').matches"), theme === "forced")
        const selector = panel ?? "article"
        const overflow = await ui.evaluate(
          all(selector + " *") +
            '.filter(el=>el.clientWidth && el.checkVisibility() && el.scrollWidth>el.clientWidth+1 && !el.closest("thead,.ms-sr-only")).map(el=>[el.className,el.textContent.slice(0,45),el.scrollWidth-el.clientWidth])',
        )
        assert.deepEqual(overflow, [], name + " " + JSON.stringify(overflow))
        audits.push({ state, ...(await activeAudit(ui, selector)) })
        const box = panel ? await ui.rect(panel) : undefined
        const y = box ? Math.floor(box.top) - 10 : 0
        const extent = box
          ? Math.ceil(box.height) + 20
          : Number(await ui.evaluate("document.documentElement.scrollHeight"))
        await ui.capture(name, width, extent, screenshots, { x: 0, y, width, height: extent, scale: 1 })
        if (theme === "forced") await media()
      }
      async function act(panel: string, command: string, expected: string, state?: string) {
        await press(ui, panel + ' [data-command="' + command + '"]')
        await ui.wait(get(panel) + ".textContent.includes(" + JSON.stringify(expected) + ")")
        if (state) await capture(state, panel)
      }
      const bar = async (panel: string) => (await ui.rect(panel + " .th-bar")).height
      const draftHeight = await bar(draft)
      const deskHeight = await bar(desk)
      const frameOffset = async () =>
        (await ui.rect(desk + " .th-parallel")).top - (await ui.rect(desk)).top
      const initialOffset = await frameOffset()
      await capture("page")
      await capture("paused", draft)
      await capture("desk-start", desk)
      await ui.evaluate(all("article .ms-source-fold") + ".forEach(el=>el.open=true)")
      assert.equal(await ui.evaluate(all("article .ms-source-fold[open]") + ".length"), 2)
      await capture("sources")
      await ui.evaluate(all("article .ms-source-fold") + ".forEach(el=>el.open=false)")
      await act(draft, "Ordinary", "Editor → Workspace → Overview", "ordinary")
      await act(draft, "Shallow", "Editor → Workspace → Editing → Outline", "shallow")
      await act(draft, "Deep", "Editor → Workspace → Editing → Body", "deep")
      await press(ui, draft + " summary")
      await ui.wait(get(draft + " details[open]") + "?.checkVisibility()")
      const strips = all(draft + " .th-refs b")
      assert.equal(await ui.evaluate(strips + ".length"), 2)
      assert(
        await ui.evaluate(
          strips +
            '.every(el=>getComputedStyle(el).whiteSpace==="pre-wrap" && getComputedStyle(el).overflowWrap==="anywhere" && el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight)',
        ),
      )
      await capture("references", draft)
      await act(draft, "FirstVisit", "Standby", "empty")
      assert.equal(await bar(draft), draftHeight)
      await act(draft, "Shallow", "Editor → Workspace → Editing → Outline", "first-shallow")
      await act(draft, "Deep", "phase: history", "first-deep")
      await act(draft, "Pause", "Body → Editing → Workspace")
      await act(draft, "Deep", "Editor → Workspace → Editing → Body", "second-deep")
      assert.doesNotMatch(await read(ui, draft), /phase: history/u)
      await act(draft, "EditPause", "Standby")
      await act(desk, "Shallow", "Pending review", "first-shallow-desk")
      await act(desk, "Deep", "SecurityAudit", "first-deep-desk")
      await act(desk, "Ordinary", "LegalQueue → Security → SecurityQueue", "queues")
      await act(desk, "AdvanceLegal", "Ada", "legal")
      await act(desk, "AdvanceSecurity", "SEC-14", "both")
      await act(desk, "Pause", "SecurityAudit → Security → LegalReview → Legal → Reviewing", "suspended")
      await act(desk, "Ordinary", "unassigned", "desk-ordinary")
      await act(desk, "Shallow", "Ada", "desk-shallow")
      await act(desk, "Deep", "NDA checked", "desk-deep")
      assert.equal(await bar(desk), deskHeight)
      await act(desk, "Single", "LegalReview → Security → SecurityQueue", "single")
      assert.equal(await frameOffset(), initialOffset)
      await act(desk, "Both", "LegalReview → Security → SecurityAudit", "orthogonal")
      assert.equal(await frameOffset(), initialOffset)
      await act(desk, "Default", "ReleaseDesk → Reviewing", "default")
      assert.equal(await frameOffset(), initialOffset)
      const links = []
      for (const n of [1, 2]) {
        const id = "state-topology-and-history-0" + n
        await chrome.navigate("/playground?example=" + id)
        await editorReady(ui, id, false)
        if (width <= 390) await press(ui, '[data-pg-action="simulator"]')
        await ui.wait(get(".pg-running") + '?.dataset.status==="Running"')
        const status = await ui.evaluate(get(".pg-running") + ".dataset.status")
        await ui.capture(prefix + "-playground-" + n, width, height)
        const anchor = "#beat-" + n
        await chrome.navigate(path + anchor)
        await ui.wait(get(anchor) + "?.checkVisibility()")
        await ui.soon(async () => {
          assert.equal(await ui.evaluate("location.hash"), anchor)
          const rect = await ui.rect(anchor)
          assert(
            rect.top >= (await ui.rect(".ms-header")).bottom - 1 && rect.top < height,
            JSON.stringify(rect),
          )
        })
        await ui.capture(prefix + "-return-" + n, width, height)
        links.push({ id, status, anchor, top: (await ui.rect(anchor)).top })
      }
      for (const anchor of ["#returns", "#first-entry"]) {
        await chrome.navigate("/docs")
        await chrome.navigate(path + anchor)
        await ui.wait(get(anchor) + "?.checkVisibility()")
        await ui.soon(async () => {
          const { top } = await ui.rect(anchor + " h2")
          assert(top >= (await ui.rect(".ms-header")).bottom - 1 && top < height, anchor + " " + top)
        })
      }
      results.push({ width, height, theme, audits, links })
    }
  }
  return { path, results }
}

const parts: Record<string, (site: Site) => Promise<object>> = {
  topology: checkTopology,
  async completion({ ui, chrome }) {
    const path = "/docs/understand/completion-and-terminal-lifecycle"
    const job = "[data-explorable=terminal-job]"
    const join = "[data-explorable=parallel-join]"
    const batch = "[data-explorable=fixed-batch]"
    const retry = "[data-explorable=retry-budget]"
    const post = "[data-explorable=post-end]"
    const cleanup = "[data-explorable=publication-cleanup]"
    const captures: (ReturnType<typeof measure> & { name: string })[] = []
    const links = []
    for (const [width, height] of [
      [320, 800],
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of ["dark", "light", "forced"]) {
        const prefix = "completion-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate("/docs")
        await chrome.navigate(path)
        const ready = async () => {
          await ui.wait(all(".cl-lab [aria-busy=false]") + ".length===6")
          await ui.evaluate("document.fonts.ready.then(()=>true)")
          await ui.frames()
        }
        await ready()
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow,article .ms-lesson") + ".length"), 0)
        for (const anchor of ["status", "beat-1", "beat-2", "beat-3", "beat-4", "cleanup"]) {
          assert.equal(await ui.evaluate(all("article #" + anchor) + ".length"), 1)
        }
        const capture = async (label: string, region = "article") => {
          const name = prefix + "-" + label
          await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
          if (theme === "forced")
            assert(
              await ui.evaluate(`(() => {
              const sample = document.createElement("span")
              sample.style.cssText = "forced-color-adjust:none;color:GrayText"
              document.body.append(sample)
              const gray = getComputedStyle(sample).color
              sample.remove()
              return [...document.querySelectorAll(".cl-lab button:disabled")].every(b=>getComputedStyle(b).color===gray)
            })()`),
            )
          const stats = await activeAudit(ui, region)
          assert.deepEqual(
            await ui.evaluate(
              all(".cl-lab,.cl-lab *,article .ms-code-scroll,article .ms-table-scroll") +
                ".filter(e=>e.checkVisibility()&&e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.textContent.slice(0,50)])",
            ),
            [],
          )
          const bounds = await ui.rect(region)
          const y = region === "article" ? 0 : Math.floor(bounds.top) - 10
          const h =
            region === "article"
              ? await ui.evaluate("document.documentElement.scrollHeight")
              : Math.ceil(bounds.height) + 20
          await ui.capture(name, width, h, screenshots, { x: 0, y, width, height: h, scale: 1 })
          captures.push({ name, ...stats })
        }
        const click = async (region: string, command: string, expected: string) => {
          await ui.click(region + ' [data-command="' + command + '"]')
          await ui.wait(
            get(region + " [aria-busy=false]") + "?.textContent.includes(" + JSON.stringify(expected) + ")",
          )
        }
        const ending = (id: string, text: string) => click(job, id, text)
        await capture("full")
        assert.equal(await ui.evaluate(all("article .ms-source-fold:not([open])") + ".length"), 5)
        await ui.evaluate(all("article .ms-source-fold") + ".forEach(el=>el.open=true)")
        await capture("sources")
        await ui.evaluate(all("article .ms-source-fold") + ".forEach(el=>el.open=false)")
        for (const [command, status] of [
          ["Finish", "Done"],
          ["Fail", "Error"],
          ["Crash", "Escalated"],
          ["Interrupt", "Interrupted"],
          ["Cancel", "Cancelled"],
          ["unborn", "Interrupted"],
        ] as const) {
          await ending(command, status)
          assert.equal(await ui.evaluate(get(job + " [aria-pressed=true]") + ".dataset.command"), command)
          if (command === "Finish")
            assert.match(
              await read(ui, job),
              /start:exited".*start:exited:terminal".*\["", "Published"\]/su,
            )
          if (command === "unborn") assert.match(await read(ui, job), /seq 1.*No root data.*\[\]/su)
          await capture(command, job)
          await ending("reset", "Running")
        }
        await click(join, "reject", "Editorial.Rejected")
        await capture("waiting", join)
        await click(join, "approve", 'Exit.Failure("typo")')
        await capture("joined", join)
        await click(batch, "editorial", 'Exit.Failure("typo")')
        await capture("partial", batch)
        await click(batch, "legal", 'editorial: Exit.Failure("typo")')
        await capture("batch", batch)
        await click(batch, "empty", "{}")
        await capture("empty", batch)
        await click(batch, "children", "Queue")
        await click(batch, "complete", "legalDone")
        await click(batch, "parent", "SendTargetMustBeRunning")
        await capture("settled", batch)
        await click(batch, "cancel", 'status: "cancelled"')
        await capture("cancelled", batch)
        await click(batch, "restart", "seq 1")
        assert.equal(await read(ui, batch + " [aria-pressed=true]"), "Child jobs")
        await click(retry, "try", "WaitRetry")
        await capture("retrying", retry)
        await click(retry, "wake", "attempt 2")
        assert.match(await read(ui, retry), /Handler attempts recorded1.*fired at 1000 ms/su)
        await capture("retry", retry)
        await click(retry, "try", 'Fail("unavailable")')
        await capture("exhausted", retry)
        await click(retry, "reset", "Mail")
        await click(retry, "die", "Deliver.Defect")
        await capture("defect", retry)
        for (const command of ["Finish", "Interrupt"]) {
          await click(post, command, command === "Finish" ? "Done" : "Interrupted")
          await click(post, "send", "InstanceEnded")
          assert.match(await read(ui, post), /AlreadyTerminal.*committed: false.*seq 2 → 2.*seq 2 → 2/su)
          await capture("send-" + command, post)
          await click(post, "repeat", "AlreadyTerminal")
          await ui.wait(get(post + " [data-command=repeat]") + ".getAttribute('aria-pressed')==='true'")
          assert.doesNotMatch(await read(ui, post), /InstanceEnded/u)
          await capture("repeat-" + command, post)
          await click(post, "reset", "Running")
        }
        await click(cleanup, "stage", "Publishing")
        await capture("publishing", cleanup)
        await click(cleanup, "Interrupt", "Interrupted")
        assert.match(await read(ui, cleanup), /pendingPublications · 1/u)
        await capture("interrupted", cleanup)
        await click(cleanup, "confirm", "Stale (Superseded)")
        assert.match(await read(ui, cleanup), /pendingPublications · 0/u)
        await capture("confirmed", cleanup)
        for (const n of [1, 2, 3, 4]) {
          const id = "completion-and-terminal-lifecycle-0" + n
          const href = "/playground?example=" + id
          assert.equal(await ui.evaluate(all('article a[href="' + href + '"]') + ".length"), 1)
          await chrome.navigate(href)
          await editorReady(ui, id, false)
          if (width < 500) await press(ui, '[data-pg-action="simulator"]')
          await ui.wait(get(".pg-running") + '?.dataset.status==="Running"')
          assert.equal(await ui.evaluate(all('main a[href="' + path + '"]') + ".length"), 1)
          await ui.capture(prefix + "-" + id, width, height)
          const anchor = "#beat-" + n
          await chrome.navigate(path + anchor)
          await ready()
          assert.equal(await ui.evaluate("location.hash"), anchor)
          const box = await ui.rect("article " + anchor)
          assert(box.top >= 0 && box.top < height, JSON.stringify(box))
          links.push({ id, width, height, theme, anchor, top: box.top, status: "Running", lesson: path })
        }
      }
    }
    return { samples: captures, links }
  },
  async delegatingAuthority({ ui, chrome }) {
    const slug = "delegating-resource-authority-with-attenuation"
    const path = "/docs/resource-boundaries/" + slug
    const chain = "[data-explorable=delegation]"
    const claim = "[data-explorable=admission]"
    const results = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 800],
    ] as const) {
      for (const theme of [...themes, "forced"]) {
        const name = "delegation-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ui.wait(get(claim) + "?.checkVisibility()")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        if (theme === "forced") assert(await ui.evaluate("matchMedia('(forced-colors: active)').matches"))
        else
          assert.equal(await ui.evaluate("getComputedStyle(document.documentElement).colorScheme"), theme)
        const audits = []
        const capture = async (state: string, selector?: string) => {
          await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          const audit = await activeAudit(ui, selector ?? ".ms-lesson-article")
          assert.deepEqual(
            await ui.evaluate(
              all(".da-lab, .da-lab *, .ms-table-scroll, .ms-code-scroll, .ms-source-fold") +
                ".filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el=>el.outerHTML.slice(0,130))",
            ),
            [],
            name + " " + state,
          )
          const box = selector && (await ui.rect(selector))
          const y = box ? Math.floor(box.top) - 10 : 0
          const extent = box
            ? Math.ceil(box.height) + 20
            : Number(await ui.evaluate("document.documentElement.scrollHeight"))
          await ui.capture(name + "-" + state, width, extent, screenshots, {
            x: 0,
            y,
            width,
            height: extent,
            scale: 1,
          })
          return { state, ...audit }
        }
        const change = async (lab: string, command: string) => {
          const button = lab + ' [data-command="' + command + '"]'
          await press(ui, button)
          await ui.wait(get(button) + "?.ariaPressed==='true'")
        }
        const check = async (lab: string, state: string, expected: string) => {
          const success = expected === "Accepted" || expected === "Read.Done"
          assert.equal(await read(ui, lab + " .da-outcome strong"), (success ? "✓ " : "× ") + expected)
          if (lab === claim) {
            assert.deepEqual(
              await ui.evaluate(all(claim + " dd") + ".slice(-3).map(el=>el.textContent)"),
              expected === "Read.Done" ? ["1", "Yes", "Running"] : ["0", "No", "Running"],
            )
          }
          return capture(state, lab)
        }
        audits.push(await capture("page"))
        assert((await ui.rect(chain + " .da-chain")).bottom <= (await ui.rect(chain + " input")).top)
        assert.equal(
          await ui.evaluate(
            all('.da-lab button[aria-pressed="true"]') +
              ".every(el=>getComputedStyle(el).textDecorationLine===" +
              JSON.stringify(theme === "forced" ? "underline" : "none") +
              ")",
          ),
          true,
        )
        if (width < 500) {
          for (const [lab, rows] of [
            [chain, 2],
            [claim, 3],
          ] as const) {
            const presets: number[][] = await ui.evaluate(
              all(lab + " .da-presets button") + ".map(el=>[el.offsetTop,el.offsetWidth])",
            )
            assert.equal(new Set(presets.map(([top]) => top)).size, rows)
            assert.equal(new Set(presets.map(([, size]) => size)).size, 1)
          }
        }
        const wide = "StepDefect · ResourceScopeMustNarrow"
        const invalid = "StepDefect · ChildInputMustBeAttenuated"
        audits.push(await check(chain, "narrow", "Accepted"))
        for (const [command, reset, state] of [
          ["other/", "acme/public/", "prefix"],
          ["3", "1", "max"],
          ["urgent", "normal", "tier"],
        ] as const) {
          await change(chain, command)
          audits.push(await check(chain, state, wide))
          await change(chain, reset)
        }
        for (const state of ["Dropped", "Malformed"]) {
          await change(chain, state)
          audits.push(await check(chain, state, invalid))
          assert(await ui.evaluate(get(chain + " fieldset") + ".disabled"))
          assert.equal(await read(ui, chain + " .da-skipped"), "Skipped because Middle did not boot.")
          assert.equal(
            await ui.evaluate(all(chain + " dd") + ".every(el=>el.textContent==='Skipped')"),
            true,
          )
        }
        await change(chain, "Valid")
        assert.equal(await ui.evaluate(get(chain + " fieldset") + ".disabled"), false)
        const denied = "Read.Error · Unauthorized"
        audits.push(await check(claim, "handbook", "Read.Done"))
        for (const [command, reset, state] of [
          ["2", "1", "permits"],
          ["urgent", "normal", "class"],
          ["acme/payroll.md", "acme/public/handbook.md", "payroll"],
        ] as const) {
          await change(claim, command)
          audits.push(await check(claim, state, denied))
          await change(claim, reset)
        }
        await change(claim, "Closed")
        audits.push(await check(claim, "closed", "Read.Error · Closed"))
        await change(claim, "acme/payroll.md")
        audits.push(await check(claim, "precedence", denied))
        await ui.evaluate(all("article .ms-source-fold") + ".forEach(el=>el.open=true)")
        await ui.frames()
        assert.equal(await ui.evaluate(all("article .ms-source-fold[open]") + ".length"), 3)
        audits.push(await capture("expanded"))
        const returns = []
        for (const index of [1, 2, 3]) {
          const example = slug + "-0" + index
          await chrome.navigate("/playground?example=" + example)
          await editorReady(ui, example, false)
          if (width < 500) await ui.click('[data-pg-action="simulator"]')
          await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
          await ui.capture(name + "-playground-" + index, width, height)
          const anchor = "#beat-" + index
          await chrome.navigate(path + anchor)
          await ui.wait(get(anchor) + "?.checkVisibility()")
          await ui.soon(async () => {
            const top = (await ui.rect(anchor)).top
            assert(top >= (await ui.rect(".ms-header")).bottom && top < height, String(top))
          })
          assert.equal(await ui.evaluate("location.hash"), anchor)
          returns.push({ example, status: "Running", anchor })
        }
        await ui.evaluate("location.hash = 'scope-boundary'")
        await ui.soon(async () => {
          const top = (await ui.rect("#scope-boundary")).top
          assert(top >= (await ui.rect(".ms-header")).bottom && top < height, String(top))
        })
        results.push({ width, height, theme, audits, returns })
      }
    }
    return { path, results }
  },
  async persistence({ ui, chrome }) {
    const path = "/docs/run-and-observe/persistence-and-recovery"
    const samples = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 844],
    ] as const)
      for (const theme of ["dark", "light", "forced"]) {
        const name = "recovery-" + width + "-" + theme
        await ui.viewport(width, height, theme === "light" ? "light" : "dark")
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        await ui.rect(".pr-lab")
        assert.equal(await ui.evaluate(all(".pr-lab") + ".length"), 2)
        assert.equal(await ui.evaluate(all("article .ms-source-fold:not([open])") + ".length"), 6)
        assert.equal(await ui.evaluate(all("article .ms-eyebrow, .ms-lesson-stage") + ".length"), 0)
        for (const id of [
          "order-42",
          "sql-transaction",
          "diagnostics",
          "beat-1",
          "beat-2",
          "keeping-the-head",
          "receiver-fences",
          "one-chart-three-runtimes",
          "browser-sharedworker-and-idb",
          "server-views-and-causal-reads",
          "effect-ui-binding",
        ])
          await ui.rect("#" + id)
        const fullHeight = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "-full", width, fullHeight, captureDir, {
          x: 0,
          y: 0,
          width,
          height: fullHeight,
          scale: 1,
        })
        const article = await activeAudit(ui, ".ms-lesson-article")
        const steps = async (id: string, sequence: [string, string][]) => {
          const panel = '[data-explorable="' + id + '"]'
          const box = await ui.rect(panel)
          await ui.evaluate(get(panel + " button") + ".focus()")
          await ui.key("Tab")
          assert(
            await ui.evaluate(
              'document.activeElement.matches(":focus-visible") && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2',
            ),
          )
          const proof = []
          for (const [i, [action, expected]] of sequence.entries()) {
            if (action) await ui.click(panel + ' [data-command="' + action + '"]')
            await ui.wait(get(panel) + ".textContent.includes(" + JSON.stringify(expected) + ")")
            if (["Recent", "None", "lose"].includes(action))
              await ui.wait(
                get(panel + ' [data-command="' + action + '"]') + '.getAttribute("aria-pressed")==="true"',
              )
            const audit = await activeAudit(ui, panel)
            const current = await ui.rect(panel)
            assert.equal(current.height, box.height, name + " " + id + " " + action)
            if (id === "receiver-fence")
              assert.equal(
                await ui.evaluate(get(panel + ' [data-command="repeat"]') + " !== null"),
                await ui.evaluate(
                  get(panel + ' [data-command="lose"]') + '.getAttribute("aria-pressed")==="true"',
                ),
              )
            if (["boot", "deliver"].includes(action))
              assert((await read(ui, panel + " [role=status] strong")).includes(expected))
            const y = await ui.evaluate(
              "Math.floor(scrollY+" + get(panel) + ".getBoundingClientRect().top)-6",
            )
            const h = Math.ceil(box.height) + 14
            const x = Math.floor(box.left) - 6
            const w = Math.ceil(box.width) + 14
            await ui.capture([name, id, i, action || "start"].join("-"), w, h, captureDir, {
              x,
              y,
              width: w,
              height: h,
              scale: 1,
            })
            proof.push({
              action,
              expected,
              contrast: audit.textContrast,
              controls: audit.controlContrast,
              height: box.height,
            })
          }
          return proof
        }
        const boundary = await steps("crash-boundary", [
          ["", "Pending (#1)"],
          ["before", "Rolled back"],
          ["exact", "Handled (#2)"],
          ["before", "Rolled back"],
          ["edited", "Sam Patel approved"],
          ["before", "Rolled back"],
          ["boot", "Successor ready"],
          ["edited", "Conflict"],
          ["after", "Committed · reply lost"],
          ["Recent", "1 row"],
          ["None", "0 rows"],
          ["exact", "Receipt replayed"],
          ["edited", "Conflict"],
          ["expire", "ReceiptExpired"],
          ["boot", "Successor ready"],
          ["deliver", "Duty settled"],
          ["reset", "Pending (#1)"],
        ])
        const race = await steps("receiver-fence", [
          ["", "Pending emit"],
          ["claim", "A paused"],
          ["takeover", "Duty settled"],
          ["resume", "StaleProviderEpoch"],
          ["fence", "Unchecked write"],
          ["reset", "Pending emit"],
          ["lose", "Pending emit"],
          ["claim", "A paused"],
          ["takeover", "Ack lost"],
          ["repeat", "B retried"],
          ["resume", "StaleProviderEpoch"],
        ])
        await ui.evaluate(all("article .ms-source-fold") + ".forEach(el => el.open = true)")
        await ui.frames()
        assert.equal(
          await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
          0,
        )
        assert.deepEqual(
          await ui.evaluate(
            all("article :is(pre,.ms-table-scroll)") +
              ".filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent.slice(0,40))",
          ),
          [],
        )
        samples.push({ name, article, boundary, race })
        assert.deepEqual(chrome.exceptions, [])
      }
    await ui.viewport(1440, 900, "dark")
    // Load the published deep link from a different document so Chrome
    // navigates instead of only updating the current page's fragment.
    await chrome.navigate("/docs")
    await chrome.navigate(path + "#beat-2")
    await ui.wait(get("#beat-2") + ".getBoundingClientRect().top < 300")
    await ui.click(".ms-lesson-sidebar .ms-on-page summary")
    for (const id of ["beat-1", "keeping-the-head", "receiver-fences"]) {
      await ui.click('.ms-lesson-sidebar .ms-outline a[href="#' + id + '"]')
      await ui.wait('location.hash === "#' + id + '"')
      await ui.soon(async () => {
        const section = await ui.rect("#" + id)
        assert(section.top >= (await ui.rect(".ms-header")).bottom && section.top < 900)
      })
    }
    for (const id of ["approval-01", "approval-02", "recovery-readiness-01"]) {
      await chrome.navigate("/playground?example=" + id)
      await editorReady(ui, id, id !== "recovery-readiness-01")
    }
    return { samples }
  },
  async parameterization({ ui, chrome }) {
    const path = "/docs/components/parameterization-safety-and-identity"
    const deployment = '[data-explorable="deployment"]'
    const rollout = '[data-explorable="rollout"]'
    const samples: Array<{ name: string; state: string; extent: number; pageHeight: number }> = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 800],
    ] as const) {
      for (const mode of ["light", "dark", "forced"]) {
        const name = "identity-" + width + "x" + height + "-" + mode
        await ui.viewport(width, height, mode === "forced" ? "light" : mode)
        if (mode === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ui.wait(get(rollout + " [data-command=shadow]") + " != null")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        assert.equal(
          await ui.evaluate(
            all("article :is(#identity-boundary,#beat-1,#beat-2,#beat-3,#beat-4)") + ".length",
          ),
          5,
        )
        assert.equal(
          await ui.evaluate(all("article .ms-eyebrow,article .ms-lesson-progress") + ".length"),
          0,
        )
        assert.equal(await ui.evaluate("matchMedia('(forced-colors:active)').matches"), mode === "forced")
        if (mode !== "forced")
          assert.equal(await ui.evaluate(get("[data-lesson]") + ".dataset.polarity"), mode)
        assert.equal(await ui.evaluate(all(deployment + " .gi-options button") + ".length"), 4)
        assert.equal(await ui.evaluate(all(rollout + " .gi-options button") + ".length"), 5)
        assert.equal(await read(ui, rollout + " [data-command=toggle]:enabled"), "Apply fix")
        const active = rollout + " .gi-diff [aria-current=true] strong"
        assert.equal(await read(ui, active), "− Broken")
        const tree = () => ui.evaluate(all(rollout + " .gi-topology code") + ".map(el=>el.textContent)")
        const highlights = () =>
          ui.evaluate(all(rollout + " .gi-topology [data-conflict]") + ".map(el=>el.textContent)")
        const baseline = await tree()
        assert(baseline.includes("Security.Pending") && baseline.includes("Platform.Pending"))
        assert(baseline.includes("Platform/Approve") && baseline.includes("Security/Approve"))
        const heights = new Map<string, number>()
        const capture = async (selector: string, state: string) => {
          await ui.evaluate('window.scrollTo({top:0,behavior:"instant"})')
          await ui.frames()
          assert.equal(
            await ui.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"),
            0,
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(".gi-lab,.gi-lab *, .ms-table-scroll,.ms-code-scroll") +
                ".filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className)",
            ),
            [],
            name,
          )
          const box = await ui.evaluate(get(selector) + ".getBoundingClientRect().toJSON()")
          const y = selector === "body" ? 0 : Math.floor(box.top) - 10
          const extent =
            selector === "body"
              ? await ui.evaluate("document.documentElement.scrollHeight")
              : Math.ceil(box.height) + 20
          const pageHeight = await ui.evaluate("document.documentElement.scrollHeight")
          // Chrome can tile the top of the page again past its capture limit.
          // The expanded manifest only needs the lab's own bounds.
          assert(y + extent < 16384, name + " " + state + " " + (y + extent))
          await ui.capture(name + "-" + state, width, extent, screenshots, {
            x: 0,
            y,
            width,
            height: extent,
            scale: 1,
          })
          const stats =
            mode === "forced" && selector === "body"
              ? {}
              : await activeAudit(ui, selector === "body" ? "article" : selector)
          if (selector === rollout) {
            const key = state.split("-")[1]!
            const previous = heights.get(key)
            if (previous !== undefined) assert.equal(extent, previous, name + " " + state)
            heights.set(key, extent)
            assert.deepEqual(await tree(), baseline)
          }
          samples.push({ name, state, extent, pageHeight, ...stats })
        }
        await capture("body", "full")
        for (const panel of [deployment, rollout]) {
          await ui.evaluate(get(panel + " button") + ".focus()")
          await ui.key("Tab")
          assert.equal(
            await ui.evaluate(
              'document.activeElement.matches(":focus-visible") && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2',
            ),
            true,
          )
          await ui.key("Enter")
          await ui.wait(get(panel + " button:nth-child(2)") + '.getAttribute("aria-pressed")==="true"')
        }
        const click = async (selector: string, command: string, expected: string) => {
          await press(ui, selector + " [data-command=" + command + "]")
          await ui.wait(get(selector) + "?.textContent.includes(" + JSON.stringify(expected) + ")")
          await ui.frames()
        }
        for (const [key, expected] of Object.entries({
          fresh: "Canonical manifests match",
          counter: "ReleaseApproval2.Pending",
          reorder: "rule order changed",
          release: "ReleaseApproval.Escalated",
        })) {
          await click(deployment, key, expected)
          await capture(deployment, "deployment-" + key)
          if (key === "release") {
            await press(ui, deployment + " summary")
            await ui.wait(get(deployment + " details") + ".open")
            assert.deepEqual(
              await ui.evaluate(
                all(deployment + " .gi-lineage[data-change] b") + ".map(el=>el.textContent)",
              ),
              ["No", "Yes"],
            )
            assert.deepEqual(
              await ui.evaluate(
                all(deployment + " pre") + ".map(el=>JSON.parse(el.textContent).lineage.build)",
              ),
              ["gate-1", "gate-2"],
            )
            assert(
              await ui.evaluate(
                all(deployment + " pre [data-change=add]") +
                  ".some(el=>el.textContent.includes('Escalated'))",
              ),
            )
            assert.deepEqual(
              await ui.evaluate(all(deployment + " .gi-lineage > div") + ".map(el=>el.textContent)"),
              ["Reads Candidate messages: No", "Reads Baseline messages: Yes"],
            )
            assert.deepEqual(
              await ui.evaluate(
                all(deployment + " pre") + ".map(el=>JSON.parse(el.textContent).lineage.readsMessagesFrom)",
              ),
              [[], [{ release: "1", build: "gate-1" }]],
            )
            await capture(deployment, "canonical")
            await press(ui, deployment + " summary")
          }
        }
        const confirmations = new Set<string>()
        for (const [key, expected, affected] of [
          ["sibling", "SiblingTagsMustBeDistinct", ["Security", "Platform"]],
          ["mount", "StateMountsAtMostOnce", ["Security.Pending"]],
          ["event", "EventAddressConflict", ["Platform/Approve"]],
          ["activity", "ConflictingDefinition", ["RecordSignoff", "RecordSignoff"]],
          ["shadow", "HostArmMustNotShadowDefinitionArm", ["Platform/Approve → Platform.Approved"]],
        ] as const) {
          await click(rollout, key, expected)
          assert.equal(await read(ui, active), "− Broken")
          assert.equal(await read(ui, rollout + " .gi-topology > strong"), "Baseline tree")
          assert.deepEqual(await highlights(), affected)
          assert.equal(await read(ui, rollout + " [data-action=fix]"), "Apply fix")
          await capture(rollout, "rollout-" + key)
          await click(rollout, "toggle", "Inject fault")
          assert.equal(await read(ui, rollout + " [role=status] strong"), "Accepted")
          assert.equal(await ui.evaluate(all(rollout + " .gi-branch") + ".length"), 2)
          assert.equal(await read(ui, active), "+ Fixed")
          assert.equal(await read(ui, rollout + " .gi-topology > strong"), "Assembled tree")
          assert.deepEqual(await highlights(), [])
          assert.equal(await read(ui, rollout + " [data-action=inject]"), "Inject fault")
          confirmations.add(await read(ui, rollout + " [role=status] span"))
          await capture(rollout, "fixed-" + key)
          await click(rollout, "toggle", expected)
          assert.deepEqual(await highlights(), affected)
          assert.equal(await read(ui, active), "− Broken")
          await click(rollout, "toggle", "Inject fault")
        }
        assert.equal(confirmations.size, 5)
      }
    }
    await ui.viewport(1440, 900, "light")
    const programs = []
    for (const index of [1, 2, 3, 4]) {
      const id = "parameterization-safety-and-identity-0" + index
      await chrome.navigate("/playground?example=" + id)
      await editorReady(ui, id)
      const chart = index === 4 ? "Reviews" : "Order"
      assert((await read(ui, ".pg-topology")).includes(chart))
      programs.push({ id, chart })
    }
    return { path, samples, programs }
  },
  async settlement({ ui, chrome, manifest }) {
    const path = "/docs/capacity-and-settlement/resource-settlement-and-retention"
    await ui.viewport(1440, 900, "light")
    await chrome.navigate(path + "#voucher-boundary")
    for (const anchor of ["voucher-boundary", "beat-1", "beat-2", "beat-3"])
      assert.equal(await ui.evaluate(all("#" + anchor) + ".length"), 1)
    const redeem = '[data-explorable="voucher-redemption"]'
    const cell = '[data-explorable="settlement-cell"]'
    const command = (panel: string, id: string) => press(ui, panel + ' [data-command="' + id + '"]')
    await command(redeem, "redeem")
    await command(redeem, "replay")
    await ui.soon(async () => {
      assert.deepEqual(await ui.evaluate(all(redeem + " .vs-counts dd") + ".map(n=>n.textContent)"), [
        "1",
        "2",
        "1",
      ])
    })
    await command(redeem, "confirm")
    await ui.wait(get(redeem + ' [data-receipt="Published"]') + " !== null")
    for (const order of ["2", "7", "5"]) await command(cell, order)
    await ui.soon(async () => {
      assert.deepEqual(await ui.evaluate(all(cell + " .vs-balance strong") + ".map(n=>n.textContent)"), [
        "Empty",
        "40 credits",
      ])
    })
    const examples = ["1", "2", "3"].map((n) => "resource-settlement-and-retention-0" + n)
    for (const id of examples)
      assert(await ui.evaluate(get('a[href="/playground?example=' + id + '"]') + " !== null"))
    for (const id of examples) {
      await chrome.navigate("/playground?example=" + id)
      await editorReady(ui, id)
      await ui.wait(get('a[href="' + path + "#beat-" + id.at(-1) + '"]') + " !== null")
    }
    const pages = await crawl(ui, chrome, manifest, [path])
    return { pages, examples }
  },
  async provenance({ ui, chrome }) {
    const path = "/docs/observability/provenance-causation-and-tracing"
    const chain = '[data-explorable="capture-trace"]'
    const bench = '[data-explorable="capture-bench"]'
    const measurements: { label: string; text: number; controls: number }[] = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 844],
    ] as const) {
      for (const mode of ["light", "dark", "forced"]) {
        const name = "capture-" + width + "x" + height + "-" + mode
        await ui.viewport(width, height, mode === "forced" ? "light" : mode)
        if (mode === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.wait(all(".pt-lab[data-phase=Live]") + ".length===2")
        await ui.frames()
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), mode === "forced")
        if (mode !== "forced")
          assert.equal(await ui.evaluate(get("[data-lesson]") + ".dataset.polarity"), mode)
        for (const anchor of ["cause", "beat-1", "beat-2", "reconstruct", "telemetry", "beat-3"])
          assert.equal(await ui.evaluate(all("#" + anchor) + ".length"), 1)
        assert.equal(await ui.evaluate(all(".ms-lesson-stage,.ms-exercises,.ms-eyebrow") + ".length"), 0)
        const reveal = async (selector: string) => {
          await ui.evaluate(get(selector) + '.scrollIntoView({block:"start",behavior:"instant"})')
          await ui.frames()
          assert((await ui.rect(selector)).top >= (await ui.rect(".ms-header")).bottom, selector)
        }
        const capture = async (panel: string, state: string) => {
          await ui.mouse("mouseMoved", { x: 1, y: 1 })
          await ui.frames()
          const label = name + "-" + state
          assert.equal(
            await ui.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"),
            0,
            label,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(".ms-table-scroll,.ms-code-scroll,.pt-lab,.pt-lab *") +
                ".filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)",
            ),
            [],
            label,
          )
          if (mode === "forced")
            assert.deepEqual(
              await ui.evaluate(
                all(panel + " button") +
                  ".filter(el => getComputedStyle(el).textDecorationLine !== 'none').map(el => el.textContent)",
              ),
              [],
              label,
            )
          await reveal(panel)
          if (mode !== "forced") {
            const stats = await activeAudit(ui, panel)
            measurements.push({ label, text: stats.textContrast, controls: stats.controlContrast })
          }
          const clip = await ui.evaluate(
            "(()=>{const r=" +
              get(panel) +
              ".getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y+scrollY),width:Math.ceil(r.width)+12,height:Math.ceil(r.height)+1,scale:1}})()",
          )
          await ui.capture(label, undefined, undefined, screenshots, clip)
        }
        const act = async (panel: string, command: string, proof: string) => {
          await reveal(panel)
          await ui.click(panel + ' [data-command="' + command + '"]')
          await ui.wait(get(panel) + "?.textContent.includes(" + JSON.stringify(proof) + ")")
          if (command === "4") {
            await reveal(panel + ' [data-command="4"]')
            assert((await ui.rect(panel + " h3")).top >= (await ui.rect(".ms-header")).bottom)
          }
        }
        // Mobile pages can exceed Chromium's full-page texture height. Capture
        // real viewports so the bottom of the article cannot wrap back to the top.
        if (width === 1440) {
          const full = await ui.evaluate("document.documentElement.scrollHeight")
          await ui.capture(name + "-full", width, full, screenshots, {
            x: 0,
            y: 0,
            width,
            height: full,
            scale: 1,
          })
        } else {
          await ui.capture(name + "-top", width, height)
          for (const [part, selector] of [
            ["commits", "#cause .ms-table-scroll"],
            ["trace", chain],
            ["bench", bench],
            ["sanitize", "#telemetry > h3:last-of-type"],
            ["boundary-code", "#telemetry > figure:last-of-type"],
            ["diagnostics", "#diagnostics"],
            ["footer", ".ms-footer"],
          ] as const) {
            await reveal(selector)
            const rect = await ui.rect(selector)
            assert(rect.top < height, part)
            if (part === "sanitize") assert.match(await read(ui, selector), /Sanitize raw exceptions/u)
            if (part === "footer") assert(rect.bottom <= height + 1)
            await ui.capture(name + "-" + part, width, height)
          }
        }
        if (mode !== "forced") await activeAudit(ui, ".ms-prose")
        assert.match(await read(ui, chain), /C7/u)
        assert.match(await read(ui, chain), /#3 · actionIndex 1/u)
        await capture(chain, "hold")
        await ui.evaluate(get(chain + ' [data-command="Run"]') + ".focus()")
        await ui.key("Tab")
        assert.equal(
          await ui.evaluate(
            'document.activeElement.matches(".pt-lab button:focus-visible") && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2',
          ),
          true,
        )
        for (const [step, proof] of [
          ["1", "Option.none()"],
          ["2", '["Capture","42",2]'],
          ["3", "Capture/42 #2 · actionIndex 0"],
          ["4", "Capture/42 #3 · actionIndex 1"],
        ] as const) {
          await act(chain, step, proof)
          assert.equal(
            await ui.evaluate(all(chain + " [data-linked=true]") + ".length"),
            Math.max(1, Number(step) - 1),
          )
          await capture(chain, "step-" + step)
        }
        const times = () =>
          ui.evaluate(
            all(chain + " .pt-steps code") + ".map(el=>Date.parse('2026-01-01T'+el.textContent+'Z'))",
          )
        const before: number[] = await times()
        await act(chain, "Offset", "Clock skewed +15s · chain intact")
        assert.equal(await ui.evaluate(all(chain + " [data-offset=true]") + ".length"), 2)
        assert.deepEqual(
          (await times()).map((t: number, i: number) => (t - before[i]! + 86400000) % 86400000),
          [0, 0, 15000, 15000],
        )
        if (mode === "forced") {
          const roles = chain + " button[aria-pressed=false] .pt-role"
          assert.deepEqual(
            await ui.evaluate(
              all(roles) +
                ".map(el=>[el.textContent,getComputedStyle(el).color===getComputedStyle(el.parentElement).color])",
            ),
            [
              [" · Root", true],
              [" · Ancestor", true],
            ],
          )
          assert.equal(
            await ui.evaluate(
              "getComputedStyle(" + get(chain + " [aria-pressed=true] .pt-stamp") + ").backgroundColor",
            ),
            "rgba(0, 0, 0, 0)",
          )
        }
        await capture(chain, "skew")
        await act(chain, "Restart", "JSON copy")
        assert.doesNotMatch(await read(ui, chain), /C7/u)
        assert.match(
          await read(ui, chain),
          /#4 → #3 · actionIndex 1 → #2 · actionIndex 0 → ExternalAdmission/u,
        )
        await capture(chain, "restart")
        await act(chain, "Offset", "JSON copy")
        await capture(chain, "context")
        await act(chain, "Offset", "Clock +15s")
        await act(chain, "2", '["Capture","42",2]')
        await act(chain, "Reset", "C7")
        assert.deepEqual(await times(), before)
        assert.deepEqual(
          await ui.evaluate(all(chain + " [aria-pressed=true]") + ".map(el=>el.dataset.command)"),
          ["4"],
        )
        assert.doesNotMatch(await read(ui, chain), /Awaiting run|JSON copy|Clock skewed/u)
        await capture(chain, "reset")
        await act(chain, "Run", "C7")
        assert.match(await read(ui, bench), /Bearer tok-live-secret/u)
        const retained = await read(ui, bench + " .pt-foot")
        await capture(bench, "raw")
        // Measure within the grid. A clipped CDP capture can transiently change the viewport gutter.
        const panePositions = () =>
          ui.evaluate(
            all(bench + " .pt-results > div:not(.pt-spans)") +
              ".map(el=>{const r=el.getBoundingClientRect(),grid=el.parentElement.getBoundingClientRect();return [el.className,r.left-grid.left,r.top-grid.top,r.width,r.height]})",
          )
        const exported = await panePositions()
        const expanded = await ui.rect(bench + " .pt-spans")
        await act(bench, "Drop", "no spans sent")
        if (width === 1440) assert.deepEqual(await panePositions(), exported)
        else assert((await ui.rect(bench + " .pt-spans")).height < expanded.height / 2)
        assert.doesNotMatch(await read(ui, bench), /No header/u)
        assert.doesNotMatch(await read(ui, bench), /motive.chart.name/u)
        assert.equal(await read(ui, bench + " .pt-foot"), retained)
        await capture(bench, "dropped")
        await act(bench, "Safe", "Token stripped at the boundary")
        assert.match(await read(ui, bench), /UPSTREAM_502/u)
        assert.doesNotMatch(await read(ui, bench), /tok-live-secret/u)
        await capture(bench, "safe-dropped")
        await act(bench, "Export", "motive.activity.tag")
        assert.match(await read(ui, bench), /No token or correlation/u)
        await capture(bench, "safe")
        await ui.click(bench + " summary")
        assert.match(await read(ui, bench + " details code"), /"incidentId"/u)
        await capture(bench, "incident")
        await ui.click(bench + " summary")
        await act(bench, "Raw", "Bearer tok-live-secret")
        assert.match(await read(ui, bench), /A raw logger or transport sees the bearer token/u)
        await ui.wait(get(bench) + ".dataset.phase==='Live'")
        await ui.frames()
        assert.equal(await ui.evaluate(all(bench + " .pt-segment [aria-pressed=true]") + ".length"), 2)
      }
    }
    await ui.viewport(1440, 900, "dark")
    for (const suffix of ["01", "02", "03"]) {
      const id = "provenance-causation-and-tracing-" + suffix
      await chrome.navigate("/playground?example=" + id)
      await editorReady(ui, id)
      assert.match(await read(ui, ".pg-topology"), /Authorizing/u)
      assert.equal(
        await read(ui, ".pg-diagnostics .pg-count"),
        "0",
        id + " " + (await read(ui, ".pg-diagnostics")),
      )
    }
    return { path, measurements }
  },
  async simulationAndTrace({ ui, chrome }) {
    const path = "/docs/run-and-observe/simulation-and-trace"
    const branches = "[data-explorable=branch-comparison-lab]"
    const recovery = "[data-explorable=fork-vs-crash-lab]"
    const results = []
    const ready = () => ui.wait(all('.st-lab [aria-busy="false"]') + ".length===2")
    const step = async (id: string) => {
      await press(ui, '.st-lab [data-command="' + id + '"]')
      await ui.frames()
      await ready()
    }
    const lanes = (selector: string, field: string) =>
      ui.evaluate(all(selector + " .st-lane " + field) + ".map(el=>el.textContent)")
    for (const [width, height] of [
      [320, 800],
      [390, 844],
      [1440, 900],
    ] as const) {
      for (const theme of [...themes, "forced"]) {
        const polarity = theme === "forced" ? "light" : theme
        await ui.viewport(width, height, polarity)
        const media = async () => {
          if (theme === "forced")
            await ui.send("Emulation.setEmulatedMedia", {
              features: [
                { name: "prefers-color-scheme", value: "light" },
                { name: "forced-colors", value: "active" },
                { name: "prefers-reduced-motion", value: "reduce" },
              ],
            })
        }
        await media()
        await chrome.navigate("/docs")
        await chrome.navigate(path + "#entries")
        await ui.wait(get("#entries h2") + '?.textContent==="Reading Simulator.TraceEntry"')
        await ready()
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.wait("document.documentElement.dataset.polarity===" + JSON.stringify(polarity))
        const prefix = width + "x" + height + "-" + theme + "-"
        const audits: Array<ReturnType<typeof measure> & { state: string }> = []
        const baseline = () => ui.evaluate(all(".st-saved") + ".map(el=>el.innerText)")
        const pinned = await baseline()
        const capture = async (state: string, panel?: string) => {
          await media()
          await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          assert.equal(
            await ui.evaluate("matchMedia('(forced-colors: active)').matches"),
            theme === "forced",
          )
          assert.deepEqual(await baseline(), pinned)
          if (width === 1440) {
            for (const lab of [branches, recovery]) {
              const rows = await ui.evaluate(
                all(lab + " .st-lane") +
                  `.map(lane => [...lane.querySelectorAll(".st-line,.st-time,.st-result,.st-commands")]
                    .map(el => Math.round(el.getBoundingClientRect().top)))`,
              )
              assert.deepEqual(rows[0], rows[1], prefix + state + " aligned rows")
              assert.deepEqual(
                rows[0],
                rows[0].toSorted((a: number, b: number) => a - b),
              )
            }
          }
          assert.deepEqual(
            await ui.evaluate(
              all("article,article *") +
                '.filter(el=>el.clientWidth && el.checkVisibility() && el.scrollWidth>el.clientWidth+1 && !el.closest("thead,.ms-sr-only")).map(el=>[el.className,el.textContent.slice(0,40),el.scrollWidth-el.clientWidth])',
            ),
            [],
            prefix + state,
          )
          const stats = await activeAudit(ui, panel ?? "article")
          audits.push({ state, ...stats })
          const box = panel && (await ui.rect(panel))
          const y = box ? Math.floor(box.top) - 10 : 0
          const extent = box
            ? Math.ceil(box.height) + 20
            : await ui.evaluate("document.documentElement.scrollHeight")
          const name = prefix + state
          await ui.capture(name, width, extent, screenshots, { x: 0, y, width, height: extent, scale: 1 })
          saved.push(name + ".png")
        }
        assert.equal(await ui.evaluate(all("article .ms-code-frame") + ".length"), 5)
        assert.equal(
          await ui.evaluate(all("article .ms-exercises,article .ms-lesson-stage") + ".length"),
          0,
        )
        assert.doesNotMatch(await read(ui, "article"), /\u2014/u)
        assert.deepEqual(await lanes(branches, ".st-line strong"), ["Closed #3", "Closed #3"])
        assert.deepEqual(await lanes(branches, ".st-result code"), [
          "Open#0 · Stop(AutoLock)",
          "Open#1 · Emit(AutoLocked) · Stop(AutoLock)",
        ])
        assert.deepEqual(await lanes(recovery, ".st-time code"), ["4s / 10s left", "10s / 10s left"])
        assert.deepEqual(
          await ui.evaluate(all(recovery + " .st-traces .st-trace strong") + ".map(el=>el.textContent)"),
          ["Trace · 4 entries", "Trace · 0 entries"],
        )
        await capture("full")
        await press(ui, ".ms-source-fold summary")
        await ui.wait(get(".ms-source-fold") + ".open")
        await capture("sources")
        await press(ui, ".ms-source-fold summary")
        const activeRows = () =>
          ui.evaluate(all(branches + " .st-traces details[open] summary") + ".map(el=>el.textContent)")
        assert.deepEqual(await activeRows(), ["#3 send(Close) · Step", "#3 advance · Step"])
        assert.match(
          await read(ui, recovery + " .st-pair"),
          /Fresh fork · trace cleared · AutoLock re-armed for 10s/u,
        )
        assert.equal(await ui.evaluate(get(branches + " .st-probes") + ".open"), false)
        assert.equal(await ui.evaluate(all(branches + " .st-commands button") + ".length"), 6)
        await capture("winners", branches)
        await step("refusals")
        assert.match(await read(ui, branches + " .st-pair"), /Refused.*AlreadyTerminal/su)
        assert.match(await read(ui, branches + " .st-pair"), /CannotReverseClock/u)
        assert.deepEqual(await activeRows(), [
          "#3 send(Close) · Unhandled · meta.seq 4",
          "#4 send(Unlock) · AlreadyTerminal · meta.seq 5",
        ])
        await press(ui, branches + " .st-traces details[open] summary")
        await step("refusals")
        assert.equal((await activeRows()).length, 2)
        await capture("refusals", branches)
        await press(ui, branches + " .st-probes summary")
        await step("A-bad")
        assert.match(await read(ui, branches + " .st-pair"), /SimulatorDefect.*Schema validation failed/su)
        assert.equal(await ui.evaluate(all(branches + " .st-prior") + ".length"), 2)
        await capture("failures", branches)
        await step("compare")
        await step("A-fire")
        await step("B-unlock")
        await step("B-fire")
        assert.deepEqual(await lanes(branches, ".st-result div"), [
          "fireTimer · NotArmed",
          "fireTimer · Superseded",
        ])
        await press(ui, branches + " .st-probes summary")
        await step("stale")
        assert.deepEqual(await lanes(branches, ".st-result div"), [
          "fireTimer · NotArmed",
          "fireTimer · Superseded",
        ])
        await capture("stale", branches)
        await step("saved")
        assert.deepEqual(await lanes(branches, ".st-line strong"), ["Open #2", "Open #2"])
        await capture("reset", branches)
        await capture("checkpoint", recovery)
        await step("four")
        assert.deepEqual(await lanes(recovery, ".st-line strong"), ["Closed #3", "Open #2"])
        assert.deepEqual(await lanes(recovery, ".st-time code"), ["0s / 10s left", "6s / 10s left"])
        await capture("deadline", recovery)
        await step("close")
        assert.deepEqual(await lanes(recovery, ".st-result strong"), [
          "Result.Success · Unhandled",
          "Result.Success · Step",
        ])
        await capture("manual", recovery)
        await step("mid")
        await step("four")
        await step("six")
        assert.deepEqual(await lanes(recovery, ".st-line strong"), ["Closed #3", "Closed #3"])
        await capture("expired", recovery)
        const playground = []
        for (const i of [1, 2, 3]) {
          const id = "simulation-and-trace-0" + i
          await media()
          await chrome.navigate("/playground?example=" + id)
          await ui.wait(get("main[data-playground]") + "?.dataset.playground===" + JSON.stringify(id))
          await ui.wait(get(".pg-running") + '?.dataset.status==="Running"', 35000)
          const target = path + "#beat-" + i
          const link = 'main a[href="' + target + '"]'
          await ui.wait(get(link) + "!==null")
          await ui.capture(prefix + id, width, height)
          saved.push(prefix + id + ".png")
          await ui.evaluate(get(link) + ".click()")
          await ready()
          await ui.wait("location.pathname+location.hash===" + JSON.stringify(target))
          assert.equal(await ui.evaluate(get("#beat-" + i) + ".tagName"), "H2")
          playground.push({ id, status: "Running", target })
        }
        results.push({ width, height, theme, audits, playground })
      }
    }
    return { path, results }
  },
  async clientReads({ ui, chrome }) {
    const path = "/docs/run-and-observe/client-reads-and-timeline"
    const readers = "[data-explorable=ticket-readers]"
    const history = "[data-explorable=ticket-history]"
    function labBorders(ratio: typeof contrastRatio) {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
      return Math.min(
        ...[...document.querySelectorAll(".cr-lab button:enabled")].map((control) => {
          ctx.fillStyle = getComputedStyle(control.closest(".cr-lab")!).backgroundColor
          ctx.fillRect(0, 0, 2, 1)
          ctx.fillStyle = getComputedStyle(control).borderTopColor
          ctx.fillRect(1, 0, 1, 1)
          return ratio(ctx.getImageData(0, 0, 2, 1).data)
        }),
      )
    }
    const measurements: {
      name: string
      text: number
      controls: number
      borders: number
      minTarget: number[]
      overflow: number
    }[] = []
    const bookmarks: { name: string; example: string; anchor: string; status: string }[] = []
    const anchors = ["birth", "coordinates", "beat-1", "beat-2", "beat-3"]
    const ready = () => ui.wait(all(".cr-lab [aria-busy=false]") + ".length === 2")
    for (const [width, height] of [
      [320, 800],
      [390, 844],
      [1440, 900],
    ] as const) {
      for (const theme of ["forced", "dark", "light"]) {
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ready()
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        const name = "reads-" + width + "x" + height + "-" + theme
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        if (theme !== "forced") assert.equal(await ui.evaluate(get("main") + ".dataset.polarity"), theme)
        for (const anchor of anchors) assert.equal(await ui.evaluate(all("#" + anchor) + ".length"), 1)
        assert.equal(
          await ui.evaluate(all("article :is(.ms-eyebrow,.ms-lesson,.ms-exercises)") + ".length"),
          0,
        )
        const primary = async (panel: string) => {
          const actions = await ui.evaluate(
            all(panel + " button[data-active=true]:enabled") + ".map(el=>el.dataset.command)",
          )
          assert.equal(actions.length, 1, name + " " + panel)
          return actions[0]
        }
        const capture = async (state: string, selector?: string) => {
          await ui.mouse("mouseMoved", { x: 1, y: 1 })
          await ui.evaluate("scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          const key = name + "-" + state
          const stats = await ui.evaluate(
            `(${measure.toString()})(${contrastRatio.toString()},".ms-lesson-article")`,
          )
          assert.equal(stats.overflow, 0, key)
          assert.deepEqual(stats.small, [], key)
          assert(stats.textContrast >= 4.5, key + " " + JSON.stringify(stats.faint))
          assert(stats.controlContrast >= 3, key + " " + JSON.stringify(stats.faintControls))
          assert.deepEqual(
            await ui.evaluate(
              all(".cr-lab, .cr-lab *, .ms-code-scroll, .ms-table-scroll, .ms-table-scroll td") +
                ".filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.outerHTML.slice(0,120))",
            ),
            [],
            key,
          )
          const borders = await ui.evaluate(`(${labBorders.toString()})(${contrastRatio.toString()})`)
          assert(borders >= 3, key + " borders " + borders)
          measurements.push({
            name: key,
            text: stats.textContrast,
            controls: stats.controlContrast,
            borders,
            minTarget: stats.minTarget,
            overflow: stats.overflow,
          })
          const box = selector
            ? await ui.evaluate(get(selector) + ".getBoundingClientRect().toJSON()")
            : undefined
          const y = box ? Math.floor(box.top) - 12 : 0
          const extent = box
            ? Math.ceil(box.bottom) - y + 12
            : await ui.evaluate("document.documentElement.scrollHeight")
          await ui.capture(key, width, extent, screenshots, { x: 0, y, width, height: extent, scale: 1 })
        }
        const step = async (panel: string, action: string, result: string, state: string) => {
          await press(ui, panel + " [data-command=" + action + "]")
          await ready()
          const output = await read(
            ui,
            panel +
              (panel === readers && ["assign", "note"].includes(action) && state !== "private"
                ? " .cr-summary"
                : ""),
          )
          assert.ok(output.includes(result), name + " " + action + " " + output)
          await primary(panel)
          await capture(state, panel)
        }
        assert.equal(await primary(readers), "start")
        assert.equal(await primary(history), "resume")
        await capture("full")
        await ui.evaluate(all(".ms-source-fold") + ".forEach(el=>el.open=true)")
        assert.equal(await ui.evaluate(all(".ms-source-fold[open]") + ".length"), 2)
        await capture("expanded")
        await ui.evaluate(all(".ms-source-fold") + ".forEach(el=>el.open=false)")
        assert.match(await read(ui, readers), /entries: \[\]/)
        assert.match(await read(ui, readers + " .cr-wire"), /InstanceNotStarted/)
        assert.equal(
          await ui.evaluate(all(readers + " :is([data-command=read],[data-command=discard])") + ".length"),
          0,
        )
        await capture("unborn", readers)
        await step(readers, "assign", "NotStarted", "early")
        await step(readers, "note", "InstanceNotStarted", "early-view")
        await step(readers, "start", "Started #1", "start")
        assert.equal(await primary(readers), "assign")
        await step(readers, "resolve", "Refused", "refused")
        await step(readers, "note", "EventRefused", "view-refused")
        await step(readers, "assign", "Handled #2", "assigned")
        assert.equal(await primary(readers), "note")
        await step(readers, "note", "Quiet · same owner", "private")
        assert.equal(await primary(readers), "confirm")
        assert.match(await read(ui, readers + " .cr-wire"), /"value":"Mina"/)
        assert.doesNotMatch(await read(ui, readers + " .cr-wire"), /note|lunch/i)
        await step(readers, "confirm", '#3 · Some("Mina")', "confirmed")
        assert.equal(await primary(readers), "resolve")
        await step(readers, "mismatch", "Ticket/43 #1 → PositionMismatch", "wrong-ticket")
        await step(readers, "resolve", "Stream closed", "done")
        await step(readers, "mismatch", "Ticket/42 #5 → PositionMismatch", "terminal-floor")
        await step(readers, "assign", "InstanceEnded", "ended")
        await step(history, "resume", "Received #2", "exclusive")
        assert.equal(await primary(history), "note")
        await step(history, "note", "Received #2, #3", "pruned-cursor")
        await step(history, "note", "Received #2, #3, #4", "pruned-successor")
        assert.equal(await primary(history), "resume")
        await step(history, "resume", "expected: 2, observed: 3", "gap")
        assert.equal(await primary(history), "recover")
        await step(history, "future", "expected: 7, observed: 3", "future")
        await step(history, "recover", "Listening after #4", "snapshot")
        assert.equal(await primary(history), "note")
        await step(history, "note", "Received #5", "tail")
        await step(history, "page", "next: 5", "clamped")
        await step(history, "page", "next: 6", "inclusive")
        await step(history, "page", "entries: []", "empty")
        await step(history, "resolve", "Stream closed", "closed")
        await step(history, "reset", "Running #2", "reset")
        for (const n of [1, 2, 3]) {
          const anchor = "#beat-" + n
          const example = "client-reads-and-timeline-0" + n
          await ui.evaluate("location.hash=" + JSON.stringify(anchor))
          await ui.wait("location.hash===" + JSON.stringify(anchor))
          const link = 'article a[href="/playground?example=' + example + '"]'
          await press(ui, link)
          await editorReady(ui, example, width > 390)
          if (width <= 390) {
            await press(ui, '[data-pg-action="simulator"]')
            await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
            await ui.wait(get(".pg-topology [data-active=true]") + "?.checkVisibility()")
          }
          assert.equal(await ui.evaluate(get(".pg-title a") + '.getAttribute("href")'), path)
          const status = await ui.evaluate(get(".pg-running") + ".dataset.status")
          assert.equal(status, "Running")
          await ui.capture(name + "-playground-" + n, width, height)
          await ui.evaluate("history.back()")
          await ready()
          assert.equal(await ui.evaluate("location.pathname+location.hash"), path + anchor)
          assert.equal(await ui.evaluate(get(anchor) + ".tagName"), "H2")
          bookmarks.push({ name, example, anchor, status })
        }
      }
    }
    return { path, measurements, bookmarks }
  },
  async namedOccurrences({ ui, chrome }) {
    const dual = '[data-explorable="dualOccurrenceLab"]'
    const ready = () =>
      ui.wait(get(dual + ' [aria-busy="false"]') + " && " + get(dual + " [data-site]") + " !== null")
    const fire = async (command: string) => {
      await ui.click(dual + ' [data-command="' + command + '"]')
      await ready()
    }
    const refs = () => ui.evaluate(all(dual + " [data-ref]") + ".map(el => el.textContent)")
    const disclosure = "#namespaces-and-diagnostics details"
    const callsInLog = () =>
      ui.evaluate(all(dual + " .no-call") + ".map(el => el.lastElementChild.textContent)")
    const assertFits = async () => {
      assert.equal(
        await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
        0,
      )
      assert.equal(
        await ui.evaluate(
          all(".ms-table-scroll, .no-call, .no-actions button") +
            ".every(el => el.clientWidth <= 768 && el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= el.closest('section').getBoundingClientRect().right + 1)",
        ),
        true,
      )
    }
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of ["dark", "light", "forced"]) {
        const polarity = theme === "forced" ? "light" : theme
        await ui.viewport(width, height, polarity)
        if (theme === "forced") {
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: polarity },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
          assert.equal(await ui.evaluate('matchMedia("(forced-colors: active)").matches'), true)
        }
        await chrome.navigate("/docs/multiplicity/named-occurrences")
        await ready()
        await ui.evaluate("document.fonts.ready.then(() => true)")
        const prefix = "named-" + width + "-" + theme + "-"
        const picture = async (name: string, selector: string) => {
          await ui.evaluate(get(selector) + '.scrollIntoView({block:"center", behavior:"instant"})')
          await ui.frames()
          await ui.mouse("mouseMoved", { x: 1, y: 1 })
          await ui.capture(prefix + name, width, height)
        }
        assert.equal(
          await ui.evaluate(get('[data-lesson="multiplicity/named-occurrences"]') + ".dataset.polarity"),
          polarity,
        )
        assert.equal(
          await ui.evaluate(
            get("#two-mounts-one-handler figure") + ".getBoundingClientRect().bottom < innerHeight",
          ),
          true,
        )
        await assertFits()
        assert.equal(await ui.evaluate(get(disclosure) + ".open"), false)
        assert.equal(await ui.evaluate(all(disclosure + " tbody tr") + ".length"), 12)
        assert.equal(await read(ui, disclosure + " summary"), "Naming and assembly diagnostics · 12 codes")
        assert.equal(
          await ui.evaluate(all("#site-identity li code") + '.some(el => el.textContent === "provide")'),
          true,
        )
        if (theme === "forced") {
          assert.equal(
            await ui.evaluate(
              all("article .ms-inline-code") +
                '.every(el => getComputedStyle(el).borderTopStyle === "solid")',
            ),
            true,
          )
        }
        if (width === 390) {
          assert.equal(
            await ui.evaluate(
              "parseFloat(getComputedStyle(" +
                get(dual + ' [data-command="Fail:Thumbnail"]') +
                ").paddingInlineStart) >= 8",
            ),
            true,
          )
        }
        assert.equal(
          await ui.evaluate(
            all(".no-instrument button") + ".every(el => el.offsetHeight >= 24 && el.offsetWidth >= 24)",
          ),
          true,
        )
        const hero = await ui.rect(dual + ' [data-site="Hero"]')
        const thumbnail = await ui.rect(dual + ' [data-site="Thumbnail"]')
        if (width === 1440) assert.equal(hero.top, thumbnail.top)
        else assert(hero.bottom <= thumbnail.top)
        await ui.capture(prefix + "full", undefined, undefined, screenshots, {
          x: 0,
          y: 0,
          width,
          height: await ui.evaluate("document.documentElement.scrollHeight"),
          scale: 1,
        })
        await ui.capture(prefix + "opening", width, height)
        const before = await refs()
        assert.deepEqual(before, ["Rendering.Hero · armed #1", "Rendering.Thumbnail · armed #1"])
        await fire("Fail:Thumbnail")
        assert.deepEqual(await refs(), before)
        assert.deepEqual(await callsInLog(), [
          "armed #1 · attempt 1",
          "armed #1 · attempt 1",
          "armed #1 · attempt 2",
        ])
        assert.equal(await read(ui, dual + ' [data-site="Thumbnail"] [data-attempt]'), "2 / 2")
        assert.equal(await read(ui, dual + ' [data-site="Hero"] [data-attempt]'), "1 / 3")
        await fire("Fail:Thumbnail")
        assert.match(await read(ui, dual), /thumbnailWarning.*thumbnail unavailable/su)
        assert.equal(await read(ui, dual + " .no-count"), "3 invocations")
        await picture("warning", width === 390 ? dual + " .no-cards" : dual)
        await fire("Resolve:Hero")
        assert.equal(await read(ui, dual + " [data-phase]"), "Ready")
        await fire("Reset")
        await fire("Fail:Hero")
        await fire("Reenter")
        assert.deepEqual(await refs(), ["Rendering.Hero · armed #2", "Rendering.Thumbnail · armed #2"])
        assert.deepEqual(await callsInLog(), [
          "armed #1 · attempt 1",
          "armed #1 · attempt 1",
          "armed #1 · attempt 2",
          "armed #2 · attempt 1",
          "armed #2 · attempt 1",
        ])
        await assertFits()
        await picture("reentry", dual + " .no-log")
        assert.equal(await read(ui, dual + ' [data-site="Hero"] [data-attempt]'), "1 / 3")
        await fire("Resolve:Thumbnail")
        await fire("Fail:Hero")
        await fire("Fail:Hero")
        await fire("Fail:Hero")
        assert.equal(await read(ui, dual + " [data-phase]"), "Failed")
        assert.equal(await read(ui, dual + ' [data-site="Thumbnail"] .no-status'), "Done")
        const calls = "#two-mounts-one-handler > p:last-child"
        assert.deepEqual(
          await ui.evaluate(
            all(calls + " > code.ms-inline-code") +
              `.filter(el => {
                const style = getComputedStyle(el)
                return style.fontStyle === "normal" && style.fontFamily.includes("monospace")
              }).map(el => el.textContent)`,
          ),
          ["invoke(RenderAsset, ...)", "invoke(Thumbnail, ...)"],
        )
        await picture("closed", disclosure)
        await ui.click(disclosure + " summary")
        await ui.wait(get(disclosure) + ".open")
        await assertFits()
        assert.equal(
          await ui.evaluate(all(disclosure + " tbody tr") + ".filter(el => el.offsetHeight > 0).length"),
          12,
        )
        await picture("open", disclosure + " summary")
        assert.deepEqual(
          await ui.evaluate(
            all("article .ms-inline-code") +
              `.filter(el => ['RenderAsset.as("RenderAsset")', 'spawn(Child).bind(Child.Slot, Fast)', '.bind(Child.Slot, Fast)', 'mount:<stateId>/<space>/<occurrenceName>'].includes(el.textContent))
                .filter(el => el.offsetHeight < 2 * parseFloat(getComputedStyle(el).lineHeight))
                .map(el => el.textContent)`,
          ),
          [
            "spawn(Child).bind(Child.Slot, Fast)",
            "mount:<stateId>/<space>/<occurrenceName>",
            'RenderAsset.as("RenderAsset")',
            ".bind(Child.Slot, Fast)",
          ],
        )
        assert.deepEqual(
          await ui.evaluate(
            all("#namespaces-and-diagnostics td code") +
              `.filter(el => ['Pool.as("fast.pool")', '{ ...Hero }', '{ ...Fast }'].includes(el.textContent))
                .filter(el => el.offsetHeight < 2 * parseFloat(getComputedStyle(el).lineHeight))
                .map(el => el.textContent)`,
          ),
          ['Pool.as("fast.pool")', "{ ...Hero }", "{ ...Fast }"],
        )
        await picture("calls", calls)
        await picture("names", "#namespaces-and-diagnostics tbody tr:nth-child(4)")
        await picture("diagnostics", "#namespaces-and-diagnostics tbody tr:nth-child(7)")
        await picture(
          "bindings",
          width === 390 ? "#site-identity tbody tr:nth-child(2)" : "#site-identity table",
        )
        assert.deepEqual(chrome.exceptions, [])
      }
    }
    await ui.evaluate(get(dual + ' [data-command="Reset"]') + ".focus()")
    await ui.key("Enter")
    await ready()
    await ui.key("Tab")
    assert.equal(await ui.evaluate("document.activeElement.dataset.command"), "Reenter")
    assert.equal(await ui.evaluate("getComputedStyle(document.activeElement).outlineStyle"), "solid")
    assert.equal(await ui.evaluate("getComputedStyle(document.activeElement).transitionDuration"), "0s")
    return { exceptions: chrome.exceptions }
  },
  async errorLab({ ui, chrome }) {
    const compare = "[data-explorable=job-error]"
    const checks = "[data-explorable=job-checks]"
    const anchors = ["beat-1", "beat-2", "beat-3", "model-a-failure", "attempt-outcome"]
    const reason = "Migration checksum mismatch"
    const results: Array<{ name: string; anchor: string; id: string; status: string }> = []
    const samples: Array<{ name: string; state: string; stats: ReturnType<typeof measure> }> = []
    const command = async (id: string) => {
      await press(ui, '.je [data-command="' + id + '"]')
      await ui.frames()
    }
    const value = (panel: string, field: string) => read(ui, panel + ' [data-field="' + field + '"] code')
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 800],
    ] as const) {
      for (const theme of ["dark", "light", "forced"]) {
        const name = "error-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        const anchor = anchors[results.length % anchors.length]!
        await chrome.navigate("/docs/completion-and-history/error#" + anchor)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(
          await ui.evaluate(all("article .ms-eyebrow,article .ms-lesson-progress") + ".length"),
          0,
        )
        for (const id of anchors) assert.equal(await ui.evaluate(all("#" + id) + ".length"), 1, id)
        await ui.soon(async () => {
          const { top } = await ui.rect("#" + anchor)
          assert(top >= 48 && top < 160, anchor + " landed at " + top)
        })
        await ui.evaluate('window.scrollTo({top:0,behavior:"instant"})')
        const capture = async (state: string, selector?: string) => {
          const stats = await activeAudit(ui, ".ms-lesson-article")
          assert(stats.controlContrast >= 3)
          assert.deepEqual(
            await ui.evaluate(
              all(".je,.je-snapshot,.je-diagnostic,.je button,.ms-code-scroll,.ms-table-scroll") +
                ".filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)",
            ),
            [],
            name,
          )
          assert.equal(
            await ui.evaluate(
              all(".ms-lesson-article .ms-code-scroll") +
                ".every(el=>el.scrollHeight<=el.clientHeight+1 && el.scrollTop===0)",
            ),
            true,
            name + " " + state + " clipped source",
          )
          if (theme === "forced") {
            const systemColors = await ui.evaluate(`(() => {
              const probe = document.body.appendChild(document.createElement("span"))
              probe.style.cssText = "forced-color-adjust:none;color:GrayText"
              const gray = getComputedStyle(probe).color
              probe.remove()
              const disabled = [...document.querySelectorAll(".je button:disabled")]
              const diagnostic = getComputedStyle(document.querySelector(".je-diagnostic"))
              return disabled.every(el => getComputedStyle(el).color === gray)
                && diagnostic.borderStyle === "solid" && diagnostic.borderWidth === "1px"
            })()`)
            assert(systemColors, name + " " + state)
          }
          samples.push({ name, state, stats })
          const box = selector ? await ui.rect(selector) : null
          const y = box ? Math.floor(box.top + (await ui.evaluate("scrollY"))) - 6 : 0
          const extent = box
            ? Math.ceil(box.height) + 12
            : await ui.evaluate("document.documentElement.scrollHeight")
          await ui.capture(name + "-" + state, width, extent, screenshots, {
            x: 0,
            y,
            width,
            height: extent,
            scale: 1,
          })
        }
        await capture("full")
        assert.equal(await value(compare, "Active path"), "Job → Failed")
        assert.equal(await read(ui, ".je-follow button"), "Send Retry")
        assert.equal(await read(ui, ".je-follow code"), "")
        assert.equal(await read(ui, ".je-diagnostic strong"), "Accepted")
        assert.equal(await read(ui, ".je [data-command=handler]"), "Remove handler")
        assert.equal(await value(checks, "State.error(Attempt)"), "Handled")
        await capture("initial", compare)
        await capture("accepted", checks)
        await command("root")
        assert.equal(await value(compare, "Failed.error"), '"Health check failed"')
        assert.equal(await read(ui, ".je [data-status]"), "Error")
        await capture("first-switch", compare)
        await command("ready")
        assert.equal(await value(compare, "Active path"), "Job → Working")
        await command("atomic")
        await ui.evaluate(
          `(()=>{const input=${get(".je input")};input.value=${JSON.stringify(reason)};input.dispatchEvent(new Event("input",{bubbles:true}))})()`,
        )
        await command("failed")
        for (const [id, status, path, source] of [
          ["atomic", "Running", "Failed", "State.Atomic<Failed>"],
          ["root", "Error", "Failed", "State.Error<Failed>"],
          ["recover", "Running", "NeedsAttention", "reason: event.error"],
          ["consume", "Running", "Attempt → Failed", "on(State.error(this)), on(Retry"],
          ["escalate", "Escalated", "Attempt → Failed", "on(State.error(this)).escalate()"],
        ] as const) {
          if (id !== "atomic") await command(id)
          assert.equal(await read(ui, ".je-follow code"), "")
          assert.equal(await read(ui, ".je [data-status]"), status)
          assert.equal(await value(compare, "Active path"), "Job → " + path)
          assert.equal(
            await value(compare, id === "recover" ? "NeedsAttention.reason" : "Failed.error"),
            id === "atomic" ? "None" : JSON.stringify(reason),
          )
          assert.equal(
            await value(compare, "snapshot.cause"),
            status === "Running" ? "None" : "Fail(" + JSON.stringify(reason) + ")",
          )
          assert((await read(ui, compare + " .ms-code-scroll")).includes(source))
          await capture(id, compare)
          await command("retry")
          assert.equal(
            await read(ui, ".je-follow code"),
            status === "Running" ? "Running" : "AlreadyTerminal",
          )
          assert.equal(
            await value(compare, "Active path"),
            "Job → " + (status === "Running" ? (id === "atomic" ? "Working" : "Attempt → Working") : path),
          )
          await capture(id + "-retry", compare)
          await command("ready")
          assert.equal(await read(ui, ".je-follow code"), "")
          assert.equal(
            await value(compare, "Active path"),
            id === "atomic" || id === "root" ? "Job → Working" : "Job → Attempt → Working",
          )
          await capture(id + "-ready", compare)
          await command("failed")
        }
        await command("handler")
        assert.equal(await read(ui, ".je-diagnostic strong"), "StateCompletionNeedsHandler")
        assert.equal(await read(ui, ".je [data-command=handler]"), "Restore handler")
        assert.equal(await ui.evaluate(all(checks + " button:disabled") + ".length"), 2)
        assert.equal(await ui.evaluate(all(checks + " .je-snapshot") + ".length"), 0)
        await capture("missing", checks)
        await command("handler")
        assert.equal(await read(ui, ".je-diagnostic strong"), "Accepted")
        for (const defect of [true, false]) {
          await command(defect ? "defect" : "modeled")
          assert.equal(await value(checks, "States entered"), defect ? "Halted" : "Failed → NeedsAttention")
          assert.equal(await value(checks, "Entered State.Error"), defect ? "No" : "Yes")
          assert.equal(await value(checks, "State.error(Attempt)"), defect ? "Did not fire" : "Handled")
          await capture(defect ? "defect" : "modeled", checks)
        }
        await command("handler")
        assert.equal(await read(ui, ".je-diagnostic strong"), "StateCompletionNeedsHandler")
        await command("handler")
        await press(ui, ".ms-source-fold summary")
        assert.equal(await ui.evaluate(get(".ms-source-fold .ms-file") + ".checkVisibility()"), false)
        assert.equal(await ui.evaluate(get(".ms-source-fold .ms-copy") + ".checkVisibility()"), true)
        await capture("supervised", ".ms-source-fold")
        const id = "error-0" + ((results.length % 3) + 1)
        await chrome.navigate("/playground?example=" + id)
        await editorReady(ui, id, width === 1440)
        if (width < 1440) await press(ui, '[data-pg-action="simulator"]')
        await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
        results.push({ name, anchor, id, status: "Running" })
      }
    }
    return { results, samples }
  },
  async guardsLab({ ui, chrome }) {
    const fallback = "[data-explorable=guard-fallback]"
    const proof = "[data-explorable=guard-proof]"
    const links: Array<{
      width: number
      height: number
      theme: string
      anchor: string
      id: string
      trace: string
    }> = []
    const anchors = [
      "beat-1",
      "beat-2",
      "beat-3",
      "when-a-guard-fails",
      "put-the-guard-first",
      "guard-proof-inspector",
    ]
    const keypads = ["keypad-01", "keypad-02", "keypad-03"]
    const checkTabs = async (mobile: boolean) => {
      const tabs = all(".gd-cases button")
      assert.deepEqual(await ui.evaluate(tabs + ".map(el=>el.textContent)"), [
        "Guard.and",
        "Reversed",
        "Action first",
        "Guard.or",
        "Guard.not",
      ])
      assert(
        await ui.evaluate(
          tabs +
            ".every(el=>parseFloat(getComputedStyle(el).paddingInlineStart)>=10 && el.offsetHeight>=38 && el.scrollWidth<=el.clientWidth)",
        ),
      )
      const rows = await ui.evaluate("new Set(" + tabs + ".map(el=>el.offsetTop)).size")
      assert(mobile ? rows > 1 : rows === 1)
    }
    const samples: Array<ReturnType<typeof measure> & { name: string }> = []
    const click = (panel: string, id: string) => ui.click(panel + ' [data-command="' + id + '"]')
    const has = (selector: string, text: string) =>
      ui.soon(async () => {
        assert(
          String(await read(ui, selector)).includes(text),
          selector + " expected " + text + " got " + (await read(ui, selector)),
        )
      })
    const edit = async (selector: string, value: string) => {
      await ui.evaluate(
        `(()=>{const el=${get(selector)};el.value=${JSON.stringify(value)};el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()`,
      )
      await ui.frames()
    }
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of [...themes, "forced"]) {
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        // Enter through a different published fragment on each fresh document.
        const anchor = anchors[links.length]!
        await chrome.navigate("/docs/events-and-transitions/guards#" + anchor)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.rect(proof)
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow") + ".length"), 0)
        for (const id of anchors) assert.equal(await ui.evaluate(all("#" + id) + ".length"), 1, id)
        await ui.soon(async () => {
          const { top } = await ui.rect("#" + anchor)
          assert(top >= 50 && top < 150, anchor + " landed at " + top)
          assert.equal(await ui.evaluate("location.hash"), "#" + anchor)
        })
        await ui.evaluate('window.scrollTo({top:0,behavior:"instant"})')
        await ui.frames()
        assert.equal(await ui.evaluate(all("#when-a-guard-fails .ms-table-scroll") + ".length"), 0)
        await has(".gd-policy", 'badgeId: "ENG-42"')
        assert.equal(
          await ui.evaluate("getComputedStyle(" + get(".gd-fields input") + ").backgroundColor"),
          await ui.evaluate("getComputedStyle(" + get(".gd-fields select") + ").backgroundColor"),
        )
        const article = await ui.rect(".ms-lesson-prose")
        const pager = await ui.rect(".ms-pagination")
        assert.equal(pager.width, article.width)
        assert.equal(pager.left, article.left)
        assert.equal(
          await ui.evaluate(
            all(".ms-table-scroll .ms-inline-code") + ".every(el=>el.getClientRects().length===1)",
          ),
          true,
        )
        await checkTabs(width === 390)
        if (width === 390 && theme === "light") {
          await ui.viewport(360, height, theme)
          await checkTabs(true)
          await activeAudit(ui, proof)
          await ui.viewport(width, height, theme)
        }
        await ui.rect(".gd-code [data-token=comment]")
        {
          const prefix = "guards-" + width + "x" + height + "-" + theme
          await ui.capture(prefix + "-top", width, height)
          await ui.evaluate(
            get("#inline-predicates-and-queries") + '.scrollIntoView({block:"start",behavior:"instant"})',
          )
          await ui.capture(prefix + "-predicates", width, height)
          await ui.evaluate('window.scrollTo({top:0,behavior:"instant"})')
          const pageHeight = await ui.evaluate("document.documentElement.scrollHeight")
          await ui.capture(prefix + "-full", width, pageHeight, screenshots, {
            x: 0,
            y: 0,
            width,
            height: pageHeight,
            scale: 1,
          })
        }
        const show = async (panel: string, state: string) => {
          if (panel === fallback) {
            await ui.evaluate(get(panel) + '.scrollIntoView({block:"start",behavior:"instant"})')
            await ui.evaluate('window.scrollBy({top:-70,behavior:"instant"})')
          } else if (state === "reversed") {
            await ui.evaluate(
              get("#guard-proof-inspector") + '.scrollIntoView({block:"start",behavior:"instant"})',
            )
          } else {
            await ui.evaluate(get(panel) + '.scrollIntoView({block:"end",behavior:"instant"})')
            await ui.evaluate('window.scrollBy({top:16,behavior:"instant"})')
          }
          if (panel === fallback)
            assert((await ui.rect(".gd-cascade .gd-rule:nth-child(5)")).bottom <= height)
          const name = ["guards", width + "x" + height, theme, state].join("-")
          const metrics = await activeAudit(ui, panel)
          assert.deepEqual(
            await ui.evaluate(
              all(".gd,.gd *:not(input,.gd-code),.ms-table-scroll") +
                ".filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className)",
            ),
            [],
            name,
          )
          samples.push({ name, ...metrics })
          await ui.capture(name, width, height)
        }
        for (const panel of [fallback, proof]) {
          const control = panel + " button:enabled"
          await ui.evaluate(get(control) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.key("Tab")
          const contrast = await ui.evaluate(
            "(" +
              focusRing.toString() +
              ")(" +
              contrastRatio.toString() +
              "," +
              get(control) +
              "," +
              get(panel) +
              ")",
          )
          assert(contrast >= 3, theme + " focus " + contrast)
          assert(await ui.evaluate("parseFloat(getComputedStyle(" + get(control) + ").outlineWidth)>=2"))
        }
        await edit(".gd-fields select", "1")
        await click(fallback, "EnterPin")
        await click(fallback, "EnterPin")
        await has(".gd-current", "seq 1 unchanged")
        assert.deepEqual(
          await ui.evaluate(all(".gd-log tbody tr td:first-child") + ".map(n=>n.textContent)"),
          ["1", "1"],
        )
        await has(".gd-log", "4821 (c1) → No match")
        await show(fallback, "refused")
        await edit(".gd-fields input", "9911")
        await edit(".gd-fields select", "4")
        await click(fallback, "EnterPin")
        await has(".gd-current", "ENG-42")
        await has(".gd-log", "9911 (c4) → supervisorOverride")
        await has(".gd-cascade [data-result=pass]", "pass")
        await show(fallback, "override")
        if (width === 390) {
          await ui.evaluate(get(".gd-log") + '.scrollIntoView({block:"end",behavior:"instant"})')
          for (const row of [".gd-log thead tr", ".gd-log tbody tr:last-child"]) {
            const seq = await ui.rect(row + " > :first-child")
            const outcome = await ui.rect(row + " > :nth-child(3)")
            const match = await ui.rect(row + " > :last-child")
            assert.equal(seq.top, outcome.top)
            assert(match.top >= outcome.bottom && match.bottom <= height)
            assert.equal(match.left, seq.left)
            assert(await ui.evaluate(get(row + " > :last-child") + ".checkVisibility()"))
          }
          await ui.capture("guards-390x844-" + theme + "-trace", width, height)
        }
        await click(fallback, "Lock")
        await edit(".gd-fields input", "0000")
        for (let i = 1; i <= 3; i++) await click(fallback, "EnterPin")
        await has(".gd-path", "Lockout")
        await click(fallback, "EnterPin")
        await has(".gd-cascade", "no EnterPin rules")
        await click(fallback, "ResetLockout")
        await has(".gd-path", "Locked")
        await click(fallback, "Reset")
        await has(".gd-current", "seq 1")
        await click(fallback, "try:wrong")
        await has(".gd-path", "Lockout")
        await click(fallback, "try:low")
        await has(".gd-current", "seq 1 unchanged")
        await click(fallback, "try:override")
        await has(".gd-path", "Unlocked")
        await click(proof, "Send")
        await has(".gd-readout", "not evaluated (short-circuited)")
        await show(proof, "short-circuit")
        await click(proof, "state:Unlocked")
        await edit(proof + " input", "OPS-9")
        await click(proof, "Send")
        await has(".gd-readout", "Refused")
        await edit(proof + " input", "ENG-42")
        await click(proof, "Send")
        await has(
          ".gd-emission",
          '{ _tag: "SessionAudited", doorId: "Lab-1", badgeId: "ENG-42", clearance: 2 }',
        )
        await show(proof, "audit")
        await click(proof, "case:reversed")
        await has(".gd-error", 'StrictReadMustBeProvablyActive<"Unlocked", "guard">')
        await has(".gd-stage[data-rejected]", "Rejected")
        if (theme !== "forced")
          assert.equal(
            await ui.evaluate(
              "getComputedStyle(" + get(".gd-stage[data-rejected]") + ', "::before").borderColor',
            ),
            await ui.evaluate("getComputedStyle(" + get(".gd-error") + ").color"),
          )
        await show(proof, "reversed")
        await click(proof, "case:early")
        await has(".gd-error", "rule, before any later .when")
        await click(proof, "case:or")
        await click(proof, "Send")
        await has(".gd-readout", "ShiftChecked")
        await click(proof, "state:Lockout")
        await click(proof, "Send")
        await has(".gd-readout", "Refused")
        await click(proof, "choice:Unlocked")
        await has(".gd-error", "StrictReadMustBeProvablyActive")
        await click(proof, "case:presence")
        await has(".gd-error", "ActiveGuardIsVacuous")
        await click(proof, "choice:inactive")
        await has(".gd-error", "InactiveGuardIsImpossible")
        await click(proof, "choice:not")
        await has(".gd-error", "UseActiveOrInactive")
        await click(proof, "choice:fix")
        await click(proof, "state:Locked")
        await click(proof, "Send")
        await has(".gd-readout", "Handled")

        // Exercise each original URL on both layouts, including a real simulator send.
        const id = keypads[links.length % keypads.length]!
        await chrome.navigate("/playground?example=" + id)
        await editorReady(ui, id, width === 1440)
        assert.equal(await ui.evaluate('document.body.textContent.includes("Unknown example")'), false)
        if (width === 390) await press(ui, '[data-pg-action="simulator"]')
        const form = '[data-pg-event="EnterCode"]'
        await ui.wait(get(form + " input[name=code]") + "?.checkVisibility()")
        await edit(form + " input[name=code]", id === "keypad-01" ? "0000" : "1234")
        await ui.click(form + " button")
        await has(".pg-trace", "EnterCode→Unlocked")
        await ui.capture("guards-" + width + "x" + height + "-" + theme + "-" + id, width, height)
        links.push({ width, height, theme, anchor, id, trace: await read(ui, ".pg-trace") })
      }
    }
    return { samples, links }
  },
  async emitLab({ ui, chrome }) {
    const path = "/docs/side-effects/emit"
    const lab = "[data-explorable=emit-receipt]"
    const compare = "[data-explorable=emit-raise]"
    const click = (command: string, panel = lab) => press(ui, panel + ' [data-command="' + command + '"]')
    const texts = (selector: string) => ui.evaluate(all(selector) + ".map(el=>el.textContent)")
    const samples: Array<ReturnType<typeof measure> & { name: string; state: string; border: number }> = []
    const anchors: Array<{ name: string; fragment: string; top: number }> = []
    const programs = []
    const edit = async (text: string) => {
      await press(ui, lab + " input")
      await ui.evaluate(get(lab + " input") + ".select()")
      await ui.send("Input.insertText", { text })
      await ui.frames()
    }
    function borders(ratio: typeof contrastRatio) {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
      return Math.min(
        ...[...document.querySelectorAll(".em-lab :is(button,input,.em-state,[data-flag])")].map((el) => {
          ctx.fillStyle = getComputedStyle(
            el.closest(".em-result,.em-live,.em-log,.em-lab")!,
          ).backgroundColor
          ctx.fillRect(0, 0, 2, 1)
          ctx.fillStyle = getComputedStyle(el).borderTopColor
          ctx.fillRect(1, 0, 1, 1)
          const contrast = ratio(ctx.getImageData(0, 0, 2, 1).data)
          if (contrast < 3)
            throw new Error(
              el.outerHTML + " border contrast " + contrast + " " + getComputedStyle(el).borderTopColor,
            )
          return contrast
        }),
      )
    }
    for (const [width, height] of [
      [320, 800],
      [390, 844],
      [1440, 900],
    ] as const) {
      for (const theme of ["forced", ...themes]) {
        const name = "emit-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        const enter = async (fragment: string) => {
          await chrome.navigate(path + fragment)
          await ui.evaluate("document.fonts.ready.then(()=>true)")
          await ui.rect(compare)
          await ui.soon(async () => {
            const { top } = await ui.rect(fragment)
            assert(top >= 48 && top < 150, fragment + " landed at " + top)
            assert.equal(await ui.evaluate("location.hash"), fragment)
          })
          anchors.push({ name, fragment, top: (await ui.rect(fragment)).top })
          await ui.capture(name + "-" + fragment.slice(1), width, height)
        }
        await chrome.navigate("/docs")
        await enter("#beat-1")
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow") + ".length"), 0)
        assert.equal(await ui.evaluate(get("article") + ".textContent.includes('\\u2014')"), false)
        assert.equal(
          await ui.evaluate(
            all(".ms-table-scroll tbody tr") + ".every(el=>getComputedStyle(el).display==='block')",
          ),
          width < 560,
        )
        const capture = async (state: string, panel = lab) => {
          await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          const stats = await activeAudit(ui, panel)
          const border = await ui.evaluate("(" + borders.toString() + ")(" + contrastRatio.toString() + ")")
          assert(border >= 3, name + " " + state + " " + border)
          assert.deepEqual(
            await ui.evaluate(
              all(".em-lab,.em-lab *,article .ms-table-scroll") +
                ".filter(el=>el.checkVisibility() && el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.textContent.slice(0,40)])",
            ),
            [],
          )
          const box = await ui.rect(panel)
          const y = panel === "article" ? 0 : Math.floor(box.top) - 16
          const extent =
            panel === "article"
              ? await ui.evaluate("document.documentElement.scrollHeight")
              : Math.ceil(box.height) + 32
          await ui.capture(name + "-" + state, width, extent, screenshots, {
            x: 0,
            y,
            width,
            height: extent,
            scale: 1,
          })
          samples.push({ name, state, border, ...stats })
        }
        assert.deepEqual(
          await ui.evaluate(
            all("#emit-raise-invoke table a") +
              ".map(el=>[el.pathname,el.querySelector('code')?.textContent])",
          ),
          [
            ["/docs/actions/raise", ".raise(E)"],
            ["/docs/side-effects/activities-and-invoke", "invoke(Activity)"],
          ],
        )
        if (theme === "forced") {
          assert.deepEqual(
            await ui.evaluate(
              all(".em-lab [data-command=approve]") + ".map(el=>getComputedStyle(el).borderStyle)",
            ),
            ["double", "double"],
          )
        }
        await capture("full", "article")
        assert.deepEqual(await texts(lab + " .em-intent strong"), ["0 Emit intents", "1 Emit intent"])
        assert.deepEqual(await texts(lab + " .em-state"), ["Approved", "Approved", "Approved"])
        assert.match(await read(ui, ".em-live"), /ReceiptRequested.*order-42/u)
        assert.deepEqual(await texts(".em-log dd"), ["1", "1"])
        const compact = (key: string) => key.slice(0, 8) + "..." + key.slice(-8)
        const initialKey = (await texts(".em-live dd"))[2]
        assert.match(initialKey, /^[0-9a-f]{64}$/u)
        assert.equal(await read(ui, ".em-key"), "Fresh key · " + compact(initialKey))
        await capture("initial")
        await click("reclaimed")
        assert.deepEqual(await texts(".em-log dd"), ["2", "1"])
        assert.equal(await read(ui, ".em-call:last-child .em-key"), "Same key · " + compact(initialKey))
        await edit("child-invalid")
        assert.equal(await ui.evaluate(get("[data-command=approve]") + ".disabled"), true)
        assert.match(await read(ui, ".em-invalid"), /^Error: .*Order ID/u)
        if (theme === "forced")
          assert.equal(
            await ui.evaluate("getComputedStyle(" + get(".em-invalid") + ").borderStyle"),
            "double",
          )
        await capture("invalid")
        await edit("order-43")
        assert.match(await read(ui, lab + " .em-result:last-child"), /order-43/u)
        assert.deepEqual(await texts(".em-log dd"), ["2", "1"])
        await capture("edited")
        await click("unbound")
        await click("approve")
        assert.match(await read(ui, ".em-live"), /Approved.*No handler ran/u)
        assert.deepEqual(await texts(".em-log dd"), ["2", "1"])
        assert.equal(await ui.evaluate(get("[data-command=reclaimed]") + ".disabled"), true)
        await capture("unbound")
        await click("bound")
        await click("approve")
        assert.match(await read(ui, ".em-live"), /ReceiptRequested.*order-43/u)
        const nextKey = (await texts(".em-live dd"))[2]
        assert.notEqual(nextKey, initialKey)
        assert.deepEqual(await texts(".em-log dd"), ["3", "2"])
        assert.deepEqual(await texts(".em-key"), [
          "Fresh key · " + compact(initialKey),
          "Same key · " + compact(initialKey),
          "Fresh key · " + compact(nextKey),
        ])
        await capture("second")
        await click("reclaimed")
        assert.match(await read(ui, ".em-call:last-child"), /order-43.*reclaimed.*Already issued/u)
        assert.equal(await read(ui, ".em-call:last-child .em-key"), "Same key · " + compact(nextKey))
        await capture("second-replay")
        await click("reset")
        assert.deepEqual(await texts(".em-call"), [])
        assert.match(await read(ui, ".em-live"), /Waiting for Approve/u)
        await capture("reset")
        await click("approve")
        const [flag, stamp, key] = await texts(".em-live dd")
        assert.equal(flag, '"fresh"')
        assert.equal(stamp, "{ seq: 2, actionIndex: 0 }")
        assert.match(key, /^[0-9a-f]{64}$/u)
        assert.deepEqual(await texts(".em-log dd"), ["1", "1"])
        await capture("fresh")
        await click("reclaimed")
        assert.deepEqual(await texts(".em-log dd"), ["2", "1"])
        assert.equal(await read(ui, ".em-call:last-child .em-key"), "Same key · " + compact(key))
        assert.match(await read(ui, ".em-call:last-child"), /reclaimed.*Already issued/u)
        await capture("reclaimed")
        await click("naive")
        assert.deepEqual(await texts(".em-log dd"), ["2", "2"])
        assert.equal(await read(ui, "[data-receipt=duplicate]"), "Duplicate receipt")
        await capture("naive")
        await click("idempotent")
        await click("redriven")
        assert.deepEqual(await texts(".em-log dd"), ["3", "1"])
        assert.match(await read(ui, ".em-call:last-child"), /redriven.*Already issued/u)
        assert.equal(await read(ui, ".em-call:last-child .em-key"), "Same key · " + compact(key))
        await capture("redriven")
        await edit("order-123")
        await click("approve")
        assert.deepEqual(await texts(".em-log dd"), ["4", "2"])
        assert.match(await read(ui, ".em-call:last-child"), /order-123.*fresh.*Receipt issued/u)
        assert.match(await read(ui, ".em-live"), /ReceiptRequested.*order-123/u)
        await capture("appended")
        assert.deepEqual(await texts(compare + " .em-state"), ["Pending", "Pending"])
        assert.deepEqual(await texts(compare + " button"), ["Send Approve to both", "Reset"])
        await capture("pending", compare)
        await click("approve", compare)
        assert.deepEqual(await texts(compare + " .em-state"), ["Approved", "ReceiptLogged"])
        assert.deepEqual(await texts(compare + " .em-intent strong"), ["1 Emit intent", "0 Emit intents"])
        assert.match(await read(ui, compare + " .em-result:last-child"), /Approved → ReceiptLogged/u)
        await capture("both", compare)
        await click("reset", compare)
        assert.deepEqual(await texts(compare + " .em-state"), ["Pending", "Pending"])
        await click("approve", compare)
        await ui.evaluate(all("article .ms-source-fold") + ".forEach(el=>el.open=true)")
        assert.equal(
          await ui.evaluate(all("article .ms-source-fold .ms-file") + ".some(el=>el.checkVisibility())"),
          false,
        )
        await capture("expanded", "article")
        for (const [id, fragment] of [
          ["emit-01", "#beat-2"],
          ["emit-02", "#delivery"],
        ] as const) {
          await chrome.navigate("/playground?example=" + id)
          await editorReady(ui, id, width === 1440)
          if (width < 560) await ui.click('[data-pg-action="simulator"]')
          await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
          const status = await read(ui, ".pg-running")
          programs.push({ name, id, status })
          await enter(fragment)
        }
        assert.deepEqual(chrome.exceptions, [])
      }
    }
    return { samples, anchors, programs }
  },
  async namedTimerOccurrences({ ui, chrome }) {
    const path = "/docs/time/named-timer-occurrences"
    const race = "[data-explorable=timer-race]"
    const aliases = "[data-explorable=timer-aliases]"
    const click = (id: string) => press(ui, '.nt-lab [data-command="' + id + '"]')
    const statuses = () => ui.evaluate(all(".nt-clock") + ".map(el=>el.dataset.status)")
    const refs = () => ui.evaluate(all(".nt-clock [data-ref]") + ".map(el=>el.dataset.ref)")
    const deadlines = () =>
      ui.evaluate(all(".nt-clock dl > div:first-child dd") + ".map(el=>el.textContent)")
    const session = () => ui.evaluate(all(".nt-data dd") + ".map(el=>el.dataset.calls ?? el.textContent)")
    const samples: (ReturnType<typeof measure> & { name: string; state: string })[] = []
    const links = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 800],
    ] as const) {
      for (const theme of [...themes, "forced"]) {
        const name = "named-timers-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        const checkAnchor = async (anchor: string) => {
          await ui.wait("location.pathname + location.hash === " + JSON.stringify(path + anchor))
          await ui.wait(get(race) + " != null")
          await ui.evaluate("document.fonts.ready.then(()=>true)")
          await ui.frames()
          assert.equal(await ui.evaluate("location.hash"), anchor)
          assert.equal(await ui.evaluate(all("article " + anchor) + ".length"), 1)
          const box = await ui.soon(async () => {
            const heading = await ui.rect(anchor + " h2")
            assert(heading.top >= 0 && heading.bottom <= height, JSON.stringify({ name, anchor, heading }))
            return heading
          })
          links.push({ name, anchor, top: box.top })
        }
        await chrome.navigate("/docs")
        await chrome.navigate(path + "#names")
        await checkAnchor("#names")
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow") + ".length"), 0)
        const capture = async (state: string, region: string) => {
          await ui.evaluate("scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          const stats = await activeAudit(ui, region)
          samples.push({ name, state, ...stats })
          assert.deepEqual(
            await ui.evaluate(
              all(".nt-lab,.nt-lab *,article .ms-code-scroll,article .ms-table-scroll") +
                ".filter(el=>!el.closest('.ms-sr-only,.nt-ruler') && el.checkVisibility() && el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.textContent.slice(0,40)])",
            ),
            [],
          )
          const box = await ui.rect(region)
          const full = region === "article"
          const y = full ? 0 : Math.floor(box.top) - 10
          const h = full
            ? await ui.evaluate("document.documentElement.scrollHeight")
            : Math.ceil(box.height) + 20
          await ui.capture(name + "-" + state, width, h, screenshots, {
            x: 0,
            y,
            width,
            height: h,
            scale: 1,
          })
        }
        await capture("page", "article")
        assert.equal(
          await ui.evaluate(
            get(".nt-clock") + ".offsetTop === " + get(".nt-clock:last-child") + ".offsetTop",
          ),
          width >= 380,
        )
        assert.deepEqual(await statuses(), ["Armed", "Armed"])
        assert.deepEqual(await session(), ["Waiting", "false", "2"])
        const initial = await refs()
        assert.notEqual(initial[0], initial[1])
        await capture("armed", race)
        await click("next")
        assert.deepEqual(await statuses(), ["Fired", "Armed"])
        assert.deepEqual(await session(), ["Waiting", "true", "2"])
        assert.deepEqual(await refs(), initial)
        await capture("reminded", race)
        await click("next")
        assert.deepEqual(await session(), ["Expired", "true", "2"])
        assert.deepEqual(await statuses(), ["Fired", "Fired"])
        await capture("expired", race)
        await click("swap")
        assert.deepEqual(await deadlines(), ["1,900 ms", "800 ms"])
        await capture("swap", race)
        await click("next")
        assert.deepEqual(await statuses(), ["Canceled", "Fired"])
        assert.deepEqual(await session(), ["Expired", "false", "2"])
        await capture("canceled", race)
        await click("tie")
        await capture("tie", race)
        await click("next")
        assert.match(await read(ui, ".nt-message"), /Reminder.Done at 800 ms → Expiration.Done at 800 ms/u)
        assert.deepEqual(await session(), ["Expired", "true", "2"])
        await capture("tie-fired", race)
        await click("reset")
        await click("step")
        await capture("mid-wait", race)
        await click("step")
        assert.equal(await read(ui, ".nt-time strong"), "Now 800 ms")
        assert.deepEqual(await statuses(), ["Fired", "Armed"])
        await capture("step-fired", race)
        await click("reset")
        await click("step")
        const before = await refs()
        await click("restart")
        const after = await refs()
        assert.notEqual(before[0], after[0])
        assert.equal(before[1], after[1])
        assert.deepEqual(await deadlines(), ["1,200 ms", "1,900 ms"])
        assert.deepEqual(await session(), ["Waiting", "false", "3"])
        await capture("restarted", race)
        await click("next")
        assert.match(await read(ui, ".nt-message"), /Reminder.Done at 1,200 ms/u)
        await capture("restarted-fired", race)
        for (const [field, text] of [
          ["reminderMs", "0"],
          ["reminderMs", "500"],
          ["expirationMs", "625"],
        ] as const) {
          const selector = ".nt-clock input[name=" + field + "]"
          await press(ui, selector)
          await ui.evaluate(get(selector) + ".select()")
          await ui.send("Input.insertText", { text })
          await ui.frames()
          if (text === "0") {
            assert.deepEqual(await statuses(), ["Idle", "Idle"])
            await capture("invalid", race)
          }
        }
        assert.deepEqual(await deadlines(), ["500 ms", "625 ms"])
        await capture("edited", race)
        await click("step")
        await click("step")
        assert.equal(await read(ui, ".nt-time strong"), "Now 800 ms")
        assert.match(await read(ui, ".nt-message"), /Reminder.Done at 500 ms → Expiration.Done at 625 ms/u)
        assert.equal(await ui.evaluate(get(".nt-actions [data-command=step]") + ".disabled"), true)
        await capture("step-past-both", race)
        const input = aliases + " input[name=alias]"
        const verdict = async (state: string, alias: string, status: string, diagnostic: string) => {
          assert.equal(await ui.evaluate(get(input) + ".value"), alias)
          assert.equal(await read(ui, ".nt-verdict strong"), status)
          assert.equal(await read(ui, ".nt-verdict code"), "Deadline.as(" + JSON.stringify(alias) + ")")
          const detail = await read(ui, "#nt-detail")
          assert.equal(detail.split(" ")[0], diagnostic)
          assert.doesNotMatch(detail, /%2f/iu)
          await capture(state, aliases)
        }
        await verdict("valid", "Reminder", "Assembly · Accepted", "Mounted")
        for (const [id, alias, diagnostic] of [
          ["empty", "", "InvalidOccurrenceName"],
          ["dotted", "billing.retry", "InvalidOccurrenceName"],
          ["reserved", "Deadline", "OccurrenceNameReserved"],
        ] as const) {
          await click(id)
          assert.equal(await ui.evaluate(get(aliases + " [aria-pressed=true]") + ".dataset.command"), id)
          await verdict(id, alias, "Declaration · Rejected", diagnostic)
        }
        await click("twice")
        await verdict("reserved-twice", "Deadline", "Declaration · Rejected", "OccurrenceNameReserved")
        await click("valid")
        await verdict("duplicate", "Reminder", "Assembly · Rejected", "DuplicateOccurrence")
        await press(ui, input)
        await ui.evaluate(get(input) + ".select()")
        await ui.send("Input.insertText", { text: "Invoice/Nudge" })
        await ui.frames()
        await verdict("duplicate-custom", "Invoice/Nudge", "Assembly · Rejected", "DuplicateOccurrence")
        await click("twice")
        await verdict("custom", "Invoice/Nudge", "Assembly · Accepted", "Mounted")
        for (const summary of ["#beat-1", "#beat-2"]) await press(ui, summary + " summary")
        assert.equal(await ui.evaluate(all("article details[open]") + ".length"), 2)
        await capture("sources", "article")
        for (const [n, anchor] of [
          [1, "#beat-1"],
          [2, "#beat-2"],
        ] as const) {
          const example = "named-timer-occurrences-0" + n
          const href = "/playground?example=" + example
          assert.equal(await ui.evaluate(all('article a[href="' + href + '"]') + ".length"), 1)
          await chrome.navigate(href)
          await editorReady(ui, example, false)
          await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
          const back = ".pg-title a"
          assert.match(await read(ui, back), /Open lesson/u)
          assert.equal(await ui.evaluate(get(back) + '.getAttribute("href")'), path + anchor)
          await press(ui, back)
          await checkAnchor(anchor)
          links.push({ name, example, status: "Running", returnedTo: path + anchor })
        }
      }
    }
    return { samples, links }
  },
  async actionsUpdate({ ui, chrome }) {
    const samples: (ReturnType<typeof measure> & { name: string; state: string })[] = []
    const rings: ReturnType<typeof focusProof>[] = []
    const links = []
    const borders: { name: string; contrast: number }[] = []
    function labBorders(ratio: typeof contrastRatio) {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
      return Math.min(
        ...[...document.querySelectorAll(".up-lab :is(button,input)")].map((control) => {
          ctx.fillStyle = getComputedStyle(control.closest(".up-lab")!).backgroundColor
          ctx.fillRect(0, 0, 2, 1)
          ctx.fillStyle = getComputedStyle(control).borderTopColor
          ctx.fillRect(1, 0, 1, 1)
          return ratio(ctx.getImageData(0, 0, 2, 1).data)
        }),
      )
    }
    const order = "[data-explorable=update-order]"
    const boundary = "#patch-owner [data-explorable=update-probes]"
    const rollback = "#schema-validation [data-explorable=update-rollback]"
    const timer = "#explicit-patching [data-explorable=update-timer]"
    const handler = "[data-explorable=update-handler]"
    const click = (command: string) => press(ui, '.up-lab [data-command="' + command + '"]')
    const values = (selector: string) => ui.evaluate(all(selector + " dd") + ".map(e=>e.textContent)")
    const edit = async (field: string, text: string) => {
      const selector = '.up-lab input[name="' + field + '"]'
      await press(ui, selector)
      await ui.evaluate(get(selector) + ".select()")
      await ui.send("Input.insertText", { text })
      await ui.frames()
    }
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of [...themes, "forced"]) {
        const name = "update-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate("/docs")
        await chrome.navigate("/docs/actions/update#patch-owner")
        await ui.wait(get(boundary + " [data-command=ancestor]") + " != null")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(await read(ui, "#patch-owner h2"), "Which states can .update() patch")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow") + ".length"), 0)
        assert.equal(await ui.evaluate(all("article tbody tr") + ".length"), 8)
        assert.equal(await ui.evaluate(all(".up-lab [role=tablist]") + ".length"), 0)
        assert.equal(await ui.evaluate(all("article .ms-source-fold:not([open])") + ".length"), 7)
        assert.deepEqual(
          await ui.evaluate(
            all("article figure:has(+ .ms-source-fold) .ms-code-line:first-child .ms-source") +
              ".map(e=>e.textContent.split('(')[0])",
          ),
          Array(5).fill("on"),
        )
        assert.equal(await ui.evaluate(get("article") + ".textContent.includes('\\u2014')"), false)
        const capture = async (state: string, region: string, focus = false, anchor = region) => {
          await ui.evaluate(get(anchor) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.frames()
          const stats = await activeAudit(ui, region)
          assert.deepEqual(
            await ui.evaluate(
              all(".up-lab,.up-lab *,article .ms-code-scroll,article .ms-table-scroll") +
                ".filter(el=>el.checkVisibility() && el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.textContent.slice(0,40)])",
            ),
            [],
          )
          if (focus) {
            const ring = await ui.evaluate(
              "(" + focusProof.toString() + ")(" + contrastRatio.toString() + ")",
            )
            assert(ring.visible && ring.contrast >= 3, JSON.stringify(ring))
            rings.push(ring)
            await ui.evaluate(get(rollback + ' [data-command="delta:-2"]') + ".focus({preventScroll:true})")
          }
          samples.push({ name, state, ...stats })
          await ui.capture(name + "-" + state, width, height)
        }
        await ui.evaluate('window.scrollTo({top:0,behavior:"instant"})')
        await ui.frames()
        await ui.capture(name + "-intro", width, height)
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        await capture("handler", handler)
        const contrast = await ui.evaluate(
          "(" + labBorders.toString() + ")(" + contrastRatio.toString() + ")",
        )
        assert(contrast >= 3, name + " control border " + contrast)
        borders.push({ name, contrast })
        assert.match(await read(ui, ".up-pipeline"), /Event validationPassed/u)
        assert.equal(await read(ui, ".up-invalid"), '"severity": 0')
        assert.match(await read(ui, ".up-pipeline"), /Action 1 rolled back · revision stays 0/u)
        await capture("severity", rollback)
        assert.deepEqual(await values(handler), ['"maya"', "Handled", '"alex" → "alex"'])
        await click("patch")
        assert.deepEqual(await values(handler), ['"maya"', "Handled", '"alex" → "maya"'])
        for (const [id, severity, deadline, count, runbook] of [
          ["patch-only", 2, "15:00 · 11m left", "1", "DB-12"],
          ["restart", 1, "09:00 · 5m left", "1", "DB-12"],
          ["reenter", 1, "09:00 · 5m left", "2", "DB-12 → DB-07"],
        ] as const) {
          await click(id)
          assert.deepEqual(await values(timer), [JSON.stringify({ severity }), deadline, count, runbook])
          assert.deepEqual(
            await ui.evaluate(all(timer + " .up-changed dt") + ".map(el=>el.textContent)"),
            id === "patch-only"
              ? []
              : id === "restart"
                ? ["Timer input", "Check-in due"]
                : ["Timer input", "Check-in due", "Mitigating entries"],
          )
          if (id === "reenter") assert.match(await read(ui, timer + " .up-reset"), /Reset/u)
          assert.match(await read(ui, timer + " .up-code"), /severity: 1/u)
          assert.equal(
            await ui.evaluate(
              all(timer + " button") + ".every(e=>e.offsetTop===e.parentElement.firstChild.offsetTop)",
            ),
            true,
          )
          await capture("timer-" + id, timer)
        }
        await click("send")
        assert.deepEqual(await values(".up-card[data-order=A]"), ['"maya"', '"alex"', "1", "2"])
        assert.deepEqual(await values(".up-card[data-order=B]"), ['"maya"', '"maya"', "1", "2"])
        await click("owner:priya")
        await click("send")
        assert.deepEqual(await values(".up-card[data-order=A]"), ['"priya"', '"maya"', "2", "3"])
        assert.deepEqual(await values(".up-card[data-order=B]"), ['"priya"', '"priya"', "2", "3"])
        assert.equal(await read(ui, order + " .up-start"), 'Reassign("maya") → Reassign("priya")')
        assert.match(
          await read(ui, "[data-order=A] .up-before"),
          /seq 2.*owner: "maya".*previousOwner: "alex", revision: 1/su,
        )
        assert.match(
          await read(ui, "[data-order=B] .up-before"),
          /seq 2.*owner: "maya".*previousOwner: "maya", revision: 1/su,
        )
        assert.match(await read(ui, "[data-order=B] .up-lost"), /Lost prior/u)
        await capture("handoff", order)
        if (width === 390) {
          await capture("handoff-a", order, false, order + " [data-order=A]")
          await capture("handoff-b", order, false, order + " [data-order=B]")
        }
        await press(ui, order + " [data-command=reset]")
        await edit("owner", "jo")
        await click("send")
        assert.deepEqual(await values(".up-card[data-order=A]"), ['"jo"', '"alex"', "1", "2"])
        await edit("lead", "casey")
        await edit("reason", "disk full")
        await click("escalate")
        assert.deepEqual(await values(".up-verdict"), [
          "DB-07",
          "alex",
          "0",
          "casey",
          "alex",
          "1",
          "DB-07: disk full",
        ])
        assert.deepEqual(await ui.evaluate(all(".up-verdict .up-group") + ".map(el=>el.textContent)"), [
          "Read by producer",
          "Committed on Incident",
        ])
        await capture("ancestor", boundary)
        if (width === 390) {
          await capture("probe-controls", boundary, false, boundary + " .up-bar")
          await capture("probe-result", boundary, false, boundary + " .up-verdict")
        }
        await click("exit")
        assert.match(await read(ui, ".up-verdict"), /UpdateTargetMustRemainActive.*Mitigating/u)
        await capture("exit", boundary)
        await click("guard")
        await edit("note", "ready")
        await click("log")
        assert.match(await read(ui, ".up-verdict"), /\[DB-07\] ready/u)
        await click("write")
        assert.match(await read(ui, ".up-verdict"), /UpdateTargetMustBeActive/u)
        if (width === 390) {
          const readMode = await ui.rect(boundary + " [data-command=read]")
          const writeMode = await ui.rect(boundary + " [data-command=write]")
          assert.equal(readMode.width, writeMode.width)
          assert(readMode.width > 300)
        }
        await capture("guard", boundary)
        await click("read")
        await click("parallel")
        await click("abort")
        assert.match(await read(ui, ".up-verdict"), /UpdateTargetMustRemainActive \(Active.Comms\)/u)
        const label = await ui.rect(".up-abort strong")
        const abort = await ui.rect(".up-abort button")
        assert(Math.abs(label.top + label.height / 2 - abort.top - abort.height / 2) < 1)
        assert.match(await read(ui, ".up-verdict"), /Rolled back · seq stays 1, Comms.count stays 0/u)
        const parallel = ["1", "Incident, Active, Engineering, Comms", "0"]
        assert.deepEqual(await values(".up-snapshot"), [...parallel, ...parallel])
        await capture("parallel", boundary)
        if (width === 390) await capture("parallel-result", boundary, false, ".up-verdict")
        await ui.evaluate(get(rollback + " input") + ".focus()")
        await ui.key("Tab")
        assert.equal(await ui.evaluate("document.activeElement.dataset.command"), "delta:-2")
        await capture("focus", rollback, true)
        await click("bump")
        assert.match(await read(ui, ".up-pipeline"), /Schema validation failed/u)
        const snapshots = () => values(rollback + " .up-card")
        const initial = ["1", '"alex"', "2", "0", "15:00", '{"severity":2}']
        assert.deepEqual(await snapshots(), [...initial, ...initial])
        assert.match(await read(ui, ".up-pipeline"), /Action 1 rolled back · revision stays 0/u)
        assert.equal(await ui.evaluate(all(rollback + " .up-changed") + ".length"), 0)
        await capture("rollback", rollback)
        if (width === 390) await capture("rollback-controls", rollback, false, rollback + " .up-bar")
        await click("delta:-1")
        await click("bump")
        assert.deepEqual(await snapshots(), [
          ...initial,
          "2",
          '"alex"',
          "1",
          "1",
          "05:00",
          '{"severity":1}',
        ])
        assert.deepEqual(
          await ui.evaluate(all(rollback + " .up-changed dt") + ".map(el=>el.textContent)"),
          ["seq", "severity", "revision", "CheckInTimer", "Timer input"],
        )
        assert.equal(await ui.evaluate(get(".up-invalid") + " === null"), true)
        await capture("commit", rollback)
        await click("bump")
        assert.match(await read(ui, ".up-pipeline"), /Action 1 rolled back · revision stays 1/u)
        await press(ui, rollback + " [data-command=reset]")
        assert.equal(await read(ui, ".up-invalid"), '"severity": 0')
        await click("delta:3")
        await click("bump")
        assert.deepEqual(await snapshots(), [...initial, ...initial])
        await ui.evaluate(all("article .ms-source-fold") + ".forEach(el=>el.open=true)")
        await ui.frames()
        await capture("examples", "article")

        // Alternate documents so each published URL starts with a fresh page load.
        for (const n of [1, 2, 3]) {
          const example = "update-0" + n
          await chrome.navigate("/playground?example=" + example)
          await editorReady(ui, example, false)
          assert.equal(await ui.evaluate(get("main") + ".textContent.includes('Unknown example')"), false)
          if (width === 390) await ui.click('[data-pg-action="simulator"]')
          const form = "[data-pg-event=ChangeMessage]"
          await ui.wait(get(form + " input[name=message]") + "?.checkVisibility()")
          await ui.evaluate(get(form + " input[name=message]") + '.value = "Platform 4"')
          await press(ui, form + " button")
          await ui.wait(get(".pg-time strong") + '?.textContent==="Live at #2"')
          assert.equal(await ui.evaluate(get(".pg-error") + " === null"), true)
          await ui.capture(name + "-" + example, width, height)

          const anchor = "#beat-" + n
          await chrome.navigate("/docs/actions/update" + anchor)
          await ui.evaluate("document.fonts.ready.then(()=>true)")
          await ui.frames()
          assert.equal(await ui.evaluate("location.hash"), anchor)
          assert.equal(await ui.evaluate(all((n === 3 ? order : handler) + " " + anchor) + ".length"), 1)
          if (n !== 3) {
            assert.equal(await ui.evaluate(get(anchor) + ".ariaPressed"), "true")
            assert.deepEqual(await values(handler), [
              '"maya"',
              "Handled",
              n === 1 ? '"alex" → "alex"' : '"alex" → "maya"',
            ])
          }
          const rect = await ui.rect(anchor)
          assert(rect.top >= 0 && rect.bottom <= height, JSON.stringify({ anchor, rect }))
          await ui.capture(name + "-beat-" + n, width, height)
          links.push({ name, example, anchor, top: rect.top })
        }
      }
    }
    return { samples, rings, borders, links }
  },
  async timers({ ui, chrome }) {
    await ui.viewport(320, 800, "dark")
    await chrome.navigate("/docs/time/timers-and-arm")
    await ui.evaluate("document.fonts.ready.then(() => true)")
    const race = "[data-explorable=cutoff-race]"
    assert.equal(await read(ui, race + " .ht-status code"), "18:55:00Z")
    assert.equal(await ui.evaluate(all(race + " [aria-pressed=false]:enabled") + ".length"), 2)
    const stem = await ui.evaluate(get(".ht-pin[data-kind=relative]") + ".getBoundingClientRect().left")
    const cutoff = await ui.rect(".ht-pin[data-kind=absolute] > span")
    assert(cutoff.right < stem, "WindowCutoff covers the HoldExpiry stem")
    await ui.evaluate(all(".ms-source-fold summary") + ".forEach(el => el.click())")
    const frames = await ui.evaluate(
      all(".ms-lesson-prose figure .ms-code-scroll") +
        `.map(el => {
          const box = el.getBoundingClientRect()
          const number = el.querySelector(".ms-line-number")
          const gutter = number.getBoundingClientRect()
          return { file: el.ariaLabel, scroll: el.scrollLeft, first: number.textContent,
            visible: gutter.width > 0 && gutter.left >= box.left && gutter.right <= box.right }
        })`,
    )
    assert.equal(frames.length, 6)
    for (const frame of frames)
      assert.deepEqual([frame.scroll, frame.first, frame.visible], [0, "1", true], frame.file)
    await ui.click(race + " [data-command=fork]")
    await ui.wait(get(race + " .ht-table") + '.textContent.includes("19:10:00Z")')
    await ui.click(race + " [data-command=crash]")
    await ui.wait(get(race + " .ht-table") + '.textContent.includes("19:05:00Z")')
    return { frames }
  },
  async exit({ ui, chrome }) {
    const trace = "[data-explorable=exit-trace]"
    const check = "[data-explorable=exit-check]"
    const samples = []
    const anchors = ["beat-1", "beat-2", "leaving-owner"]
    const click = (panel: string, id: string) => ui.click(panel + ' [data-command="' + id + '"]')
    const values = (panel: string) => ui.evaluate(all(panel + " dd") + ".map(el => el.textContent)")
    for (const [width, height] of [
      [320, 800],
      [390, 844],
      [1440, 900],
    ] as const) {
      for (const [index, theme] of ["forced", ...themes].entries()) {
        const prefix = "exit-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        const fragment = "#" + anchors[index]
        await chrome.navigate("/docs/actions/exit" + fragment)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.rect(check)
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow") + ".length"), 0)
        for (const anchor of anchors) assert.equal(await ui.evaluate(all("#" + anchor) + ".length"), 1)
        await ui.soon(async () => {
          const { top } = await ui.rect(fragment)
          assert(top >= 48 && top < 150, fragment + " landed at " + top)
          assert.equal(await ui.evaluate("location.hash"), fragment)
        })
        await ui.evaluate('window.scrollTo({top:0,behavior:"instant"})')
        await ui.frames()
        const show = async (panel: string, state: string) => {
          const name = prefix + "-" + state
          await ui.evaluate(get(panel) + '.scrollIntoView({block:"center",behavior:"instant"})')
          if (width === 320 && panel === trace)
            await ui.evaluate('window.scrollBy({top:-24,behavior:"instant"})')
          samples.push({ name, ...(await activeAudit(ui, panel)) })
          assert.deepEqual(
            await ui.evaluate(
              all(".ex-lab,.ex-lab *:not(input),.ms-table-scroll") +
                ".filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className)",
            ),
            [],
            name,
          )
          await ui.capture(name, width, height)
        }
        samples.push({ name: prefix, ...(await activeAudit(ui, ".ms-lesson-article")) })
        if (width < 560)
          assert.equal(
            await ui.evaluate("getComputedStyle(" + get("#exit-rules tbody tr") + ").display"),
            "block",
          )
        const spacing = await ui.evaluate(`(() => {
          const lab = ${get(trace)}.getBoundingClientRect()
          const fold = ${get(".ms-source-fold")}.getBoundingClientRect()
          return [fold.top-lab.bottom, ${get("#leaving-owner")}.getBoundingClientRect().top-fold.bottom]
        })()`)
        assert.deepEqual(spacing, [10, 40])
        assert.deepEqual(
          await ui.evaluate(
            all(".ms-prose p code, .ms-prose li code") +
              ".filter(el=>el.querySelector('wbr') && el.closest('#save-note')===null && el.offsetHeight>parseFloat(getComputedStyle(el).lineHeight)*1.5).map(el=>el.textContent)",
          ),
          [],
        )
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(prefix + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        const move = async (event: string, expected: string[]) => {
          if (event !== "Start") await click(trace, event)
          assert.equal(await read(ui, trace + " .ex-route strong"), event)
          assert.deepEqual(await values(trace), expected)
          assert.deepEqual(
            await ui.evaluate(all(trace + " .ex-accent") + ".map(el=>el.textContent)"),
            [expected[0], expected[4]].filter((value) => value !== "None" && value !== '""'),
          )
          await show(trace, event)
        }
        const blank = '""',
          blue = '"Blue vase"',
          bronze = '"Bronze lamp"',
          custom = '"Ink & paper"'
        const retained = "Museum → Wing"
        await move("Start", ["None", "None", "Museum → Lobby", "Absent", blank, "0", "0"])
        await move("EnterGallery", ["Lobby", "Museum", "Wing → Gallery", blank, blank, "0", "0"])
        await move("WriteNote", ["None", retained, "None", blue, blank, "0", "0"])
        await move("MoveToArchive", ["Gallery", retained, "Archive", "Absent", blue, "1", "0"])
        await click(trace, "EnterGallery")
        await click(trace, "note:Bronze lamp")
        await click(trace, "WriteNote")
        await move("ReenterGallery", ["Gallery", retained, "Gallery", blank, bronze, "2", "0"])
        await ui.evaluate(
          `(()=>{const el=${get(trace + " input")}; el.value="Ink & paper"; el.dispatchEvent(new Event("input",{bubbles:true}))})()`,
        )
        await ui.frames()
        await click(trace, "WriteNote")
        await move("StepOutside", ["Gallery → Wing", "Museum", "Courtyard", "Absent", custom, "3", "1"])
        await move("ReturnToLobby", ["Courtyard", "Museum", "Lobby", "Absent", custom, "3", "1"])
        await click(trace, "Reset")
        assert.equal(await ui.evaluate(get(trace + " input") + ".value"), "Blue vase")
        for (const [choice, result, fields] of [
          ["bare", "EntryExitNeedsActions", []],
          ["edge", "UpdateTargetMustRemainActive", []],
          ["self", "Accepted", [bronze, "Absent", blank]],
          ["ancestor", "Accepted", [blue, "Absent", blue]],
        ] as const) {
          if (choice !== "bare") await click(check, choice)
          assert.equal(await ui.evaluate(get(check + " [aria-pressed=true]") + ".dataset.command"), choice)
          assert.equal(await read(ui, check + " [data-result]"), result)
          assert.deepEqual(await values(check), fields)
          if (fields.length)
            assert(
              await ui.evaluate(
                get(check + " dd") +
                  ".offsetHeight <= Math.ceil(parseFloat(getComputedStyle(" +
                  get(check + " dd") +
                  ").lineHeight))",
              ),
            )
          await show(check, choice)
        }
        await ui.evaluate(get(check + " [data-command=bare]") + ".focus()")
        await ui.key("Enter")
        await ui.wait(get(check + " [data-result]") + '.textContent==="EntryExitNeedsActions"')
        assert(await ui.evaluate('document.activeElement.matches(":focus-visible")'))
        await ui.click(".ms-source-fold summary")
        await ui.wait(get(".ms-source-fold") + ".open")
        assert.equal(
          await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
          0,
        )
        await chrome.navigate("/docs")
      }
    }
    await ui.viewport(1440, 900, "dark")
    const running = []
    for (const id of ["exit-01", "exit-02"]) {
      await chrome.navigate("/playground?example=" + id)
      await editorReady(ui, id)
      running.push(id)
    }
    return { samples, running }
  },
  async entry({ ui, chrome }) {
    const ticket = '[data-explorable="entry-ticket"]'
    const timing = '[data-explorable="entry-timing"]'
    const samples = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of themes) {
        const name = "entry-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme)
        await chrome.navigate("/docs/actions/entry")
        await ui.evaluate("document.fonts.ready.then(() => true)")
        await ui.wait(get(timing + " [data-command=ReenterRun]") + " != null")
        await ui.frames()
        const click = (panel: string, command: string) =>
          ui.click(panel + " [data-command=" + command + "]")
        const values = (panel: string) => ui.evaluate(all(panel + " dd") + ".map(node => node.textContent)")
        const enabled = () =>
          ui.evaluate(all(ticket + " button:enabled") + ".map(node => node.dataset.command)")
        const show = async (panel: string, state: string) => {
          await ui.evaluate(get(panel) + '.scrollIntoView({block:"center",behavior:"instant"})')
          samples.push({ name, state, ...(await activeAudit(ui, panel)) })
          await ui.capture(name + "-" + state, width, height)
        }
        assert.equal(await ui.evaluate(get("[data-lesson]") + ".dataset.polarity"), theme)
        assert.equal(
          await ui.evaluate(all("#entry-set,#entry-order,#entry-actions,#entry-timing") + ".length"),
          4,
        )
        assert.deepEqual(
          await ui.evaluate(
            all(".ms-code-scroll,.ms-table-scroll,.en-lab,.en-lab *") +
              ".filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)",
          ),
          [],
        )
        const call = '#ticket-chart figure .ms-code-line[data-line="6"] .ms-source'
        assert.equal((await read(ui, call)).trim(), "entry()")
        assert(await ui.evaluate(get(call) + ".getBoundingClientRect().bottom <= innerHeight"))
        assert.equal(await ui.evaluate(get("#ticket-chart details") + ".open"), false)
        assert.equal(await ui.evaluate(all("#entry-actions tbody tr a") + ".length"), 7)
        assert.equal(await ui.evaluate(all(timing + " button[aria-pressed]") + ".length"), 3)
        const events = await ui.evaluate(all(ticket + " .en-controls button") + ".map(el => el.offsetTop)")
        assert.equal(events.length, 6)
        if (width === 390) {
          assert.deepEqual(events, [events[0], events[0], events[0], events[3], events[3], events[3]])
          assert(events[0] < events[3])
        }
        const baseline = await ui.evaluate(
          all(ticket + " .en-counts dd") + ".map(el => el.getBoundingClientRect().top)",
        )
        assert.equal(baseline.length, 2)
        assert.equal(baseline[0], baseline[1])
        samples.push({ name, state: "default", ...(await activeAudit(ui, ".ms-lesson-article")) })
        await ui.capture(name + "-default", width, height)
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        const birth = ["1", "0", "None", "None", "[]", "None", "Ticket → Working → Unassigned"]
        const move = async (state: string, event: string, expected: string[]) => {
          assert.deepEqual(await values(ticket), expected)
          assert((await read(ui, ticket + " .en-verdict")).startsWith("Last move " + event + ":"))
          await show(ticket, state)
        }
        assert.deepEqual(await enabled(), ["Restart", "Claim", "Pause"])
        await move("ticket-birth", "Birth", birth)
        await click(ticket, "Claim")
        assert.deepEqual(await enabled(), ["Restart", "AddNote", "Reassign", "Pause"])
        await move("claim", "Claim", ["1", "1", '"Ada"', "1", "[]", "Unassigned", "Assigned"])
        await click(ticket, "AddNote")
        const notes = '["Checked logs"]'
        await move("add-note", "AddNote", ["1", "1", '"Ada"', "1", notes, "None", "None"])
        await click(ticket, "Reassign")
        await move("reassign", "Reassign", ["1", "2", '"Sam"', "1", notes, "Assigned", "Assigned"])
        await click(ticket, "Pause")
        assert.deepEqual(await enabled(), ["Restart", "Resume", "Escalate"])
        await move("pause", "Pause", ["1", "2", "None", "None", notes, "Assigned → Working", "Paused"])
        await click(ticket, "Escalate")
        await move("escalate", "Escalate", ["2", "3", '"Kai"', "1", notes, "Paused", "Working → Assigned"])
        await click(ticket, "Pause")
        await click(ticket, "Resume")
        await move("resume", "Resume", ["3", "3", "None", "None", notes, "Paused", "Working → Unassigned"])
        await click(ticket, "Restart")
        assert.deepEqual(await values(ticket), birth)
        const mode = async (label: string, entered: string, worker: string) => {
          assert.deepEqual(
            await ui.evaluate(all(timing + " [aria-pressed=true]") + ".map(el => el.textContent)"),
            [label],
          )
          assert((await read(ui, timing + " .en-verdict")).includes(JSON.stringify(worker)))
          assert.deepEqual(await values(timing), [
            entered,
            "{ version: 1 }",
            JSON.stringify(worker),
            "2",
            "{ version: 2 }",
            "{ ms: 2000 }",
          ])
        }
        const initial = () => mode("Birth", "Job → Run → Setup → Prep → Worker", "none")
        await initial()
        await show(timing, "job-birth")
        await click(timing, "ReenterRun")
        await mode("Reenter Run (both regions)", "Run → Setup → Prep → Worker", "departing")
        await show(timing, "parallel")
        await click(timing, "PrepOnly")
        await mode("Reenter Prep only", "Prep", "fresh")
        await show(timing, "prep-only")
        await click(timing, "Birth")
        await initial()
      }
    }
    await ui.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "forced-colors", value: "active" },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    })
    await ui.evaluate(get(timing + " [data-command=ReenterRun]") + ".focus()")
    await ui.key("Enter")
    await ui.wait(get(timing) + '.textContent.includes("departing")')
    assert.equal(
      await ui.evaluate(
        'matchMedia("(forced-colors: active) and (prefers-reduced-motion: reduce)").matches',
      ),
      true,
    )
    assert.equal(await ui.evaluate('document.activeElement.matches(":focus-visible")'), true)
    assert.equal(await ui.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
    return { samples }
  },
  async atomicStates({ ui, chrome }) {
    const signal = '[data-explorable="signal"]'
    const tracks = '[data-explorable="interlocking"]'
    const samples: Array<{
      name: string
      theme: string
      width: number
      contrast: number
      target: number[]
    }> = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const)
      for (const theme of ["dark", "light"] as const) {
        await ui.viewport(width, height, theme)
        await chrome.navigate("/docs/state-modeling/atomic-states")
        const ready = async (lab: string) => {
          await ui.wait(get(lab + " [aria-busy]") + '?.getAttribute("aria-busy")==="false"')
          assert.equal(await ui.evaluate(get(lab + ' [role="alert"]')), null)
        }
        const step = async (lab: string, command: string) => {
          await press(ui, lab + ' [data-command="' + command + '"]')
          await ui.frames()
          await ready(lab)
        }
        const field = (lab: string, key: string) => read(ui, lab + ' [data-field="' + key + '"] dd')
        const capture = async (lab: string, name: string) => {
          await ui.evaluate(get(lab) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.frames()
          await photo(ui, "atomic-" + name, width, height, theme)
          const stats = await ui.evaluate(
            "(" + measure.toString() + ")(" + contrastRatio.toString() + ', ".ms-lesson-article")',
          )
          assert(
            stats.textContrast >= 4.5 &&
              stats.controlContrast >= 3 &&
              stats.minTarget.every((n: number) => n >= 24),
            JSON.stringify(stats),
          )
          samples.push({ name, theme, width, contrast: stats.textContrast, target: stats.minTarget })
        }
        await ready(signal)
        await ready(tracks)
        await ui.evaluate("document.fonts.ready.then(() => true)")
        await photo(ui, "atomic-default", width, height, theme)
        const column = await ui.rect(signal)
        const table = await ui.rect("#leaf-or-outcome table")
        assert(
          table.width <= column.width && table.left >= column.left && table.right <= column.right,
          JSON.stringify({ table, column }),
        )
        if (width === 1440) {
          const prose = await ui.rect("#leaf-or-outcome p")
          assert(
            column.width <= 760 && table.width <= prose.width && table.right <= prose.right,
            JSON.stringify({ table, column, prose }),
          )
          assert.equal(await ui.evaluate(get("#leaf-or-outcome table") + ".rows[0].cells.length"), 5)
          assert.equal(
            await ui.evaluate("getComputedStyle(" + get("#leaf-or-outcome thead") + ").position"),
            "static",
          )
        }
        const buttons = signal + " .as-actions button"
        const geometry = () =>
          ui.evaluate(`(() => {
          const card = ${get(signal)}.getBoundingClientRect()
          return { height: card.height, buttons: ${all(buttons)}.map(button => {
            const r = button.getBoundingClientRect()
            return [r.left - card.left, r.top - card.top, r.width, r.height]
          }) }
        })()`)
        const initial = await geometry()
        assert(initial.buttons.every(([, , w]: number[]) => w! < column.width / 2))
        assert.deepEqual(
          await ui.evaluate(
            all(".ms-lesson-article :is(.ms-table-scroll,.ms-code-scroll,.as-instrument)") +
              ".filter(node => node.scrollWidth > node.clientWidth).map(node => node.className)",
          ),
          [],
        )
        const fullHeight = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture("atomic-full-" + width + "-" + theme, width, fullHeight, captureDir, {
          x: 0,
          y: 0,
          width,
          height: fullHeight,
          scale: 1,
        })
        const check = async (status: string, seq: number, leaf: string, result: string) => {
          assert.equal(await read(ui, signal + " [data-status]"), status + " · #" + seq)
          assert.equal(await read(ui, signal + " .as-path strong"), '["", "' + leaf + '"]')
          assert.equal(await field(signal, "Signal.blockId"), "B-14")
          assert.equal(await read(ui, signal + " .as-log div:first-child strong"), result + " · #" + seq)
          assert.equal(await field(signal, "ClearanceExpiry"), leaf === "Proceed" ? "Armed · 30s" : "None")
          const entered = leaf !== "Stop" && leaf !== "Proceed"
          assert.deepEqual(await ui.evaluate(all(buttons) + ".map(b => b.disabled)"), [
            false,
            leaf !== "Proceed",
            false,
            leaf !== "Proceed",
            entered,
          ])
          await ui.soon(async () => {
            const primary = await ui.evaluate(`(() => {
              const accent = getComputedStyle(${get(signal + " [aria-pressed=true]")}).backgroundColor
              return ${all(buttons)}.map(b => getComputedStyle(b).backgroundColor === accent)
            })()`)
            assert.deepEqual(primary, [entered, false, false, false, !entered])
          })
          assert.deepEqual(await geometry(), initial, leaf + " moved the controls")
          if (leaf !== "Proceed") assert.equal(await field(signal, "Proceed.trainId"), "None")
        }
        await check("Running", 1, "Stop", "Started")
        await capture(signal, "stop")
        await step(signal, "ClearSignal")
        await check("Running", 2, "Proceed", "Handled")
        assert.equal(await field(signal, "Proceed.trainId"), "IC-402")
        await capture(signal, "proceed")
        await step(signal, "Reclear")
        assert.equal(await field(signal, "Proceed.trainId"), "FR-88")
        await check("Running", 3, "Proceed", "Handled")
        await step(signal, "Advance")
        await check("Running", 4, "Stop", "ClearanceExpiry.Done")
        await step(signal, "ClearSignal")
        await step(signal, "StopSignal")
        await check("Running", 6, "Stop", "Handled")
        await step(signal, "Reset")
        const colors = new Set<string>()
        for (const [variant, event, status, result, output] of [
          ["ManualHold", "HoldSignal", "Running", "Refused", "None"],
          ["Decommissioned", "Decommission", "Done", "InstanceEnded (done)", '{"retiredBy":"Dispatch"}'],
          ["SignalFault", "TripFault", "Error", "InstanceEnded (error)", 'Cause.fail({"code":"E-14"})'],
        ] as const) {
          if (variant !== "ManualHold") await step(signal, variant)
          await check("Running", 1, "Stop", "Started")
          assert.equal(await read(ui, buttons + ":last-child"), event)
          await step(signal, event)
          assert.equal(
            await read(ui, signal + " .as-log div:first-child span"),
            "client.send." + event + "()",
          )
          await check(status, 2, variant, "Handled")
          await step(signal, "ClearSignal")
          await check(status, 2, variant, result)
          assert.equal(await field(signal, "Terminal output / cause"), output)
          const color = await ui.evaluate("getComputedStyle(" + get(signal + " [data-status]") + ").color")
          assert.notEqual(
            color,
            await ui.evaluate("getComputedStyle(" + get(signal + " .as-status span") + ").color"),
          )
          colors.add(color)
          if (status === "Error")
            assert.equal(
              color,
              await ui.evaluate(
                "getComputedStyle(" + get(signal + " .as-log div:first-child strong") + ").color",
              ),
            )
          await capture(signal, variant)
        }
        assert.equal(colors.size, 3)
        await step(signal, "Reset")
        await check("Running", 1, "Stop", "Started")
        const waiting = async (side: string, active: boolean) => {
          const name = side + "boundWaiting"
          assert.equal(
            await read(ui, tracks + ' [data-track="' + side + '"] h4'),
            side + "bound · " + (active ? "Waiting" : side + "boundProceed"),
          )
          assert.equal(await field(tracks, "snapshot.at(" + name + ")"), active ? "Some" : "None")
          assert.equal(await field(tracks, side.toLowerCase() + " instanceof " + name), String(active))
          assert.equal(
            await field(tracks + ' [data-track="' + side + '"]', "Wire JSON"),
            active ? '{"_tag":"Waiting"}' : "None",
          )
        }
        await waiting("North", true)
        await waiting("South", true)
        assert.equal(await field(tracks, "north !== south"), "true")
        assert.equal(await field(tracks, "JSON.stringify(north) === JSON.stringify(south)"), "true")
        await capture(tracks, "waiting")
        await step(tracks, "ClearNorth")
        await waiting("North", false)
        await waiting("South", true)
        for (const label of ["north !== south", "JSON.stringify(north) === JSON.stringify(south)"])
          assert.equal(await field(tracks, label), "n/a (both must be Waiting)")
        await capture(tracks, "clear-north")
        await step(tracks, "ClearSouth")
        await waiting("South", false)
        await step(tracks, "HoldNorth")
        await waiting("North", true)
        await step(tracks, "HoldSouth")
        await waiting("South", true)
        await step(tracks, "ClearNorth")
        await step(tracks, "Reset")
        await waiting("North", true)
        assert.deepEqual(chrome.exceptions, [])
      }
    await ui.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "forced-colors", value: "active" },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    })
    await ui.evaluate(get(signal + ' [data-command="Reset"]') + ".focus()")
    await ui.key("Tab")
    await ui.wait(get(signal + ' [aria-pressed="true"]') + " === document.activeElement")
    const focus = await ui.evaluate(`(() => {
      const style = getComputedStyle(document.activeElement)
      return { ink:style.color, fill:style.backgroundColor, outline:parseFloat(style.outlineWidth), transition:style.transitionDuration }
    })()`)
    assert.notEqual(focus.ink, focus.fill)
    assert(focus.outline >= 2)
    assert.equal(focus.transition, "0s")
    await ui.key("Tab")
    await ui.key("Enter")
    await ui.wait(
      get(signal + ' [data-command="Decommissioned"]') + '.getAttribute("aria-pressed")==="true"',
    )
    assert.deepEqual(chrome.exceptions, [])
    return { samples, focus }
  },
  async childMail({ ui, chrome }) {
    const one = '[data-explorable="child-envelope"]'
    const family = '[data-explorable="child-family"]'
    const samples: ReturnType<typeof measure>[] = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 700],
    ] as const) {
      for (const mode of ["light", "dark"] as const) {
        await ui.viewport(width, height, mode)
        await chrome.navigate("/docs/child-charts/child-mail-and-send")
        await ui.wait(get(family + " [data-command=pdf]") + "?.checkVisibility()")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        assert.equal(await ui.evaluate(all("article .ms-code-frame") + ".length"), 3)
        assert.doesNotMatch(await read(ui, "article"), /\u2014/u)
        for (const [i, id] of ["local-by-default", "singular-and-family-sends", "ref-fencing"].entries())
          assert.equal(await ui.evaluate(get("#beat-" + (i + 1)) + "?.closest('section')?.id"), id)
        assert.ok(await ui.evaluate(get("#address") + " !== null"))
        assert.ok(
          await ui.evaluate(
            all("article .ms-code-scroll") +
              `.every(el =>
                getComputedStyle(el).overflowX === "auto" &&
                getComputedStyle(el.querySelector(".ms-source")).whiteSpace === "pre" &&
                (innerWidth < 560 ? el.scrollWidth > el.clientWidth : el.scrollWidth === el.clientWidth))`,
          ),
        )
        if (width === 1440)
          assert.ok(
            await ui.evaluate(
              all("article td:first-child code") +
                `.every(el => el.getClientRects().length === 1 &&
                  el.parentElement.getBoundingClientRect().right - el.getBoundingClientRect().right >= 20)`,
            ),
          )
        const click = async (lab: string, id: string, text: string) => {
          await press(ui, lab + " [data-command=" + id + "]")
          await ui.wait(get(lab) + ".textContent.includes(" + JSON.stringify(text) + ")")
        }
        const audit = async (lab: string) => {
          samples.push(await activeAudit(ui, lab))
          assert.deepEqual(
            await ui.evaluate(
              all("article *") +
                '.filter(el=>el.clientWidth && el.checkVisibility() && el.scrollWidth>el.clientWidth+1 && !el.closest(".ms-sr-only,thead") && !el.matches(".ms-code-scroll")).map(el=>el.outerHTML.slice(0,100))',
            ),
            [],
          )
        }
        assert.equal(await ui.evaluate(get(one + " [data-command=send]") + ".ariaPressed"), "true")
        await click(one, "local", "No pending mail")
        await click(one, "export", "Handled · Parent only")
        assert.match(await read(ui, one), /No \.send\(\) rule/u)
        await click(one, "send", "No pending mail")
        await click(one, "export", "Matches live child")
        await audit(one)
        await click(one, "replace", "Stale recipient (fenced)")
        await audit(one)
        await click(one, "deliver", "Fenced · Retired recipient")
        assert.match(await read(ui, one + " .mail-envelope"), /Render dropped/u)
        await audit(one)
        assert.match(await read(ui, one), /Parent seq 3 · Child seq 1/u)
        await click(one, "export", "Matches live child")
        await click(one, "deliver", "Handled · Render delivered")
        assert.match(await read(ui, one), /Rendering/u)
        await click(one, "finish", "Renderer · Retired")
        await click(family, "pdf", "Rendering")
        await click(family, "settle", "Rendered")
        await click(family, "settled", "SendTargetMustBeRunning")
        assert.match(await read(ui, family), /Committed: false · "pdf" is settled/u)
        await click(family, "missing", "ChildSendTargetMustExist")
        assert.match(await read(ui, family), /Committed: false · "docx" not mounted/u)
        await click(family, "drop", '"epub" stays in the queue')
        assert.match(await read(ui, family), /Parent seq 3 → 3 · unchanged/u)
        await audit(family)
        await click(family, "reset", "Choose a destination")
        assert.deepEqual(chrome.exceptions, [])
      }
    }
    await ui.viewport(1440, 900, "light")
    for (const id of ["child-mail-and-send-01", "child-mail-and-send-02", "child-mail-and-send-03"]) {
      await chrome.navigate("/playground?example=" + id)
      await editorReady(ui, id)
      const form = '[data-pg-event="ExportDocument"]'
      await ui.evaluate(get(form + " input[name=documentId]") + '.value = "guide-42"')
      await press(ui, form + " button")
      await ui.wait(get(".pg-time strong") + '?.textContent === "Live at #2"')
      if (id === "child-mail-and-send-03") {
        await press(ui, '[data-pg-event="Replace"] button')
        await ui.wait(get(".pg-time strong") + '?.textContent === "Live at #3"')
      }
      assert.deepEqual(chrome.exceptions, [])
    }
    return { samples }
  },
  async statechartContract({ ui, chrome }) {
    const closure = '[data-explorable="contract-closure"]'
    const tree = '[data-explorable="contract-tree"]'
    const samples = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const mode of ["dark", "light", "forced"]) {
        const name = width + "x" + height + "-" + mode + "-"
        await ui.viewport(width, height, mode === "forced" ? "light" : mode)
        if (mode === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate("/docs/recursive-systems/statechart-contract")
        await ui.wait(get(tree + " [data-command=step]") + "?.checkVisibility()")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), mode === "forced")
        assert.equal(
          await ui.evaluate(all("article .ms-eyebrow, article .ms-source-fold:not([open])") + ".length"),
          0,
        )
        assert.equal(await ui.evaluate(all("article .ms-code-frame") + ".length"), 2)
        assert.doesNotMatch(await read(ui, "article"), /\u2014/u)
        const check = async () => {
          assert.equal(
            await ui.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"),
            0,
          )
          assert.deepEqual(
            await ui.evaluate(
              all("article, article *") +
                `.filter(el=>el.clientWidth && el.checkVisibility() && el.scrollWidth>el.clientWidth+1 && !el.closest(".ms-sr-only,thead")).map(el=>[el.className,el.textContent.slice(0,40),el.scrollWidth-el.clientWidth])`,
            ),
            [],
          )
        }
        const capture = async (state: string, panel: string) => {
          await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          const bounds = await ui.rect(panel)
          const y = Math.floor(bounds.top) - 30
          const extent = Math.ceil(bounds.height) + 54
          await ui.capture(name + state, width, extent, screenshots, {
            x: 0,
            y,
            width,
            height: extent,
            scale: 1,
          })
          await check()
          samples.push(await activeAudit(ui, panel))
        }
        const click = async (panel: string, command: string, expected: string) => {
          await press(ui, panel + ' [data-command="' + command + '"]')
          await ui.wait(get(panel) + ".textContent.includes(" + JSON.stringify(expected) + ")")
          await ui.frames()
        }
        await ui.capture(name + "opening", width, height)
        await capture("boundary", "#contract-boundary")
        await capture("verification", "#single-closure-verification")
        await capture("definition", "#recursive-descent-and-return figure")
        await capture("open", closure)
        samples.push(await activeAudit(ui, "article"))
        await click(closure, "name", "ContractRootNameMustMatch")
        await click(closure, "output", "ContractOutputMustMatchClosure")
        await click(closure, "event", "ContractMissingPublicEvent")
        await capture("failed", closure)
        await click(closure, "valid", "Close again")
        await click(closure, "send", "Queued → Complete")
        await capture("sealed", closure)
        await click(closure, "valid", "ContractMayCloseOnce")
        assert.match(await read(ui, ".sc-log"), /PackageScan.*DependencyAudit.*ContractMayCloseOnce/su)
        await capture("again", closure)
        await click(closure, "reset", "Unavailable until")
        assert.equal(await ui.evaluate(all(".sc-attempt") + ".length"), 0)
        await capture("queued", tree)
        async function descend() {
          for (const text of [
            "Spawn next child",
            "auth-sdk requested",
            "jose-verify requested",
            "asn1-parse",
          ]) {
            await click(tree, "step", text)
          }
          await ui.wait(all(".sc-node") + ".length===4")
        }
        await descend()
        await capture("leaf", tree)
        await click(tree, "step", "Completed 2 / 4")
        await capture("return", tree)
        await click(tree, "step", "Completed 3 / 4")
        await click(tree, "step", "Root · Done")
        await capture("done", tree)
        await press(ui, tree + " summary")
        await ui.wait(get(tree + " details") + ".open")
        const ids = await ui.evaluate(all(".sc-id") + ".map(el=>el.title)")
        const report = JSON.parse(await read(ui, tree + " pre"))
        assert.deepEqual(
          report.lineage.map((row: { instanceId: string }) => row.instanceId),
          ids,
        )
        await capture("report", tree)
        assert.equal(
          await ui.evaluate(
            all(".sc-id") +
              ".every(el=>el.title==='audit-1'||(el.title.startsWith('child-') && el.textContent.includes('…') && !el.textContent.includes(el.title)))",
          ),
          true,
        )
        await press(ui, ".sc-node:last-child .sc-id button")
        await ui.wait(get(".sc-node:last-child .sc-id button") + '.textContent.includes("Copied")')
        await click(tree, "unguard", "Start root")
        assert.equal(await ui.evaluate(all(".sc-node") + ".length"), 1)
        await descend()
        await ui.wait(get(tree) + '.textContent.includes("RecursiveDepthExceeded")')
        assert.match(await read(ui, tree), /bytes-core.*No child instance created.*MemberDefect.*Settled/su)
        await capture("refused", tree)
        await click(tree, "reset", "Start root")
        assert.deepEqual(chrome.exceptions, [])
      }
    }
    return { samples, exceptions: chrome.exceptions }
  },
  async childChartsAndSpawn({ ui, chrome }) {
    const live = '[data-explorable="spawn-lifecycle"]'
    const gate = '[data-explorable="spawn-registration"]'
    const readings = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of ["dark", "light", "forced"] as const) {
        const forced = theme === "forced"
        await ui.viewport(width, height, forced ? "light" : theme)
        if (forced)
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate("/docs/child-charts/child-charts-and-spawn")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        const prefix = "spawn-" + width + "-" + theme
        const ready = async (lab: string, text: string) => {
          await ui.wait(
            get(lab + ' [aria-busy="false"]') + "?.textContent.includes(" + JSON.stringify(text) + ")",
          )
          assert.equal(await ui.evaluate(get(lab + ' [role="alert"]')), null)
          assert.deepEqual(chrome.exceptions, [])
        }
        const click = async (lab: string, action: string, text: string) => {
          await press(ui, lab + ' [data-command="' + action + '"]')
          await ready(lab, text)
        }
        const capture = async (name: string, lab?: string) => {
          if (lab) await ui.evaluate(get(lab) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.frames()
          assert.equal(
            await ui.evaluate(
              "document.documentElement.scrollWidth - document.documentElement.clientWidth",
            ),
            0,
          )
          assert.deepEqual(
            await ui.evaluate(
              `[...document.querySelectorAll("article button, article summary, .ms-prose a")].filter(e=>e.checkVisibility() && (e.offsetWidth<24 || e.offsetHeight<24)).map(e=>e.textContent)`,
            ),
            [],
          )
          await ui.capture(prefix + "-" + name, width, height)
        }
        await ready(live, "Submitted")
        await ready(gate, "Start Onboarding")
        assert.equal(await ui.evaluate('matchMedia("(forced-colors: active)").matches'), forced)
        const tableBottom = await ui.evaluate(
          get("#when-to-spawn table") + ".getBoundingClientRect().bottom",
        )
        if (width === 1440) {
          assert.ok(tableBottom <= height, String(tableBottom))
          const edges = await ui.evaluate(
            `[...document.querySelectorAll("#when-to-spawn figure, #when-to-spawn table, .sp-instrument, #ownership, .ms-pagination")]
              .map(e => Math.round(e.getBoundingClientRect().right))`,
          )
          assert.equal(new Set(edges).size, 1, JSON.stringify(edges))
        } else {
          assert.equal(
            await ui.evaluate(`(() => {
              const code = ${get("#when-to-spawn .ms-code-scroll")}
              return code.scrollWidth > code.clientWidth && getComputedStyle(code).overflowX === "auto"
            })()`),
            true,
          )
        }
        await capture("default")
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(prefix + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        await capture("lifecycle", live)
        const checkIdentity = async (lab: string) => {
          const id = lab + " [data-role=Child] .sp-id"
          const fullId = await ui.evaluate(get(id) + ".title")
          assert.match(fullId, /^child-[a-f0-9]{64}$/u)
          assert.equal(await read(ui, id), fullId.slice(0, 14) + "…" + fullId.slice(-7))
        }
        const errorContrast = async (lab: string) => {
          const selector = lab + ' .sp-receipt[data-tone="error"]'
          assert.ok(await ui.evaluate("!!" + get(selector)))
          return (await activeAudit(ui, lab)).textContrast
        }
        const begin = async () => {
          await click(live, "Begin", "Sanctions: Clear")
          await checkIdentity(live)
          assert.match(
            await read(ui, live),
            /#2 · RunningVerifying.*#1 · RunningScreeningchild-.*RunSanctionsCheckRunning/su,
          )
        }
        await begin()
        await click(live, "Clear", "Verification.Done")
        assert.match(await read(ui, live), /#3 · DoneApproved.*#2 · DoneVerified.*automated/su)
        for (const decision of ["Approve", "Decline"]) {
          await click(live, "Reset", "Submitted")
          await begin()
          await click(live, "Flagged", "AwaitingOfficerReview")
          assert.match(
            await read(ui, live),
            /#2 · RunningVerifying.*#2 · RunningAwaitingOfficerReview.*chk-app-42/su,
          )
          if (decision === "Approve") {
            const buttons = await ui.evaluate(
              `[...${get(live)}.querySelectorAll('[data-role=Child] button')].map(b => {
                const label = document.createRange()
                label.selectNodeContents(b)
                return [b.offsetTop, label.getClientRects().length]
              })`,
            )
            assert.equal(buttons[0][0] === buttons[1][0], width === 1440)
            assert.deepEqual(
              buttons.map(([, lines]: number[]) => lines),
              [1, 1],
            )
            await capture("flagged", live)
          }
          await click(live, decision, decision === "Approve" ? "Verification.Done" : "Verification.Error")
          assert.match(
            await read(ui, live),
            decision === "Approve" ? /Approved.*Dana.*Verified/su : /Rejected.*Declined/su,
          )
        }
        await click(live, "Reset", "Submitted")
        await begin()
        await click(live, "Withdraw", "Interrupted")
        await click(live, "Late", 'InstanceEnded { status: "cancelled" }')
        assert.match(await read(ui, live), /#3 · RunningWithdrawn.*Retired.*#2 · Cancelled/su)
        await capture("cancelled", live)
        const cancelled = await errorContrast(live)
        const layout = () =>
          ui.evaluate(
            `(() => {
              const lab = ${get(gate)}
              const { top, height } = lab.getBoundingClientRect()
              const cards = [...lab.querySelectorAll(".sp-card")].map(c => c.getBoundingClientRect().top - top)
              const control = lab.querySelector(".sp-gate > :is(button, .sp-complete)").getBoundingClientRect()
              return { height, cards, control: [control.top - top, control.width, control.height] }
            })()`,
          )
        const initial = await layout()
        await capture("registration", gate)
        await click(gate, "Start", "Started")
        assert.deepEqual(await layout(), initial)
        await click(gate, "Begin", 'ChartNotRegistered { chartName: "IdentityCheck" }')
        assert.match(await read(ui, gate), /#1 · RunningSubmitted.*Timeline length1.*Not spawned yet/su)
        assert.deepEqual(await layout(), initial)
        const missing = await errorContrast(gate)
        readings.push({ prefix, tableBottom, initial, cancelled, missing })
        await capture("missing", gate)
        await click(gate, "Register", "Retry BeginVerification")
        assert.match(await read(ui, gate), /IdentityCheckChart\.register\(bindings\)/u)
        assert.deepEqual(await layout(), initial)
        await capture("registered", gate)
        await click(gate, "Retry", "BeginVerification → Handled (#2)")
        await checkIdentity(gate)
        assert.deepEqual(await layout(), initial)
        assert.match(
          await read(ui, gate),
          /Onboarding, IdentityCheck.*#2 · RunningVerifying.*Timeline length2.*#1 · RunningScreeningchild-/su,
        )
        assert.equal(
          await ui.evaluate("getComputedStyle(" + get(gate + " .sp-complete") + ").borderTopWidth"),
          "0px",
        )
        await activeAudit(ui, gate)
        await capture("retry", gate)
        await capture("links", ".ms-pagination")
        await click(gate, "Reset", "Start Onboarding")
        assert.match(await read(ui, gate), /Not started.*Timeline length0/su)
        assert.match(await read(ui, live), /InstanceEnded/u)

        if (!forced) continue
        await activeAudit(ui, "#ownership > p:last-child")
        await activeAudit(ui, ".ms-pagination")
        const mobile = width === 390
        if (mobile) {
          await press(ui, ".ms-lesson-drawer > summary")
          await capture("navigation")
        }
        const nav = mobile ? ".ms-lesson-drawer" : ".ms-lesson-sidebar"
        await activeAudit(ui, nav + ' li:has(> a[aria-current="page"])')
        if (mobile) await press(ui, ".ms-lesson-drawer > summary")
        await click(live, "Reset", "Submitted")
        await ui.evaluate(get(live + " [data-command=Begin]") + ".focus()")
        await ui.key("Enter")
        await ready(live, "Sanctions: Clear")
        await press(ui, live + " .sp-slot summary")
        await ui.wait(get(live + " .sp-slot[open] code") + "?.textContent.includes('Verification')")
        await click(live, "Reset", "Submitted")
        assert.equal(await ui.evaluate(get(live + " .sp-slot")), null)
        assert.equal(
          await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
          0,
        )
      }
    }
    return { readings, exceptions: chrome.exceptions }
  },
  async causes({ ui, chrome }) {
    const samples: (ReturnType<typeof measure> & { name: string; action: string })[] = []
    const links: { name: string; anchor: string; id: string; status: string }[] = []
    const composer = '[data-explorable="cause-composer"]'
    const codec = '[data-explorable="cause-codec"]'
    const anchors = ["beat-1", "beat-2", "reasons"]
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 800],
    ] as const) {
      for (const theme of ["dark", "light", "forced"]) {
        const name = "causes-" + width + "x" + height + "-" + theme
        const polarity = theme === "forced" ? "light" : theme
        await ui.viewport(width, height, polarity)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: polarity },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        const anchor = "#" + anchors[links.length % anchors.length]
        await chrome.navigate("/docs/supervision/causes-and-defect-channels" + anchor)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.rect(composer)
        await ui.soon(async () => {
          assert.equal(await ui.evaluate("location.hash"), anchor)
          const { top } = await ui.rect(anchor)
          assert(top >= 50 && top < 165, anchor + " landed at " + top)
        })
        for (const id of anchors) assert.equal(await ui.evaluate(all("article #" + id) + ".length"), 1)
        assert.equal(
          await ui.evaluate(get("main[data-page-layout=reference]") + ".dataset.polarity"),
          polarity,
        )
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(
          await ui.evaluate(all("article .ms-eyebrow, article .ms-lesson-progress") + ".length"),
          0,
        )
        assert.equal(
          await ui.evaluate("getComputedStyle(" + get("#reasons td") + ").display"),
          width < 560 ? "block" : "table-cell",
        )
        await ui.evaluate('window.scrollTo({top:0,behavior:"instant"})')
        await ui.frames()
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        assert.equal(
          await ui.evaluate(
            "getComputedStyle(" +
              get(composer + " .cd-choices") +
              ").gridTemplateColumns.split(' ').length",
          ),
          width === 1440 ? 3 : 2,
        )
        const capture = async (lab: string, action: string) => {
          await press(ui, lab + ' [data-command="' + action + '"]')
          assert.equal(await ui.evaluate(get(lab + " [aria-pressed=true]") + ".dataset.command"), action)
          assert.equal(
            await ui.evaluate(
              "getComputedStyle(" + get(lab + " [aria-pressed=true]") + ").textDecorationLine",
            ),
            theme === "forced" ? "underline" : "none",
          )
          const stats = await activeAudit(ui, ".ms-lesson-article")
          samples.push({ name, action, ...stats })
          assert.deepEqual(
            await ui.evaluate(
              all(".cd-lab,.cd-lab *,article .ms-prose,article .ms-code-scroll,article .ms-table-scroll") +
                ".filter(el=>el.checkVisibility() && el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className)",
            ),
            [],
          )
          const clip = await ui.evaluate(
            "(() => {const r=" +
              get(lab) +
              ".getBoundingClientRect();return {x:Math.floor(r.x)-10,y:Math.floor(r.y+scrollY)-2,width:Math.ceil(r.width)+20,height:Math.ceil(r.height)+4,scale:1}})()",
          )
          await ui.capture(name + "-" + action, undefined, undefined, screenshots, clip)
        }
        for (const [action, state, channel, reasons] of [
          ["fail", "NeedsReview", "ReviewOrder.Error", ["Fail"]],
          ["die", "Halted", "ReviewOrder.Defect", ["Die"]],
          ["mixed", "Halted", "ReviewOrder.Defect", ["Fail", "Die"]],
          ["reverse", "Halted", "ReviewOrder.Defect", ["Die", "Fail"]],
          ["interrupt", "Halted", "ReviewOrder.Defect", ["Interrupt"]],
          ["cancel", "Cancelled", "Clean exit (no outcome)", []],
        ] as const) {
          await capture(composer, action)
          assert.equal(await ui.evaluate(get(composer + " [data-state]") + ".dataset.state"), state)
          assert.equal(await read(ui, composer + " .cd-columns > div:last-child dd"), channel)
          assert.deepEqual(
            await ui.evaluate(all(composer + " [data-kind]") + ".map(el=>el.dataset.kind)"),
            reasons,
          )
          assert.equal(await ui.evaluate(all(".cd-incident") + ".length"), state === "Halted" ? 1 : 0)
          if (action === "mixed" || action === "reverse") {
            assert.doesNotMatch(await read(ui, ".cd-incident"), /incidentId|incident-/u)
            assert.match(await read(ui, composer + " dl"), /Cause[.]squashReviewUnavailable/u)
            assert.match(
              await read(ui, ".cd-incident"),
              action === "mixed" ? /\[0\] Fail · \[1\] Die/u : /\[0\] Die · \[1\] Fail/u,
            )
          }
          if (action === "interrupt")
            assert.match(await read(ui, composer), /ActivityInterruptedWithoutCancellation.*\[0\] Die/su)
        }
        assert.equal(
          await ui.evaluate(
            "getComputedStyle(" + get(".cd-codec") + ").gridTemplateColumns.split(' ').length",
          ),
          width === 1440 ? 3 : 1,
        )
        for (const schema of ["NeedsReview", "Halted"]) {
          await capture(codec, schema)
          assert.deepEqual(await ui.evaluate(all(codec + " [data-tag]") + ".map(el=>el.dataset.tag)"), [
            "present",
            schema === "Halted" ? "absent" : "present",
          ])
          const wire = JSON.parse(await read(ui, codec + " pre"))
          assert.equal(wire[0].error._tag, "ReviewUnavailable")
        }
        const programs = ["causes-and-defect-channels-01", "causes-and-defect-channels-02"]
        for (const id of programs) {
          assert.equal(
            await ui.evaluate(all('article a[href="/playground?example=' + id + '"]') + ".length"),
            1,
          )
        }
        for (const id of programs) {
          await chrome.navigate("/playground?example=" + id)
          await editorReady(ui, id, width === 1440)
          if (width < 1440) await press(ui, '[data-pg-action="simulator"]')
          await ui.wait(get(".pg-running") + '?.dataset.status==="Running"')
          links.push({
            name,
            anchor,
            id,
            status: await ui.evaluate(get(".pg-running") + ".dataset.status"),
          })
        }
      }
    }
    return { samples, links }
  },
  async modeledError({ ui, chrome }) {
    const outcomes = '[data-explorable="review-outcomes"]'
    const listeners = '[data-explorable="review-listeners"]'
    const samples = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of ["dark", "light", "forced"] as const) {
        const polarity = theme === "forced" ? "light" : theme
        await ui.viewport(width, height, polarity)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: polarity },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate("/docs/supervision/modeled-error-and-defect")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        const name = "review-" + width + "-" + theme + "-"
        const ready = async (lab: string, state: string) => {
          await ui.wait(get(lab + '[aria-busy="false"] [data-state="' + state + '"]') + " != null")
          await ui.frames()
          assert.deepEqual(chrome.exceptions, [])
          assert.equal(await ui.evaluate("document.documentElement.outerHTML.includes('\u2014')"), false)
          assert.deepEqual(
            await ui.evaluate(
              `[...document.querySelectorAll("html, article, article .ms-table-scroll, article .ms-code-scroll, article [data-explorable]")].filter(e=>e.scrollWidth>e.clientWidth).map(e=>[e.className,e.scrollWidth,e.clientWidth])`,
            ),
            [],
          )
          assert.deepEqual(
            await ui.evaluate(
              `[...document.querySelectorAll("article button,article summary,article a")].filter(e=>e.checkVisibility() && (e.offsetWidth<24 || e.offsetHeight<24)).map(e=>e.textContent)`,
            ),
            [],
          )
        }
        const capture = async (lab: string, step: string) => {
          await ui.evaluate(get(lab) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.frames()
          await ui.capture(name + step, width, height)
        }
        const choose = async (lab: string, action: string) => {
          await press(ui, lab + ' [data-command="' + action + '"]')
          await ui.frames()
        }
        await ready(outcomes, "NeedsManualReview")
        await ready(listeners, "Halted")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow") + ".length"), 0)
        if (width === 1440) {
          assert.deepEqual(
            await ui.evaluate(
              all("#bound-handlers [data-long-identifier]") +
                ".map(e=>{const range=document.createRange(); range.selectNodeContents(e);" +
                "return [e.textContent,new Set([...range.getClientRects()].map(r=>r.top)).size]})",
            ),
            [["ActivityInterruptedWithoutCancellation", 1]],
          )
        }
        assert.equal(
          await ui.evaluate(get("main[data-page-layout=reference]") + ".dataset.polarity"),
          polarity,
        )
        assert.equal(
          await ui.evaluate(
            all("article #classification,article #bound-handlers,article #payload,article #listeners") +
              ".length",
          ),
          4,
        )
        assert.match(
          await read(ui, outcomes),
          /ReviewOrder.Error.*1 → 2 → 3Timeline#1Start#2WaitRetry#3Retry#4WaitRetry#5Retry#6Outcome.*UPSTREAM_503/su,
        )
        await ui.capture(name + "opening", width, height)
        const fullHeight = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "full", width, fullHeight, screenshots, {
          x: 0,
          y: 0,
          width,
          height: fullHeight,
          scale: 1,
        })
        if (theme === "forced") {
          assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), true)
          assert.equal(
            await ui.evaluate(
              "getComputedStyle(document.querySelector('.me-lab button')).transitionDuration",
            ),
            "0s",
          )
        }
        if (width === 390)
          assert.equal(
            await ui.evaluate(
              'getComputedStyle(document.querySelector(".me-entries div:nth-child(3) span"), "::after").display',
            ),
            "none",
          )
        const badge = await ui.evaluate(
          "(" +
            measure.toString() +
            ")(" +
            contrastRatio.toString() +
            ', "#bound-handlers > figure .ms-file")',
        )
        assert.equal(badge.textCount, 1)
        assert(badge.textContrast >= 4.5, JSON.stringify(badge))
        samples.push({ width, theme, badgeContrast: badge.textContrast, overflow: badge.overflow })
        await capture("#bound-handlers > figure", "handlers")
        await capture(outcomes, "fail")
        for (const [action, reason] of [
          ["die", "Risk service unavailable"],
          ["mixed", "[Fail(ReviewUnavailable), Die(TypeError)]"],
          ["reverse", "[Die(TypeError), Fail(ReviewUnavailable)]"],
          ["interrupt", "ActivityInterruptedWithoutCancellation"],
        ] as const) {
          await choose(outcomes, action)
          await ready(outcomes, "Halted")
          const text = await read(ui, outcomes)
          assert.match(text, /Attempts1.*ReviewOrder.Defect.*Timeline#1Start#2Outcome/su)
          assert.doesNotMatch(text, /WaitRetry|event[.]incident[.](origin|incidentId)|incident-/u)
          assert(text.includes(reason), text)
          if (theme !== "forced")
            assert.equal(
              await ui.evaluate("getComputedStyle(document.querySelector('.me-summary code')).color"),
              await ui.evaluate(
                "getComputedStyle(document.querySelector('#classification li:nth-child(2) strong code')).color",
              ),
            )
          if (action === "mixed" || action === "reverse")
            assert(text.includes("event.defect (Cause.squash)ReviewUnavailable"))
          await capture(outcomes, action)
        }
        await choose(outcomes, "never")
        await ready(outcomes, "Checking")
        await capture(outcomes, "pending")
        await choose(outcomes, "cancel")
        await ready(outcomes, "Cancelled")
        assert.match(
          await read(ui, outcomes),
          /None \(cancelled\).*CancelReview.*snapshot.activities.length0/su,
        )
        assert.equal(await ui.evaluate(all(outcomes + ' [data-event="Outcome"]') + ".length"), 0)
        await capture(outcomes, "cancelled")
        await choose(outcomes, "restart")
        await ready(outcomes, "Checking")
        await choose(outcomes, "cancel")
        await ready(outcomes, "Cancelled")
        await capture("#payload .ms-table-scroll", "payload")
        await capture("#listeners .ms-table-scroll", "coverage")
        assert.equal(await ui.evaluate(all(listeners + " button") + ".length"), 3)
        const activeFill = (lab: string) =>
          ui.evaluate(
            "getComputedStyle(" + get(lab + ' .me-choices [aria-pressed="true"]') + ").backgroundColor",
          )
        const listenerHeight = () => ui.evaluate(get(listeners) + ".offsetHeight")
        const handledHeight = await listenerHeight()
        for (const [action, state, matched, source] of [
          ["exact", "Halted", "Checking · ReviewOrder.Defect", "ReviewOrder.Defect"],
          ["scope", "Halted", "OrderReview · State.defect(OrderReview)", "State.defect(OrderReview)"],
          ["unhandled", "Parked", "None (root parked)", undefined],
        ] as const) {
          if (action !== "exact") await choose(listeners, action)
          await ready(listeners, state)
          assert.equal(
            await read(ui, listeners + " .me-rule code"),
            source
              ? "on(" +
                  source +
                  ", Halted, ({ event }) => ({ incident: event.incident, defect: event.defect }))"
              : "// no Defect or State.defect listener attached",
          )
          const text = await read(ui, listeners)
          assert(text.includes("Listener matched" + matched), text)
          await ui.soon(async () => assert.equal(await activeFill(listeners), await activeFill(outcomes)))
          assert(
            text.includes("Checking (#1) → " + state + (action === "unhandled" ? " (#1)" : " (#2)")),
            text,
          )
          if (action === "unhandled") {
            assert.match(
              text,
              /Last committed stateChecking.*Fails: InstanceParked.*Unavailable \(parked\)/su,
            )
            const ids = text.match(/incident-[\da-f-]+/gu)
            assert.equal(ids?.length, 2)
            assert.equal(ids?.[0], ids?.[1])
            assert(text.includes(JSON.stringify([ids?.[0]])))
          } else {
            assert.equal(await listenerHeight(), handledHeight)
            assert.match(
              text,
              /Running snapshot.*snapshot[.]activities[.]length0.*InstanceParked[.]incidentIdNone/su,
            )
          }
          await capture(listeners, action)
        }
        await choose(listeners, "exact")
        await ready(listeners, "Halted")
        assert((await read(ui, listeners)).includes("Checking · ReviewOrder.Defect"))
        await ui.evaluate(get(listeners + ' [data-command="exact"]') + ".focus()")
        await ui.key("Tab")
        const focused = get(listeners + ' [data-command="scope"]:focus-visible')
        await ui.wait(focused + " !== null")
        assert((await ui.evaluate("parseFloat(getComputedStyle(" + focused + ").outlineWidth)")) >= 2)
        await capture(listeners, "focus")
      }
    }
    return { samples, exceptions: chrome.exceptions }
  },
  async descendants({ ui, chrome }) {
    const samples = []
    const compare = '[data-explorable="editor-comparison"]'
    const priority = '[data-explorable="editor-priority"]'
    const button = (lab: string, command: string) => lab + ' [data-command="' + command + '"]'
    const read = (lab: string, selector: string) =>
      ui.evaluate(all(lab + " " + selector) + ".map(el => el.textContent)")
    const row = (lab: string, name: string) => read(lab, '[data-field="' + name + '"] td')
    const refs = (lab: string) =>
      ui.evaluate(all(lab + " [data-life]") + ".map(el => el.title.split('\\n')).flat()")
    const boundary = () => read(compare, ".ed-workspace strong")
    const quiet = async () => {
      assert.deepEqual(await read(priority, "table"), [])
      assert.deepEqual(await read(priority, ".ed-path"), ["Editor → Workspace → Overview"])
    }
    const select = (lab: string) => ui.click(button(lab, "SelectProfile"))
    const reset = (lab: string) => ui.click(button(lab, "Reset"))
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 640],
    ] as const) {
      for (const variant of ["light", "dark", "forced-light", "forced-dark"]) {
        const forced = variant.startsWith("forced-")
        const theme = variant.replace("forced-", "")
        const name = "descendants-" + width + "x" + height + "-" + variant
        await ui.viewport(width, height, theme)
        if (forced)
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-color-scheme", value: theme },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate("/docs/events-and-transitions/internal-descendant-transitions")
        await ui.wait(get(button(priority, "Reset")) + " != null")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        const check = async () => {
          assert.equal(
            await ui.evaluate(
              "document.documentElement.scrollWidth - document.documentElement.clientWidth",
            ),
            0,
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(".ed-lab, .ed-lab td, .ed-lab th") +
                ".filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.textContent)",
            ),
            [],
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(".ms-prose :is(p,li) a, .ed-lab button, .ms-source-fold summary") +
                ".filter(el=>el.offsetWidth<24 || el.offsetHeight<24).map(el=>el.textContent)",
            ),
            [],
            name,
          )
        }
        const shot = async (lab: string, state: string) => {
          const align = width === 320 && lab === compare ? "start" : "center"
          await ui.evaluate(get(lab) + '.scrollIntoView({block:"' + align + '",behavior:"instant"})')
          await ui.frames()
          await check()
          if (lab === compare) {
            const entries = await ui.rect(compare + ' [data-field="Workspace entries"]')
            assert(entries.bottom <= height - 24, name + "-" + state + JSON.stringify(entries))
          } else {
            assert.deepEqual(await row(priority, "Outcome"), [])
          }
          if (width >= 390 || lab === priority) {
            const region = await ui.rect(lab)
            const header = await ui.rect(".ms-header")
            assert(
              region.top >= header.bottom && region.bottom <= height,
              name + "-" + state + JSON.stringify(region),
            )
          }
          if (forced && (state === "saved" || state === "locked")) {
            const audit = await activeAudit(ui, lab)
            assert(audit.controlContrast >= 4.5)
            samples.push({ name: name + "-" + state, ...audit })
          }
          if (forced && state === "locked") {
            assert.deepEqual(
              await ui.evaluate(
                all(lab + " [data-changed=true]") + ".map(el => getComputedStyle(el).borderTopStyle)",
              ),
              ["solid", "solid"],
            )
          }
          await ui.capture(name + "-" + state, width, height)
        }
        await check()
        samples.push({ name, ...(await activeAudit(ui, ".ms-lesson-page")) })
        if (width <= 390) {
          const headings = await ui.evaluate(
            all(compare + " thead th:not(:first-child)") +
              ".map(el=>[el.firstElementChild.getBoundingClientRect().top, el.getBoundingClientRect().bottom])",
          )
          assert.deepEqual(headings, Array(3).fill(headings[0]))
        }
        assert.equal(await ui.evaluate(all(".ed-lab [role=status]") + ".length"), 2)
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), forced)
        assert.equal(await ui.evaluate("document.documentElement.dataset.motiveTheme"), theme)
        assert.equal((await ui.rect(priority)).width, (await ui.rect(compare)).width)
        assert.equal((await ui.rect(".ms-source-fold")).width, (await ui.rect(compare)).width)
        assert.deepEqual(await read(compare, ".ed-rule"), [
          "Overview: on(SelectProfile, Profile)",
          "Workspace: on(SelectProfile, Profile)",
          "Workspace: on(SelectProfile, Profile).reenter()",
        ])
        if (width === 1440) {
          assert.deepEqual(
            await ui.evaluate(
              all(".ed-rule") +
                ".map(el => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight)))",
            ),
            [1, 1, 1],
          )
        }
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        await ui.click(".ms-source-fold summary")
        await check()
        const expanded = await ui.evaluate("document.documentElement.scrollHeight")
        const summary = await ui.rect(".ms-source-fold summary")
        const codeHead = await ui.rect(".ms-source-fold .ms-code-head")
        assert(summary.top < codeHead.bottom && summary.bottom > codeHead.top)
        await activeAudit(ui, ".ms-source-fold")
        if (width === 1440) {
          assert.deepEqual(
            await ui.evaluate(
              all(".ms-source-fold .ms-source") +
                ".filter(el => el.textContent.trim().startsWith('//'))" +
                ".map(el => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight)))",
            ),
            [1, 1, 1, 1],
          )
        }
        if (width <= 390) {
          const code = get(".ms-source-fold .ms-code-scroll")
          assert.equal(await ui.evaluate(code + ".scrollWidth > " + code + ".clientWidth"), true)
          assert.deepEqual(
            await ui.evaluate(
              all(".ms-source-fold .ms-source") +
                ".filter(el => el.offsetHeight > parseFloat(getComputedStyle(el).lineHeight)).map(el => el.textContent)",
            ),
            [],
          )
        }
        assert(expanded > full)
        await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        await ui.frames()
        await ui.capture(name + "-source", width, expanded, screenshots, {
          x: 0,
          y: 0,
          width,
          height: expanded,
          scale: 1,
        })
        await ui.click(".ms-source-fold summary")
        const send = button(compare, "SelectProfile")
        assert.equal(await ui.evaluate(get(send) + ".textContent"), "Send SelectProfile again")
        assert.deepEqual(await read(compare, ".ed-event"), ["Event: SelectProfile"])
        assert.deepEqual(await row(compare, "Outcome"), ["Handled", "Handled", "Handled"])
        assert.deepEqual(await row(compare, "Winning rule owner"), ["Overview", "Workspace", "Workspace"])
        assert.deepEqual(await row(compare, "Retained domain"), ["Workspace", "Workspace", "Editor"])
        assert.deepEqual(await row(compare, "Exited"), ["Overview", "Overview", "Overview → Workspace"])
        assert.deepEqual(await row(compare, "Entered"), ["Profile", "Profile", "Workspace → Profile"])
        assert.deepEqual(await row(compare, "Workspace.draft"), ['"Q3 budget"', '"Q3 budget"', '""'])
        assert.deepEqual(await row(compare, "Workspace entries"), ["1", "1", "2"])
        const work = ["Original", "Original", "Restarted"]
        assert.deepEqual(await row(compare, "Mounted work"), work)
        assert.deepEqual(await boundary(), ["Kept", "Kept", "Re-entered"])
        assert.deepEqual(
          await read(compare, ".ed-workspace .ed-sequence"),
          Array(3).fill("Overview → Profile"),
        )
        assert.deepEqual(
          await ui.evaluate(
            all(compare + " .ed-workspace") + ".map(el => getComputedStyle(el).borderTopStyle)",
          ),
          ["solid", "solid", "dashed"],
        )
        const first = await refs(compare)
        assert.equal(first.length, 6)
        await shot(compare, "default")
        await select(compare)
        assert.deepEqual(await read(compare, "[data-outcome]"), ["Refused", "Handled", "Handled"])
        assert.deepEqual(await row(compare, "Retained domain"), ["none", "Workspace", "Editor"])
        assert.equal(await ui.evaluate("getComputedStyle(" + get(send) + ").textDecorationLine"), "none")
        assert.deepEqual(await row(compare, "Exited"), ["none", "Profile", "Profile → Workspace"])
        assert.deepEqual(await row(compare, "Workspace entries"), ["1", "1", "3"])
        assert.deepEqual(await row(compare, "Mounted work"), work)
        assert.deepEqual(await read(compare, ".ed-workspace .ed-sequence"), [
          "Profile",
          "Profile → Profile",
          "Profile → Profile",
        ])
        const second = await refs(compare)
        await shot(compare, "second")
        await reset(compare)
        const saved = await refs(compare)
        for (const i of [0, 1, 2, 3]) assert.equal(second[i], saved[i])
        for (const i of [4, 5]) assert.equal(new Set([saved[i], first[i], second[i]]).size, 3)
        assert.deepEqual(await row(compare, "Workspace.draft"), Array(3).fill('"Q3 budget"'))
        assert.equal(await ui.evaluate(get(send) + ".textContent"), "Send SelectProfile")
        assert.deepEqual(await read(compare, ".ed-event"), ["Event: SaveDraft"])
        assert.deepEqual(await row(compare, "Workspace entries"), ["1", "1", "1"])
        assert.equal(await ui.evaluate(get(button(compare, "Reset")) + ".disabled"), true)
        assert.deepEqual(await row(compare, "Mounted work"), Array(3).fill("Original"))
        assert.deepEqual(await boundary(), Array(3).fill("Kept"))
        assert.deepEqual(await read(compare, ".ed-workspace .ed-sequence"), Array(3).fill("Overview"))
        await ui.evaluate(get(".ms-source-fold summary") + ".focus()")
        await ui.key("Tab")
        assert.equal(
          await ui.evaluate(
            get(send) +
              ".matches(':focus-visible') && parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2",
          ),
          true,
        )
        await shot(compare, "saved")
        await ui.key("Enter")
        assert.deepEqual(await refs(compare), first)
        assert.deepEqual(await row(compare, "Workspace entries"), ["1", "1", "2"])
        const lock = button(priority, "ToggleLock")
        assert.equal(await ui.evaluate(get(lock) + ".textContent"), "Overview lock: Off")
        const statuses = () => read(priority, ".ed-candidate strong")
        assert.deepEqual(await read(priority, ".ed-candidate code"), [
          "Overview: on(SelectProfile, Profile).when(({ state }) => !state.locked)",
          "Workspace: on(SelectProfile, Profile).reenter()",
        ])
        assert.deepEqual(await read(priority, ".ed-label"), ["Next SelectProfile rule"])
        await quiet()
        assert.deepEqual(await statuses(), ["Eligible", "Fallback"])
        await shot(priority, "priority")
        await select(priority)
        assert.deepEqual(await row(priority, "Winning rule owner"), ["Overview"])
        assert.deepEqual(await row(priority, "Retained domain"), ["Workspace"])
        assert.deepEqual(await row(priority, "Mounted work"), ["Original"])
        const original = await refs(priority)
        assert.equal(original.length, 2)
        assert.equal(await ui.evaluate(get(lock) + ".disabled"), true)
        assert.deepEqual(await read(priority, ".ed-label"), ["Last SelectProfile rule"])
        assert.equal(
          await ui.evaluate("getComputedStyle(" + get(lock) + ").borderTopStyle"),
          forced ? "dashed" : "solid",
        )
        assert.deepEqual(await statuses(), ["Won", "Skipped"])
        await shot(priority, "unlocked")
        await reset(priority)
        await ui.click(lock)
        assert.equal(await ui.evaluate(get(lock) + ".textContent"), "Overview lock: On")
        assert.equal(await ui.evaluate("getComputedStyle(" + get(lock) + ").borderTopStyle"), "solid")
        assert.deepEqual(await read(priority, ".ed-label"), ["Next SelectProfile rule"])
        await quiet()
        assert.deepEqual(await statuses(), ["Blocked", "Eligible"])
        await shot(priority, "toggle")
        assert.equal(await ui.evaluate(get(lock) + '.getAttribute("aria-pressed")'), "true")
        await select(priority)
        assert.deepEqual(await row(priority, "Winning rule owner"), ["Workspace"])
        assert.deepEqual(await row(priority, "Retained domain"), ["Editor"])
        assert.deepEqual(await row(priority, "Workspace.draft"), ['""'])
        assert.deepEqual(await row(priority, "Workspace entries"), ["2"])
        const replaced = await refs(priority)
        for (const i of [0, 1]) assert.notEqual(replaced[i], original[i])
        assert.equal(
          await ui.evaluate("getComputedStyle(" + get(lock) + ").borderTopStyle"),
          forced ? "dashed" : "solid",
        )
        assert.deepEqual(await row(priority, "Mounted work"), ["Restarted"])
        assert.deepEqual(await statuses(), ["Blocked", "Won"])
        await shot(priority, "locked")
        await select(priority)
        assert.deepEqual(await row(priority, "Workspace entries"), ["3"])
        assert.deepEqual(await statuses(), ["Inactive", "Won"])
        await reset(priority)
        await quiet()
        await check()
      }
    }
    return { samples, exceptions: chrome.exceptions }
  },
  async activityOutcomes({ ui, chrome }) {
    const path = "/docs/run-and-observe/activity-and-child-outcomes"
    const samples: Array<{
      file: string
      width: number
      height: number
      theme: string
      state: string
      text: number
      controls: number
      minTarget: number[]
      overflow: number
    }> = []
    const bookmarks = []
    for (const [width, height] of [
      [320, 800],
      [390, 844],
      [1440, 900],
    ] as const) {
      for (const theme of ["forced", "light", "dark"]) {
        const name = "outcomes-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        assert.equal(await ui.evaluate(all(".ao-lab") + ".length"), 3)
        assert.equal(
          await ui.evaluate(`(() => {
            const label = document.createRange()
            label.selectNodeContents(document.querySelector('.ao-lab [data-command="confirm"]'))
            return label.getClientRects().length
          })()`),
          1,
          name + " confirmPublication() must fit on one line",
        )
        for (const anchor of ["beat-1", "beat-2", "beat-3", "coordinates", "publication"])
          assert.equal(await ui.evaluate(all("#" + anchor) + ".length"), 1)
        const capture = async (state: string, selector?: string) => {
          await ui.mouse("mouseMoved", { x: 1, y: 1 })
          await ui.evaluate("scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          const stats: ReturnType<typeof measure> = await ui.evaluate(
            "(" + measure.toString() + ")(" + contrastRatio.toString() + ",'.ms-lesson-article')",
          )
          if (theme === "forced") assert(await ui.evaluate("matchMedia('(forced-colors: active)').matches"))
          else assert.equal(stats.polarity, theme)
          assert.equal(stats.overflow, 0, name)
          assert.deepEqual(
            [stats.small, stats.faint, stats.faintControls],
            [[], [], []],
            name + " " + state,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(
                ".ao-lab,.ao-lane,.ao-trace,.ao-actions,.ao-lab button,.ao-ref,.ms-source-fold,.ms-table-scroll,.ms-code-scroll",
              ) +
                ".filter(el=>el.checkVisibility() && el.scrollWidth>el.clientWidth).map(el=>[el.className,el.scrollWidth,el.clientWidth])",
            ),
            [],
            name,
          )
          const file = name + "-" + state
          const box = selector ? await ui.rect(selector) : undefined
          const y = box ? Math.floor(box.top) - 10 : 0
          const size = box
            ? Math.ceil(box.bottom) - y + 10
            : await ui.evaluate("document.documentElement.scrollHeight")
          await ui.capture(file, width, size, screenshots, { x: 0, y, width, height: size, scale: 1 })
          samples.push({
            file: file + ".png",
            width,
            height,
            theme,
            state,
            text: stats.textContrast,
            controls: stats.controlContrast,
            minTarget: stats.minTarget,
            overflow: stats.overflow,
          })
        }
        await capture("full")
        await ui.evaluate(all(".ms-source-fold") + ".forEach(el=>el.open=true)")
        assert.equal(await ui.evaluate(all(".ms-source-fold[open]") + ".length"), 3)
        await capture("sources")
        await ui.evaluate(all(".ms-source-fold") + ".forEach(el=>el.open=false)")
        for (const [lab, commands] of [
          [
            "lanes",
            [
              ["replace", "Retired ref · rev 1"],
              ["retired", "Stale · Superseded"],
              ["reject", "Unavailable · timeout"],
              ["late", "Stale · NotArmed"],
              ["child", "Indexed · indexed"],
              ["reset", "Initial"],
              ["offline", "Blocked · offline"],
              ["resolve", "Fetched · record 42"],
            ],
          ],
          [
            "workers",
            [
              ["omit", "AmbiguousInjection"],
              ["invalid", "InvalidWorkOutcome"],
              ["restart", "Retired ref · rev 1"],
              ["old", "Stale · Superseded"],
              ["score", "Score · 42"],
              ["omit", "Score · 10"],
              ["restart", "Retired ref · rev 2"],
              ["old", "Stale · Superseded"],
            ],
          ],
          [
            "publication",
            [
              ["publish", "Publishing"],
              ["crash", "epoch 2"],
              ["confirm", "Saved · head 7"],
              ["reset", "Initial"],
              ["crash", "crash · Noop"],
              ["publish", "Begin · Step"],
              ["rewrite", "Live ref · rev 4"],
              ["confirm", "Stale · Superseded"],
              ["publish", "Publishing"],
              ["confirm", "Saved · head 7"],
            ],
          ],
        ] as const) {
          const selector = "[data-explorable=outcome-" + lab + "]"
          await capture(lab + "-start", selector)
          for (const [index, [command, expected]] of commands.entries()) {
            await press(ui, selector + " [data-command=" + command + "]")
            await ui.frames()
            assert((await read(ui, selector)).includes(expected), name + " " + lab + " " + expected)
            if (command === "reset") continue
            await capture(lab + "-" + index + "-" + command, selector)
            if (command === "retired" || (command === "publish" && index === 0)) {
              const details = all(selector + " details")
              await ui.evaluate(details + ".forEach(el=>el.open=true)")
              await capture(lab + "-refs", selector)
              await ui.evaluate(details + ".forEach(el=>el.open=false)")
            }
          }
        }
        for (const n of [1, 2, 3]) {
          const example = "activity-and-child-outcomes-0" + n
          const anchor = "#beat-" + n
          await chrome.navigate("/playground?example=" + example)
          await editorReady(ui, example, width === 1440)
          if (width < 1440) await press(ui, '[data-pg-action="simulator"]')
          await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
          await ui.wait(get(".pg-topology [data-active=true]") + "?.checkVisibility()")
          const link = '.pg-title a[href="' + path + anchor + '"]'
          await ui.wait(get(link) + "?.checkVisibility()")
          const file = name + "-playground-" + n + ".png"
          await ui.capture(file.slice(0, -4), width, height)
          await press(ui, link)
          await ui.wait(get(anchor) + "?.checkVisibility() && location.hash === " + JSON.stringify(anchor))
          await ui.soon(async () => {
            const top = (await ui.rect(anchor)).top
            assert(
              top >= (await ui.rect(".ms-header")).bottom && top < height,
              name + " " + anchor + " " + top,
            )
          })
          bookmarks.push({ file, example, width, height, theme, status: "Running", anchor })
        }
      }
    }
    return { samples, bookmarks }
  },
  async confidentialData({ ui, chrome }) {
    const path = "/docs/resource-boundaries/confidential-and-external-data"
    const scan = "[data-explorable=draft-scan]"
    const probe = "[data-explorable=draft-probe]"
    const samples = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 800],
    ] as const) {
      for (const [i, theme] of [...themes, "forced"].entries()) {
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: "light" },
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        const prefix = "draft-" + width + "x" + height + "-" + theme + "-"
        const ready = async (lab: string) => ui.wait(get(lab + " [aria-busy=false]") + " != null")
        const choose = async (lab: string, key: string) => {
          await press(ui, lab + ' [data-command="' + key + '"]')
          await ready(lab)
        }
        const audits: ReturnType<typeof measure>[] = []
        const markContrast: number[] = []
        const geometry = () => ui.evaluate(all(probe + " .cf-choices button") + ".map(el=>el.offsetHeight)")
        const capture = async (state: string, lab?: string) => {
          await ui.evaluate("scrollTo({top:0,behavior:'instant'})")
          const stats = await activeAudit(ui, lab ?? ".ms-lesson-article")
          if (theme !== "forced") assert.equal(stats.polarity, theme)
          audits.push(stats)
          if (lab) {
            const rows = all(lab + " [data-surface]")
            assert.equal(
              await ui.evaluate(
                rows + ".every(row=>row.querySelectorAll('mark').length===Number(row.dataset.matches))",
              ),
              true,
            )
            const marked = lab + " details[open]:has(mark) code"
            if (await ui.evaluate(get(marked) + " != null")) {
              markContrast.push((await activeAudit(ui, marked, false)).textContrast)
              if (theme === "forced")
                assert.equal(
                  await ui.evaluate("getComputedStyle(" + get(marked + " mark") + ").outlineStyle"),
                  "solid",
                )
            }
          }
          assert.deepEqual(
            await ui.evaluate(
              all(".cf-lab *:not(.cf-scan code), .ms-code-scroll, .ms-table-scroll, .ms-source-fold") +
                ".filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.outerHTML.slice(0,120))",
            ),
            [],
          )
          const box = lab ? await ui.rect(lab) : undefined
          const extent = box
            ? Math.ceil(box.height) + 24
            : await ui.evaluate("document.documentElement.scrollHeight")
          await ui.capture(prefix + state, width, extent, screenshots, {
            x: 0,
            y: box ? Math.floor(box.top) - 12 : 0,
            width,
            height: extent,
            scale: 1,
          })
        }
        const matches = (lab: string, name: string) =>
          ui.evaluate(get(lab + ' [data-surface="' + name + '"]') + ".dataset.matches")
        await chrome.navigate(path)
        await ready(scan)
        await ready(probe)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), theme === "forced")
        assert.equal(await ui.evaluate(all("#private-boundary") + ".length"), 1)
        assert.equal(await ui.evaluate(all(".cf-options [aria-pressed=true]") + ".length"), 2)
        assert.equal(await ui.evaluate(get(probe + " [aria-pressed=true]") + ".dataset.command"), "copy")
        const buttonHeights = await geometry()
        await capture("page")
        assert.equal(await matches(scan, "Public Selection"), "1")
        assert.match(await read(ui, scan + " .cf-memory"), /initunsafeText:/u)
        await capture("field", scan)
        await press(ui, scan + ' [data-surface="Committed state"] summary')
        await capture("field-expanded", scan)
        await choose(scan, "clean")
        assert.equal(await matches(scan, "Public Selection"), "0")
        await capture("clean-field", scan)
        await choose(scan, "open")
        assert.match(await read(ui, scan), /ResourceRequirementsNotClosed.*0 timeline rows/su)
        await capture("open", scan)
        await choose(scan, "mount")
        assert.equal(await matches(scan, "Public Selection"), "0")
        await press(ui, scan + ' [data-surface="Activity input"] summary')
        assert.match(await read(ui, scan), /FailFast/u)
        await capture("claim", scan)
        await choose(scan, "reset")
        assert.equal(await matches(scan, "Public Selection"), "1")
        for (const [key, surface] of [
          ["clean", "Committed state"],
          ["copy", "Public Selection"],
          ["key", "Provider ledger"],
          ["parse", "Retry journal"],
          ["acquire", "Retry journal"],
          ["caught", "event.defect"],
          ["park", "Host Effect logger"],
          ["log", "Host Effect logger"],
        ] as const) {
          await choose(probe, key)
          assert.deepEqual(await geometry(), buttonHeights)
          if (key === "log") assert.match(await read(ui, probe + " .cf-memory"), /Effect.log/u)
          assert.equal(Number(await matches(probe, surface)) > 0, key !== "clean")
          if (key === "park") assert.equal(await matches(probe, "Stored incident"), "0")
          await press(ui, probe + ' [data-surface="' + surface + '"] summary')
          if (key === "caught")
            await press(ui, probe + ' [data-surface="Incident.redact(…).cause"] summary')
          if (key === "park") await press(ui, probe + ' [data-surface="Stored incident"] summary')
          await capture(key, probe)
          await press(ui, probe + ' [data-surface="' + surface + '"] summary')
        }
        assert.equal(markContrast.length, 8)
        await choose(probe, "reset")
        await ui.evaluate(all(".ms-source-fold") + ".forEach(el=>el.open=true)")
        assert.equal(await ui.evaluate(all(".ms-source-fold[open]") + ".length"), 2)
        await capture("sources")
        const id = "confidential-and-external-data-0" + (i + 1)
        await chrome.navigate("/playground?example=" + id)
        await editorReady(ui, id, width === 1440)
        if (width < 1440) await press(ui, '[data-pg-action="simulator"]')
        await ui.wait(get(".pg-running") + '?.dataset.status === "Running"')
        const status = await ui.evaluate(get(".pg-running") + ".dataset.status")
        assert.equal(await ui.evaluate(get(".pg-title a") + '.getAttribute("href")'), path)
        const guide = await read(ui, ".pg-events .pg-summary")
        assert.match(guide, /resolve/iu)
        assert.match(await read(ui, ".pg-work code"), /draft\.md/u)
        await ui.capture(prefix + id, width, height)
        await ui.evaluate(get('[data-pg-outcome="resolve"] textarea') + '.value = "5"')
        await press(ui, '[data-pg-outcome="resolve"] button')
        await ui.wait(get(".pg-work") + " == null")
        const resolved = await read(ui, ".pg-inspect code")
        assert.equal(resolved, i === 0 ? 'unsafeText = "TOP-SECRET-SENTINEL-42"' : "words = 5")
        const anchor = "#beat-" + (i + 1)
        await chrome.navigate(path + anchor)
        await ready(scan)
        await ui.soon(async () => {
          const top = (await ui.rect(anchor)).top
          assert(top >= (await ui.rect(".ms-header")).bottom && top < height)
        })
        await ui.capture(prefix + "return", width, height)
        samples.push({
          width,
          height,
          theme,
          audits,
          markContrast,
          buttonHeights,
          id,
          guide,
          status,
          resolved,
          anchor,
          heading: await read(ui, anchor),
        })
      }
    }
    return { path, samples }
  },
  async providerClosure({ ui, chrome }) {
    const placement = '[data-explorable="provider-placement"]'
    const claim = '[data-explorable="provider-claim"]'
    const hoverChecks: string[] = []
    const checks: { forced: boolean; text: number; control: number; target: number[] }[] = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const)
      for (const theme of [...themes, "forced"]) {
        const name = "providers-" + width + "x" + height + "-" + theme
        await ui.viewport(width, height, theme === "forced" ? "light" : theme)
        if (theme === "forced") {
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        }
        await chrome.navigate("/docs/resource-boundaries/providers-and-requirement-closure")
        let baseline: number[][] | undefined
        const verify = async (selector: string, expected: string) => {
          await ui.wait(get(selector) + "?.getAttribute('aria-busy') === 'false'")
          assert.equal(await read(ui, selector + " .pc-outcome strong"), expected)
          assert.deepEqual(
            await ui.evaluate(
              `[...document.querySelectorAll(".pc-lab, .pc-field, .ms-table-scroll, .ms-code-scroll, .pc-select > div, .pc-outcome")].filter(el=>el.scrollWidth>el.clientWidth).map(el=>el.className)`,
            ),
            [],
            name,
          )
          assert.equal(
            await ui.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"),
            0,
          )
          const stats: ReturnType<typeof measure> = await ui.evaluate(
            "(" +
              measure.toString() +
              ")(" +
              contrastRatio.toString() +
              (theme === "forced" ? ",'.ms-lesson-page')" : ",'.ms-lesson-article')"),
          )
          if (theme !== "forced") assert.equal(stats.polarity, theme)
          else
            assert(
              await ui.evaluate(
                "matchMedia('(forced-colors: active) and (prefers-reduced-motion: reduce)').matches",
              ),
            )
          assert.deepEqual([stats.small, stats.faint, stats.faintControls], [[], [], []], name)
          assert(stats.controlContrast >= 4.5, name + " control contrast " + stats.controlContrast)
          if (selector === placement) {
            const positions: number[][] = await ui.evaluate(`(() => {
              const lab = ${get(placement)}
              const top = lab.getBoundingClientRect().top
              return [...lab.querySelectorAll(".pc-field dt, .pc-field dd, .pc-outcome strong")].map(el => {
                const r = el.getBoundingClientRect()
                return [r.left, r.top - top]
              })
            })()`)
            assert.equal(positions.length, 9)
            baseline ??= positions
            assert.deepEqual(positions, baseline, name + " " + expected)
          }
          checks.push({
            forced: theme === "forced",
            text: stats.textContrast,
            control: stats.controlContrast,
            target: stats.minTarget,
          })
        }
        const choose = async (selector: string, value: string, expected: string) => {
          await press(ui, selector + ' [data-command="' + value + '"]')
          await verify(selector, expected)
        }
        const capture = async (selector: string, state: string) => {
          await ui.evaluate(get(selector) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.frames()
          await ui.capture(name + "-" + state, width, height)
        }
        const primary = "Done (served by Primary)"
        const denied = "ResourceUnavailable · Unauthorized"
        const closed = "ResourceUnavailable · Closed"
        const success = 'Done ("ready")'
        await verify(placement, primary)
        await verify(claim, denied)
        assert.equal(await ui.evaluate(all('.pc-lab [data-command="run"]') + ".length"), 0)
        assert.doesNotMatch(await read(ui, placement + " .pc-tree"), /Standby|Fallback/u)
        assert.deepEqual(
          await ui.evaluate(`[...${get(placement)}.querySelectorAll("dt")].map(el => el.textContent)`),
          ["Statechart.make()", "chart.resourceRequirements", "register()", "client.start()"],
        )
        assert.deepEqual(
          await ui.evaluate(`[...${get(claim)}.querySelectorAll("dt code")].map(el => el.textContent)`),
          ["consumerRoot", "claimant"],
        )
        assert.deepEqual(
          await ui.evaluate(
            `[...document.querySelectorAll('.ms-prose :is(p,li) code[data-long-identifier]')].filter(el=>el.getClientRects().length>1).map(el=>el.textContent)`,
          ),
          [],
          name,
        )
        if (width === 390) {
          assert.equal(
            await ui.evaluate(
              `[...document.querySelectorAll('.pc-select[aria-label="Access policy"] button')].filter(el=>el.offsetWidth===el.parentElement.clientWidth).length`,
            ),
            3,
          )
        } else {
          const columns = (label: string) =>
            ui.evaluate(`[...document.querySelectorAll('.pc-select[aria-label="${label}"] button')].map(el =>
              [el.offsetLeft, el.offsetWidth])`)
          assert.deepEqual(await columns("Access policy"), await columns("Pool root state"))
        }
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        assert.deepEqual(
          await ui.evaluate(
            `[...document.querySelectorAll('.ms-source-fold summary code')].map(el=>el.textContent)`,
          ),
          ["provider-service.ts", "provider-relay.ts", "pool-access.ts"],
        )
        await ui.evaluate(get(placement + ' [data-command="Same state"]') + ".focus()")
        await ui.key("Tab")
        assert(
          await ui.evaluate(
            get(placement + ' [data-command="Ancestor"]') +
              '.matches(":focus-visible") && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2',
          ),
        )
        await capture(placement, "placement-focus")
        await ui.evaluate("document.querySelectorAll('.ms-source-fold').forEach(el => el.open = true)")
        await choose(placement, "Same state", primary)
        await choose(placement, "No provider", "ResourceRequirementsNotClosed")
        await choose(placement, "Parallel peer", primary)
        await choose(placement, "Exclusive sibling", "ResourceRequirementsNotClosed")
        assert.equal(await read(ui, placement + " .pc-select:last-child strong"), "Ancestor provider")
        assert.equal(
          await read(ui, placement + ' [data-field="chart.resourceRequirements"] code'),
          "1 open",
        )
        assert.equal(await read(ui, placement + " .pc-detail"), "Working.CompletePrompt (Unresolved)")
        assert.equal(await read(ui, placement + ' [data-field="client.start()"] code'), "Failed")
        await capture(placement, "placement-unresolved")
        await choose(placement, "Also provide Primary on Service", primary)
        assert.match(await read(ui, placement + " .pc-winner"), /Primary/u)
        await capture(placement, "placement-closed")
        await choose(placement, "Two providers", "AmbiguousResourceProvider")
        assert.equal(await read(ui, placement + " .pc-detail"), "Working · candidates: Primary, Fallback")
        assert.equal(await read(ui, placement + ' [data-field="register()"] code'), "Not run")
        assert.match(await read(ui, placement + " .pc-consumer"), /Ambiguous/u)
        await capture(placement, "placement-ambiguous")
        await choose(placement, "Explicit binding", primary)
        await choose(placement, "Fallback", "Done (served by Fallback)")
        assert.match(await read(ui, placement), /WorkerCompletion → Completion → Fallback/u)
        assert.match(await read(ui, placement + " .pc-winner"), /FallbackBound/u)
        await capture(placement, "placement-binding")
        await choose(placement, "Backup", "BoundProviderMustBeActive")
        assert.equal(await read(ui, placement + ' [data-field="client.start()"] code'), "Not run")
        await verify(claim, denied)
        assert.match(
          await read(ui, claim),
          /Gate 1Pools.authorizeCalledYesconsumerRootJobclaimantSandboxClaimkey "small", 1 permitPolicy returnedfalseGate 2Provider mountNot reached \(denied at Gate 1\)/u,
        )
        await capture(claim, "claim-unauthorized")
        await choose(claim, "Job", closed)
        assert.match(
          await read(ui, claim),
          /Policy returnedtrueGate 2Provider mountMount statePool.DrainingResultClosed/u,
        )
        const omitted = claim + ' [data-command="Omit input policy"]'
        await ui.evaluate(get(claim) + '.scrollIntoView({block:"center",behavior:"instant"})')
        await ui.frames()
        const box = await ui.rect(omitted)
        await ui.mouse("mouseMoved", { x: box.left + box.width / 2, y: box.top + box.height / 2 })
        await ui.wait(get(omitted) + ".matches('[aria-pressed=\"false\"]:hover')")
        assert.deepEqual(
          await ui.evaluate(`[...document.querySelectorAll('.pc-lab button')].filter(button =>
            getComputedStyle(button).textDecorationLine.includes('underline') !==
              (${theme === "forced"} && button.matches('[aria-pressed="true"]'))
          ).map(button => button.textContent)`),
          [],
          name + " claim-closed button underlines",
        )
        hoverChecks.push(name + "-claim-closed")
        await capture(claim, "claim-closed")
        await choose(claim, "Open", success)
        assert.match(await read(ui, claim), /Mount statePool.OpenResultOpen/u)
        await choose(claim, "Sandbox", denied)
        await choose(claim, "Allow both", success)
        await choose(claim, "Not started", closed)
        assert.match(await read(ui, claim), /Mount stateNot startedResultClosed/u)
        await choose(claim, "Omit input policy", denied)
        assert.match(await read(ui, claim), /CalledNoPolicy returnedOmitted → deny/u)
        await choose(placement, "Primary", primary)
        assert.deepEqual(chrome.exceptions, [])
      }
    await ui.send("Emulation.setEmulatedMedia", { features: [] })
    const forced = checks.filter((s) => s.forced)
    return {
      states: checks.length,
      hoverChecks,
      forcedContrast: Math.min(...forced.flatMap((s) => [s.text, s.control])),
      minimumText: Math.min(...checks.map((s) => s.text)),
      minimumControl: Math.min(...checks.map((s) => s.control)),
      minimumTarget: Math.min(...checks.flatMap((s) => s.target)),
    }
  },
  async contention({ ui, chrome }) {
    const pool = '[data-explorable="render-studio"]'
    const books = '[data-explorable="permit-ledger"]'
    const samples: Array<{ name: string; state: string; stats: ReturnType<typeof measure> }> = []
    const bindings = []
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const mode of ["dark", "light", "forced"] as const) {
        const name = "contention-" + width + "x" + height + "-" + mode
        await ui.viewport(width, height, mode === "forced" ? "light" : mode)
        if (mode === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate("/docs/capacity-and-settlement/contention-and-weighted-capacity")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        for (const lab of [pool, books]) await ui.wait(get(lab + ' [aria-busy="false"]') + " != null")
        await ui.frames()
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), mode === "forced")
        assert.equal(
          await ui.evaluate(
            all("article .ms-eyebrow, article .ms-source-fold, article .ms-lesson-progress") + ".length",
          ),
          0,
        )
        assert.equal(await ui.evaluate(all("article [data-explorable]") + ".length"), 2)
        assert.equal(await ui.evaluate(all("#capacity-boundary .cp-book") + ".length"), 4)
        assert.equal(
          await ui.evaluate(
            "new Set(" + all(".cp-book") + ".map(el => el.getBoundingClientRect().top)).size",
          ),
          width === 1440 ? 1 : 2,
        )
        const poolHeight = (await ui.rect(pool)).height
        const gridOffset = async () =>
          (await ui.rect('[data-policy="boundedPriority"]')).top - (await ui.rect(books)).top
        const initialOffset = await gridOffset()
        const check = async (state: string) => {
          assert.equal((await ui.rect(pool)).height, poolHeight, name + " " + state)
          assert.equal(await gridOffset(), initialOffset, name + " " + state)
          assert.equal(
            await ui.evaluate(all('.cp-segments button:enabled[aria-pressed="true"]') + ".length"),
            2,
          )
          assert.equal(
            await ui.evaluate(
              all(".cp-lab button:disabled") + ".every(el=>getComputedStyle(el).borderStyle==='dashed')",
            ),
            true,
          )
          assert.equal(
            await ui.evaluate(
              "document.documentElement.scrollWidth - document.documentElement.clientWidth",
            ),
            0,
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(
                ".ms-table-scroll,.ms-code-scroll,.cp-lab,.cp-book,.cp-row,.cp-notice,.cp-history,.cp-lab button,.cp-pool,.cp-outcome",
              ) + ".filter(el => el.scrollWidth > el.clientWidth + 1).map(el=>el.className)",
            ),
            [],
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(".ms-prose :is(p,li) a,.cp-lab button") +
                ".filter(el => el.offsetWidth < 24 || el.offsetHeight < 24).map(el=>el.textContent)",
            ),
            [],
            name,
          )
          if (["initial", "oversized", "blocked", "granted", "fence", "tie"].includes(state)) {
            const stats: ReturnType<typeof measure> = await ui.evaluate(
              "(" + measure.toString() + ")(" + contrastRatio.toString() + ', ".ms-lesson-article")',
            )
            assert(stats.textContrast >= 4.5 && stats.controlContrast >= 4.5, JSON.stringify(stats))
            assert.deepEqual(stats.small, [])
            samples.push({ name, state, stats })
          }
        }
        const capture = async (lab: string, state: string) => {
          await ui.evaluate(get(lab) + '.scrollIntoView({block:"start",behavior:"instant"})')
          await ui.frames()
          await check(state)
          await ui.capture(name + "-" + state, width, height)
          const rect = await ui.rect(lab)
          if (state !== "binding" && rect.bottom > height) {
            const y = Math.floor(rect.top + (await ui.evaluate("scrollY"))) - 10
            const extent = Math.ceil(rect.bottom - rect.top) + 20
            await ui.capture(name + "-" + state + "-full", width, extent, screenshots, {
              x: 0,
              y,
              width,
              height: extent,
              scale: 1,
            })
          }
        }
        const command = async (lab: string, id: string, expected: string) => {
          await press(ui, lab + ' [data-command="' + id + '"]')
          await ui.wait(
            get(lab + ' [aria-busy="false"]') + "?.textContent.includes(" + JSON.stringify(expected) + ")",
          )
          await ui.frames()
        }
        await ui.capture(name + "-article", width, height)
        await capture("#fail-fast-and-waiting .ms-table-scroll", "boundary")
        await capture(pool, "initial")
        await ui.evaluate(get(pool + ' [data-command="reset"]') + ".focus()")
        await ui.key("Tab")
        await ui.key("Tab")
        assert.equal(
          await ui.evaluate(
            'document.activeElement.matches("[aria-pressed=true]:focus-visible") && parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2',
          ),
          true,
        )
        await capture(pool, "focus-visible")
        await command(pool, "large", "ExceedsCapacity: 3p > cap 2")
        await capture(pool, "oversized")
        await command(pool, "grow", "2 of 4 held")
        await command(pool, "same", "Busy: gpu-a held exclusively")
        await capture(pool, "exclusive")
        await command(pool, "queue", "gpu-a · 1p waiting")
        await command(pool, "other", "Busy: blocked behind gpu-a waiter")
        assert.match(await read(ui, pool), /gpu-a · 1p waiting/u)
        await capture(pool, "blocked")
        await command(pool, "cancel", "Waiter withdrawn: never granted, so no release hook runs")
        await capture(pool, "withdrawn")
        await command(pool, "other", "Granted: probe acquired and immediately released gpu-b")
        await capture(pool, "granted")
        await command(pool, "reset", "2 of 2 held")
        await command(pool, "pause", "2 held · paused at 0")
        assert.equal(await ui.evaluate(all(".cp-meter[data-draining] [data-held]") + ".length"), 2)
        await command(pool, "queue", "gpu-a · 1p waiting")
        await command(pool, "other", "Busy: pool paused at 0")
        await capture(pool, "paused")
        await capture("#capacity-boundary", "binding")
        const binding = await ui.evaluate(`(() => {
          const code = document.querySelector("#capacity-boundary > p .ms-inline-code")
          const range = document.createRange()
          range.selectNodeContents(code.lastChild)
          const end = range.getBoundingClientRect()
          range.setStart(code.nextSibling, 0)
          range.setEnd(code.nextSibling, 1)
          const period = range.getBoundingClientRect()
          return {
            punctuation: range.toString(),
            gap: period.left - end.right,
            sameLine: period.top < end.bottom && period.bottom > end.top,
          }
        })()`)
        bindings.push({ name, ...binding })
        assert.equal(binding.punctuation, ".")
        assert(binding.sameLine && Math.abs(binding.gap) <= 5, name + JSON.stringify(binding))
        if (width === 1440) {
          assert.equal(
            (await ui.rect("#fail-fast-and-waiting .ms-callout")).width,
            (await ui.rect(pool)).width,
          )
          assert((await ui.rect("#capacity-boundary > p .ms-inline-code")).height < 32)
        }
        for (const policy of ["fifo", "strictPriority", "boundedPriority", "weightedFair"]) {
          const text = await read(ui, books + ' [data-policy="' + policy + '"]')
          assert.equal(text.includes("Overtakes"), policy === "boundedPriority")
          assert.equal(text.includes("Finish"), policy === "weightedFair")
        }
        assert.equal(
          await ui.evaluate(
            all(".cp-counts") + ".filter(el=>el.textContent.includes('Overtakes 0')).length",
          ),
          1,
        )
        await capture(books, "queue")
        await command(books, "pause", "Paused at 0. Existing grants stay in force.")
        assert.equal(await ui.evaluate(all('.cp-row[data-state="Waiting"]') + ".length"), 16)
        assert.deepEqual(
          await ui.evaluate(all(books + " .cp-held") + ".map(el => el.textContent)"),
          Array.from({ length: 4 }, () => "2 held · paused at 0"),
        )
        await capture(books, "preserved")
        await command(books, "grow", "1/1 fence")
        await capture(books, "fence")
        if (width === 390) {
          await ui.evaluate(get(books) + '.scrollIntoView({block:"end",behavior:"instant"})')
          await ui.frames()
          const toolbar = await ui.rect(".cp-console")
          assert(toolbar.top >= (await ui.rect(".ms-header")).bottom)
          assert(toolbar.bottom <= (await ui.rect('[data-policy="boundedPriority"]')).top)
          await ui.capture(name + "-sticky", width, height)
        }
        await command(books, "transcode", "Overtakes 1")
        assert.equal(await ui.evaluate(all(".cp-row[data-fence]") + ".length"), 0)
        await capture(books, "overtake")
        await command(books, "preview", "At finish 4, export-4k wins by arrival order.")
        assert.deepEqual(
          await ui.evaluate(
            all(books + ' [data-policy="weightedFair"] .cp-job') + ".map(el=>el.textContent)",
          ),
          ["#4scrub-grade", "#2export-4k", "#5playback-qc"],
        )
        const history = (policy: string) =>
          ui.evaluate(
            all(books + ' [data-policy="' + policy + '"] .cp-history li') + ".map(el=>el.textContent)",
          )
        assert.deepEqual(await history("weightedFair"), [
          "transcode-01",
          "preview-cut",
          "scrub-grade",
          "export-4k",
        ])
        assert.deepEqual(await history("strictPriority"), [
          "transcode-01",
          "preview-cut",
          "scrub-grade",
          "playback-qc",
        ])
        await capture(books, "tie")
        await command(books, "reset", "2 of 2 held")
        assert.equal(await ui.evaluate(all(".cp-row") + ".length"), 20)
      }
    }
    return { samples, bindings }
  },
  async childDefect({ ui, chrome }) {
    const tree = '[data-explorable="escalation"]'
    const lab = '[data-explorable="precedence"]'
    for (const width of [1440, 320]) {
      await ui.viewport(width, 900, width === 320 ? "light" : "dark", 2)
      await chrome.navigate("/docs/supervision/child-defect")
      const ready = async (selector: string) => {
        await ui.wait(get(selector) + "?.getAttribute('aria-busy') === 'false'")
        assert.equal(
          await ui.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"),
          0,
        )
        assert.equal(await ui.evaluate(get(selector + ' [role="alert"]')), null)
        assert.deepEqual(chrome.exceptions, [])
      }
      const choose = async (selector: string, action: string) => {
        await press(ui, selector + ' [data-command="' + action + '"]')
        await ui.frames()
        await ready(selector)
      }
      await ready(tree)
      await ready(lab)
      for (const [policy, result] of [
        ["worker", "WorkerDegraded"],
        ["middle", "MiddleRecovered"],
        ["root", "RootHalted"],
        ["nobody", "InstanceParked"],
      ] as const) {
        await choose(tree, policy)
        assert.equal(await ui.evaluate(all(tree + ' [data-status="Running"]') + ".length"), 3)
        await choose(tree, "mixed")
        assert((await read(ui, tree)).includes(result))
        if (policy !== "nobody") {
          await choose(tree, "redact")
          assert.match(await read(ui, tree), /FontMissing.*"kind":"Fail".*"kind":"Die"/su)
        }
      }
      await choose(lab, "parallel")
      await choose(lab, "die")
      assert.match(await read(ui, lab), /exactHits: 1, scopeHits: 0/u)
    }
    return { exceptions: chrome.exceptions }
  },
  async effectUi({ ui, chrome }) {
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      for (const theme of ["light", "dark"] as const) {
        await ui.viewport(width, height, theme)
        await chrome.navigate("/docs/effect-ui/overview")
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        const name = "effect-ui-" + width + "-" + theme
        for (const id of ["lifetimes", "views", "testing"]) {
          const lab = '[data-explorable="eui-' + id + '"]'
          const settled = get(lab + ' [aria-busy="false"]') + " != null"
          await ui.wait(settled)
          const click = async (action: string, proof: string) => {
            await press(ui, lab + ' [data-command="' + action + '"]')
            await ui.wait(
              settled + " && " + get(lab) + ".textContent.includes(" + JSON.stringify(proof) + ")",
            )
          }
          const capture = async (step: string) => {
            await ui.evaluate(get(lab) + '.scrollIntoView({block:"center",behavior:"instant"})')
            await ui.frames()
            assert.deepEqual(
              await ui.evaluate(
                `[...document.querySelectorAll("article a, article button, article summary")].filter(e=>e.checkVisibility() && (e.offsetWidth<24 || e.offsetHeight<24)).map(e=>e.textContent)`,
              ),
              [],
            )
            assert.equal(
              await ui.evaluate(
                "document.documentElement.scrollWidth - document.documentElement.clientWidth",
              ),
              0,
            )
            await ui.capture(name + "-" + id + "-" + step, width, height)
          }
          await capture("initial")
          if (id === "lifetimes") {
            await click("fresh", "Active changes streams2")
            await click("A", "Active changes streams1")
            await click("B", "Active changes streams0")
            await click("C", "Interrupted")
          } else if (id === "views") {
            await click("assign", "Sam · present")
            await click("audit", "0 extra stream frames")
            await click("drop", "waiting: true")
            await click("offline", "Server handled Assign #4")
            await click("30", "failure")
            await click("restore", "Ada · present")
            await ui.wait(get(lab) + '.textContent.includes("Last readAfter: seq #3")')
            await click("revoke", "retries after revoke (10s): 0")
            await ui.wait(get(lab) + '.textContent.includes("Use Reset to start a fresh session")')
            await capture("revoked")
            await click("server", "DOM button: adopted")
            await ui.wait(get(lab) + '.textContent.includes("Server frame: seq #2 (closed)")')
            await capture("adopted")
            await click("fail", "RuntimeStopped")
            await ui.wait(get(lab) + '.textContent.includes("adopted, then replaced by failure")')
            await capture("stopped")
            await click("denied", "AccessDenied")
            await ui.wait(get(lab) + '.textContent.includes("adopted, then replaced by failure")')
          } else {
            await ui.wait(get(lab) + '.textContent.includes("Forward {")')
            await ui.wait(get(lab) + '.textContent.includes("Closed · Handled")')
            await click("absent", "Inactive")
            await click("scene", "Forward {")
            await click("wrong", "Wrong")
            await click("leak", "Pending UI work")
            assert.equal(
              await ui.evaluate(
                `[...${get(lab)}.querySelectorAll("dd[data-failed=true]")].filter(e => e.scrollWidth <= e.clientWidth).length`,
              ),
              2,
            )
          }
          await capture("interacted")
        }
      }
    }
    return { exceptions: chrome.exceptions }
  },
  async queries({ ui, chrome }) {
    const path = "/docs/data-and-queries/queries"
    const measurements: Array<{ name: string; state: string; text: number; controls: number }> = []
    const list = '[data-explorable="packing-list-queries"]'
    const station = '[data-explorable="station-queries"]'
    const command = (lab: string, name: string) => press(ui, lab + " [data-command=" + name + "]")
    const anchor = (name: string) => press(ui, list + " [data-anchor=" + name + "]")
    const result = (name: string) => read(ui, list + " [data-read=" + name + "]")
    const answer = () => read(ui, ".qh-panel .qh-answer")
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 700],
    ] as const) {
      for (const mode of ["dark", "light", "forced"]) {
        await ui.viewport(width, height, mode === "forced" ? "light" : mode)
        if (mode === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        await ui.frames()
        const name = "queries-" + width + "x" + height + "-" + mode
        const geometry = async () => {
          assert.equal(
            await ui.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"),
            0,
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(
                ".qh-lab,.qh-lab button,.qh-lab dd,.qh-proof,.qh-station .ms-tabs,.ms-table-scroll,.ms-table-scroll td",
              ) + ".filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.outerHTML.slice(0,100))",
            ),
            [],
            name,
          )
          assert.ok(
            await ui.evaluate(`${all("article .ms-code-scroll")}.every(el =>
              el.scrollWidth <= el.clientWidth + 1 ||
              (innerWidth < 720 && getComputedStyle(el).overflowX === "auto"))`),
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              all(".qh-lab button,.ms-prose :is(p,li,td) a") +
                ".filter(el=>el.offsetWidth<24 || el.offsetHeight<24).map(el=>el.textContent)",
            ),
            [],
            name,
          )
        }
        const capture = async (state: string, selector: string) => {
          await ui.mouse("mouseMoved", { x: 1, y: 1 })
          await ui.evaluate(get(selector) + '.scrollIntoView({block:"center",behavior:"instant"})')
          await ui.evaluate(
            'scrollBy({top:-document.querySelector(".ms-header").offsetHeight/2,behavior:"instant"})',
          )
          await ui.frames()
          await geometry()
          assert.equal(await ui.evaluate(all(".qh-station [role=tab]:hover") + ".length"), 0, name)
          if (mode !== "forced") {
            const stats = await ui.evaluate(
              `(${measure.toString()})(${contrastRatio.toString()}, "article")`,
            )
            assert(stats.textContrast >= 4.5, JSON.stringify(stats.faint))
            assert(stats.controlContrast >= 3, JSON.stringify(stats.faintControls))
            measurements.push({ name, state, text: stats.textContrast, controls: stats.controlContrast })
          }
          await ui.capture(name + "-" + state, width, height)
        }
        assert.equal(await ui.evaluate(all("article [data-explorable]") + ".length"), 2)
        assert.equal(await ui.evaluate(all(".ms-lesson-progress,.ms-eyebrow") + ".length"), 0)
        assert.equal(await ui.evaluate(all(".qh-expression") + ".length"), 4)
        assert.deepEqual(
          await ui.evaluate(`${all("article .ms-inline-code")}.filter(code =>
            (code.textContent.length < 40 && code.querySelector("wbr")) ||
            (["Query.option(Collecting)", "Guard.active(Collecting)", "Query.compound(PackingList)",
              "Selection.option(count, snapshot)", "PackingListChart.at(Ready).select()"]
              .includes(code.textContent) && code.getClientRects().length !== 1) ||
            [...code.querySelectorAll("wbr")].some(br => !br.nextSibling.textContent.startsWith("."))
          ).map(code => code.textContent)`),
          [],
          name,
        )
        if (width === 320)
          assert.ok(
            await ui.evaluate(`(() => {
              const count = ${get(".qh-expression")}
              return count.getBoundingClientRect().left === count.parentElement.getBoundingClientRect().left
            })()`),
          )
        assert.equal(await ui.evaluate(all("#when-to-use-each-piece td a") + ".length"), 6)
        const jump = '#query-perspective-selection a[href="#when-to-use-each-piece"]'
        assert.equal(await ui.evaluate(all(jump) + ".length"), 1)
        if (width >= 390)
          assert.ok(
            await ui.evaluate(
              get("#query-perspective-selection figure") + ".getBoundingClientRect().bottom <= innerHeight",
            ),
          )
        assert.equal(await result("count"), "Some(2)")
        assert.equal(await result("firstItem"), 'Some(Some("label"))')
        await ui.capture(name + "-opening", width, height)
        if (mode !== "forced") {
          const full = await ui.evaluate("document.documentElement.scrollHeight")
          await ui.capture(name + "-full", width, full, screenshots, {
            x: 0,
            y: 0,
            width,
            height: full,
            scale: 1,
          })
        }
        await press(ui, jump)
        await ui.wait('location.hash === "#when-to-use-each-piece"')
        await capture("guides", "#when-to-use-each-piece")
        await press(ui, ".ms-source-fold summary")
        await geometry()
        if (width < 720)
          assert.ok(
            await ui.evaluate(
              all("article .ms-code-line .ms-source") +
                ".every(el => getComputedStyle(el).whiteSpace === 'pre')",
            ),
          )
        await press(ui, ".ms-source-fold summary")
        await capture("default", list)
        await command(list, "ClearItems")
        assert.equal(await result("count"), "Some(0)")
        assert.equal(await result("firstItem"), "Some(None)")
        assert.equal(await result("orderStatus"), 'Some({ orderId: "order-123", activeItems: Some(0) })')
        assert.equal(await read(ui, ".qh-proof .qh-answer"), 'Some("order-123 · 0 items")')
        await anchor("when")
        assert.equal(await read(ui, ".qh-proof .qh-answer"), "None")
        assert.ok(
          await ui.evaluate(`(() => {
            const expression = ${get(".qh-proof > code")}
            return expression.innerHTML.includes("collectingWithItems") &&
              getComputedStyle(expression).overflowWrap === "normal"
          })()`),
        )
        await capture("empty", list)
        await command(list, "AddItem")
        assert.equal(await result("firstItem"), 'Some(Some("tape"))')
        assert.equal(await read(ui, ".qh-proof .qh-answer"), 'Some("order-123 · 1 items")')
        await command(list, "FinishPacking")
        assert.equal(await result("count"), "None")
        assert.equal(await result("firstItem"), "None")
        assert.equal(await result("orderStatus"), 'Some({ orderId: "order-123", activeItems: None })')
        assert.match(await result("root"), /substate: Ready/u)
        for (const id of ["PackingList", "Ready"]) {
          await anchor(id)
          assert.equal(
            await read(ui, '.qh-proof[data-valid="false"] code:last-of-type'),
            'StrictReadMustBeProvablyActive<"Collecting", "perspective">',
          )
        }
        await capture("rejected", list)
        await command(list, "ReopenPacking")
        assert.equal(await result("count"), "Some(2)")
        await command(list, "Reset")
        assert.equal(await read(ui, ".qh-proof .qh-answer"), 'Some("order-123 · 2 items")')
        assert.deepEqual(await ui.evaluate(all(".qh-station [role=tab]") + ".map(t=>t.textContent)"), [
          "at(Atomic)",
          "at(Compound)",
          "Query.substate",
          "at(Parallel)",
          "Query.substates",
        ])
        assert.equal(
          await ui.evaluate("new Set(" + all(".qh-station [role=tab]") + ".map(t=>t.offsetTop)).size"),
          width === 1440 ? 1 : 3,
        )
        assert.equal(await read(ui, ".qh-panel dl > div:nth-child(2) dt"), "Selection.option return type")
        assert.ok(
          await ui.evaluate(`(() => {
            const labels = ${all(".qh-panel dt")}
            return labels.length === 3 && labels.every(label => !label.children.length &&
              getComputedStyle(label).fontFamily === getComputedStyle(labels[0]).fontFamily)
          })()`),
          name,
        )
        if (width < 640)
          assert.ok(
            await ui.evaluate(`${all(".qh-station [role=tab]:nth-child(even)")}.every(tab =>
              getComputedStyle(tab).borderInlineStartWidth === "1px")`),
            name,
          )
        assert.doesNotMatch(await read(ui, ".qh-station .qh-bar"), /picker/u)
        await capture("station", station)
        const regions = await ui.rect(station + " [data-tab=regions]")
        await ui.mouse("mouseMoved", {
          x: regions.left + regions.width / 2,
          y: regions.top + regions.height / 2,
        })
        await ui.frames()
        assert.ok(
          await ui.evaluate(`(() => {
            const tabs = ${all(".qh-station [role=tab]")}
            const hovered = tabs.at(-1)
            return hovered.matches(":hover") && getComputedStyle(hovered).color === getComputedStyle(tabs[1]).color &&
              tabs.every(tab => getComputedStyle(tab).textDecorationLine === "none" &&
                (getComputedStyle(tab, "::after").content !== "none") === (tab.ariaSelected === "true"))
          })()`),
          name,
        )
        await command(station, "FinishPacking")
        assert.equal(await answer(), "None")
        await command(station, "PrintLabel")
        await press(ui, station + " [data-tab=compound]")
        assert.match(await answer(), /substate: Ready/u)
        assert.equal(await ui.evaluate("getComputedStyle(document.activeElement).outlineStyle"), "none")
        await ui.key("ArrowRight")
        assert.equal(await answer(), "Some(Ready)")
        await ui.key("ArrowRight")
        assert.equal(await ui.evaluate("document.activeElement.dataset.tab"), "parallel")
        assert.equal(await read(ui, ".qh-panel dd"), "StationChart.at(PackingStation).select()")
        assert.match(await answer(), /substates: \{ Picking: Picking.*Labeling: Labeling/u)
        assert.doesNotMatch(await answer(), /Ready|Printed/u)
        assert.match(await answer(), /passes: 1.*prints: 1, voids: 0/u)
        const focusedTabVisible = async () =>
          assert.ok(
            await ui.evaluate(`(() => {
            const tab = document.activeElement.getBoundingClientRect()
            const strip = document.activeElement.parentElement.getBoundingClientRect()
            return tab.left >= strip.left - 1 && tab.right <= strip.right + 1
          })()`),
          )
        await focusedTabVisible()
        assert.ok(await ui.evaluate("document.activeElement.matches(':focus-visible')"))
        assert.equal(
          await ui.evaluate("getComputedStyle(document.activeElement).textDecorationLine"),
          "none",
        )
        assert.equal(await ui.evaluate("getComputedStyle(document.activeElement).outlineStyle"), "solid")
        // A pointer click on the already keyboard-focused tab can retain :focus-visible.
        await ui.key("Home")
        await press(ui, station + " [data-tab=parallel]")
        assert.equal(await ui.evaluate("getComputedStyle(document.activeElement).outlineStyle"), "none")
        await capture("parallel", station)
        await ui.key("End")
        assert.match(await answer(), /^Some\(\{ Picking:/u)
        await focusedTabVisible()
        await command(station, "ReopenPacking")
        assert.match(await answer(), /passes: 2.*prints: 1, voids: 0/u)
        await command(station, "VoidLabel")
        assert.match(await answer(), /passes: 2.*prints: 1, voids: 1/u)
        await press(ui, station + " [data-tab=parallel]")
        await command(station, "FinishPacking")
        assert.match(await answer(), /passes: 3.*prints: 1, voids: 1/u)
        await command(station, "PrintLabel")
        assert.match(await answer(), /passes: 3.*prints: 2, voids: 1/u)
        await command(station, "ReopenPacking")
        await press(ui, station + " [data-tab=atomic]")
        assert.match(await answer(), /^Some\(Collecting/u)
        await geometry()
      }
    }
    return { path, measurements }
  },
  async routing({ ui, chrome }) {
    const path = "/docs/recipes/nested-routing"
    const lifetime = '[data-explorable="routing-lifetimes"]'
    const hydration = '[data-explorable="routing-hydration"]'
    for (const [width, height] of [
      [1440, 900],
      [768, 1024],
      [390, 844],
      [320, 568],
    ] as const) {
      for (const mode of ["dark", "light", "forced"]) {
        await ui.viewport(width, height, mode === "forced" ? "light" : mode)
        if (mode === "forced")
          await ui.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "forced-colors", value: "active" },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          })
        await chrome.navigate(path)
        await ui.evaluate("document.fonts.ready.then(()=>true)")
        for (const selector of [lifetime, hydration])
          await ui.wait(get(selector + ' [aria-busy="false"]') + " != null")
        await ui.frames()
        const name = width + "x" + height + "-" + mode
        for (const selector of [lifetime, hydration])
          assert.equal(await ui.evaluate(all(selector + " [data-command=Reset]") + ".length"), 1)
        assert.equal(await ui.evaluate(all(lifetime + " [data-command=type]") + ".length"), 1)
        const check = async () => {
          assert.equal(
            await ui.evaluate(
              "document.documentElement.scrollWidth - document.documentElement.clientWidth",
            ),
            0,
            name,
          )
          assert.deepEqual(
            await ui.evaluate(
              `[...document.querySelectorAll(".nr-instrument, .nr-lane, .ms-table-scroll, .ms-code-scroll")].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)`,
            ),
            [],
            name,
          )
        }
        await check()
        assert.equal(await ui.evaluate("matchMedia('(forced-colors: active)').matches"), mode === "forced")
        assert.equal(await ui.evaluate(all("article .ms-eyebrow") + ".length"), 0)
        assert.deepEqual(
          await ui.evaluate(
            `[...document.querySelectorAll(".ms-prose :is(p,li) a, .nr-instrument button")].filter(el=>el.offsetWidth<24 || el.offsetHeight<24).map(el=>el.textContent)`,
          ),
          [],
          name,
        )
        for (const selector of [lifetime, hydration])
          assert.equal(await ui.evaluate(all(selector + ' [role="status"]') + ".length"), 1)
        assert.equal(
          await ui.evaluate(get(lifetime + ' [aria-current="page"]:enabled') + ".textContent"),
          "Notes #42",
        )
        assert.equal(await ui.evaluate(all(hydration + ' .nr-top [data-tone="neutral"]') + ".length"), 2)
        await ui.wait(get(hydration) + '.textContent.includes("OK · #2")')
        await ui.wait(get(lifetime + " [data-command=type]:enabled") + " != null")
        await ui.capture(name, width, height)
        const full = await ui.evaluate("document.documentElement.scrollHeight")
        await ui.capture(name + "-full", width, full, screenshots, {
          x: 0,
          y: 0,
          width,
          height: full,
          scale: 1,
        })
        const table = await ui.evaluate(
          get("#three-lifetimes .ms-table-scroll") + ".getBoundingClientRect().toJSON()",
        )
        const extent = Math.ceil(table.height) + 48
        await ui.capture(name + "-table", width, extent, screenshots, {
          x: 0,
          y: Math.floor(table.top) - 24,
          width,
          height: extent,
          scale: 1,
        })
        assert.deepEqual(
          await ui.evaluate(`[...document.querySelectorAll(".ms-inline-code, .ms-source [data-token], .nr-instrument dd")].flatMap(el => {
          const broken = []
          for (const node of el.childNodes) {
            if (node.nodeType !== Node.TEXT_NODE) continue
            for (const match of node.data.matchAll(/[a-zA-Z0-9_$]+/g)) {
              const range = document.createRange()
              range.setStart(node, match.index)
              range.setEnd(node, match.index + match[0].length)
              if (new Set([...range.getClientRects()].map(rect => rect.top)).size > 1) broken.push(match[0])
            }
          }
          return broken
        })`),
          [],
          name,
        )
        if (width === 1440) {
          assert.ok(
            await ui.evaluate(
              get(lifetime + " [data-command=type]") + ".getBoundingClientRect().bottom < innerHeight",
            ),
          )
          assert.equal(
            await ui.evaluate(
              "new Set([...document.querySelectorAll('.nr-lanes > :last-child button')].map(el => el.offsetTop)).size",
            ),
            1,
          )
        }
        for (const [selector, suffix] of [
          [lifetime, "lifetimes"],
          [hydration, "hydration"],
        ] as const) {
          const click = async (command: string, expected: string) => {
            await ui.click(selector + ' [data-command="' + command + '"]')
            await ui.wait(get(selector) + ".textContent.includes(" + JSON.stringify(expected) + ")")
          }
          if (selector === lifetime) {
            await click("type", "Dirty")
            await click("assign", "Handled #2")
            await click("back", "DetailView(42)")
            assert.equal(await ui.evaluate(get(selector) + '.textContent.includes("Dirty")'), true)
          } else {
            await click("advance", "Sam → Ada")
          }
          await check()
          const file = name + "-" + suffix
          await ui.evaluate("window.scrollTo({top:0,behavior:'instant'})")
          await ui.frames()
          const region = await ui.evaluate(get(selector) + ".getBoundingClientRect().toJSON()")
          if (region.height + 110 > height) {
            const y = Math.floor(region.top) - 32
            const extent = Math.ceil(region.height) + 64
            await ui.capture(file, width, extent, screenshots, { x: 0, y, width, height: extent, scale: 1 })
          } else {
            await ui.evaluate(get(selector) + '.scrollIntoView({block:"center",behavior:"instant"})')
            await ui.frames()
            await ui.capture(file, width, height)
          }
          if (selector === lifetime) {
            await click("assign", "Handled #3")
            await click("assign", "Handled #4")
            await click("/tickets/42/notes?filter=mine", "NotesView(42)")
            await click("route", "Clean")
            await ui.wait(get(lifetime + " [data-command=type]:enabled") + " != null")
            await click("type", "Dirty")
            await click("back", "Interrupted #3")
            await click("Reset", "No commands yet")
          } else {
            await click("fail", "Unavailable")
            await click("mismatch", "Hydration skipped")
            await click("match", "OK · #2")
          }
          await check()
        }
      }
    }
    return { path }
  },
  eventSchemas: ({ ui, chrome }) => checkEventSchemas(ui, chrome),
  dataAndFacets: ({ ui, chrome }) => checkDataAndFacets(ui, chrome),
  ports: ({ ui, chrome }) => checkPorts(ui, chrome),
  factories: ({ ui, chrome }) => checkApprovalFactories(ui, chrome),
  versioning: ({ ui, chrome }) => checkVersioning(ui, chrome),
  async incidents({ ui, chrome }) {
    return checkIncidents(ui, chrome)
  },
  async machine({ ui, chrome }) {
    await checkPressLeaves(ui, chrome)
    return { machine: await checkMachine(ui, chrome) }
  },
  async home({ ui, chrome, server }) {
    return { firstPaint: await checkFirstPaint(ui, server), home: await checkHome(ui, chrome) }
  },
  async lessons({ ui, chrome }) {
    const scrollytelling = await checkScrollytelling(ui, chrome)
    await checkStackedReading(ui, chrome)
    await ui.viewport(1440, 900, "dark")
    await chrome.navigate("/workbench")
    await ready(ui, "incident", "incident-42-v1", 5)
    return { scrollytelling, curriculum: await checkCurriculum(ui, chrome) }
  },
  async exercises({ ui, chrome }) {
    return {
      waveLessons: await checkWaveLessons(ui, chrome),
    }
  },
  migrations: ({ ui, chrome }) => migrationProof(ui, chrome),
  workbench: checkWorkbench,
  async docs({ ui, chrome }) {
    const interactions = await checkSiteInteractions(ui, chrome)
    await checkCouncil(ui, chrome)
    return {
      interactions,
      exactApi: await exactSearch(ui, chrome, 1440, 900),
      exactApiMobile: await exactSearch(ui, chrome, 390, 844),
      docs: await docsGeometry(ui, chrome),
      reflow: await zoomAccessibility(ui, chrome),
    }
  },
  async playground({ ui, chrome }) {
    const playground = await playgroundControls(ui, chrome)
    const stuckOrder = await checkStuckOrder(ui, chrome)
    const visits = await trackB(ui, chrome)
    // Monaco enables its extra keyboard shortcut only on touch devices with an Apple user agent.
    await ui.viewport(390, 844, "light")
    await ui.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })
    await ui.send("Emulation.setUserAgentOverride", {
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    })
    await chrome.navigate("/playground")
    await press(ui, '[data-pg-action="code"]')
    const keyboard = get("textarea.iPadShowKeyboard")
    await ui.wait(get(".monaco-editor .view-line") + "?.checkVisibility()")
    await ui.wait(keyboard + " !== null")
    assert.equal(await ui.evaluate(keyboard + ".checkVisibility()"), false)
    return {
      playground,
      stuckOrder,
      visits,
      wcag: accessibility(visits.flatMap((visit) => visit.playground.audits)),
    }
  },
  ...Object.fromEntries(
    Array.from({ length: shares }, (_, n) => [
      "pages-" + (n + 1),
      async (site: Site) => {
        const routes = shared(n)(site)
        const pages = await crawl(site.ui, site.chrome, site.manifest, routes)
        assert.equal(
          pages.reduce((total, page) => total + page.viewports, 0),
          routes.length * themes.length * viewports.length,
        )
        return {
          routes: pages.length,
          pages,
          wcag: accessibility(pages.flatMap((page) => page.combinations)),
        }
      },
    ]),
  ),
}

/**
 * Open the Workbench of another build beside this one. It waits, says why, and starts once this one is
 * gone. The same worker at another address stands in for the other build.
 */
async function checkOtherBuild(ui: UI, chrome: Chrome) {
  await chrome.navigate("/workbench")
  const { head, steps } = await ready(ui, "incident", "incident-42-v1", 5)
  const { call } = chrome
  const { targetId } = await call("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true })
  const send: Send = (method, params) => call(method, params, sessionId)
  const evaluate = async (expression: string) => {
    const answer = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
    assert(!answer.exceptionDetails, answer.exceptionDetails?.exception?.description)
    return answer.result.value
  }
  await send("Page.enable")
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__motiveEnableWorkbenchProof = true
document.addEventListener("readystatechange", () => {
  const { dataset } = document.documentElement
  const files = JSON.parse(dataset.files)
  files["workbench-worker.js"] += "?another-build"
  dataset.files = JSON.stringify(files)
}, { once: true })`,
  })
  await send("Page.navigate", { url: (await ui.evaluate("location.origin")) + "/workbench" })
  const says = get(".site-workbench .site-document > p") + "?.textContent"
  const message = await soon(async () => {
    const text = await evaluate(says)
    assert.match(
      text,
      /^Another tab may still be using the saved Workbench\. If .* close it and the Workbench will start here\.$/u,
    )
    return text
  })
  assert.equal(await ui.evaluate(get(".site-workbench") + ".dataset.live"), "true")
  await chrome.navigate("/docs")
  await soon(async () => {
    assert.equal(await evaluate(get(".site-instance") + "?.dataset.instance"), head.instanceId)
    assert.deepEqual((await evaluate(proof + ".evidence()")).steps, steps)
  })
  await call("Target.closeTarget", { targetId })
  return { message, kept: steps.length }
}

/** One machine through its whole life: inspected, scrubbed, sent to, forked, and found again by a new browser. */
async function checkWorkbench({ ui, chrome, workers, reopen }: Site) {
  // Come from the homepage, whose press has to let go of its worker and lock.
  await ui.viewport(1440, 900, "light")
  await chrome.navigate("/")
  await ui.wait('navigator.locks.query().then(({held})=>held.some(l=>l.name==="motive-site:press-2"))')
  const workbenchFocus = await checkWorkbenchFocus(ui, chrome)
  await ui.viewport(1440, 900, "light")
  await chrome.navigate("/workbench")
  const incident = await inspectLive(ui)
  const worker = await chrome.worker()
  assert(
    workers.get("worker")!.has("/assets/" + names["elk-worker.js"]),
    [...workers.get("worker")!].join(", "),
  )
  assert(
    workers.get("sharedworker")!.has("/assets/" + names["workbench-worker.js"]),
    [...workers.get("sharedworker")!].join(", "),
  )
  const layouts = await captures(ui)
  const otherBuild = await checkOtherBuild(ui, chrome)
  await chrome.navigate("/workbench")
  await ready(ui, "incident", "incident-42-v1", 5)
  const workbenchHits = await checkMobileInspector(ui)
  await ui.viewport(1440, 900, "light")
  const scrubTiming = await scrubCost(ui)
  const sent = await liveSend(ui, "Annotate", { note }, 5)
  assert.equal(sent.snapshot.states.at(-2)!.note, note)
  const branch = await counterfactual(ui)
  await panelSizes(ui)
  await chrome.navigate()
  const reloaded = await ready(ui, "incident", "incident-42-v1", 6)
  assert.deepEqual(reloaded, sent)
  await forkBirth(ui)
  const replay = await counterfactual(ui)
  assert.deepEqual(branch, replay)
  const switched = await scenarios(ui, chrome, sent)
  await checkTheme(ui, chrome)

  // Reload can reuse a still-resident SharedWorker. Stop Chromium entirely
  // and require a new browser process to recover the same durable record.
  ;({ ui, chrome } = await reopen())
  await ui.viewport(1440, 900, "light")
  await chrome.navigate("/workbench")
  const cold = await ready(ui, "incident", "incident-42-v1", 6)
  assert.deepEqual(cold, sent)
  assert.deepEqual(await chrome.worker(), worker)
  assert.deepEqual(await counterfactual(ui), branch)
  return {
    workbenchFocus,
    incident,
    worker,
    layouts,
    otherBuild,
    workbenchHits,
    scrubTiming,
    branch,
    switched,
    coldRestart: { instanceId: cold.head.instanceId, seq: cold.head.seq, steps: cold.steps.length },
  }
}

/** Print what led to a failure. The page may be the problem, so nothing here may hide the error itself. */
async function explain(ui: UI, chrome: Chrome, name: string) {
  const ask = (expression: string) => ui.evaluate(expression).catch((failure) => failure.message)
  console.error(await ask("location.href"))
  console.error("Did:\n  " + acts.join("\n  "))
  console.error("The page:", JSON.stringify(await ask("(" + readTraces.toString() + ")()"), null, 1))
  console.error(await ask("document.body.innerText.slice(0,3000)"))
  console.error(chrome.exceptions)
  await ui.capture("failure-" + name).catch(() => undefined)
}

/** Run one part in this process. */
async function prove(name: string, directory: string) {
  const { url, manifest, workers, missing, server } = await serveSite()
  let site: Site | undefined
  const open = async (): Promise<Site> => {
    const chrome = await chromium(directory, url)
    site = {
      url,
      manifest,
      workers,
      missing,
      server,
      directory,
      chrome,
      ui: driver(chrome),
      reopen: async () => {
        assert.deepEqual(chrome.exceptions, [])
        await chrome.shutdown()
        return open()
      },
    }
    return site
  }
  try {
    const result =
      name === "visits"
        ? { vitals: await coldVisits(directory, url) }
        : name === "speed"
          ? await checkSpeed({ directory, url })
          : await parts[name]!(await open())
    if (site) assert.deepEqual(site.chrome.exceptions, [])

    // The page that the freeze recorder opens beside a frozen one has no icon.
    const recorded = freezes.flat().length > 0
    assert.deepEqual(
      missing.filter(([path]) => !recorded || path !== "/favicon.ico"),
      [],
    )
    return { ...result, browser: site?.chrome.version, screenshots }
  } catch (error) {
    console.error(error)
    const report = {
      part: name,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      actions: acts,
      browser: site?.chrome.version,
      freezes: freezes.flat(),
      elapsedMs: Math.round(performance.now() - started),
    }
    await writeFile(join(screenshots, name + ".json"), JSON.stringify(report, null, 2) + "\n")
    if (site) await explain(site.ui, site.chrome, name)
    throw new Error("The part " + name + " failed")
  }
}

/** Run each part in a process of its own, a few at a time, and report all that fail. */
async function proveAll(names: string[]) {
  const jobs = Number(process.env.MOTIVE_SITE_JOBS) || Math.min(6, Math.ceil(availableParallelism() / 2))
  const waiting = [...names].sort((a, b) => Number(b.startsWith("pages")) - Number(a.startsWith("pages")))
  const failed: string[] = []
  async function next() {
    for (let name; (name = waiting.shift());) {
      const since = performance.now()
      const child = spawn(process.execPath, [import.meta.filename, name], {
        env: { ...process.env, MOTIVE_SCREENSHOT_DIR: screenshots },
        stdio: ["ignore", "pipe", "pipe"],
      })
      cleanup.defer(() => {
        child.kill("SIGTERM")
      })
      let output = ""
      for (const stream of [child.stdout, child.stderr])
        stream.setEncoding("utf8").on("data", (text) => (output += text))
      const [code, signal] = await once(child, "close")
      const seconds = Math.round((performance.now() - since) / 1000)
      if (code === 0) console.log(`${name} passed in ${seconds} s`)
      else {
        failed.push(name)
        console.error(`${name} failed in ${seconds} s (${signal ?? code})\n${output}`)
      }
    }
  }
  await Promise.all(Array.from({ length: jobs }, next))
  const seconds = Math.round((performance.now() - started) / 1000)
  console.log(
    `${names.length - failed.length} of ${names.length} parts passed in ${seconds} s. Pictures: ${screenshots}`,
  )
  if (failed.length) {
    console.error(
      "Failed: " + failed.join(", ") + ". Run one alone with pnpm run site:chromium " + failed[0],
    )
    process.exitCode = 1
  }
}

const asked = process.argv.slice(2)
for (const name of asked) {
  if (Object.hasOwn(alone, name)) {
    if (asked.length > 1) throw new Error(`Run ${name} alone. Nothing else may use the machine.`)
  } else if (name !== "visits" && !Object.hasOwn(parts, name))
    throw new Error(
      `Unknown part ${name}. Choose from ${Object.keys({ visits: true, ...parts, ...alone }).join(", ")}`,
    )
}
try {
  if (asked.length !== 1) await proveAll(asked.length ? asked : ["visits", ...Object.keys(parts)])
  else {
    const directory = await mkdtemp(join(tmpdir(), "motive-site-"))
    cleanup.defer(() => rm(directory, { recursive: true, force: true }))
    const result = await prove(asked[0]!, directory)
    const report = {
      ...result,
      captures: saved,
      freezes: freezes.flat(),
      revision: process.env.MOTIVE_REVISION,
      tree: process.env.MOTIVE_TREE,
      elapsedMs: Math.round(performance.now() - started),
    }
    await writeFile(join(screenshots, asked[0] + ".json"), JSON.stringify(report, null, 2) + "\n")
    const names = [...hashes.keys()].sort((a, b) => a.localeCompare(b, "en"))
    await writeFile(
      join(screenshots, asked[0] + ".sha256"),
      names.map((name) => hashes.get(name) + "  " + name + "\n").join(""),
    )
    console.log(`${asked[0]} passed. ${names.length} pictures and ${asked[0]}.json in ${screenshots}`)
    if (report.freezes.length)
      console.log(`The page stopped answering ${report.freezes.length} times. See the freeze files there.`)
  }
} finally {
  await cleanup.disposeAsync()
}
