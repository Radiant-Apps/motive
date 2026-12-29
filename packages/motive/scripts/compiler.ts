import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

export const root = dirname(dirname(fileURLToPath(import.meta.url)))
export const read = (file: string) => readFileSync(file, "utf8")
export const write = (file: string, data: string | Uint8Array) => writeFileSync(file, data)
export const json = (file: string, value: unknown) => write(file, JSON.stringify(value, null, 2) + "\n")
export const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex")
export const compiler = {
  ts7: [process.execPath, join(root, "../../node_modules/typescript/bin/tsc")],
  effect: [join(root, "../../node_modules/.bin/effect-tsgo"), "tsc"],
  ts6: [
    process.execPath,
    "--max-old-space-size=4096",
    join(root, "../../node_modules/typescript-ts6/bin/tsc"),
  ],
}
export type Lane = keyof typeof compiler
export const lanes = Object.keys(compiler) as Lane[]
const versions = { ts7: "7.0.2", effect: "7.0.2+effect-tsgo.0.76.2", ts6: "6.0.3" }
export function compilerVersion(lane: Lane, dir: string) {
  assert(Object.hasOwn(compiler, lane), "Unknown compiler " + lane)
  const version = execute(
    root,
    [...compiler[lane], "--version"],
    join(dir, lane + ".version.log"),
  ).stdout.trim()
  assert.equal(version, "Version " + versions[lane])
  return version
}
export function execute(
  cwd: string,
  args: readonly string[],
  log: string,
  {
    failing = false,
    timeout = 240_000,
    env = {},
  }: { failing?: boolean; timeout?: number; env?: NodeJS.ProcessEnv } = {},
) {
  const start = performance.now()
  const task = spawnSync(args[0]!, args.slice(1), {
    cwd,
    encoding: "utf8",
    timeout,
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, ...env, NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  })
  const output = task.stdout + task.stderr
  write(log, output)
  json(log + ".json", {
    cwd,
    args,
    seconds: (performance.now() - start) / 1000,
    exit: task.status,
    signal: task.signal,
  })
  if (task.error) throw task.error
  if (task.signal || !Number.isInteger(task.status) || (!failing && task.status !== 0)) {
    console.error(output.slice(0, 3500))
    throw Error(`${basename(log)} exited ${task.status} (${task.signal})`)
  }
  return { output, status: task.status, stdout: task.stdout }
}
export function directory(path: string) {
  mkdirSync(path, { recursive: true })
  return path
}
export function fresh(kind: string) {
  const base = process.env.PROOF_DIR ? directory(resolve(process.env.PROOF_DIR)) : tmpdir()
  const path = mkdtempSync(join(base, kind + "-"))
  assert(!realpathSync(path).startsWith(realpathSync(root) + "/"), "Use a directory outside the library")
  console.log(kind, path)
  return path
}
export function coreWorkspace(dir: string, pkg = "motive") {
  const workspace = directory(join(dir, "workspace"))
  for (const path of new Set([
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    // pnpm checks every workspace patch even when its package is absent.
    "patches",
    "tsconfig.base.json",
    "tsconfig.json",
    "vitest.config.ts",
    "packages/motive",
    "packages/" + pkg,
  ])) {
    cpSync(join(root, "../..", path), join(workspace, path), {
      recursive: true,
      filter: (file) =>
        !["node_modules", "dist"].includes(basename(file)) && !file.endsWith(".tsbuildinfo"),
    })
  }
  execute(workspace, ["pnpm", "install", "--prefer-offline", "--frozen-lockfile"], join(dir, "install.log"))
  return workspace
}
export function copyFiles(folder: string, target: string, pattern: RegExp) {
  directory(target)
  for (const file of readdirSync(folder))
    if (pattern.test(file)) cpSync(join(folder, file), join(target, file))
}
export const strict = {
  ...JSON.parse(read(join(root, "../../tsconfig.base.json"))).compilerOptions,
  ...JSON.parse(read(join(root, "tsconfig.json"))).compilerOptions,
  plugins: [],
}
export function config(
  cwd: string,
  mode: string,
  inputs: readonly string[],
  output: string,
  negative = false,
) {
  const options = {
    ...strict,
    outDir: output,
    rootDir: ".",
    module: mode === "bundler" ? "ESNext" : "NodeNext",
    moduleResolution: mode,
    tsBuildInfoFile: output + ".tsbuildinfo",
    disableSourceOfProjectReferenceRedirect: true,
    ...(negative ? { noEmit: true } : {}),
  }
  const file = "tsconfig." + basename(output) + ".json"
  json(join(cwd, file), { compilerOptions: options, include: inputs })
  return file
}
export function pack(cwd: string, dir: string, name: string) {
  const run = execute(
    cwd,
    ["npm", "pack", "--json", "--pack-destination", dir],
    join(dir, name + ".pack.log"),
  )
  const [metadata]: [{ filename: string; size: number; files: { path: string }[] }] = JSON.parse(run.stdout)
  assert(
    metadata.files.every((f) =>
      /^(?:dist\/.*\.(?:c?js|d\.c?ts)|package\.json|README\.md|LICENSE)$/.test(f.path),
    ),
    "Archive contains unexpected files",
  )
  const path = join(dir, metadata.filename)
  return { path, sha256: hash(path), bytes: metadata.size }
}
export function install(
  cwd: string,
  manifest: { dependencies: Record<string, string>; [key: string]: unknown },
) {
  json(join(cwd, "package.json"), manifest)
  // The two local tarballs are new artifacts. First resolve their integrity, then install that exact lock.
  const resolve = ["npm", "install", "--package-lock-only", "--ignore-scripts"]
  const cached = execute(cwd, [...resolve, "--prefer-offline"], join(cwd, "resolve.log"), { failing: true })
  if (cached.status !== 0) {
    if (!cached.output.includes("ETARGET")) throw Error(cached.output)
    execute(cwd, [...resolve, "--prefer-online"], join(cwd, "refresh.log"))
  }
  execute(cwd, ["npm", "ci", "--prefer-offline"], join(cwd, "install.log"))
  for (const [key, spec] of Object.entries(manifest.dependencies)) {
    if (!spec.startsWith("file:")) continue
    const installed = join(cwd, "node_modules", key)
    assert.equal(realpathSync(installed), installed)
    assert(!existsSync(join(installed, "src")), "Consumer can see source")
    assert(existsSync(join(installed, "dist", "index.d.ts")))
  }
}
// Our own packages may name the core's "internal" subpath: an app can resolve it, because the core
// exports it, and each of these packages asks for exactly its own version of the core.
const internal = '"@radiantops/motive/internal"'
export function inspectDeclarations(cwd: string, { own = false, cluster = false } = {}) {
  const files = readdirSync(cwd, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.d\.c?ts$/.test(file),
  )
  assert(files.length)
  const bytes: Record<string, number> = {}
  for (const file of files) {
    const text = read(join(cwd, file))
    // Cluster pins its storage adapter to the same release. Application
    // declarations must stay independent of both internal entry points.
    const source = cluster ? text.replaceAll('"@radiantops/motive-storage/internal"', "") : text
    const paths = own ? source.replaceAll(internal, "") : source
    assert(
      !/(node_modules|\/Users\/|\/home\/|@radiantops\/[\w-]+\/(?:src|dist|internal)\b|PlacementNodeTypeId|\.\.\/src\/)/.test(
        paths,
      ),
      `Non-portable declaration: ${String(file)}`,
    )
    bytes[file] = Buffer.byteLength(text)
  }
  return bytes
}

/** Fields the mutation proofs read from Vitest's JSON reporter. */
export interface TestReport {
  numFailedTestSuites: number
  numPassedTests: number
  numFailedTests: number
  testResults: {
    name: string
    message: string
    assertionResults: {
      title: string
      fullName: string
      ancestorTitles: string[]
      status: string
      failureMessages: string[]
    }[]
  }[]
}
