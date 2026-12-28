import { spawnSync } from "node:child_process"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it, onTestFinished } from "vitest"

const source = fileURLToPath(new URL("../publish-release.ts", import.meta.url))

// Stands in for npm. The registry is a directory with one integrity file per published archive.
const npm = `#!/usr/bin/env node
const { createHash } = require("node:crypto")
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs")
const { basename, join } = require("node:path")
const [command, target, ...options] = process.argv.slice(2)
const registry = process.env.FAKE_REGISTRY
appendFileSync(join(registry, "calls"), command + "\\n")
const entry = (name) => join(registry, encodeURIComponent(name))
if (command === "view") {
  if (process.env.FAKE_OFFLINE) {
    console.log(JSON.stringify({ error: { code: "ENOTFOUND" } }))
    process.exit(1)
  }
  if (!existsSync(entry(target))) {
    console.log(JSON.stringify({ error: { code: "E404" } }))
    process.exit(1)
  }
  console.log(JSON.stringify(readFileSync(entry(target), "utf8")))
} else {
  const name = "@x/" + basename(target, ".tgz")
  if (name === process.env.FAKE_FAILURE) process.exit(1)
  if (options.includes("--dry-run")) process.exit(0)
  const tag = options.includes("--tag") ? options[options.indexOf("--tag") + 1] : "latest"
  appendFileSync(join(registry, "tags"), tag + "\\n")
  appendFileSync(join(registry, "log"), name + "\\n")
  const digest = createHash("sha512").update(readFileSync(target)).digest("base64")
  writeFileSync(entry(name + "@" + process.env.FAKE_VERSION), "sha512-" + digest)
}
`

const fixture = () => {
  const cwd = mkdtempSync(join(tmpdir(), "motive-publish-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const bin = join(cwd, "bin")
  const registry = join(cwd, "registry")
  const script = join(cwd, "scripts/publish-release.ts")
  const release = join(cwd, "release")
  for (const directory of [bin, registry, release, dirname(script)]) mkdirSync(directory)
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ type: "module" }))
  writeFileSync(join(bin, "package.json"), JSON.stringify({ type: "commonjs" }))
  copyFileSync(source, script)
  writeFileSync(join(bin, "npm"), npm)
  chmodSync(join(bin, "npm"), 0o755)
  const pack = (name: string, needs: Record<string, unknown>, note = "", version = "1.0.0") => {
    const source = join(cwd, "source", name)
    mkdirSync(join(source, "package"), { recursive: true })
    const manifest = { name: "@x/" + name, version, note, ...needs }
    writeFileSync(join(source, "package/package.json"), JSON.stringify(manifest))
    const result = spawnSync("tar", ["-czf", join(release, name + ".tgz"), "-C", source, "package"])
    expect(result.status).toBe(0)
  }
  // Alphabetical order would publish the two dependents first.
  const packAll = (version: string) => {
    for (const name of ["app", "core", "store", "site"]) {
      const manifest = join(cwd, "packages", name, "package.json")
      mkdirSync(dirname(manifest), { recursive: true })
      writeFileSync(manifest, JSON.stringify({ name: "@x/" + name, version, private: name === "site" }))
    }
    pack("app", { dependencies: { "@x/store": version, effect: "4.2.1" } }, "", version)
    pack("core", {}, "", version)
    pack("store", { peerDependencies: { "@x/core": version } }, "", version)
  }
  packAll("1.0.0")
  const run = (env: Record<string, string> = {}, ...options: string[]) =>
    spawnSync(process.execPath, [script, release, ...options], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: [bin, dirname(process.execPath), process.env.PATH].join(delimiter),
        FAKE_REGISTRY: registry,
        FAKE_VERSION: "1.0.0",
        ...env,
      },
    })
  const lines = (file: string) =>
    existsSync(join(registry, file)) ? readFileSync(join(registry, file), "utf8").trim().split("\n") : []
  return {
    release,
    pack,
    packAll,
    run,
    calls: () => lines("calls"),
    published: () => lines("log"),
    tags: () => lines("tags"),
  }
}

it("publishes dependencies first and continues after a partial failure", () => {
  const { run, published } = fixture()
  const stopped = run({ FAKE_FAILURE: "@x/store" })
  expect(stopped.status).toBe(1)
  expect(stopped.stderr).toContain("Publishing stopped at @x/store")
  expect(published()).toEqual(["@x/core"])
  const resumed = run()
  expect(resumed.stderr).toBe("")
  expect(resumed.status).toBe(0)
  expect(resumed.stdout).toContain("already published @x/core@1.0.0")
  expect(published()).toEqual(["@x/core", "@x/store", "@x/app"])
  expect(run().status).toBe(0)
  expect(published()).toHaveLength(3)
})

it("publishes nothing when a published version has different contents", () => {
  const { pack, run, published } = fixture()
  expect(run({ FAKE_FAILURE: "@x/app" }).status).toBe(1)
  pack("store", { peerDependencies: { "@x/core": "1.0.0" } }, "changed")
  const result = run()
  expect(result.status).toBe(1)
  expect(result.stderr).toContain("@x/store@1.0.0 is already published with different contents")
  expect(published()).toEqual(["@x/core", "@x/store"])
})

it("does not mistake a failed lookup for an unpublished version", () => {
  const { run } = fixture()
  const result = run({ FAKE_OFFLINE: "1" })
  expect(result.status).toBe(1)
  expect(result.stderr).toContain("Cannot look up @x/core")
})

it("publishes a candidate on the next tag and the release after it on latest", () => {
  const { packAll, run, published, tags } = fixture()
  packAll("1.0.0-rc.0")
  expect(run({ FAKE_VERSION: "1.0.0-rc.0" }).status).toBe(0)
  expect(tags()).toEqual(["next", "next", "next"])
  packAll("1.0.0")
  const release = run()
  expect(release.stdout).not.toContain("already published")
  expect(release.status).toBe(0)
  expect(published()).toHaveLength(6)
  expect(tags().slice(3)).toEqual(["latest", "latest", "latest"])
})

it("says that a dry run would publish", () => {
  const { run, published } = fixture()
  const result = run({}, "--dry-run")
  expect(result.status).toBe(0)
  expect(result.stdout.trim().split("\n")).toEqual([
    "would publish @x/core",
    "would publish @x/store",
    "would publish @x/app",
  ])
  expect(published()).toEqual([])
})

it("refuses a download that is not exactly this checkout before it contacts npm", () => {
  const { release, pack, run, calls } = fixture()
  const refuse = (difference: string) => {
    const result = run()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("The archives are not the packages of this checkout")
    expect(result.stderr).toContain(difference)
  }
  pack("extra", {})
  refuse("@x/extra@1.0.0")
  rmSync(join(release, "extra.tgz"))
  rmSync(join(release, "app.tgz"))
  refuse("@x/app@1.0.0")
  pack("app", {}, "", "1.0.1")
  refuse("@x/app@1.0.1")
  pack("app", {})
  pack("site", {})
  refuse("@x/site@1.0.0")
  expect(calls()).toEqual([])
})
