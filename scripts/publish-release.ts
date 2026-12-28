// Publish a directory of packed archives, dependencies first. Versions that npm already
// has are skipped when their contents match, so a failed run can be started again.
// The archives must be exactly the public packages of the checkout this script is in.
// A prerelease goes to the "next" tag. npm install keeps choosing the latest release.
// Usage: publish-release.ts <directory> [npm publish options]
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

const [directory, ...options] = process.argv.slice(2)
assert(directory, "Usage: publish-release.ts <directory> [npm publish options]")

interface Manifest {
  name: string
  version: string
  private?: boolean
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}
const packages = new Map<string, { archive: string; manifest: Manifest; integrity: string }>()
for (const file of readdirSync(directory).filter((name) => name.endsWith(".tgz"))) {
  const archive = resolve(directory, file)
  const task = spawnSync("tar", ["-xOf", archive, "package/package.json"], { encoding: "utf8" })
  assert.equal(task.status, 0, "Cannot read " + file + "\n" + task.stderr)
  const manifest: Manifest = JSON.parse(task.stdout)
  assert(!packages.has(manifest.name), "Two archives of " + manifest.name)
  const integrity = "sha512-" + createHash("sha512").update(readFileSync(archive)).digest("base64")
  packages.set(manifest.name, { archive, manifest, integrity })
}
const root = resolve(import.meta.dirname, "../packages")
const expected: Manifest[] = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => JSON.parse(readFileSync(resolve(root, entry.name, "package.json"), "utf8")))
const labels = (manifests: Manifest[]) =>
  manifests.map(({ name, version }) => name + "@" + version).sort((a, b) => a.localeCompare(b))
// Nothing has contacted npm yet. A stale, partial or mixed download stops here.
assert(packages.size > 0, "No archives in " + directory)
assert.deepEqual(
  labels([...packages.values()].map(({ manifest }) => manifest)),
  labels(expected.filter((manifest) => manifest.private !== true)),
  "The archives are not the packages of this checkout",
)

const ordered = new Set<string>()
function visit(name: string, path: string[] = []) {
  assert(!path.includes(name), "Dependency cycle: " + [...path, name].join(" -> "))
  const { dependencies, peerDependencies } = packages.get(name)!.manifest
  for (const key of Object.keys({ ...dependencies, ...peerDependencies }).sort())
    if (packages.has(key)) visit(key, [...path, name])
  ordered.add(name)
}
for (const name of [...packages.keys()].sort((a, b) => a.localeCompare(b))) visit(name)

function published(name: string, version: string): string | undefined {
  const task = spawnSync("npm", ["view", name + "@" + version, "dist.integrity", "--json"], {
    encoding: "utf8",
  })
  if (task.status === 0) return task.stdout.trim() ? JSON.parse(task.stdout) : undefined
  // Only a missing package means that this version is unpublished. Stop on any other failure.
  assert(task.stdout.includes('"E404"'), "Cannot look up " + name + "\n" + task.stdout + task.stderr)
  return undefined
}

// Compare every version before publishing any, so a mismatch leaves npm as it was.
const pending = []
for (const name of ordered) {
  const { manifest, integrity } = packages.get(name)!
  const existing = published(name, manifest.version)
  const label = name + "@" + manifest.version
  if (existing === undefined) pending.push(name)
  else if (existing === integrity) console.log("already published", label)
  else throw new Error(label + " is already published with different contents. Release a new version.")
}
const dryRun = options.includes("--dry-run")
for (const name of pending) {
  const { archive, manifest } = packages.get(name)!
  const tag = manifest.version.includes("-") ? ["--tag", "next"] : []
  const task = spawnSync(
    "npm",
    ["publish", archive, "--access", "public", "--ignore-scripts", ...tag, ...options],
    {
      stdio: "inherit",
    },
  )
  assert.equal(task.status, 0, "Publishing stopped at " + name + ". Run this job again to continue.")
  console.log(dryRun ? "would publish" : "published", name)
}
