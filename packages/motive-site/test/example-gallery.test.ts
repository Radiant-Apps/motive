// @vitest-environment happy-dom
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { Effect, Option } from "effect"
import { HtmlServer } from "effect/ui/html"
import { it, expect } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { finder } from "../src/demos/ExampleGalleryExplorable.js"
import { examples, matching } from "../src/demos/exampleGallery/catalog.js"
import { actions, readings, start, step } from "../src/demos/exampleGallery/preview.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"
import { WORKBENCH_SCENARIOS } from "../src/workbench/models.js"

const catalog = createSiteCatalog()
const path = "/docs/recipes/build-a-machine"

it("renders a working first frame and indexes the finder in both text exports and search", async () => {
  const initialRoute = Option.getOrThrow(SiteRoute.parse(path))
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute }))
  expect(page.failures).toEqual([])
  const dom = new DOMParser().parseFromString(page.html, "text/html")
  const article = dom.querySelector("main article")!
  expect(article.querySelector(".ms-eyebrow")).toBeNull()
  expect(article.textContent).not.toMatch(/—|0\.1\.2/u)
  expect(article.querySelector("section")?.id).toBe("finder")
  expect(article.querySelectorAll(".eg-list button")).toHaveLength(9)
  expect(article.querySelector(".eg-list")?.textContent).not.toContain(examples[0]!.proof)
  expect(article.querySelector('.eg label[for="eg-picker"]')?.textContent).toContain("9 of 9")
  expect(article.querySelector("select#eg-picker")).not.toBeNull()
  expect(article.querySelector('.eg a[href="#footprint"]')?.textContent).toContain("15")
  expect(article.querySelectorAll("#footprint tbody tr")).toHaveLength(15)
  expect(article.querySelectorAll('#runtimes a[href^="/workbench?scenario="]')).toHaveLength(4)
  expect(article.querySelector("#workbench-live")).toBeNull()
  expect(article.querySelector(".eg-list [aria-pressed=true]")?.getAttribute("data-command")).toBe("ticket")
  expect(article.querySelector(".eg-output")?.textContent).toContain("Option.none()")
  expect(article.querySelector(".eg-output")?.textContent).toContain("Unassigned")
  const { summary, full } = generateLlmsTxt(catalog)
  const body = buildSearchIndex(catalog).records.find((r) => r.href === path + "#finder")!.body
  for (const text of [finder.title, finder.outcome]) {
    expect(body).toContain(plainText(text))
    expect(summary).toContain(text)
    expect(full).toContain(text)
  }
  const links = new Set([...article.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")!))
  for (const item of examples) for (const href of Object.values(item.links)) links.add(href)
  expect(links).not.toContain("/playground?example=nested-routing-01")
  expect(links).toContain("/docs/recipes/nested-routing")
  const destinations = new Set([
    ...catalog.lessons.map((lesson) => "/docs/" + lesson.sectionId + "/" + lesson.slug),
    ...catalog.playgroundExamples.map((example) => "/playground?example=" + example.id),
    "/workbench",
    ...Object.keys(WORKBENCH_SCENARIOS).map((id) => "/workbench?scenario=" + id),
  ])
  for (const href of links) {
    if (!href.startsWith("/")) continue
    expect(SiteRoute.print(Option.getOrThrow(SiteRoute.parse(href)))).toBe(href)
    expect(destinations).toContain(href)
  }
})

it("filters by destination and keeps the tab preview separate from starter runtimes", () => {
  expect(matching("all")).toEqual(examples)
  expect(matching("simulator").map((e) => e.id)).toEqual(["ticket", "stuck-order", "call", "checkout"])
  expect(matching("workbench").map((e) => e.id)).toEqual(["incident", "desk", "send"])
  expect(matching("starter").map((e) => e.id)).toEqual(["browser-workbench", "ticket-alchemy"])
  for (const entry of matching("starter")) {
    expect(entry.links["GitHub Starter"]).toBe(
      "https://github.com/Radiant-Apps/motive/tree/main/starters/" + entry.id,
    )
    const directory = join(import.meta.dirname, "../../../starters", entry.id)
    const starter = entry.starter!
    for (const file of Object.values(starter.files)) expect(existsSync(join(directory, file))).toBe(true)
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"))
    expect({ ...manifest.dependencies, ...manifest.devDependencies }).toMatchObject(starter.packages)
    // The standalone projects are outside the site's composite TypeScript root.
    // Keep the compiled browser copies identical, apart from exposing the two projections.
    const local = entry.id === "browser-workbench" ? "browserTicket" : "serverTicket"
    const source = readFileSync(
      join(import.meta.dirname, "../src/demos/exampleGallery/" + local + ".ts"),
      "utf8",
    )
    expect(source.replace("export { banner, status }", "").trim()).toBe(
      readFileSync(join(directory, "src/ticket.ts"), "utf8").trim(),
    )
  }
  const checkout = readFileSync(
    join(import.meta.dirname, "../src/demos/exampleGallery/checkout.ts"),
    "utf8",
  )
  const compact = (text: string) => text.replaceAll(/\s+|,(?=\s*\))/gu, "")
  expect(compact(checkout)).toBe(compact(catalog.getPlaygroundExample("checkout")!.sourceCode))
})

