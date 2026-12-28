// From the repository root after pnpm run build: node packages/motive-browser/test/chromium-send.mjs
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { EventEmitter, once } from "node:events"
import { access, constants, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises"
import { createServer } from "node:http"
import { isBuiltin } from "node:module"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { isDeepStrictEqual } from "node:util"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { Effect, ManagedRuntime } from "effect"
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
const entry = (name) => join(import.meta.dirname, "vision-send-" + name + ".ts")

async function bundle(directory) {
  const browser = await rolldown({
    input: { page: entry("page"), worker: entry("worker") },
    platform: "browser",
    // Mixing the root tsconfig's source aliases with package self-imports
    // installs two independent chart registries. Use built packages throughout.
    tsconfig: false,
    external(id) {
      if (isBuiltin(id)) throw new Error("Node dependency in browser bundle: " + id)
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
      modules.set("/" + file.fileName, file.code)
    }
  } finally {
    await browser.close()
  }

  // Bundle the TypeScript fixtures. Both processes load the same built
  // workspace packages, even though the child entry lives in a temp directory.
  const server = await rolldown({
    input: entry("server"),
    platform: "node",
    tsconfig: false,
    plugins: [
      {
        name: "workspace-dependencies",
        resolveId(id) {
          if (id.startsWith("@radiantops/") || id.startsWith("effect") || id.includes("/node_modules/"))
            return { id: import.meta.resolve(id), external: true }
        },
      },
    ],
  })
  const file = join(directory, "server.mjs")
  try {
    await server.write({ file, format: "es" })
  } finally {
    await server.close()
  }
  return { modules, file }
}

async function serve(modules, port) {
  let generations = 0
  const app = createServer(({ url }, response) => {
    response.setHeader("Cache-Control", "no-store")
    if (url === "/") {
      response.setHeader("Content-Type", "text/html")
      response.end(
        '<!doctype html><link rel="icon" href="data:,"><script type="module" src="/page.js"></script>',
      )
    } else if (url === "/generation") {
      response.setHeader("Content-Type", "application/json")
      response.end(
        JSON.stringify({ generationId: "gen-" + ++generations, wsUrl: `ws://${host}:${port}/rpc` }),
      )
    } else if (modules.has(url)) {
      response.setHeader("Content-Type", "text/javascript")
      response.end(modules.get(url))
    } else response.writeHead(404).end()
  })
  cleanup.defer(() => app[Symbol.asyncDispose]())
  app.listen(0, host)
  await once(app, "listening")
  return "http://" + host + ":" + app.address().port + "/"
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

async function startServer(file, database, port = 0) {
  const { child, exited } = launch(
    process.execPath,
    [file, database, String(port)],
    ["ignore", "inherit", "inherit", "ipc"],
  )
  const messages = []
  child.on("message", (message) => messages.push(message))
  const values = (kind) => messages.filter((m) => m.kind === kind).map((m) => m.value)
  const wait = (kind, count = 1) =>
    until("server " + kind, () => {
      assert(
        child.pid && child.exitCode === null && child.signalCode === null,
        "Server exited before " + kind,
      )
      return values(kind)[count - 1]
    })
  const ready = await wait("ready")
  assert.equal(ready.pid, child.pid)
  assert.equal(ready.head, port ? 1 : 0)
  if (port) assert.equal(ready.port, port)
  return { child, exited, values, wait, ...ready }
}

async function chromium(directory) {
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
  const retired = new Map()
  const exceptions = []
  let serial = 0
  let reloads = 0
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
    } else if (method === "Runtime.consoleAPICalled") {
      const args = params.args.map((arg) => arg.value ?? arg.description)
      if (args[0] === "retired") retired.set(sessionId, args.slice(1))
      else console.error(...args)
    } else if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails
      exceptions.push(details.exception?.description ?? details.text)
      console.error(exceptions.at(-1))
    } else if (method === "Log.entryAdded" && params.entry.level === "error")
      console.error(params.entry.text)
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
      return await bounded(method + " " + (params.expression ?? ""), request.promise)
    } finally {
      pending.delete(id)
    }
  }

  async function attach(targetId) {
    const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true })
    const send = (method, params) => call(method, params, sessionId)
    await send("Runtime.enable")
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
      if (exceptionDetails)
        throw new Error(
          expression + ": " + (exceptionDetails.exception?.description ?? exceptionDetails.text),
        )
      return result.value
    }
    return { targetId, sessionId, send, evaluate }
  }
  const targets = async () => (await call("Target.getTargets")).targetInfos

  async function tab(url) {
    const { targetId } = await call("Target.createTarget", { url: "about:blank" })
    const { send, evaluate, sessionId } = await attach(targetId)
    await send("Page.enable")
    await send("Log.enable")
    async function load(reload) {
      const loaded = once(loads, sessionId)
      if (reload) await send("Page.reload", { ignoreCache: true })
      else await send("Page.navigate", { url })
      await bounded("document load", loaded)
      const bootId = await until("page boot", () => evaluate("globalThis.proof?.bootId"))
      assert.equal(await evaluate("proof.navigation"), reload ? "reload" : "navigate")
      if (reload) reloads++
      return bootId
    }
    const bootId = await load(false)
    return { targetId, evaluate, bootId, reload: () => load(true) }
  }

  async function worker(url) {
    const target = await until("SharedWorker target", async () =>
      (await targets()).find((t) => t.type === "shared_worker" && t.url === url + "worker.js"),
    )
    return attach(target.targetId)
  }

  async function retire(worker, id) {
    await worker.evaluate("proof.retire()")
    await until(
      id + " target to disappear",
      async () => !(await targets()).some((t) => t.targetId === worker.targetId),
    )
    // A debugger left attached to a closed named SharedWorker makes Chromium
    // reuse that target ID and pause its replacement before module evaluation.
    await call("Target.detachFromTarget", { sessionId: worker.sessionId })
    assert.deepEqual(
      retired.get(worker.sessionId),
      [id, 2, 2],
      "Both live ports must acknowledge retirement",
    )
    return retired.get(worker.sessionId)[2]
  }
  return {
    version,
    tab,
    worker,
    retire,
    targets,
    exceptions,
    get reloads() {
      return reloads
    },
  }
}

