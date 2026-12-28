import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, realpathSync, statSync } from "node:fs"
import { extname, join } from "node:path"
import { Effect, Schema } from "effect"

export const domain = "motive.radiantops.com"
export const region = "us-east-1"

const metadata = new Set(["llms.txt", "llms-full.txt", "robots.txt", "sitemap.xml"])

const entry = Schema.Struct({
  file: Schema.String,
  bytes: Schema.Int.check(Schema.isGreaterThan(0)),
  sha256: Schema.NonEmptyString,
})
const manifest = Schema.Struct({
  assets: Schema.Array(entry),
  pages: Schema.Array(entry),
  files: Schema.Record(Schema.String, Schema.String),
})
const mime = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json"],
  [".txt", "text/plain; charset=utf-8"],
  [".xml", "application/xml; charset=utf-8"],
  [".webp", "image/webp"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
])

export interface SiteObject {
  readonly Key: string
  readonly Body: Buffer
  readonly ChecksumSHA256: string
  readonly ContentType: string
  readonly CacheControl: string
}

export type Release = ReturnType<typeof readRelease>

// Keep the verified bytes for the Action. A rebuild during a long CloudFront update
// must not substitute another release, and no file bodies belong in Alchemy state.
export function readRelease(directory: string) {
  const root = realpathSync(directory)
  function read(file: string) {
    assert(/^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/u.test(file), file)
    const path = join(root, file)
    assert.equal(realpathSync(path), path, file)
    assert(statSync(path).isFile(), file)
    return readFileSync(path)
  }
  const build = Schema.decodeSync(Schema.fromJsonString(manifest))(read("manifest.json").toString())
  assert(!build.files["marble-lookdev.js"], "Rebuild without lookdev assets")
  const immutable: SiteObject[] = []
  const other: SiteObject[] = []
  const sandbox: SiteObject[] = []
  const pages: SiteObject[] = []
  const seen = new Set<string>()
  const hash = createHash("sha256")

  function include({ file, bytes, sha256 }: typeof entry.Type, page: boolean) {
    assert(!seen.has(file), "Duplicate file " + file)
    seen.add(file)
    const ext = extname(file)
    const ContentType = mime.get(ext)
    assert(ContentType, file)
    const playground = file.startsWith("playground-types/")
    const hashed =
      !file.startsWith("assets/fonts/") &&
      !file.startsWith("assets/licenses/") &&
      (ext === ".js" || ext === ".css" || ext === ".json" || file.endsWith(".ts.txt")) &&
      /^assets\/.+-[\w-]{8}(?:\.ts)?\.\w+$/u.test(file)
    if (page) {
      assert(/^(?:404\.html|(?:[\w-]+\/)*index\.html)$/u.test(file) && !file.startsWith("_"), file)
    } else if (playground) {
      assert(/^playground-types\/[a-f0-9]{8}\/.+$/u.test(file), file)
      if (ext === ".html") assert.equal(file, build.files["playground-types"] + "/sandbox.html")
    } else {
      assert(file.startsWith("assets/") || metadata.has(file), file)
      assert(ext !== ".html", file)
      if ([".js", ".css", ".json"].includes(ext)) assert(hashed, "Needs a hash " + file)
    }
    const Body = read(file)
    assert.equal(Body.byteLength, bytes, file)
    assert.equal(createHash("sha256").update(Body).digest("base64"), sha256, "Checksum mismatch " + file)
    const lasting = (playground || hashed) && ext !== ".html"
    const CacheControl = lasting ? "public, max-age=31536000, immutable" : "no-cache, must-revalidate"
    hash.update(JSON.stringify([file, sha256, ContentType, CacheControl]))
    const batch = page ? pages : ext === ".html" ? sandbox : lasting ? immutable : other
    batch.push({ Key: file, Body, ChecksumSHA256: sha256, ContentType, CacheControl })
  }

  for (const file of build.assets) include(file, false)
  for (const file of build.pages) include(file, true)
  for (const file of [...metadata, "assets/og-card.png"]) assert(seen.has(file), "Missing " + file)
  const home = pages.find(({ Key }) => Key === "index.html")?.Body.toString()
  assert(
    home && home.includes(`<link rel="canonical" href="https://${domain}/">`),
    "Rebuild with the production origin",
  )
  const site = /src="\/(assets\/site-[\w-]{8}\.js)"/u.exec(home)?.[1]
  assert(site && seen.has(site), "Missing site bundle")
  for (const name of ["workbench-worker.js", "press-worker.js", "playground-editor.js"]) {
    const bundle = build.files[name]
    assert(bundle?.endsWith(".js") && seen.has("assets/" + bundle), "Missing " + name)
  }
  for (const name of ["sandbox.html", "sandbox.js", "manifest.json"]) {
    assert(seen.has(build.files["playground-types"] + "/" + name), "Missing " + name)
  }
  const missing = pages.find(({ Key }) => Key === "404.html")
  assert(missing, "Missing 404.html")
  const theme = /<script>([^]*?)<\/script>/u.exec(missing.Body.toString())?.[1]
  assert(theme, "Missing inline theme script")
  for (const { Key, Body } of pages) assert(Body.includes(`<script>${theme}</script>`), Key)
  return {
    themeHash: createHash("sha256").update(theme).digest("base64"),
    version: hash.digest("hex"),
    batches: { immutable, other, sandbox, pages },
  }
}

// Complete each batch before exposing documents which reference it. Never prune
// old keys, including the playground files used by an already open browser tab.
export const publish = Effect.fn("Site.publish")(function* <E, R>(
  release: Release,
  put: (object: SiteObject) => Effect.Effect<unknown, E, R>,
) {
  for (const batch of Object.values(release.batches)) {
    yield* Effect.forEach(batch, put, { concurrency: 8, discard: true })
  }
})
