// From the repository root after pnpm run build: node packages/motive-browser/test/chromium-send.ts
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { EventEmitter, once } from "node:events"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { isBuiltin } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { isDeepStrictEqual } from "node:util"
import { Protocol } from "@radiantops/motive-browser/internal"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { Effect, ManagedRuntime, Schema } from "effect"
import { rolldown } from "rolldown"

import { channel, findChrome, type Send } from "../../../scripts/chromium.ts"
const chromeBin = await findChrome()
const started = performance.now()
const cleanup = new AsyncDisposableStack()
const host = "127.0.0.1"
const entry = (name: string) => join(import.meta.dirname, "vision-send-" + name + ".ts")

async function bundle(directory: string) {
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

async function serve(modules: Map<string, string>, port: number) {
  let generations = 0
  const app = createServer(({ url = "" }, response) => {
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
  return "http://" + host + ":" + (app.address() as import("node:net").AddressInfo).port + "/"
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

function launch(command: string, args: string[], stdio: import("node:child_process").StdioOptions) {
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

async function startServer(file: string, database: string, port = 0) {
  const { child, exited } = launch(
    process.execPath,
    [file, database, String(port)],
    ["ignore", "inherit", "inherit", "ipc"],
  )
  type Messages = {
    ready: { pid: number; head: number; port: number }
    acknowledge: { key: string; evidence: { editId: string }; commit: { id: string; seq: number } }
    dropped: { bytes: number; seq: number }
    origin: string
    seeded: string
    erased: string
    prepare: unknown
    stage: unknown
    submit: unknown
  }
  const messages: { kind: keyof Messages; value: unknown }[] = []
  child.on("message", (message: (typeof messages)[number]) => messages.push(message))
  const values = <K extends keyof Messages>(kind: K) =>
    messages.filter((m) => m.kind === kind).map((m) => m.value as Messages[K])
  const wait = <K extends keyof Messages>(kind: K, count = 1) =>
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

async function chromium(directory: string) {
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
  child.stderr!.on("data", (data) => {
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
  const retired = new Map<string, unknown[]>()
  const exceptions: string[] = []
  let reloads = 0
  cleanup.defer(async () => {
    if (ws.readyState === WebSocket.OPEN) {
      closeBrowser()
      await Promise.race([exited, delay(1500, undefined, { ref: false })])
    }
    ws.close()
  })
  const { call, close: closeBrowser } = channel(
    ws,
    (name, promise) => bounded(name, promise),
    () => stderr,
    ({ sessionId, method, params }) => {
      if (method === "Page.loadEventFired") {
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
    },
  )
  await bounded("CDP WebSocket", once(ws, "open"))

  async function attach(targetId: string) {
    const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true })
    const send: Send = (method, params) => call(method, params, sessionId)
    await send("Runtime.enable")
    const evaluate = async (expression: string) => {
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

  async function tab(url: string) {
    const { targetId } = await call("Target.createTarget", { url: "about:blank" })
    const { send, evaluate, sessionId } = await attach(targetId)
    await send("Page.enable")
    await send("Log.enable")
    async function load(reload: boolean) {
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

  async function worker(url: string) {
    const target = await until("SharedWorker target", async () =>
      (await targets()).find((t) => t.type === "shared_worker" && t.url === url + "worker.js"),
    )
    return attach(target.targetId)
  }

  async function retire(worker: Awaited<ReturnType<typeof attach>>, id: string) {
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
    return retired.get(worker.sessionId)![2]
  }
  return {
    version,
    tab,
    worker,
    retire,
    async terminate(worker: Awaited<ReturnType<typeof attach>>) {
      await call("Target.detachFromTarget", { sessionId: worker.sessionId })
      const { success } = await call("Target.closeTarget", { targetId: worker.targetId })
      assert(success)
      assert(!retired.has(worker.sessionId))
    },
    targets,
    exceptions,
    get reloads() {
      return reloads
    },
  }
}

function inspectSqlite(filename: string) {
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
    const receipts = yield* sql<{
      editId: string
      seq: number
    }>`SELECT json_extract(receipt_key,'$') AS editId,position_seq AS seq
      FROM ${db.table("receipts")} WHERE chart_name='Send' AND instance_id='thread' AND address='Submit' ORDER BY receipt_key`
    return { owing, staged, erased, transcript, receipts: receipts.map((row) => ({ ...row })) }
  })
  return () => runtime.runPromise(read)
}

function edit(editId: string, text: string) {
  return {
    edit: { editId, submission: "t/" + editId },
    text,
    contentDigest: createHash("sha256").update(text).digest("hex"),
  }
}
const A = edit("A", "private A")
const B = edit("B", "private B")
const changed = edit("A", "different material")
const staged = ({ edit, text }: typeof A) => ({ submission: edit.submission, text })
const submit = ({ edit, contentDigest }: typeof A) => ({
  instanceId: "thread",
  messageId: edit.editId,
  event: { _tag: "Submit", edit, contentDigest },
})
const rev1 = { revision: 1, paragraph: A.text }
const rev2 = { revision: 2, paragraph: B.text }
const receiptA = { editId: "A", seq: 2 }
const retiredA = { editId: "A", positionSeq: 2 }

const RecordedSend = Schema.Struct({
  clientId: Schema.NonEmptyString,
  op: Schema.Struct({
    op: Schema.Literal("Send"),
    messageId: Schema.optionalKey(Schema.String),
    event: Schema.Unknown,
  }),
})
type RecordedSend = typeof RecordedSend.Type
function recordedSends(value: unknown) {
  // Validate without projecting away any other fields of the original request.
  assert(Schema.is(Schema.Array(RecordedSend))(value))
  return value.toSorted((a: RecordedSend, b: RecordedSend) => a.clientId.localeCompare(b.clientId))
}

// Cross-check each stable client view against the actual persisted root and
// child. An empty draft must be encoded as None, never as an omitted field.
function checkCheckpoint(
  { seq, head }: { seq: number; head: { status: string; states: Record<string, { _tag: string }> } },
  state: { seq: number; draft: unknown; queue: unknown; retired: unknown; retryOffer: object | null },
) {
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

async function prove(directory: string) {
  const database = join(directory, "thread.sqlite")
  const { modules, file } = await bundle(directory)
  const first = await startServer(file, database)
  const url = await serve(modules, first.port)
  const chrome = await chromium(directory)
  const tabs = await Promise.all([chrome.tab(url), chrome.tab(url)])
  const [one, two] = [tabs[0].evaluate, tabs[1].evaluate] as const
  const both = (expression: string) => Promise.all(tabs.map((tab) => tab.evaluate(expression)))
  const locks = () =>
    two(
      "navigator.locks.query().then(({held}) => held.map(({name, mode}) => mode + ' ' + name.replace(/[^/]{36}$/, 'id')).sort())",
    )
  const tabLocks = ["exclusive motive-browser/tab/id", "exclusive motive-browser/tab/id"]
  // Each tab notices the end of a worker by getting its lock for a moment.
  const onlyTabLocks = () =>
    until("the worker's locks to go", async () => isDeepStrictEqual(await locks(), tabLocks))
  const checkWorker = async (
    worker: Awaited<ReturnType<typeof chrome.worker>>,
    generationId: string,
    recoveredSeq: number | null,
  ) => {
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
    return { ...actual, targetId: worker.targetId, retireAcks: undefined as unknown }
  }
  const send = async (tab: typeof one, expression: string) => {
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
  assert(due)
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

  first.child.send(observed[0]!.draft)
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
  const dueB = second.values("acknowledge")[1]!

  assert.equal(dueB.key, "t/B")
  assert.equal(dueB.evidence.editId, "B")
  const afterB = await drained()
  const seqB = afterB.receipts[1]?.seq
  assert(seqB !== undefined && seqB > due.commit.seq && seqB < dueB.commit.seq)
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
  // Withhold replies *after* IndexedDB commit. Drop all later frames so both
  // subscriptions must resume from the last cursor each tab actually saw.
  assert.equal((await one("proof.abrupt.start()")).outcome, "Started")
  await both("proof.abrupt.observe()")
  const observeThrough = (seqs: readonly number[]) =>
    until("both contiguous streams through " + seqs.at(-1), async () =>
      isDeepStrictEqual(await both("proof.abrupt.observed"), [seqs, seqs]),
    )
  await observeThrough([1])
  const worker3 = await chrome.worker(url)
  const gen3 = await checkWorker(worker3, "gen-3", completed[0].seq)
  await worker3.evaluate(`{
    const post = MessagePort.prototype.postMessage
    proof.lost = []
    MessagePort.prototype.postMessage = function(data, ...rest) {
      if (data.kind === "StreamFrame") return
      if (data.kind === "Response" && data.ok && ["Step", "Receipt"].includes(data.value?.kind)) {
        proof.lost.push(data.value)
        return
      }
      return post.call(this, data, ...rest)
    }
  }`)
  const lostReply = async (index: number) => {
    const reply: unknown = await until("committed reply " + index, () =>
      worker3.evaluate("proof.lost[" + index + "]"),
    )
    assert(Protocol.isWireSendReply(reply))
    return reply
  }
  const keyOne = one("proof.abrupt.send()")
  const committed = await lostReply(0)
  assert.equal(committed.kind, "Step")
  assert.equal(committed.committed, true)
  assert.equal(committed.position.seq, 2)
  const edit = two("proof.abrupt.edit()")
  const edited = await lostReply(1)
  assert.equal(edited.kind, "Step")
  assert.equal(edited.committed, true)
  assert.equal(edited.position.seq, 3)
  const keyTwo = two("proof.abrupt.send()")
  const duplicate = await lostReply(2)
  assert.equal(duplicate.kind, "Receipt")
  const { receipt } = duplicate
  assert.equal(receipt.key, "A")
  assert.equal(receipt.address, "SendDraft")
  assert.deepEqual(receipt.position, committed.position)
  assert.deepEqual(await both("proof.abrupt.observed"), [[1], [1]])
  const originals = recordedSends(await worker3.evaluate("proof.sends")).filter(
    (request) => request.op.messageId === "A",
  )
  assert.equal(originals.length, 2)
  assert.equal(new Set(originals.map((request: RecordedSend) => request.clientId)).size, 2)

  // No retire request, scope close or release of the worker's Web Locks.
  await chrome.terminate(worker3)
  const [left, right, uncertain] = await Promise.all([keyOne, keyTwo, edit])
  assert.deepEqual(left, receipt)
  assert.deepEqual(right, receipt)
  assert.equal(uncertain, "GenerationOutcomeUnknown")
  const worker4 = await chrome.worker(url)
  const gen4 = await checkWorker(worker4, "gen-4", completed[0].seq)
  assert.notEqual(gen4.targetId, gen3.targetId)
  assert.deepEqual(recordedSends(await worker4.evaluate("proof.sends")), originals)
  const saved = { seq: 3, draft: B, sent: [A] }
  assert.deepEqual(await both("proof.abrupt.read()"), [saved, saved])
  await observeThrough([1, 2, 3])
  assert.equal(await one("proof.abrupt.edit()"), "Handled")
  await observeThrough([1, 2, 3, 4])
  gen4.retireAcks = await chrome.retire(worker4, gen4.generationId)
  await onlyTabLocks()
  assert.deepEqual(chrome.exceptions, [])

  return {
    browser: chrome.version,
    tabs: tabs.length,
    reloads: chrome.reloads,
    workerGenerations: [gen1, gen2, gen3, gen4],
    abrupt: {
      receipt,
      uncertain,
      observed: await both("proof.abrupt.observed"),
      preservedDraft: saved.draft.edit.editId,
    },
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
