import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, extname, join } from "node:path"
import { Effect } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { publish, readRelease, type SiteObject } from "../../packages/motive-site/deploy/release.js"

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "motive-site-"))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  function write(file: string, text = "test") {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
    return {
      file,
      bytes: Buffer.byteLength(text),
      sha256: createHash("sha256").update(text).digest("base64"),
    }
  }
  const types = "playground-types/abcdef12"
  const page =
    '<link rel="canonical" href="https://motive.radiantops.com/"><script>theme()</script><script src="/assets/site-12345678.js"></script>'
  const files = {
    "playground-types": types,
    "workbench-worker.js": "workbench-worker-badca1c0.js",
    "press-worker.js": "press-worker-12345678.js",
    "playground-editor.js": "playground-editor-aa11bb22.js",
  }
  const assets = [
    write(types + "/sandbox.html"),
    write("llms.txt"),
    write("assets/site-12345678.js"),
    write("llms-full.txt", "Full guide"),
    write("robots.txt", "User-agent: *"),
    write("sitemap.xml", "<urlset/>"),
    write("assets/og-card.png", "card"),
    write(types + "/manifest.json"),
    write(types + "/sandbox.js"),
    write("assets/" + files["workbench-worker.js"]),
    write("assets/" + files["press-worker.js"]),
    write("assets/" + files["playground-editor.js"]),
  ]
  const pages = [write("index.html", page), write("404.html", page)]
  write("_lookdev/private/index.html")
  write("assets/old-01234567.js")
  function read() {
    write("manifest.json", JSON.stringify({ files, assets, pages }))
    return readRelease(root)
  }
  return { root, assets, pages, files, read, write, page }
}

it("pins verified bytes, uploads only manifest entries in order and revalidates all HTML", async () => {
  const { read, write, pages, assets } = fixture()
  const release = read()
  expect(release.themeHash).toBe(createHash("sha256").update("theme()").digest("base64"))
  const next = write("assets/site-12345678.js", "next")
  expect(read).toThrow(/Checksum mismatch/)
  assets[2] = next
  expect(read().version).not.toBe(release.version)
  const requests: SiteObject[] = []
  await Effect.runPromise(publish(release, (request) => Effect.sync(() => requests.push(request))))
  const types = new Map([
    [".html", "text/html; charset=utf-8"],
    [".txt", "text/plain; charset=utf-8"],
    [".xml", "application/xml; charset=utf-8"],
    [".png", "image/png"],
    [".json", "application/json"],
    [".js", "text/javascript; charset=utf-8"],
  ])
  const revalidated = ["assets/og-card.png", "llms-full.txt", "llms.txt", "robots.txt", "sitemap.xml"]
  expect(release.batches.other.map(({ Key }) => Key).sort()).toEqual(revalidated)
  expect(requests.find(({ Key }) => Key === "assets/site-12345678.js")?.Body.toString()).toBe("test")
  for (const { Key, Body, ContentType, CacheControl, ChecksumSHA256 } of requests) {
    expect(ChecksumSHA256).toBe(createHash("sha256").update(Body).digest("base64"))
    expect(ContentType).toBe(types.get(extname(Key)))
    expect(CacheControl).toBe(
      Key.endsWith(".html") || revalidated.includes(Key)
        ? "no-cache, must-revalidate"
        : "public, max-age=31536000, immutable",
    )
  }
  const uploaded = requests.map(({ Key }) => Key)
  expect(uploaded.slice(-3 - revalidated.length, -3).sort()).toEqual(revalidated)
  expect(uploaded.at(-3)).toBe("playground-types/abcdef12/sandbox.html")
  expect(uploaded.slice(-2).sort()).toEqual(["404.html", "index.html"])
  expect(uploaded.toSorted()).toEqual([...assets, ...pages].map(({ file }) => file).sort())
})

it.each(["llms.txt", "llms-full.txt", "robots.txt", "sitemap.xml", "assets/og-card.png"])(
  "rejects a manifest missing %s even if the file exists on disk",
  (name) => {
    const { assets, read } = fixture()
    assets.splice(
      assets.findIndex(({ file }) => file === name),
      1,
    )
    expect(read).toThrow("Missing " + name)
  },
)

it("never publishes HTML after a failed asset upload", async () => {
  const calls: string[] = []
  const failed = await Effect.runPromise(
    publish(fixture().read(), ({ Key }) => {
      calls.push(Key)
      return Key.endsWith("sandbox.js") ? Effect.fail("failed") : Effect.void
    }).pipe(Effect.flip),
  )
  expect(failed).toBe("failed")
  expect(calls.some((key) => key.endsWith(".html"))).toBe(false)
})

it("rejects traversal, hidden paths, symlinks, unsupported formats and unversioned bundles", () => {
  const { root, assets, read, write } = fixture()
  symlinkSync(join(root, "llms.txt"), join(root, "assets/link.txt"))
  write("private.txt")
  write("private.xml")
  for (const file of [
    "assets/../llms.txt",
    "assets/link.txt",
    "_lookdev/private/index.html",
    "assets/.hidden.txt",
    "assets/temp.exe",
    "private.txt",
    "private.xml",
    "assets/site.js",
    "assets/site-12345678.js",
  ]) {
    if (["assets/.hidden.txt", "assets/temp.exe", "assets/site.js"].includes(file)) write(file)
    assets.push({ file, bytes: 4, sha256: createHash("sha256").update("test").digest("base64") })
    expect(read).toThrow(file)
    assets.pop()
  }
})

it("refuses missing entries, incorrect lengths, the wrong origin or mismatched inline scripts", () => {
  const { assets, files, pages, page, write, read } = fixture()
  pages[0] = write("index.html", page.replace("motive.radiantops.com", "test.example.org"))
  expect(read).toThrow(/production origin/)
  pages[0] = write("index.html", page.replace("theme()", "other()"))
  expect(read).toThrow(/index.html/)
  pages[0] = write("index.html", page)
  write("llms.txt", "size changed")
  expect(read).toThrow(/llms.txt/)
  write("llms.txt")
  pages.pop()
  expect(read).toThrow(/404.html/)
  pages.push(write("404.html", page))
  assets.pop()
  expect(read).toThrow(/playground-editor/)
  assets.push(write("assets/" + files["playground-editor.js"]))
  assets.shift()
  expect(read).toThrow(/sandbox.html/)
})
