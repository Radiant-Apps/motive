import { layerResident } from "@radiantops/motive-browser"
import { Engine } from "@radiantops/motive/driver"
import { Effect, ManagedRuntime } from "effect"
import { IDBFactory as Simulated } from "fake-indexeddb"
import { sameHistory } from "../../../motive-cluster/test/stored-format/replay.js"
import { refuseProviderMove } from "../provider-move.js"
import { recordings, type Recorded } from "./cases.js"
import { answer, load, save, type Saved } from "./database.js"
import type { Job } from "./worker.js"

// The page of `real-browsers.ts`. Its first visit writes the databases. After the browser was closed and
// opened again, the second visit reads them, and their machines go on.

const files = Object.keys(recordings) as Job["file"][]
const runs = files.flatMap((file) => Object.keys(recordings[file]).map((run) => ({ file, run })))
const post = (path: string, value: unknown) => fetch(path, { method: "POST", body: JSON.stringify(value) })
const get = (path: string) => fetch(path).then((response) => (response.ok ? response.json() : undefined))

let faults = 0
const print = (text: string) => {
  const line = document.body.appendChild(document.createElement("pre"))
  line.textContent = text
  return line
}
async function check(what: string, test: () => Promise<void>) {
  const line = print(`… ${what}`)
  const begun = performance.now()
  let fault: string | undefined
  try {
    await test()
  } catch (cause) {
    faults++
    fault = cause instanceof Error ? `${cause.message}\n${cause.stack}` : String(cause)
  }
  line.textContent = fault === undefined ? `✓ ${what}` : `✗ ${what}\n${fault}`
  const seconds = ((performance.now() - begun) / 1000).toFixed(1)
  await post("/check", { what, fault, seconds })
}
/** Equal as text, so that the order of the properties counts too. */
function same(now: unknown, before: unknown) {
  const [a, b] = [JSON.stringify(now), JSON.stringify(before)]
  if (a === b) return
  let at = 0
  while (a[at] === b[at]) at++
  const near = (text: string) => text.slice(Math.max(0, at - 90), at + 90)
  throw new Error(`${near(a)}\ninstead of\n${near(b)}`)
}

/** Run a worker for this job. `visit` can use it before its machines are finished. */
function work(job: Job, visit = async (_worker: string) => {}) {
  const name = JSON.stringify(job)
  const channel = new BroadcastChannel(name)
  let timer: ReturnType<typeof setTimeout>
  return new Promise<string>((resolve, reject) => {
    channel.onmessage = ({ data }) => {
      if (data.ready) visit(name).then(() => channel.postMessage("go"), reject)
      else if (data.fault === undefined) resolve(data.value)
      else reject(new Error(data.fault))
    }
    timer = setTimeout(() => reject(new Error("The worker has not answered after a minute")), 60000)
    const worker = new SharedWorker("/worker.js", { type: "module", name })
    worker.onerror = () => reject(new Error("The worker cannot start"))
  }).finally(() => {
    clearTimeout(timer)
    // Nobody waits for this worker any more, whatever it still does.
    channel.postMessage("stop")
    channel.close()
  })
}
/** Read the history of the recorded machines as a tab of the app does. */
const readAsTab =
  ({ timelines }: Recorded) =>
  async (workerName: string) => {
    const tab = ManagedRuntime.make(layerResident({ workerUrl: "/worker.js", workerName }))
    try {
      await tab.runPromise(
        Effect.flatMap(Engine.StatechartEngine, (engine) => sameHistory(engine, timelines)),
      )
    } finally {
      await tab.dispose()
    }
  }

/** The primary keys of the rows in the order of each index. */
async function orders(factory: IDBFactory, name: string) {
  const db = await answer(factory.open(name))
  const found: Record<string, unknown> = {}
  for (const store of db.objectStoreNames) {
    const rows = db.transaction(store).objectStore(store)
    for (const index of rows.indexNames)
      found[`${store}.${index}`] = await answer(rows.index(index).getAllKeys())
  }
  db.close()
  return found
}

// Names that an app can give to its machines, and numbers at the limits.
const names = ["", " ", "10", "9", "a", "B", "é", "e\u0301", "ß", "\0", "a\0", "a\0b", "\u2028", "\ud7ff"]
const surrogates = ["\ue000", "\uffff", "😀", "\ud800", "\udc00", "\udfff\ud800"]
const numbers = [0, -1, 1, 0.1, 5e-324, 2 ** 53 - 1, 8.64e15, Number.MAX_VALUE, Infinity, -Infinity]
const keys = [...names, ...surrogates, "x".repeat(20000), ...numbers]
const codes = (value: string | number) =>
  typeof value === "number"
    ? String(value)
    : value.length > 99
      ? `${value.length} characters`
      : value.split("").map((unit) => unit.charCodeAt(0).toString(16))