function inspectSqlite(filename) {
  // This connection belongs to the parent. Its first read is made with both
  // server processes absent and no Cluster layer to redrive an obligation.
  const runtime = ManagedRuntime.make(
    StatechartStorage.layerSqlite({ filename }, { prefix: "vision", receiptTtlMs: 60000 }),
  )
  cleanup.defer(() => runtime.dispose())
  const target = { chartName: "Send", instanceId: "thread" }
  const read = Effect.gen(function* () {
    const { db, duties } = yield* driverStorage
    const { sql } = db
    const owing = (yield* duties.list(target))
      .filter((row) => row.kind === "Acknowledge")
      .map(({ id, seq, status, attempts, payload_json }) => {
        const { kind, operation } = JSON.parse(payload_json)
        assert.equal(kind, "Settlement")
        assert.equal(operation._tag, "Acknowledge")
        return { id, seq, status, attempts, key: operation.key, evidence: operation.evidence }
      })
    const submissions = yield* sql`SELECT submission,text,digest,erased_by AS commitId
      FROM submissions ORDER BY submission`
    const staged = []
    const erased = []
    for (const { submission, text, digest, commitId } of submissions) {
      const original = [A, B].find((item) => item.edit.submission === submission)
      assert.equal(digest, original?.contentDigest)
      if (commitId === null) staged.push({ submission, text })
      else {
        assert.equal(text, null)
        erased.push({ submission, commitId })
      }
    }
    const rows =
      yield* sql`SELECT revision,paragraph,prepared_by,published_by FROM transcript ORDER BY revision`
    const transcript = rows.map(({ revision, paragraph, prepared_by, published_by }) => {
      assert(prepared_by && published_by, "Unpublished transcript revision " + revision)
      return { revision, paragraph }
    })
    const receipts = yield* sql`SELECT json_extract(receipt_key,'$') AS editId,position_seq AS seq
      FROM ${db.table("receipts")} WHERE chart_name='Send' AND instance_id='thread' AND address='Submit' ORDER BY receipt_key`
    return { owing, staged, erased, transcript, receipts: receipts.map((row) => ({ ...row })) }
  })
  return () => runtime.runPromise(read)
}

