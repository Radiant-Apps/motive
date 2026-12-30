// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { Effect, Option } from "effect"
import { HtmlServer } from "effect/ui/html"
import ts from "typescript-ts6"
import { expect, it, onTestFinished, vi } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  filterReferenceEntries,
  referencePackages,
  searchReferenceSymbols,
} from "../src/demos/ReferenceExplorer.js"
import { apiReferenceData } from "../src/lessons/wave2f/apiReferenceData.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const packages = join(import.meta.dirname, "../..")

// Inspect the emitted syntax independently of the generator's checker. Loading
// the modules would also run the CLI and initialize host-only entry points.
function emittedNames(file: string, seen = new Set<string>()): Set<string> {
  const names = new Set<string>()
  if (seen.has(file)) return names
  seen.add(file)
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest)
  for (const node of source.statements) {
    if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause
      if (clause && ts.isNamespaceExport(clause)) names.add(clause.name.text)
      else if (clause) for (const item of clause.elements) names.add(item.name.text)
      else if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        for (const name of emittedNames(resolve(dirname(file), node.moduleSpecifier.text), seen))
          if (name !== "default") names.add(name)
      }
    } else if (ts.isExportAssignment(node)) names.add("default")
    else if (
      ts.canHaveModifiers(node) &&
      ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      if (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) names.add("default")
      else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) names.add(node.name!.text)
      else if (ts.isVariableStatement(node)) {
        for (const { name } of node.declarationList.declarations) {
          if (!ts.isIdentifier(name)) throw Error("Unexpected export " + name.getText(source))
          names.add(name.text)
        }
      }
    }
  }
  return names
}

it("matches runtime kinds against all 51 emitted JavaScript entry points", () => {
  expect(apiReferenceData.packages).toHaveLength(11)
  const checked = new Set<string>()
  for (const pkg of apiReferenceData.packages) {
    const dir = join(packages, pkg.name.slice("@radiantops/".length))
    const manifest: {
      name: string
      exports: Record<string, { import?: { default: string }; default: string }>
    } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    expect(manifest.name).toBe(pkg.name)
    for (const path of pkg.subpaths) {
      const entry = manifest.exports["." + path.specifier.slice(pkg.name.length)]!
      const names = emittedNames(join(dir, entry.import?.default ?? entry.default))
      const expected = path.symbols
        .filter(({ kind }) => kind !== "type" && kind !== "interface")
        .map(({ name }) => name)
      expect({ entry: path.specifier, runtime: [...names].sort() }).toEqual({
        entry: path.specifier,
        runtime: expected.sort(),
      })
      checked.add(path.specifier)
    }
  }
  expect(checked.size).toBe(51)
})

const catalog = createSiteCatalog()
async function render(path: string) {
  const initialRoute = Option.getOrThrow(SiteRoute.parse(path))
  const { html } = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute }))
  return new DOMParser().parseFromString(html, "text/html")
}

it("centers the active link once layout overflows, on mount and after navigation", async () => {
  await render("/docs/reference/overview")
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++id, callback)
    return id
  })
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key))
  function tick() {
    const queued = [...frames.values()]
    frames.clear()
    for (const callback of queued) callback(0)
  }
  const observers = new Map<Element, () => void>()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: () => void) {}
      observe(element: Element) {
        observers.set(element, this.callback)
      }
      disconnect() {
        for (const [element, callback] of observers)
          if (callback === this.callback) observers.delete(element)
      }
    },
  )
  const rail = document.createElement("div")
  onTestFinished(() => {
    rail.remove()
    vi.unstubAllGlobals()
  })
  rail.className = "ms-lesson-sidebar"
  const sections = document.createElement("motive-doc-sections")
  const first = document.createElement("a")
  const second = document.createElement("a")
  let height = 200
  Object.defineProperties(rail, {
    clientHeight: { value: 200 },
    scrollHeight: { get: () => height },
  })
  rail.getBoundingClientRect = () => new DOMRect(0, 60, 240, 200)
  first.getBoundingClientRect = () => new DOMRect(0, 760 - rail.scrollTop, 240, 20)
  second.getBoundingClientRect = () => new DOMRect(0, 410 - rail.scrollTop, 240, 20)
  sections.append(first, second)
  first.setAttribute("aria-current", "page")
  sections.dataset.path = "/docs/reference/overview"
  rail.append(sections)
  document.body.append(rail)
  for (const expected of [610, 260]) {
    if (expected === 260) {
      height = 200
      sections.dataset.path = "/docs/operations/incidents-and-parking"
      first.removeAttribute("aria-current")
      second.setAttribute("aria-current", "page")
    }
    tick()
    expect(observers.size).toBe(0)
    tick()
    expect(observers.has(rail)).toBe(true)
    height = 1000
    observers.get(rail)!()
    expect(rail.scrollTop).toBe(expected)
    expect(observers.size).toBe(0)
  }
  sections.dataset.path = "/docs"
  rail.remove()
  expect(frames.size).toBe(0)
})

