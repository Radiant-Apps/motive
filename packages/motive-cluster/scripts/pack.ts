import assert from "node:assert/strict"
import { existsSync, readdirSync, renameSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  compiler,
  lanes,
  compilerVersion,
  config,
  directory,
  execute,
  fresh,
  hash,
  inspectDeclarations,
  install,
  json,
  read,
  root,
  write,
} from "../../motive/scripts/compiler.ts"

const dir = fresh("motive-cluster-consumer")

// The rule for declarations has to refuse these, also in our own packages.
const planted = directory(join(dir, "planted"))
const refused = (path: string, own: boolean) => {
  write(join(planted, "planted.d.ts"), `export type { Registry } from "${path}"\n`)
  assert.throws(() => inspectDeclarations(planted, { own }), /Non-portable declaration: planted/, path)
}
for (const path of [
  "motive/internal/x",
  "motive/src",
  "motive/dist/x.js",
  "motive-storage/internal/x",
  "motive-cluster/internal",
])
  refused("@radiantops/" + path, true)
// An app's declarations have to stay free of the internal subpath.
refused("@radiantops/motive/internal", false)
refused("@radiantops/motive-storage/internal", false)

const bins = join(root, "../../node_modules/.bin")
const reports = []
const dependencies: Record<string, string> = { effect: "4.2.1", "@types/node": "26.6.12" }
for (const name of ["motive", "motive-storage", "motive-cluster"]) {
  const path = join(root, "..", name)
  const destination = directory(join(dir, name))
  // pnpm replaces workspace dependencies with their release versions.
  execute(path, ["pnpm", "pack", "--pack-destination", destination], join(destination, "pack.log"))
  const archives = readdirSync(destination).filter((f) => f.endsWith(".tgz"))
  assert.equal(archives.length, 1)
  const archive = join(destination, archives[0]!)
  const key = "@radiantops/" + name
  dependencies[key] = "file:" + archive
  const declarations = inspectDeclarations(join(path, "dist"), {
    own: true,
    cluster: name === "motive-cluster",
  })
  const publint = execute(
    path,
    [join(bins, "publint"), "--strict", archive],
    join(destination, "publint.log"),
  )
  const attw = execute(
    path,
    [join(bins, "attw"), "--profile", "esm-only", archive],
    join(destination, "attw.log"),
  )
  reports.push({
    name: key,
    sha256: hash(archive),
    bytes: statSync(archive).size,
    declarations: Object.keys(declarations).length,
    publint: publint.status,
    attw: attw.status,
  })
  console.log(key, "publint --strict and attw passed")
}