function edit(editId, text) {
  return {
    edit: { editId, submission: "t/" + editId },
    text,
    contentDigest: createHash("sha256").update(text).digest("hex"),
  }
}
const A = edit("A", "private A")
const B = edit("B", "private B")
const changed = edit("A", "different material")
const staged = ({ edit, text }) => ({ submission: edit.submission, text })
const submit = ({ edit, contentDigest }) => ({
  instanceId: "thread",
  messageId: edit.editId,
  event: { _tag: "Submit", edit, contentDigest },
})
const rev1 = { revision: 1, paragraph: A.text }
const rev2 = { revision: 2, paragraph: B.text }
const receiptA = { editId: "A", seq: 2 }
const retiredA = { editId: "A", positionSeq: 2 }

// Cross-check each stable client view against the actual persisted root and
// child. An empty draft must be encoded as None, never as an omitted field.
function checkCheckpoint({ seq, head }, state) {
  assert.equal(seq, state.seq)
  const { status, states } = head
  assert.equal(status, "Running")
  const { draft, queue, retired, retryOffer } = state
  const values = Object.values(states)
  assert.deepEqual(
    values.find((s) => s._tag === "Composer"),
    {
      _tag: "Composer",
      queue,
      retired,
      draft: draft ? { _tag: "Some", value: draft } : { _tag: "None" },
    },
  )
  assert.deepEqual(
    values.filter((s) => s._tag !== "Composer"),
    [retryOffer ? { _tag: "RetryBlocked", ...retryOffer } : { _tag: "Idle" }],
  )
}

