import assert from "node:assert/strict"

/** Spread adjacent cases across runners, keeping each control, fault and restoration together. */
export function shard<T>(cases: readonly T[], args: readonly string[]) {
  if (!args.length) return cases
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(args[1] ?? "")
  assert(args.length === 2 && args[0] === "--shard" && match, "Expected --shard index/count")
  const index = Number(match[1])
  const count = Number(match[2])
  assert(index <= count && count <= cases.length, "Invalid or empty shard")
  return cases.filter((_, i) => i % count === index - 1)
}

// The disposable Postgres server only affects tests that use the shared backend.
// Follow local test helpers as well as direct imports, across package boundaries.
if (import.meta.main) {
  const { execFileSync } = await import("node:child_process")
  const { globSync, readFileSync } = await import("node:fs")
  const { dirname, join } = await import("node:path")
  const { default: ts } = await import("typescript-ts6")
  const [mode, ...args] = process.argv.slice(2)
  assert.equal(mode, "--postgres")
  const files = globSync(["packages/*/test/**/*.ts", "scripts/test/**/*.ts"])
  const dependents = new Map<string, string[]>()
  for (const file of files) {
    const { importedFiles } = ts.preProcessFile(readFileSync(file, "utf8"), true, true)
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith(".")) continue
      const dependency = join(dirname(file), fileName.replace(/\.[jt]s$/, "") + ".ts")
      const importers = dependents.get(dependency)
      if (importers) importers.push(file)
      else dependents.set(dependency, [file])
    }
  }
  const consumers = new Set(["packages/motive-storage/test/backend.ts"])
  for (const file of consumers) {
    for (const importer of dependents.get(file) ?? []) consumers.add(importer)
  }
  const tests = [...consumers].filter((file) => file.endsWith(".test.ts")).sort()
  assert(tests.length, "No PostgreSQL tests found")
  const selected = shard(tests, args)
  console.log("PostgreSQL tests:", selected)
  execFileSync("pnpm", ["exec", "vitest", "run", "--maxWorkers=2", ...selected], { stdio: "inherit" })
}
