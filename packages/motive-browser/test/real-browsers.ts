// Do saved databases open and run in real browsers? From the repository root after `pnpm run build`:
//
//   MOTIVE_PLAYWRIGHT=<folder>/node_modules/playwright-core/index.mjs pnpm run browser:real
//
// It needs Playwright's Chromium, Firefox and WebKit. Add their names to run only some of them. Add `serve`
// to check another browser on this computer by hand. Then it needs no Playwright, and says what to do.
import { once } from "node:events"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { isBuiltin } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { text } from "node:stream/consumers"
import { pathToFileURL } from "node:url"
import { rolldown } from "rolldown"
import { differences } from "./stored-format/compare.ts"

const folder = join(import.meta.dirname, "stored-format")
const args = process.argv.slice(2)
const recordings = ["browser", "waiting"]
const fixtures = new Map<string, string>()
for (const file of recordings) fixtures.set(file, await readFile(join(folder, file + ".json"), "utf8"))

async function bundle() {
  const build = await rolldown({
    input: { page: join(folder, "page.ts"), worker: join(folder, "worker.ts") },
    platform: "browser",
    // The source aliases would give a second registry of charts beside that of the built packages.
    tsconfig: false,
    // The upgrades of the SQL store stand beside the shared charts, and need Node. Only Cluster runs them.
    plugins: [
      {
        name: "no-sql",
        resolveId: (id) => (id === "@radiantops/motive-storage" ? "\0sql" : undefined),
        load: (id) =>
          id === "\0sql" ? "export const StatechartMigration = { migrateTree() {} }" : undefined,
      },
    ],
    external(id) {
      if (isBuiltin(id)) throw new Error("Node dependency in browser bundle: " + id)
      return false
    },
    onLog(level, log, handler) {
      if (log.code === "UNRESOLVED_IMPORT") throw new Error(log.message)
      handler(level, log)
    },
  })
  const { output } = await build.generate({ format: "es", entryFileNames: "[name].js" })
  await build.close()
  return new Map(
    output.map((file) => {
      if (file.type !== "chunk") throw Error("Unexpected asset " + file.fileName)
      return ["/" + file.fileName, file.code] as const
    }),
  )
}

/** One server for each browser. It keeps what the first visit writes, for the second one to compare, and says
 * after each visit whether everything has passed. */
async function serve(modules: Map<string, string>, name: string) {
  const files = new Map([...fixtures].map(([file, recorded]) => [`/fixture/${file}.json`, recorded]))
  const visits: boolean[] = []
  const checks = new Set<string>()
  let failed = 0
  const compared = () =>
    [...fixtures].flatMap(([file, recorded]) =>
      differences(JSON.parse(files.get(`/own/${file}.json`)!), JSON.parse(recorded)),
    )
  const answer = async (
    request: import("node:http").IncomingMessage,
    response: import("node:http").ServerResponse,
  ) => {
    const { url = "", method } = request
    response.setHeader("Cache-Control", "no-store")
    if (method === "POST") {
      const body = await text(request)
      if (url === "/check") {
        const { what, fault, seconds }: { what: string; fault?: string; seconds: number } = JSON.parse(body)
        const again = checks.has(what) ? "\nThe page was opened twice in one visit. Start over." : ""
        checks.add(what)
        const failure = again + (fault === undefined ? "" : "\n" + fault)
        if (failure) failed++
        console.log(`${name}: ${failure ? "FAIL" : "ok  "} ${what} (${seconds} s)${failure}`)
      } else if (url === "/done") {
        const { visit, replays, agent } = JSON.parse(body)
        const last = visits.length === 1
        // Each visit has an outer check. Write also checks the odd keys and two operations per file.
        // Read checks the reopened databases and each replay. The page counts these in its list of cases.
        // Count a check here that you add to the page beside these.
        const expected = last ? 2 + replays : 2 + 2 * recordings.length
        const complete =
          visit === visits.length + 1 &&
          checks.size === expected &&
          files.has("/written") &&
          recordings.every((file) => files.has(`/own/${file}.json`))
        let found: string[] = []
        if (last && complete) {
          try {
            found = compared()
          } catch (error) {
            found = ["Cannot compare recordings: " + String(error)]
          }
        }
        checks.clear()
        for (const difference of found) console.log(`${name}: ${difference.slice(0, 1500)}`)
        const passed = complete && !failed && !found.length
        const result =
          `${failed} checks failed` +
          (!complete
            ? ", incomplete or unexpected visit"
            : last
              ? `, ${found.length} differences from the fixtures`
              : "")
        const next = last
          ? "All checks have passed: " + result
          : "Now quit the browser completely, open it again and come back to this address."
        const verdict = passed ? next : "FAILED: " + result
        console.log(`${name}: ${agent}\n${name}: ${verdict}`)
        visits.push(passed)
        response.end(verdict)
        app.emit("visit")
        return
      } else files.set(url, body)
      response.end()
      return
    }
    response.setHeader("Content-Type", modules.has(url) ? "text/javascript" : "text/html; charset=utf-8")
    if (url === "/")
      response.end(
        '<!doctype html><title>Motive</title><link rel="icon" href="data:,"><body><script type="module" src="/page.js"></script>',
      )
    else if (modules.has(url) || files.has(url)) response.end(modules.get(url) ?? files.get(url))
    else response.writeHead(404).end()
  }
  const app = createServer((request, response) => void answer(request, response))
  app.listen(0, "127.0.0.1")
  await once(app, "listening")
  return {
    address: `http://localhost:${(app.address() as import("node:net").AddressInfo).port}/`,
    /** Whether everything in this visit has passed. */
    async visited(count: number) {
      while (visits.length < count) await once(app, "visit")
      return visits[count - 1]
    },
    close: () => app[Symbol.asyncDispose](),
  }
}

const modules = await bundle()
if (args[0] === "serve") {
  const server = await serve(modules, "by hand")
  console.log("Open this in the browser to check: " + server.address)
  const passed = (await server.visited(1)) && (await server.visited(2))
  await server.close()
  if (!passed) process.exitCode = 1
} else {
  const file = process.env.MOTIVE_PLAYWRIGHT
  if (!file) throw new Error("Set MOTIVE_PLAYWRIGHT to the index.mjs of playwright-core")
  const playwright: Playwright = await import(pathToFileURL(file).href)
  const names = args.length ? args : ["chromium", "firefox", "webkit"]
  for (const result of await Promise.allSettled(names.map((name) => run(playwright, name))))
    if (result.status === "rejected") {
      console.error(result.reason)
      process.exitCode = 1
    }
}

type Playwright = Record<
  string,
  {
    launchPersistentContext(profile: string): Promise<{
      newPage(): Promise<{
        goto(url: string): Promise<unknown>
        waitForEvent(event: "pageerror", options: { timeout: number }): Promise<Error>
      }>
      close(): Promise<void>
    }>
  }
>
async function run(playwright: Playwright, name: string) {
  const profile = await mkdtemp(join(tmpdir(), "motive-" + name + "-"))
  const server = await serve(modules, name)
  let browser
  try {
    for (const visit of [1, 2]) {
      browser = await playwright[name]!.launchPersistentContext(profile)
      const page = await browser.newPage()
      const broken = page.waitForEvent("pageerror", { timeout: 180000 }).then((error) => {
        throw error
      })
      await page.goto(server.address)
      const passed = await Promise.race([server.visited(visit), broken])
      broken.catch(() => {})
      await browser.close()
      if (!passed) {
        process.exitCode = 1
        break
      }
    }
  } finally {
    await browser?.close()
    await server.close()
    await rm(profile, { recursive: true, force: true })
  }
}
