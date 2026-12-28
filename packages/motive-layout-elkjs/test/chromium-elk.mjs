// From the repository root after pnpm run build: node packages/motive-layout-elkjs/test/chromium-elk.mjs
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { EventEmitter, once } from "node:events"
import { access, constants, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire, isBuiltin } from "node:module"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { rolldown } from "../../../node_modules/.pnpm/node_modules/rolldown/dist/index.mjs"

async function executable(file) {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

async function findChrome() {
  const override = process.env.MOTIVE_CHROME_BIN
  if (override) {
    if (await executable(override)) return override
    throw new Error(
      "Set MOTIVE_CHROME_BIN to an executable Chrome or Chromium file. Cannot run " + override,
    )
  }
  const mac = process.platform === "darwin"
  const cache = join(
    mac ? join(homedir(), "Library", "Caches") : process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "ms-playwright",
  )
  const paths = mac
    ? [
        `chrome-mac-${process.arch}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
      ]
    : ["chrome-linux64/chrome", "chrome-linux/chrome"]
  const builds = await readdir(cache).catch((error) => {
    if (error.code === "ENOENT") return []
    throw error
  })
  for (const build of builds
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))) {
    for (const path of paths) {
      const file = join(cache, build, path)
      if (await executable(file)) return file
    }
  }
  throw new Error(
    `No executable Chromium in ${cache}. Install Playwright Chromium or set MOTIVE_CHROME_BIN to a Chrome executable.`,
  )
}
const chromeBin = await findChrome()
const started = performance.now()
const cleanup = new AsyncDisposableStack()
const host = "127.0.0.1"
const workerPath = "/internal/elk-worker.js"

async function bundle() {
  const require = createRequire(import.meta.url)
  assert.equal(require("elkjs/package.json").version, "0.12.2")
  const provider = require.resolve("../dist/LayoutElkjs.js")
  const worker = require.resolve("../dist/internal/elk-worker.js")
  const dispatcher = require.resolve("elkjs/lib/elk-worker.min.js")
  // Keep the relative URL emitted by tsc. Rolldown does not automatically
  // publish a Worker entry just because an application constructs its URL.
  const browser = await rolldown({
    input: { page: join(import.meta.dirname, "elk-page.ts"), "internal/elk-worker": worker },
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
  const modules = new Map()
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
    const page = modules.get("/page.js")
    const entry = modules.get(workerPath)
    assert(page.moduleIds.includes(provider), "Expected the built package in the page")
    assert(!page.moduleIds.includes(dispatcher), "ELK must run off the page")
    assert.equal(entry.facadeModuleId, worker)
    assert(entry.moduleIds.includes(dispatcher), "Missing real ELK dispatcher from the worker")
  } finally {
    await browser.close()
  }
  return modules
}

async function serve(modules) {
  const requests = []
  const missing = []
  const app = createServer(({ url, headers }, response) => {
    response.setHeader("Cache-Control", "no-store")
    if (url === "/") {
      response.setHeader("Content-Type", "text/html")
      response.end(
        '<!doctype html><link rel="icon" href="data:,"><script type="module" src="/page.js"></script>',
      )
    } else if (modules.has(url)) {
      if (url === workerPath) requests.push(headers["sec-fetch-dest"])
      response.setHeader("Content-Type", "text/javascript")
      response.end(modules.get(url).code)
    } else {
      missing.push(url)
      response.writeHead(404).end()
    }
  })
  cleanup.defer(() => app[Symbol.asyncDispose]())
  app.listen(0, host)
  await once(app, "listening")
  return { url: "http://" + host + ":" + app.address().port, requests, missing }
}

async function bounded(name, operation, ms = 8000) {
  let timer
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timeout waiting for " + name)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function until(name, read) {
  const deadline = performance.now() + 8000
  while (performance.now() < deadline) {
    const value = await read()
    if (value) return value
    await delay(20)
  }
  throw new Error("Timeout waiting for " + name)
}

function launch(command, args, stdio) {
  const child = spawn(command, args, { stdio })
  const exited = new Promise((resolve) => {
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

async function chromium(directory, url) {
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
      if (error.code !== "ENOENT") throw error
    }
  })
  const response = await fetch("http://" + host + ":" + port + "/json/version", {
    signal: AbortSignal.timeout(5000),
  })
  const { webSocketDebuggerUrl, Browser: version } = await response.json()
  const ws = new WebSocket(webSocketDebuggerUrl)
  const pending = new Map()
  const loads = new EventEmitter()
  const workers = new Set()
  const acquired = []
  const modules = new Map()
  const exceptions = []
  let serial = 0
  cleanup.defer(async () => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ id: ++serial, method: "Browser.close" }))
      await Promise.race([exited, delay(1500, undefined, { ref: false })])
    }
    ws.close()
  })
  ws.addEventListener("message", ({ data }) => {
    const { sessionId, id, method, params, error, result } = JSON.parse(data)
    if (id) {
      const request = pending.get(id)
      if (error) request?.reject(new Error(error.message))
      else request?.resolve(result)
    } else if (method === "Page.loadEventFired") {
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
  })
  ws.addEventListener("close", () => {
    for (const request of pending.values()) request.reject(new Error("Chromium disconnected: " + stderr))
  })
  await bounded("CDP WebSocket", once(ws, "open"))

  async function call(method, params = {}, sessionId) {
    const id = ++serial
    const request = Promise.withResolvers()
    pending.set(id, request)
    try {
      ws.send(JSON.stringify({ id, method, params, sessionId }))
      return await bounded(method + " " + (params.expression ?? ""), request.promise, 40_000)
    } finally {
      pending.delete(id)
    }
  }

  const { targetId } = await call("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true })
  const send = (method, params) => call(method, params, sessionId)
  await send("Runtime.enable")
  await send("Page.enable")
  await send("Log.enable")
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })

  async function evaluate(expression, target = sessionId) {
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
  async function workerModule(session) {
    await call("Debugger.enable", {}, session)
    await call("Debugger.disable", {}, session)
    return modules.get(session)
  }
  return { version, evaluate, workerModule, workers, acquired, exceptions }
}

const points = ({ start, bends, end }) => [start, ...bends, end]
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const inside = (box, point) =>
  point.x >= box.x && point.y >= box.y && point.x <= box.x + box.width && point.y <= box.y + box.height
const contains = (box, child) =>
  inside(box, child) && inside(box, { x: child.x + child.width, y: child.y + child.height })
const overlaps = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const ids = (items) => items.map(({ id }) => id.value)
const nodes = (node) => [node, ...node.children.flatMap(nodes)]
const bounds = (result, id) => result.nodes.find((node) => node.id.value === id).bounds

// Derive expectations from the author's request, independently of ELK's
// translation index and the production candidate scoring functions.
function checkGeometry({ request, result }) {
  assert.deepEqual(result.generation, request.generation)
  assert.equal(result.anatomySignature, request.anatomySignature)
  assert(["right", "down"].includes(result.decision.direction))
  assert(result.decision.tier)
  assert(!JSON.stringify(result).includes("__motive_layout_root__"))
  const canvas = { x: 0, y: 0, ...result.contentSize }
  const tree = request.roots.flatMap(nodes)
  const ports = tree.flatMap((node) => node.ports)
  const labels = [
    ...tree.flatMap((node) => node.labels),
    ...request.transitions.filter((t) => t.branches.length).map((t) => t.label),
  ]
  assert.deepEqual(ids(result.nodes).sort(), ids(tree).sort())
  assert.deepEqual(ids(result.ports).sort(), ids(ports).sort())
  assert.deepEqual(ids(result.labels).sort(), ids(labels).sort())
  assert.deepEqual(
    result.transitions.map((t) => t.transitionId.value),
    ids(request.transitions),
  )
  for (const node of tree) {
    const parent = node.parentId ? bounds(result, node.parentId.value) : canvas
    const child = bounds(result, node.id.value)
    assert(contains(parent, child), node.id.value)
  }
  for (const port of result.ports) assert(inside(canvas, port.point), port.id.value)
  const collisions = []
  for (const [i, label] of result.labels.entries()) {
    assert(contains(canvas, label.bounds), label.id.value)
    for (const other of result.labels.slice(i + 1))
      if (overlaps(label.bounds, other.bounds)) collisions.push([label.id.value, other.id.value])
  }
  assert.deepEqual(collisions, [], "Overlapping labels")

  // ELK attaches to the outer edge of a measured port. A production 1px
  // marker must also be within 1px of its exported center.
  const atPort = (point, id) => {
    const center = result.ports.find((port) => port.id.value === id.value).point
    const marker = ports.find((port) => port.id.value === id.value)
    const delta = distance(point, center)
    assert(delta <= Math.max(1, marker.size.width / 2), id.value + " delta " + delta)
    return delta
  }
  for (const [i, route] of result.transitions.entries()) {
    const { branches, routing } = request.transitions[i]
    const terminal = route.sections.filter((section) => section.terminal)
    assert.deepEqual(
      terminal.map((s) => s.branchId.value),
      ids(branches),
    )
    for (const junction of route.junctions) {
      assert.deepEqual(junction.transitionId, route.transitionId)
      assert(inside(canvas, junction.point))
    }
    for (const [order, section] of route.sections.entries()) {
      assert.equal(section.order, order)
      const line = points(section)
      assert(line.every((point) => inside(canvas, point)))
      for (const [j, end] of line.slice(1).entries())
        assert(end.x === line[j].x || end.y === line[j].y, "Diagonal segment on " + section.id.value)
      const branch = branches.find((b) => b.id.value === section.branchId.value)
      assert(branch)
      if (routing._tag === "Direct") {
        atPort(section.start, branch.sourcePortId)
        atPort(section.end, branch.targetPortId)
      }
    }
  }
  return { result, atPort, labelCollisions: collisions.length }
}

function checkOrder({ result }) {
  const [approve, self, internal] = result.transitions
  assert.deepEqual(
    result.transitions.map((t) => t.transitionId.value),
    ["approve", "self", "internal-targetless"],
  )
  assert.deepEqual(
    approve.sections.map((s) => s.branchId.value),
    ["approve:paid", "approve:packed"],
  )
  assert.equal(approve.junctions.length, 1)
  assert.equal(approve.junctions[0].transitionId.value, "approve")
  const order = bounds(result, "order")
  const junction = approve.junctions[0].point
  assert([junction, ...approve.sections.flatMap(points)].every((p) => inside(order, p)))
  for (const section of approve.sections) {
    const line = points(section)
    // The shared junction must lie on both orthogonal polylines.
    assert(
      line
        .slice(1)
        .some((end, i) =>
          ["x", "y"].every(
            (axis) =>
              junction[axis] >= Math.min(line[i][axis], end[axis]) &&
              junction[axis] <= Math.max(line[i][axis], end[axis]),
          ),
        ),
      section.branchId.value,
    )
  }
  assert.equal(self.sections.length, 1)
  assert(self.sections[0].bends.length >= 2)
  const selfLabel = result.labels.find((label) => label.id.value === "self:label")
  assert(!overlaps(selfLabel.bounds, bounds(result, "paid")))
  assert.deepEqual(internal.sections, [])
  assert.deepEqual(internal.junctions, [])
}

function checkReentry(sample) {
  const { result, atPort } = checkGeometry(sample)
  const [{ routing, branches }] = sample.request.transitions
  assert.equal(routing._tag, "Reentering")
  assert.equal(routing.reentryPortId.value, "owner:reentry")
  const owner = bounds(result, "owner")
  const [{ sections }] = result.transitions
  assert.deepEqual(
    sections.map((s) => s.terminal),
    [false, true],
  )
  const [outside, inward] = sections
  assert(outside.bends.length >= 2)
  assert(outside.bends.some((p) => !inside(owner, p)))
  const gap = distance(outside.end, inward.start)
  assert(gap <= 1)
  atPort(outside.start, branches[0].sourcePortId)
  atPort(outside.end, routing.reentryPortId)
  const portDelta = atPort(inward.start, routing.reentryPortId)
  atPort(inward.end, branches[0].targetPortId)
  assert(inside(owner, inward.end))
  return { bends: outside.bends.length, gap, portDelta }
}

function digest(result) {
  const rounded = JSON.stringify(result, (_key, value) =>
    typeof value === "number" ? Math.round(value * 1000) / 1000 : value,
  )
  return createHash("sha256").update(rounded).digest("hex")
}

async function prove(directory) {
  const server = await serve(await bundle())
  const { version, evaluate, workerModule, workers, acquired, exceptions } = await chromium(
    directory,
    server.url,
  )
  const imported = acquired.length
  assert.equal(imported, 0, "Import must not start a worker")
  assert.deepEqual(server.requests, [], "Import fetched the worker before layer acquisition")
  const digests = new Set()
  const requests = []
  const layout = (name) => {
    requests.push(name)
    return evaluate('service.layout("' + name + '")')
  }
  const fresh = 10
  const warm = 10
  const details = {}
  for (let i = 0; i < fresh; i++) {
    await evaluate("acquire().then(service => { window.service = service })")
    try {
      await until("native worker acquisition", () => workers.size > 0)
      assert.equal(workers.size, 1)
      assert.equal(acquired.length, i + 1)
      const [workerSession] = workers
      // Observe the commands inside the first real worker. Its dispatcher and
      // the page's Worker constructor and postMessage are left untouched.
      if (i === 0)
        await evaluate(
          `self.directions = []
          self.addEventListener("message", ({ data }) => {
            if (data.cmd === "layout") self.directions.push(data.graph.layoutOptions["elk.direction"])
          })`,
          workerSession,
        )
      const sample = await layout("representative")
      const geometry = checkGeometry(sample)
      checkOrder(geometry)
      digests.add(digest(sample.result))
      if (i === 0) {
        assert.equal(await workerModule(workerSession), server.url + workerPath, "Expected a module worker")
        const worker = await evaluate(
          "({ name: self.name, url: location.href, handler: typeof self.onmessage })",
          workerSession,
        )
        assert.deepEqual(worker, {
          name: "motive-elk-layout",
          url: server.url + workerPath,
          handler: "function",
        })
        const { nodes, ports, labels, transitions, decision } = sample.result
        details.representative = {
          decision,
          nodes: nodes.length,
          ports: ports.length,
          labels: labels.length,
          transitions: transitions.map((t) => t.transitionId.value),
          junctions: transitions[0].junctions.length,
          labelCollisions: geometry.labelCollisions,
        }
        details.reentry = {}
        for (const name of ["nested", "root", "nestedPixel", "rootPixel"])
          details.reentry[name] = checkReentry(await layout(name))

        const { result: cycle } = checkGeometry(await layout("cycle"))
        const axis = cycle.decision.direction === "right" ? "x" : "y"
        const positions = ["initial", "locked", "unlocked"].map((id) => bounds(cycle, id)[axis])
        assert(positions[0] < positions[1] && positions[1] < positions[2])
        details.cycle = { axis, positions }
        checkGeometry(await layout("absolute"))
        const { result: shared } = checkGeometry(await layout("sameSource"))
        const [first, second] = shared.transitions
        assert.notDeepEqual(first.sections[0].start, second.sections[0].start)
        assert.notDeepEqual(first.junctions[0].point, second.junctions[0].point)
        for (let j = 0; j < warm; j++) digests.add(digest((await layout("representative")).result))
        assert.deepEqual([...workers], [workerSession])
        const directions = await evaluate("self.directions", workerSession)
        assert.deepEqual(
          directions,
          requests.flatMap(() => ["RIGHT", "DOWN"]),
        )
        details.worker = {
          name: worker.name,
          type: "module",
          requests: requests.length,
          commands: directions.length,
        }
        details.lifecycle = await evaluate("service.dispose()")
        assert.deepEqual(details.lifecycle, {
          disposed: "LayoutDisposed",
          afterDispose: "LayoutUnavailable",
          generation: 7,
        })
        await until("explicit worker disposal", () => workers.size === 0)
      }
    } finally {
      await evaluate("service.close()")
    }
    await until("scoped worker release", () => workers.size === 0)
  }
  assert.equal(acquired.length, fresh)
  assert.equal(new Set(acquired).size, fresh)
  assert.equal(digests.size, 1)
  assert.deepEqual(server.missing, [])
  assert.deepEqual(server.requests, Array(fresh).fill("worker"))
  assert.deepEqual(exceptions, [])
  return {
    browser: version,
    elkjs: "0.12.2",
    workerPath,
    imported,
    layouts: requests.length,
    fresh,
    warm,
    digest: [...digests][0],
    ...details,
    remainingWorkers: workers.size,
    missing: server.missing,
    exceptions,
  }
}

let result
try {
  const directory = await mkdtemp(join(tmpdir(), "motive-elk-"))
  cleanup.defer(() => rm(directory, { recursive: true, force: true }))
  result = await prove(directory)
} finally {
  await cleanup.disposeAsync()
}
console.log(JSON.stringify({ ...result, elapsedMs: Math.round(performance.now() - started) }, null, 2))
