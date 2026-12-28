import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import * as Schema from "effect/Schema"
import { expect, it } from "vitest"

const root = new URL("../", import.meta.url)
const read = (path: string) => readFile(new URL(path, root), "utf8")
const source = "https://github.com/kieler/elkjs/tree/0.12.2"

it("ships the exact installed elkjs 0.12.2 EPL license", async () => {
  const owned = await readFile(new URL("licenses/EPL-2.0.txt", root))
  const installed = await readFile(new URL("node_modules/elkjs/LICENSE.md", root))
  expect(owned.equals(installed)).toBe(true)
  expect(createHash("sha256").update(owned).digest("hex")).toBe(
    "637e81f4a1b6b4079535c499fca05e238cf7605c1ff5b76d60d7da7ce96700c9",
  )
})

it("includes the provider license, versioned source pointer and notices in the package", async () => {
  const pkg = Schema.decodeSync(
    Schema.fromJsonString(
      Schema.Struct({
        files: Schema.Array(Schema.String),
        dependencies: Schema.Struct({ elkjs: Schema.String }),
        sideEffects: Schema.Array(Schema.String),
        license: Schema.String,
      }),
    ),
  )(await read("package.json"))
  expect(pkg.license).toBe("MIT")
  expect(pkg.dependencies.elkjs).toBe("0.12.2")
  expect(pkg.files).toEqual([
    "dist/**/*.js",
    "dist/**/*.d.ts",
    "LICENSE",
    "THIRD_PARTY_NOTICES.txt",
    "licenses",
  ])
  expect(pkg.sideEffects).toContain("./dist/internal/elk-worker.js")
  expect(await read("LICENSE")).toContain(
    "MIT License\n\nCopyright (c) 2026 RadiantOps and Stephen Brian King",
  )
  expect((await read("licenses/elkjs-0.12.2-source.txt")).trim()).toBe(`Source code: ${source}`)
  const notice = await read("THIRD_PARTY_NOTICES.txt")
  const worker = await read("src/internal/elk-worker.ts")
  for (const text of [notice, worker]) {
    expect(text).toContain("elkjs 0.12.2")
    expect(text).toContain("Copyright (c) 2017 Kiel University and others")
    expect(text).toContain("EPL-2.0")
    expect(text).toContain("licenses/EPL-2.0.txt")
    expect(text).toContain(source)
  }
  expect(worker).toContain('import "elkjs/lib/elk-worker.min.js"')
})