async function writeOdd(factory: IDBFactory) {
  const opening = factory.open("odd", 1)
  opening.onupgradeneeded = () =>
    opening.result
      .createObjectStore("rows", { keyPath: ["namespace", "key"] })
      .createIndex("by_text", ["namespace", "text"])
  const db = await answer(opening)
  const rows = db.transaction("rows", "readwrite").objectStore("rows")
  for (const key of keys) await answer(rows.put({ namespace: "keys", key, text: `x${key}y` }))
  await answer(rows.put({ namespace: "large", key: 0, text: "é".repeat(4_000_000) }))
  db.close()
}
async function readOdd(factory: IDBFactory) {
  const db = await answer(factory.open("odd", 1))
  const rows = db.transaction("rows").objectStore("rows")
  const all: { key: string | number; text: string }[] = await answer(rows.getAll())
  const index = (await answer(rows.index("by_text").getAllKeys())) as [string, string | number][]
  db.close()
  return {
    rows: all.map(({ key, text }) => [codes(key), codes(text)]),
    index: index.map(([, key]) => codes(key)),
  }
}

async function write() {
  for (const file of files)
    await check(`The database of ${file}.json is stored as it is, in the same order`, async () => {
      const { database }: Recorded = await get(`/fixture/${file}.json`)
      const simulated = new Simulated()
      await load(simulated, "fixture", database)
      for (const run of Object.keys(recordings[file])) {
        const name = `fixture ${run}`
        await load(indexedDB, name, database)
        same(await save(indexedDB, name), database)
        same(await orders(indexedDB, name), await orders(simulated, "fixture"))
      }
    })
  await check("Unusual names, numbers and a large value are stored in the same order", async () => {
    const simulated = new Simulated()
    await writeOdd(simulated)
    await writeOdd(indexedDB)
    same(await readOdd(indexedDB), await readOdd(simulated))
  })
  await check("IndexedDB explains why a bound provider cannot move", () =>
    Effect.runPromise(refuseProviderMove(indexedDB)),
  )
  for (const file of files)
    await check(
      `A worker writes the history of ${file}.json and ends in the middle of its work`,
      async () => {
        const [first, ...rest] = Object.keys(recordings[file])
        const job: Job = { database: `own ${first}`, file, run: "record", recorded: "" }
        const recorded: Recorded = JSON.parse(await work(job))
        // It has said that it saves nothing more.
        same(await save(indexedDB, job.database), recorded.database)
        for (const run of rest) await load(indexedDB, `own ${run}`, recorded.database)
        await post(`/own/${file}.json`, recorded)
      },
    )
  if (faults) return
  const dumps: Record<string, Saved> = {}
  for (const { run } of runs)
    for (const from of ["fixture", "own"]) dumps[`${from} ${run}`] = await save(indexedDB, `${from} ${run}`)
  await post("/written", { dumps, odd: await readOdd(indexedDB) })
}

async function read(written: { readonly dumps: Record<string, Saved>; readonly odd: unknown }) {
  await check("Every database is the same after the browser was opened again", async () => {
    for (const [name, dump] of Object.entries(written.dumps)) same(await save(indexedDB, name), dump)
    same(await readOdd(indexedDB), written.odd)
  })
  const jobs = ["fixture", "own"].flatMap((from) =>
    runs.map(({ file, run }): Job => ({
      database: `${from} ${run}`,
      file,
      run,
      recorded: `/${from}/${file}.json`,
    })),
  )
  const next = async (): Promise<void> => {
    const job = jobs.shift()
    if (!job) return
    await check(`The machines of "${job.database}" go on`, async () => {
      const visit = job.run === "everything" ? readAsTab(await get(job.recorded)) : undefined
      await work(job, visit)
    })
    return next()
  }
  await Promise.all([next(), next()])
}

const written = await get("/written")
// What fails between the checks counts too.
await check(`Visit ${written ? 2 : 1} comes to its end`, () => (written ? read(written) : write()))
// The server also compares the recordings, so it has the last word.
const done = { visit: written ? 2 : 1, replays: 2 * runs.length, agent: navigator.userAgent }
print(await (await post("/done", done)).text())
