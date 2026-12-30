import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rm, rmdir, writeFile } from "node:fs/promises"
import { isBuiltin } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { rolldown, type Plugin, type OutputChunk } from "rolldown"
import { generatePlaygroundTypes } from "./generate-playground-types.ts"
import { duplicateTagDiagnostic } from "./marble-diagnostic.ts"
import { checkTypeChecks } from "./type-checks.ts"

const site = resolve(import.meta.dirname, "..")
const layoutEntry = import.meta.resolve("@radiantops/motive-layout-elkjs")
const monacoEntry = (name: string) => fileURLToPath(import.meta.resolve("monaco-editor/" + name))

// Include only the editor and TypeScript contributions. The same browser
// compiler that backs Monaco supplies the AST for chart lint and module emit.
function editorPlugin(): Plugin {
  const styles = new Map<string, string>()
  return {
    name: "playground-editor",
    resolveId(id: string) {
      if (id === "monaco-editor" || id === "typescript-ts6") return "\0playground:" + id
    },
    async load(id: string) {
      const path = (name: string) => JSON.stringify(monacoEntry(name))
      if (id === "\0playground:monaco-editor") {
        const editor = monacoEntry("editor/editor.main.js")
        const main = await readFile(editor, "utf8")
        // Preserve the installed editor's feature order without registering
        // every language, language server and worker in the distribution.
        const features = [...main.matchAll(/^import '((?:\.\/|\.\.\/(?:base|features)\/)[^']+)';/gmu)]
        return [
          ...features.map(([, file]) => "import " + JSON.stringify(resolve(dirname(editor), file!))),
          "export * from " + path("editor/editor.api.js"),
          "import " + path("languages/definitions/typescript/register.js"),
          "export * as typescript from " + path("languages/features/typescript/register.js"),
        ].join("\n")
      }
      if (id === "\0playground:typescript-ts6")
        return (
          "export { typescript as default } from " +
          path("languages/features/typescript/lib/typescriptServices.js")
        )
      if (!id.endsWith(".css")) return
      let css = await readFile(id, "utf8")
      if (css.includes("url(./codicon.ttf)")) {
        const font = await readFile(join(dirname(id), "codicon.ttf"))
        css = css.replace("url(./codicon.ttf)", "url(data:font/ttf;base64," + font.toString("base64") + ")")
      }
      styles.set(id, css)
      return { code: "", moduleType: "js", moduleSideEffects: "no-treeshake" }
    },
    // Rolldown no longer bundles CSS. Follow import order, independent of
    // filesystem read timing, and keep these styles out of the site shell.
    generateBundle() {
      const visited = new Set<string>()
      const ordered: string[] = []
      const visit = (id: string) => {
        if (visited.has(id)) return
        visited.add(id)
        for (const child of this.getModuleInfo(id)?.importedIds ?? []) visit(child)
        if (styles.has(id)) ordered.push(styles.get(id)!)
      }
      visit("\0playground:monaco-editor")
      if (!ordered.length) throw new Error("Missing editor styles")
      this.emitFile({ type: "asset", fileName: "playground-editor.css", source: ordered.join("\n") })
    },
  }
}

/** Put a hash of the content into a file's name, before its extension. */
function withHash(name: string, content: string | Uint8Array) {
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 8)
  return name.replace(/((?:\.ts)?\.\w+)$/u, "-" + hash + "$1")
}

// Resolve through the built packages, so registrations and the simulator
// share a single chart registry. Even tree-shaken Node imports must fail.
// Three must remain behind a dynamic import, even when the homepage preloads it.
export async function bundleBrowser(input: Readonly<Record<string, string>>) {
  const { files, names } = await browserBundle(input)
  const plain = new Map(Object.entries(names).map(([name, hashed]) => [hashed, name]))
  return new Map([...files].map(([name, code]) => [plain.get(name) ?? name, code]))
}

