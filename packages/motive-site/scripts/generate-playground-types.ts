import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { existsSync } from "node:fs"
import { gzipSync } from "node:zlib"

const site = resolve(import.meta.dirname, "..")
const packageDirs = [
  "packages/motive",
  "packages/motive-storage",
  "packages/motive-cluster",
  "packages/motive-rpc",
  "packages/motive-browser",
  "packages/motive-ui",
  "packages/motive-ui-effect",
  "packages/motive-workbench",
  "packages/motive-layout-elkjs",
  "packages/motive-lint",
  "packages/motive-alchemy",
  "node_modules/effect",
  "node_modules/@effect/sql-pg",
  "node_modules/@effect/sql-sqlite-node",
  "packages/motive-alchemy/node_modules/@effect/platform-node",
  "packages/motive-alchemy/node_modules/alchemy",
  "packages/motive-alchemy/node_modules/@alchemy.run/docker",
]
// Keep relative imports between declarations intact. Only public entry points
// are mapped by name. Bundler resolution handles dependency wildcard exports
// (including null exclusions) using the original package.json files.
function publicPaths(metadata: string, files: string[], root: string) {
  type Entry = { types?: string; default?: string }
  const {
    name,
    exports,
  }: { name: string; exports: Record<string, string | null | (Entry & { import?: string | Entry })> } =
    JSON.parse(metadata)
  const paths: Record<string, string[]> = {}
  for (const [key, conditions] of Object.entries(exports)) {
    if (key.includes("*") || !conditions || key === "./package.json") continue
    const entry = typeof conditions === "string" ? conditions : (conditions.import ?? conditions)
    const target =
      typeof entry === "string"
        ? entry
        : (entry.types ?? (typeof conditions === "string" ? undefined : conditions.types) ?? entry.default)
    if (typeof target !== "string") continue
    const declaration = target.replace(/\.js$/u, ".d.ts")
    if (!declaration.startsWith("./" + root + "/") || !files.includes(declaration.slice(root.length + 3))) {
      if (name.startsWith("@radiantops/")) throw new Error("Missing public declaration for " + name + key)
      continue
    }
    paths[name + key.slice(1)] = ["node_modules/" + name + declaration.slice(1)]
  }
  return paths
}

// The site's lazy bundle shares ESM chunks with Monaco. An opaque frame has
// no network privileges, so link that entry into one transferable module.
async function linkSandbox(input: string, directory: string) {
  const { rolldown } = await import("rolldown")
  const build = await rolldown({
    input,
    platform: "browser",
    tsconfig: false,
    // Classic blob workers have no import.meta.env or host environment.
    transform: { define: { "import.meta.env": "{}" } },
  })
  try {
    const { output } = await build.generate({
      format: "iife",
      name: "MotiveSandbox",
      minify: true,
      codeSplitting: false,
    })
    const [entry] = output
    if (
      output.length !== 1 ||
      entry.type !== "chunk" ||
      entry.imports.length ||
      entry.dynamicImports.length
    )
      throw new Error("Playground sandbox must be a standalone module")
    const { sandboxDocument } = await import("../dist/playground/sandboxFrame.js")
    await writeFile(join(directory, "sandbox.html"), sandboxDocument)
    await writeFile(join(directory, "sandbox.js"), entry.code)
  } finally {
    await build.close()
  }
}

const budget = 900_000
const prefix = '{"libraries":['
const suffix = "]}\n"
const overhead = Buffer.byteLength(prefix + suffix)

function encode(path: string, content: string) {
  const record = JSON.stringify({ path, content })
  if (Buffer.byteLength(record) + overhead <= budget) return record
  // Effect.d.ts fits on disk but exceeds the budget after JSON escaping.
  // Keep even this library atomic and preserve all of its documentation.
  const compressed = JSON.stringify({
    path,
    encoding: "gzip",
    content: gzipSync(content).toString("base64"),
  })
  if (Buffer.byteLength(compressed) + overhead > budget)
    throw new RangeError("Declaration exceeds the chunk budget: " + path)
  return compressed
}

export async function generatePlaygroundTypes({
  outDir = join(site, "dist-site"),
  repoRoot = resolve(site, "../.."),
  // Without the built simulator, write only the declarations.
  sandbox,
}: { outDir?: string | undefined; repoRoot?: string; sandbox?: string } = {}) {
  const root = join(outDir, "playground-types")
  const directory = join(root, "chunks")
  await mkdir(directory, { recursive: true })
  const packages = await Promise.all(
    packageDirs.map(async (dir) => {
      const location = join(repoRoot, dir)
      const metadata = await readFile(join(location, "package.json"), "utf8")
      const { name } = JSON.parse(metadata)
      const root = existsSync(join(location, "dist")) ? "dist" : "lib"
      const files = (await readdir(join(location, root), { recursive: true }))
        .filter((file) => file.endsWith(".d.ts"))
        .map((file) => file.replaceAll("\\", "/"))
        .sort()
      if (!files.length) throw new Error("Build declarations before generating types for " + name)
      return { location, metadata, name, files, root }
    }),
  )
  const paths: Record<string, string[]> = {}
  const chunks: string[] = []
  const total = { files: 0, bytes: 0 }
  const metrics = { total, packages: {} as Record<string, { files: number; bytes: number; root: string }> }
  const records: string[] = []
  let bytes = overhead
  async function flush() {
    const name = "chunk-" + String(chunks.length).padStart(3, "0") + ".json"
    await writeFile(join(directory, name), prefix + records.join(",") + suffix)
    chunks.push("chunks/" + name)
    records.length = 0
    bytes = overhead
  }
  async function add(path: string, content: string) {
    const record = encode(path, content)
    const size = Buffer.byteLength(record)
    if (bytes + size + (records.length ? 1 : 0) > budget) await flush()
    bytes += size + (records.length ? 1 : 0)
    records.push(record)
  }
  for (const { location, metadata, name, files, root: source } of packages.sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )) {
    const base = "file:///node_modules/" + name + "/"
    await add(base + "package.json", metadata)
    Object.assign(paths, publicPaths(metadata, files, source))
    const stats = { files: files.length, bytes: 0, root: source }
    for (const file of files) {
      const content = await readFile(join(location, source, file), "utf8")
      stats.bytes += Buffer.byteLength(content)
      await add(base + source + "/" + file, content)
    }
    metrics.packages[name] = stats
    total.files += stats.files
    total.bytes += stats.bytes
  }
  if (records.length) await flush()
  if (sandbox) await linkSandbox(sandbox, root)
  const manifest = { version: 2, chunks, metrics, paths }
  await writeFile(join(root, "manifest.json"), JSON.stringify(manifest) + "\n")
  const retained = new Set(chunks)
  for (const name of await readdir(directory)) {
    if (/^chunk-\d+\.json$/u.test(name) && !retained.has("chunks/" + name))
      await unlink(join(directory, name))
  }
  return manifest
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chunks, metrics } = await generatePlaygroundTypes({ outDir: process.argv[2] })
  console.log("Generated " + metrics.total.files + " declarations in " + chunks.length + " chunks")
}