it("renders both incident instruments on the server without the old host exercise", async () => {
  const page = await render("/docs/operations/incidents-and-parking")
  expect(page.querySelectorAll("[data-explorable]")).toHaveLength(2)
  expect(page.querySelector(".ms-lesson-stage, .ms-exercises")).toBeNull()
  expect(page.querySelectorAll(".ms-prose > section")).toHaveLength(6)
  expect(page.querySelector(".ms-lesson-intro .ms-eyebrow")).toBeNull()
  const copy = page.querySelector(".ms-lesson-article")!
  expect(copy.textContent).not.toMatch(/\u2014|the guides|\*\*/iu)
  for (const code of copy.querySelectorAll("code, pre")) code.remove()
  expect(copy.textContent).not.toMatch(/\bStatechart\b/u)
})

it("labels action groups, companion diagrams and reference links in the rendered guides", async () => {
  const engines = await render("/docs/run-and-observe/engines")
  const groups = engines.querySelectorAll('.ms-lesson-action-group[role="group"]')
  const labels = ["Action", "Failure mode"]
  expect([...groups].map((group) => group.getAttribute("aria-label"))).toEqual(labels)
  expect([...groups].map((group) => group.querySelector(".ms-lesson-group-label")?.textContent)).toEqual(
    labels,
  )
  const effect = await render("/docs/effect-ui/overview")
  expect(effect.querySelectorAll("[data-explorable]")).toHaveLength(3)
  expect(effect.querySelector(".ms-lesson-action-group, article .ms-eyebrow")).toBeNull()
  const routing = await render("/docs/recipes/nested-routing")
  expect(routing.querySelector('[data-page-layout="hub"]')).not.toBeNull()
  expect(routing.querySelector('[data-explorable="routing-lifetimes"]')).not.toBeNull()
  expect(routing.querySelector('[data-explorable="routing-hydration"]')).not.toBeNull()
  expect(routing.querySelector("article .ms-eyebrow")).toBeNull()
  expect(routing.querySelector(".ms-lesson-action-group")).toBeNull()
  const page = await render("/docs/reference/overview")
  expect(page.querySelector('[data-explorable="reference-symbol-explorer"]')).not.toBeNull()
  expect(
    page.querySelectorAll(".ms-applications, .ms-exercises, .ms-prose .ms-eyebrow, .ms-lesson"),
  ).toHaveLength(0)
  expect(page.querySelector("#explorer h2, article .ms-eyebrow, a[href='#explorer']")).toBeNull()
  expect(page.querySelector("article")?.textContent).not.toContain("—")
  expect(page.querySelector(".ref-lookups button")?.textContent).toBe("Statechart.make")
  expect(page.querySelectorAll(".ref-lookups button")).toHaveLength(4)
  expect(page.querySelector(".ref-summary .ref-more")?.textContent).toBe("Show all 51")
  expect(page.querySelectorAll(".ref-row .ref-safety")).toHaveLength(2)
  expect(page.querySelectorAll("#runtime-boundaries li")).toHaveLength(3)
  expect(page.querySelector(".ref-search input")?.getAttribute("placeholder")).toBe(
    "Search symbols, members, or subpaths",
  )
  expect(page.querySelectorAll("caption .ref-safety")).toHaveLength(51)
  const deprecated = page.querySelectorAll("#motive td [data-deprecated=true]")
  expect(deprecated).toHaveLength(5)
  for (const badge of deprecated)
    expect(badge.parentElement?.textContent).toContain("@radiantops/motive-lint")
  const pending = referencePackages[0]!.version === "0.1.2"
  expect(page.querySelector("#explorer > p")?.textContent).toContain(
    pending
      ? "992 direct exports in 0.1.2, 3 unreleased"
      : apiReferenceData.symbolCount + " direct exports",
  )
  const next = page.querySelectorAll("#motive td [data-deprecated=false]")
  expect(next).toHaveLength(pending ? 3 : 0)
  for (const badge of next) expect(badge.textContent).toBe("Next")
  const path = "@radiantops/motive-alchemy/client"
  expect(filterReferenceEntries({ browserSafe: true }).map((item) => item.specifier)).toContain(path)
  expect(searchReferenceSymbols("Resource.orderedSettlement")[0]?.name).toBe("Resource.orderedSettlement")
  expect(searchReferenceSymbols(path)[0]?.entry.specifier).toBe(path)
  for (const pkg of apiReferenceData.packages) {
    const section = page.getElementById(pkg.name.slice("@radiantops/".length))!
    expect(section.querySelector("h2")?.textContent).toBe(pkg.name + " (" + pkg.version + ")")
    const tables = section.querySelectorAll("table")
    expect(tables).toHaveLength(pkg.subpaths.length)
    for (const [index, entry] of pkg.subpaths.entries()) {
      const table = tables[index]!
      expect(table.querySelector("caption code")?.textContent).toBe(entry.specifier)
      expect(table.querySelector("caption")?.textContent).toContain(entry.runtime)
      const names = new Set(Array.from(table.querySelectorAll("td code"), (code) => code.textContent))
      for (const symbol of entry.symbols) {
        expect(names.has(symbol.name)).toBe(true)
        for (const member of "members" in symbol ? symbol.members : [])
          expect(names.has(member.name)).toBe(true)
      }
    }
  }
})