async function browserBundle(input: Readonly<Record<string, string>>) {
  const statics = new Map<string, OutputChunk>()
  const { files, names } = await bundle(input, [
    {
      name: "lazy-playground",
      resolveId(id: string) {
        if (/(?:^|\/)(?:monaco-editor|typescript-ts6|typescript|oxc-parser)(?:\/|$)/u.test(id))
          throw new Error("Editor dependency in eager browser bundle: " + id)
      },
    },
    {
      name: "lazy-site-dependencies",
      generateBundle(_, output) {
        for (const chunk of Object.values(output))
          if (chunk.type === "chunk") statics.set(chunk.fileName, chunk)
      },
    },
  ])
  const reached = new Set<string>()
  const visit = (name: string, page: boolean) => {
    if (reached.has(name)) return
    reached.add(name)
    const chunk = statics.get(name)!
    if (chunk.moduleIds.some((id) => /[\\/]three[\\/]/u.test(id)))
      throw new Error("3D dependency in eager browser bundle: " + name)
    if (page && chunk.moduleIds.some((id) => /[\\/]motive-browser[\\/]/u.test(id)))
      throw new Error("IndexedDB engine in eager browser bundle: " + name)
    chunk.imports.forEach((file) => visit(file, page))
  }
  for (const chunk of statics.values())
    if (chunk.name === "site" || chunk.facadeModuleId === join(site, "dist/lessons/migrations.js"))
      visit(chunk.fileName, true)
  for (const chunk of statics.values()) if (chunk.isEntry) visit(chunk.fileName, false)
  if (input.site === join(site, "dist/client/entry.js")) {
    const chunks = [...statics.values()]
    const owners = chunks.filter((chunk) => chunk.moduleIds.some((id) => /[\\/]xstate[\\/]/u.test(id)))
    const [comparison] = owners
    if (
      owners.length !== 1 ||
      !comparison?.isDynamicEntry ||
      !comparison.facadeModuleId?.endsWith(join("wave2f", "honest-comparison.js")) ||
      chunks.some((chunk) => chunk.imports.includes(comparison.fileName))
    )
      throw new Error("XState must only ship inside the lazy honest-comparison lesson.")
  }
  return { files, names, statics }
}

function machinePreloads(statics: Map<string, OutputChunk>) {
  const chunks = []
  for (const entry of ["mount", "scene/stage", "millEntry"]) {
    const path = join(site, "dist/machine", entry + ".js")
    const chunk = [...statics.values()].find((item) => item.facadeModuleId === path)
    if (!chunk) throw new Error("Missing machine chunk: " + entry)
    chunks.push(chunk)
  }
  return [
    ...new Set([...chunks.map((chunk) => chunk.fileName), ...chunks.flatMap((chunk) => chunk.imports)]),
  ]
}

async function bundle(input: Readonly<Record<string, string>>, plugins: Plugin[]) {
  const browser = await rolldown({
    input,
    plugins,
    platform: "browser",
    tsconfig: false,
    external(id) {
      if (id.startsWith("node:") || isBuiltin(id))
        throw new Error("Node dependency in browser bundle: " + id)
      return false
    },
    onLog(level, log, handler) {
      if (log.code === "UNRESOLVED_IMPORT") throw new Error(log.message)
      handler(level, log)
    },
  })
  try {
    const { output } = await browser.generate({
      format: "es",
      // A page can stay open across a release. A hash in every name keeps it from getting files of another build.
      entryFileNames: "[name]-[hash].js",
      chunkFileNames: "chunks/[name]-[hash].js",
      minify: true,
    })
    const files = new Map<string, string>()
    /** The name of each entry and stylesheet, by the name without its hash. */
    const names: Record<string, string> = {}
    for (const chunk of output) {
      if (chunk.type === "asset" && chunk.fileName.endsWith(".css")) {
        const css = Buffer.from(chunk.source).toString("utf8")
        names[chunk.fileName] = withHash(chunk.fileName, css)
        files.set(names[chunk.fileName]!, css)
        continue
      }
      if (chunk.type !== "chunk") throw new Error("Unexpected asset " + chunk.fileName)
      if (chunk.isEntry) names[chunk.name + ".js"] = chunk.fileName
      files.set(chunk.fileName, chunk.code)
    }
    for (const chunk of output) {
      if (chunk.type !== "chunk") continue
      for (const specifier of [...chunk.imports, ...chunk.dynamicImports]) {
        if (!files.has(specifier)) throw new Error("Unbundled browser import: " + specifier)
      }
    }
    return { files, names }
  } finally {
    await browser.close()
  }
}

