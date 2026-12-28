import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const name = "@radiantops/motive-layout-elkjs"
const provider = name + "/LayoutElkjs"
assert.equal(typeof globalThis.Worker, "undefined")
let workers = 0
globalThis.Worker = class {
  constructor() {
    workers++
    throw new Error("Package import acquired a worker")
  }
}
try {
  const root = await import(name)
  const subpath = await import(provider)
  assert.deepEqual(Object.keys(root), ["LayoutElkjs"])
  assert.deepEqual(Object.keys(subpath), ["layer", "layerWith"])
  assert.equal(typeof subpath.layerWith, "function")
  assert.equal(root.LayoutElkjs, subpath)
  assert.equal(require(name), root)
  assert.equal(require(provider), subpath)
  assert.equal(workers, 0)
  console.log("import and require share both public entry points, no workers created")
} finally {
  delete globalThis.Worker
}

for (const file of [
  "internal/translate.js",
  "internal/selection.js",
  "internal/elk-worker.js",
  "dist/internal/elk-client.js",
]) {
  const path = name + "/" + file
  const error = { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" }
  await assert.rejects(import(path), error)
  assert.throws(() => require(path), error)
  console.log(path, "rejected by import and require")
}