const assign = 'Assign("Sam")'
const pause = 'Pause("waiting")'
const resolve = 'Resolve("fixed")'
const advance = "Advance 15m"

function drive(id: string, ...commands: string[]) {
  const initial = start(id)
  let preview = initial
  for (const command of commands) {
    expect(actions(preview).find((a) => a.label === command)?.enabled).toBe(true)
    const after = step(preview, command)
    expect(after.run.snapshot.seq).toBeGreaterThan(preview.run.snapshot.seq)
    preview = after
  }
  const reset = step(preview, "Reset")
  expect(reset.run.snapshot.seq).toBe(1)
  expect(readings(reset)).toEqual(readings(initial))
  expect(reset.run.snapshot.configuration).toEqual(initial.run.snapshot.configuration)
  return preview
}

it("handles both call states on the parent and confirms or declines the revised amount", () => {
  for (const sequence of [
    ["Connect", "Mute"],
    ["Connect", "Mute", "Unmute"],
  ]) {
    expect(drive("call", ...sequence, "HangUp").run.snapshot.configuration).toEqual(["", "Idle"])
  }
  const expensive = ["Submit($250)", "Revise($600)"]
  expect(readings(drive("checkout", ...expensive)).amount).toBe("$600")
  expect(drive("checkout", ...expensive, "Confirm").run.snapshot.configuration).toContain("Declined")
  expect(drive("checkout", ...expensive, "Revise($400)", "Confirm").run.snapshot.value).toEqual({
    amount: 400,
  })
})

it("reads the anchored banner and the starter's status and banner selections across history", () => {
  const paused = drive("ticket", assign, pause)
  expect(readings(paused).banner).toBe("Option.none()")
  expect(readings(paused).LastWorking).toContain("Assigned")
  expect(readings(step(paused, "Resume")).banner).toBe('Option.some({ id: "T-42", who: "Sam" })')
  expect(drive("ticket", assign, pause, "Resume", resolve).run.snapshot._tag).toBe("Done")
  const server = drive("ticket-alchemy", assign, 'Assign("Lee")', pause)
  expect(readings(server)).toMatchObject({ status: "Paused", banner: "Option.none()" })
  const working = step(server, "Resume")
  expect(readings(working)).toMatchObject({ status: "Working", banner: expect.stringContaining("Lee") })
  expect(readings(step(working, resolve)).status).toBe("Resolved")
})

it.each(["browser-workbench", "incident"])("keeps the Review clock through Pause in %s", (id) => {
  const assigned = drive(id, assign)
  const paused = step(assigned, pause)
  expect(paused.run.snapshot.timers).toEqual(assigned.run.snapshot.timers)
  expect(readings(paused).Review).toContain("+15m")
  const fired = drive(id, assign, pause, advance)
  expect(readings(fired).Review).toContain("+30m")
  const resolved = step(step(fired, "Resume"), resolve)
  expect(resolved.run.snapshot._tag).toBe(id === "incident" ? "Running" : "Done")
})

it("updates monitoring in place after resolving an incident", () => {
  const monitoring = drive("incident", assign, resolve, "Sample")
  expect(readings(monitoring).samples).toBe("1")
})

it("restores independent placements and preserves a submission key across a lost reply", () => {
  const desk = drive("desk", "Legal/Approve", pause)
  expect(readings(desk).LastReview).toContain("Approved")
  expect(
    drive("desk", "Legal/Approve", pause, "Resume", "Editorial/Approve").run.snapshot.configuration,
  ).toContain("Published")
  const retry = drive("send", "EditDraft", 'Submit("draft-A")', "DropReply", "Retry")
  expect(readings(retry)).toMatchObject({
    key: '"draft-A"',
    attempt: "2",
    RetryDeadline: expect.stringContaining("+10m"),
  })
  expect(step(retry, "Confirm").run.snapshot.value).toMatchObject({ key: "draft-A", attempt: 2 })
})

it("reports the actual deadlock witness and checks the repair afresh", () => {
  const broken = start("stuck-order")
  expect(broken.report).toMatchObject({
    status: "Violated",
    verdict: "Deadlock found: Payment.Paid + Stock.SoldOut",
    trace: 'Charge.Done → Reserve.Error("SoldOut")',
  })
  const repaired = step(broken, "Refund")
  expect(repaired.report).toMatchObject({ status: "Passed", verdict: "Passed: 0 deadlocks" })
  expect(step(repaired, "Refund").report?.status).toBe("Violated")
})