// Old builds may predate the manifest. Only prune generated route documents,
// leaving unrelated files in a caller-supplied output directory intact.
async function pruneRoutes(dir: string): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true })
  let removed = 0
  for (const entry of entries) {
    const file = join(dir, entry.name)
    if (entry.isFile() && (entry.name === "index.html" || entry.name === "404.html")) {
      await rm(file)
      removed++
    } else if (entry.isDirectory() && entry.name !== "assets" && entry.name !== "playground-types") {
      if (await pruneRoutes(file)) {
        await rmdir(file)
        removed++
      }
    }
  }
  return removed > 0 && removed === entries.length
}

export async function buildSite({ outDir = join(site, "dist-site") } = {}) {
  const { getStaticRoutes, renderCrawlFiles, renderSiteDocument } = await import("../dist/server/render.js")
  const { buildSearchIndex } = await import("../dist/search/index.js")
  const { generateLlmsTxt } = await import("../dist/llms/generate.js")
  const { SiteRoute, walkthroughs } = await import("../dist/contracts.js")
  const { createSiteCatalog } = await import("../dist/data/catalog.js")
  const { SiteApp: app, siteShellStyles: extraCss } = await import("../dist/pages/SiteApp.js")
  const { makeWorkbenchSlotRenderer } = await import("../dist/workbench/LiveWorkbench.js")
  const { typeChecks } = await import("../dist/data/typeChecks.js")
  // The homepage quotes TypeScript. Nothing is written if it would misquote it.
  checkTypeChecks(typeChecks)
  const catalog = createSiteCatalog()
  // Serve the gallery on direct visits too. Its canonical URL stays in /docs.
  const routes = [...getStaticRoutes(catalog), walkthroughs.path]
  const index = buildSearchIndex(catalog)
  const { summary, full } = generateLlmsTxt(catalog)
  const lookdev = process.env.MOTIVE_SITE_LOOKDEV === "1"
  const {
    files,
    names: eager,
    statics,
  } = await browserBundle({
    site: join(site, "dist/client/entry.js"),
    "workbench-worker": join(site, "dist/workbench/worker.js"),
    "press-worker": join(site, "dist/machine/pressWorker.js"),
    "mill-worker": join(site, "dist/machine/millEntry.js"),
    ...(lookdev && { "marble-lookdev": join(site, "dist/lookdev/marble/page.js") }),
    "elk-worker": fileURLToPath(new URL("./internal/elk-worker.js", layoutEntry)),
  })
  const preloads = machinePreloads(statics)
  const { files: lazy, names: late } = await bundle(
    {
      "playground-editor": join(site, "dist/playground/PlaygroundEditor.js"),
      "playground-sandbox-worker": join(site, "dist/playground/sandboxWorker.js"),
      "monaco-editor-worker": monacoEntry("editor/editor.worker.js"),
      "monaco-ts-worker": monacoEntry("language/typescript/ts.worker.js"),
    },
    [editorPlugin()],
  )
  const rootDir = resolve(outDir)
  async function write(file: string, content: string | Uint8Array) {
    const destination = join(rootDir, file)
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, content)
    return {
      file,
      bytes: Buffer.byteLength(content),
      sha256: createHash("sha256").update(content).digest("base64"),
    }
  }
  // Keep the generated HTML and bundled third-party code out of source
  // checks and Git, including on repeat builds in a fresh checkout.
  if (rootDir === resolve(site, "dist-site")) await write(".gitignore", "*\n")
  if (!lookdev) await rm(join(rootDir, "_lookdev"), { recursive: true, force: true })
  await rm(join(rootDir, "assets/chunks"), { recursive: true, force: true })
  await rm(join(rootDir, "assets/machine"), { recursive: true, force: true })
  const names: Record<string, string> = { ...eager, ...late }
  // Names change with the content, so remove what an earlier build left here.
  for (const name of await readdir(join(rootDir, "assets")).catch(() => []))
    if (/\.(?:js|css|json)$/u.test(name)) await rm(join(rootDir, "assets", name))
  const { lessonId } = await import("../dist/lessons/curriculum.js")
  const canonicalRoutePath = (route: import("../dist/contracts.js").SiteRoute) => {
    if (route._tag === "DocsLesson") {
      const { section, slug } = route.params
      const lesson = catalog.getLesson(lessonId(route.params))
      if (lesson && (lesson.slug !== slug || lesson.sectionId !== section))
        return SiteRoute.DocsLesson.href({ params: { section: lesson.sectionId, slug: lesson.slug } })
    }
    if (route._tag !== "DocsSection") return undefined
    const landing = catalog.getLesson(
      catalog.curriculum.find(({ id }) => id === route.params.section)?.landing ?? "",
    )
    return landing
      ? SiteRoute.DocsLesson.href({ params: { section: landing.sectionId, slug: landing.slug } })
      : undefined
  }
  const canonicalRoutes = [
    ...new Set(
      routes
        .filter((path) => path !== "/404")
        .map((path) => {
          const parsed = SiteRoute.parse(path)
          return parsed._tag === "Some"
            ? (canonicalRoutePath(parsed.value) ?? SiteRoute.printPath(parsed.value))
            : path
        }),
    ),
  ]
  const origin = process.env.MOTIVE_SITE_ORIGIN
  const { robots, sitemap } = renderCrawlFiles(canonicalRoutes, origin)
  const assets = [
    await write("llms.txt", summary),
    await write("llms-full.txt", full),
    await write("robots.txt", robots),
    await write("sitemap.xml", sitemap),
  ]
  async function writeHashed(name: string, content: string | Uint8Array) {
    names[name] = withHash(name, content)
    assets.push(await write("assets/" + names[name], content))
  }
  await writeHashed("search-index.json", JSON.stringify(index))
  for (const [name, content] of new Map([...files, ...lazy])) {
    if (files.has(name) && lazy.has(name) && files.get(name) !== lazy.get(name))
      throw new Error("Conflicting browser assets: " + name)
    assets.push(await write("assets/" + name, content))
  }
  // The machine shows its own chart, and what TypeScript says about a duplicate tag.
  await writeHashed(
    "machine/marble-machine.ts.txt",
    await readFile(join(site, "src/machine/marbleMachine.ts"), "utf8"),
  )
  await writeHashed("machine/duplicate-tag.json", JSON.stringify(duplicateTagDiagnostic()))
  // The editor's declarations and the simulator refer to each other, so they share a directory with one hash.
  const typesDir = join(rootDir, "playground-types")
  await rm(typesDir, { recursive: true, force: true })
  const types = await generatePlaygroundTypes({
    outDir: rootDir,
    sandbox: join(rootDir, "assets", names["playground-sandbox-worker.js"]!),
  })
  const typesHash = createHash("sha256")
  const typesFiles = ["manifest.json", "sandbox.js", "sandbox.html", ...types.chunks]
  const typesContent = new Map<string, Buffer>()
  for (const file of typesFiles) {
    const content = await readFile(join(typesDir, file))
    typesContent.set(file, content)
    typesHash.update(file).update("\0").update(content).update("\0")
  }
  names["playground-types"] = "playground-types/" + typesHash.digest("hex").slice(0, 8)
  await rm(typesDir, { recursive: true })
  for (const [file, content] of typesContent)
    assets.push(await write(names["playground-types"] + "/" + file, content))
  for (const font of ["plus-jakarta-sans-var", "instrument-serif-italic", "jetbrains-mono-var"]) {
    const path = "assets/fonts/" + font + ".woff2"
    assets.push(await write(path, await readFile(join(site, path))))
  }
  for (const image of ["og-card.png", "apple-touch-icon.png"]) {
    const path = "assets/" + image
    assets.push(await write(path, await readFile(join(site, path))))
  }
  const monacoRoot = new URL("../../", import.meta.resolve("monaco-editor"))
  const hostNotices = await Promise.all(
    [
      "@effect/platform-node/LICENSE",
      "alchemy/LICENSE",
      "alchemy/NOTICE",
      "alchemy/THIRD_PARTY_LICENSES.md",
      "@alchemy.run/docker/LICENSE",
    ].map(
      async (file) =>
        file + "\n" + (await readFile(join(site, "../motive-alchemy/node_modules", file), "utf8")),
    ),
  )
  const notices = await readFile(new URL("../THIRD_PARTY_NOTICES.txt", layoutEntry), "utf8")
  const license = await readFile(new URL("LICENSE", monacoRoot), "utf8")
  const threeLicense = await readFile(new URL("../LICENSE", import.meta.resolve("three")), "utf8")
  assets.push(
    await write(
      "assets/THIRD_PARTY_NOTICES.txt",
      notices +
        "\nMonaco Editor 0.58.0\n" +
        license +
        "\nSee licenses/monaco-third-party.txt\n" +
        "\nthree.js 0.188.0\n" +
        threeLicense +
        "\n" +
        hostNotices.join("\n") +
        "\n" +
        (await readFile(join(site, "assets/THIRD_PARTY_NOTICES.txt"), "utf8")),
    ),
  )
  assets.push(
    await write(
      "assets/licenses/monaco-third-party.txt",
      await readFile(new URL("ThirdPartyNotices.txt", monacoRoot)),
    ),
  )
  for (const name of ["licenses/EPL-2.0.txt", "licenses/elkjs-0.12.2-source.txt"]) {
    assets.push(await write("assets/" + name, await readFile(new URL("../" + name, layoutEntry))))
  }
  await pruneRoutes(rootDir)
  if (lookdev) {
    const { renderMarbleDocument } = await import("../dist/lookdev/marble/document.js")
    await write(
      "_lookdev/marble-machine/index.html",
      renderMarbleDocument({ assetBase: "/assets", script: names["marble-lookdev.js"]! }),
    )
  }
  const pages = []
  const polarity = "light"
  const assetBase = "/assets"
  const renderWorkbench = makeWorkbenchSlotRenderer()
  for (const path of routes) {
    const parsed = SiteRoute.parse(path)
    if (parsed._tag !== "Some") throw new Error("Unrecognized route " + path)
    const route = parsed.value
    const props = {
      catalog,
      initialRoute: route,
      initialPolarity: polarity as "light",
      renderWorkbench,
      workbenchOwnsBar: true,
    }
    const canonicalPath = canonicalRoutePath(route)
    const document = await renderSiteDocument({
      app,
      props,
      route,
      polarity,
      assetBase,
      files: names,
      ...(origin && { origin }),
      extraCss,
      machinePreloads: preloads,
      ...(canonicalPath && { canonicalPath }),
    })
    const file = path === "/" ? "index.html" : path === "/404" ? "404.html" : path.slice(1) + "/index.html"
    pages.push({ path, ...(await write(file, document)) })
  }
  const manifest = {
    routes,
    files: names,
    assets,
    pages,
    searchRecords: index.records.length,
    declarations: types.metrics.total.files,
    typeChunks: types.chunks.length,
  }
  await write("manifest.json", JSON.stringify(manifest, null, 2) + "\n")
  return { rootDir, manifest }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { rootDir, manifest } = await buildSite()
  console.log(
    "Built " + manifest.pages.length + " pages and " + manifest.assets.length + " assets in " + rootDir,
    "\n" +
      manifest.searchRecords +
      " search records · " +
      manifest.declarations +
      " declarations in " +
      manifest.typeChunks +
      " chunks",
  )
}