async function prove(directory) {
  const database = join(directory, "thread.sqlite")
  const { modules, file } = await bundle(directory)
  const first = await startServer(file, database)
  const url = await serve(modules, first.port)
  const chrome = await chromium(directory)
  const tabs = await Promise.all([chrome.tab(url), chrome.tab(url)])
  const [one, two] = tabs.map((tab) => tab.evaluate)
  const both = (expression) => Promise.all(tabs.map((tab) => tab.evaluate(expression)))
  const locks = () =>
    two(
      "navigator.locks.query().then(({held}) => held.map(({name, mode}) => mode + ' ' + name.replace(/[^/]{36}$/, 'id')).sort())",
    )
  const tabLocks = ["exclusive motive-browser/tab/id", "exclusive motive-browser/tab/id"]
  // Each tab notices the end of a worker by getting its lock for a moment.
  const onlyTabLocks = () =>
    until("the worker's locks to go", async () => isDeepStrictEqual(await locks(), tabLocks))
  const checkWorker = async (worker, generationId, recoveredSeq) => {
    const actual = await worker.evaluate(
      "({ generationId: proof.generationId, recoveredSeq: proof.recoveredSeq })",
    )
    assert.deepEqual(actual, { generationId, recoveredSeq })
    const targets = await chrome.targets()
    assert.deepEqual(
      targets.filter((t) => t.type === "shared_worker").map((t) => t.targetId),
      [worker.targetId],
    )
    const pages = targets.filter((t) => t.type === "page")
    assert.deepEqual(
      pages.map((t) => t.url),
      [url, url],
    )
    assert.deepEqual(new Set(pages.map((t) => t.targetId)), new Set(tabs.map((t) => t.targetId)))
    assert.deepEqual(await locks(), [
      ...tabLocks,
      "exclusive motive-browser/worker/id",
      "exclusive vision-send",
    ])
    assert.deepEqual(await two("indexedDB.databases().then(rows => rows.map(db => db.name))"), ["vision"])
    return { ...actual, targetId: worker.targetId }
  }
  const send = async (tab, expression) => {
    const reply = await tab(expression)
    assert.equal(reply.outcome, "Handled", expression)
    return reply.position.seq
  }

  const [start, worker1] = await Promise.all([one("proof.editor.start()"), chrome.worker(url)])
  assert.equal(start.outcome, "Started")
  assert.equal((await two("proof.checkpoint()")).seq, 1)
  const gen1 = await checkWorker(worker1, "gen-1", null)
  await send(one, 'proof.editor.edit("A", "private A")')
  await send(one, "proof.editor.send()")
  const dropped = await first.wait("dropped")
  assert(dropped.bytes > 0)
  assert.equal(first.values("origin")[0], new URL(url).origin)
  const [due] = first.values("acknowledge")
  assert.equal(due.key, "t/A")
  assert.equal(due.evidence.editId, "A")
  assert.equal(due.commit.seq, dropped.seq)
  assert.deepEqual(first.values("prepare"), [{ base: 0, append: A.text }])
  assert.deepEqual(first.values("stage"), [A])
  assert.deepEqual(first.values("submit"), [submit(A)])

  const lost = await one("proof.editor.settled()")
  const reason = lost.retryOffer?.reason
  assert.equal(reason?._tag, "ReplyLost")
  assert.match(reason.cause, /^Socket(Close|Read)Error$/)
  assert.deepEqual(lost, {
    seq: lost.seq,
    draft: A,
    queue: [A],
    retired: [],
    retryOffer: { pending: A, reason },
  })
  const seq = await send(one, 'proof.editor.edit("B", "private B")')
  const offer = { ...lost, seq, draft: B }
  const observed = await both("proof.editor.settled()")
  assert.deepEqual(observed, [offer, offer])
  const previous = await two("proof.checkpoint()")
  checkCheckpoint(previous, offer)

  first.child.send(observed[0].draft)
  assert.equal(await first.wait("seeded"), "t/B")
  assert.deepEqual(first.values("erased"), [])
  assert(first.child.kill("SIGKILL"))
  const { signal: killSignal, code } = await bounded("server crash", first.exited)
  assert.equal(killSignal, "SIGKILL")
  assert.equal(code, null)
  const inspect = inspectSqlite(database)
  const sqliteMidCrash = await inspect()
  assert.deepEqual(sqliteMidCrash, {
    owing: [
      {
        id: due.commit.id,
        seq: due.commit.seq,
        status: "delivering",
        attempts: 1,
        key: "t/A",
        evidence: due.evidence,
      },
    ],
    staged: [staged(A), staged(B)],
    erased: [],
    transcript: [rev1],
    receipts: [receiptA],
  })

  const second = await startServer(file, database, first.port)
  assert.notEqual(second.pid, first.pid)
  assert.equal(await second.wait("erased"), "t/A")
  assert.deepEqual(second.values("acknowledge"), [due])
  const erasedA = { submission: "t/A", commitId: due.commit.id }
  const drained = () =>
    until("completed erasure", async () => {
      const rows = await inspect()
      return rows.owing.length === 0 && rows
    })
  const recovered = await drained()
  assert.deepEqual(recovered, {
    owing: [],
    staged: [staged(B)],
    erased: [erasedA],
    transcript: [rev1],
    receipts: [receiptA],
  })

  gen1.retireAcks = await chrome.retire(worker1, gen1.generationId)
  await onlyTabLocks()
  assert.notEqual(await tabs[0].reload(), tabs[0].bootId)
  assert.equal(await two("proof.bootId"), tabs[1].bootId)
  // Tab 2 reuses the original client. Neither tab starts the chart again.
  const [checkpoint, worker2] = await Promise.all([two("proof.checkpoint()"), chrome.worker(url)])
  assert.deepEqual(checkpoint, previous)
  const gen2 = await checkWorker(worker2, "gen-2", seq)
  assert.notEqual(gen2.targetId, gen1.targetId)
  assert.deepEqual(await both("proof.editor.settled()"), [offer, offer])
  assert.deepEqual(second.values("submit"), [])

  await send(two, "proof.editor.retry()")
  const retried = await both("proof.editor.settled()")
  for (const state of retried) {
    assert.deepEqual(state.retired, [retiredA])
    assert.deepEqual(state.draft, B, "Retrying A must preserve draft B")
    assert.deepEqual(state.queue, [])
    assert.equal(state.retryOffer, null)
  }
  assert.deepEqual(retried[0], retried[1])
  checkCheckpoint(await two("proof.checkpoint()"), retried[0])
  assert.equal(await second.wait("origin"), new URL(url).origin)
  await second.wait("submit")
  assert.deepEqual(second.values("stage"), [A])
  assert.deepEqual(second.values("submit"), [submit(A)])
  assert.deepEqual(second.values("prepare"), [])
  const afterRetry = await inspect()
  assert.deepEqual(afterRetry, recovered)

  await send(one, "proof.editor.send()")
  const completed = await both("proof.editor.settled()")
  assert.equal(await second.wait("erased", 2), "t/B")
  const dueB = second.values("acknowledge")[1]
  assert.equal(dueB.key, "t/B")
  assert.equal(dueB.evidence.editId, "B")
  const afterB = await drained()
  const seqB = afterB.receipts[1]?.seq
  assert(seqB > due.commit.seq && seqB < dueB.commit.seq)
  assert.deepEqual(afterB, {
    owing: [],
    staged: [],
    erased: [erasedA, { submission: "t/B", commitId: dueB.commit.id }],
    transcript: [rev1, rev2],
    receipts: [receiptA, { editId: "B", seq: seqB }],
  })
  for (const state of completed) {
    assert.deepEqual(state.retired, [retiredA, { editId: "B", positionSeq: seqB }])
    assert.equal(state.draft, null)
    assert.deepEqual(state.queue, [])
    assert.equal(state.retryOffer, null)
  }
  assert.deepEqual(completed[0], completed[1])
  checkCheckpoint(await two("proof.checkpoint()"), completed[0])

  // A separate composer has no browser receipt for A. The reused identity
  // must reach the server and conflict there.
  assert.equal((await two("proof.other.start()")).outcome, "Started")
  await send(two, 'proof.other.edit("A", "different material")')
  await send(two, "proof.other.send()")
  const conflict = await two("proof.other.settled()")
  assert.deepEqual(conflict, {
    seq: conflict.seq,
    draft: changed,
    queue: [changed],
    retired: [],
    retryOffer: { pending: changed, reason: { _tag: "Conflict", address: "Submit", key: "A" } },
  })
  await second.wait("submit", 3)
  assert.deepEqual(second.values("stage"), [A, B, changed])
  assert.deepEqual(second.values("submit"), [A, B, changed].map(submit))
  assert.deepEqual(second.values("prepare"), [{ base: 1, append: B.text }])
  assert.deepEqual(second.values("erased"), ["t/A", "t/B"])
  const afterConflict = await inspect()
  assert.deepEqual(afterConflict, afterB)
  assert.deepEqual(await both("proof.editor.settled()"), completed)
  gen2.retireAcks = await chrome.retire(worker2, gen2.generationId)
  await onlyTabLocks()
  assert.deepEqual(chrome.exceptions, [])

  return {
    browser: chrome.version,
    tabs: tabs.length,
    reloads: chrome.reloads,
    workerGenerations: [gen1, gen2],
    serverPids: { pid1: first.pid, killSignal, pid2: second.pid },
    replyLost: { ...reason, bufferedBytes: dropped.bytes },
    sqliteMidCrash,
    retryRecovery: {
      seq: retried[0].retired[0].positionSeq,
      preservedDraft: retried[0].draft.edit.editId,
      transcriptCount: afterRetry.transcript.length,
    },
    sendB: {
      seq: seqB,
      clearedDraft: completed[0].draft === null,
      transcript: afterB.transcript,
      erased: afterB.erased.map((row) => row.submission),
    },
    conflictCheck: { ...conflict.retryOffer.reason, transcriptCount: afterConflict.transcript.length },
  }
}

let result
try {
  const directory = await mkdtemp(join(tmpdir(), "vision-send-"))
  cleanup.defer(() => rm(directory, { recursive: true, force: true }))
  result = await prove(directory)
} finally {
  await cleanup.disposeAsync()
}
console.log(JSON.stringify({ ...result, elapsedMs: Math.round(performance.now() - started) }, null, 2))