const consumer = directory(join(dir, "consumer"))
install(consumer, {
  name: "motive-cluster-consumer",
  type: "module",
  version: "1.0.0",
  private: true,
  dependencies,
})
const core = JSON.parse(read(join(consumer, "node_modules/@radiantops/motive/package.json"))).version
// Keep npm hoisting from making the transitive SQLite driver importable by the app.
const driver = join(consumer, "node_modules/@effect/sql-sqlite-node")
const nested = directory(join(consumer, "node_modules/@radiantops/motive-storage/node_modules/@effect"))
if (existsSync(driver)) renameSync(driver, join(nested, "sql-sqlite-node"))
assert.match(core, /^\d+\.\d+\.\d+(-[\w.]+)?$/)
const examples = []
for (const { name } of reports) {
  if (name === "@radiantops/motive") continue
  if (name === "@radiantops/motive-cluster")
    assert.equal(
      read(join(consumer, "node_modules", name, "OPERATIONS.md")),
      read(join(root, "../motive-cluster/OPERATIONS.md")),
    )
  const manifest = JSON.parse(read(join(consumer, "node_modules", name, "package.json")))
  assert(!JSON.stringify(manifest).includes("workspace:"))
  // Its declarations may name what the core doesn't support, so any other version could differ.
  assert.equal(manifest.peerDependencies["@radiantops/motive"], core)
  assert.deepEqual(Object.keys(manifest.exports), [".", "./internal"])
  // Every example is a program of its own. One that is only a part says "ts fragment".
  const blocks = read(join(consumer, "node_modules", name, "README.md"))
    .split("```ts\n")
    .slice(1)
  assert(blocks.length, name + " has no packed example")
  for (const [i, block] of blocks.entries()) {
    const module = name.split("/").at(-1) + (i ? "-" + (i + 1) : "")
    write(join(consumer, module + ".ts"), block.split("```")[0]!)
    examples.push(module)
  }
}
write(
  join(consumer, "app.ts"),
  `import { Effect, Layer, Schema } from "effect"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartInspect, StatechartStorage } from "@radiantops/motive-storage"
import { layerMemory, layerSingle } from "@radiantops/motive-cluster"

const storage = StatechartStorage.layerSqlite({ filename: ":memory:" })
export const live = layerSingle().pipe(Layer.provideMerge(storage))

const Save = Schema.TaggedStruct("Save", {})
const rules = Rules.of<typeof Draft>()
class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ extend }) => [
    extend(Rules.extension("Editor", ({ on }) => ({
      edges: [on(Save)],
      exports: { command: "Save" },
    }))),
  ])
}
const chart = Statechart.make(Draft, { accepts: [Save] })
const command: "Save" = chart.extensions.Editor.command
export const application = Effect.gen(function* () {
  const driver: Engine.Driver = yield* Engine.StatechartEngine
  const ops: Engine.Ops = yield* Engine.StatechartOps
  const inspect = yield* StatechartInspect
  yield* chart.register()
  yield* driver.start(chart.name, "42")
  const reply = yield* driver.send(chart.name, "42", { _tag: command })
  const row = yield* inspect.headCheckpoint({ chartName: chart.name, instanceId: "42" })
  const list = yield* ops.listParked(chart.name)
  if (reply.outcome !== "Handled" || row?.seq !== 2 || list.length) throw new Error("bad engine state")
}).pipe(Effect.provide(layerMemory()))
await Effect.runPromise(application)
`,
)
write(
  join(consumer, "smoke.mjs"),
  `import assert from "node:assert/strict"
import { createRequire } from "node:module"
const require=createRequire(import.meta.url)
for(const [name,key] of [["@radiantops/motive","Statechart"],["@radiantops/motive-cluster","layerSingle"],["@radiantops/motive-storage","StatechartStorage"]]){
  const runtime=await import(name)
  assert(runtime[key])
  assert.equal(require(name)[key],runtime[key])
  const hidden = name.endsWith("-storage") ? ["Database", "Heads", "Duties", "Steps", "projections"] : name.endsWith("-cluster") ? ["Mailbox"] : []
  for (const symbol of hidden) {
    assert(!(symbol in runtime))
    assert(!(symbol in require(name)))
    assert((await import(name+"/internal"))[symbol])
  }
  await assert.rejects(import(name+"/dist/index.js"),{code:"ERR_PACKAGE_PATH_NOT_EXPORTED"})
  assert.throws(() => require(name+"/dist/index.js"),{code:"ERR_PACKAGE_PATH_NOT_EXPORTED"})
}
`,
)
execute(consumer, ["node", "smoke.mjs"], join(consumer, "exports.log"))
const modes = ["NodeNext", "bundler"]
const versions: Record<string, string> = {}
for (const lane of lanes) {
  versions[lane] = compilerVersion(lane, consumer)
  for (const mode of modes) {
    const output = "app-" + lane + "-" + mode
    const project = config(consumer, mode, ["app.ts", ...examples.map((name) => name + ".ts")], output)
    // Both supported SQL adapters target Node. The core's browser-friendly
    // consumer fixture intentionally has an empty ambient types list.
    const file = join(consumer, project)
    const configFile = JSON.parse(read(file))
    configFile.compilerOptions.types = ["node"]
    json(file, configFile)
    execute(
      consumer,
      [...compiler[lane], "-p", project, "--pretty", "false"],
      join(consumer, lane + "-" + mode + ".log"),
    )
    inspectDeclarations(join(consumer, output))
    for (const name of ["app", ...examples]) {
      execute(
        consumer,
        ["node", output + "/" + name + ".js"],
        join(consumer, lane + "-" + mode + "-" + name + ".log"),
      )
    }
    console.log(versions[lane], mode, "application and all examples passed")
  }
}
json(join(process.env.ARTIFACTS ?? dir, "packages.json"), {
  packages: reports,
  consumer: {
    modes,
    examples,
    versions,
    ts6: true,
    ts7: true,
    effect: true,
    esm: true,
    require: true,
    privateSubpathsRejected: true,
  },
})
console.log("external consumer passed", modes)
