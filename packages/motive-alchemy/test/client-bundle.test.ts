import { isBuiltin } from "node:module"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"
import { rolldown } from "rolldown"

it("bundles the public client and its helpers without Node dependencies", async () => {
  const globals = [
    "Buffer",
    "process",
    "global",
    "require",
    "module",
    "exports",
    "__dirname",
    "__filename",
    "setImmediate",
    "clearImmediate",
  ]
  // Have the bundler mark free references, leaving local variables, strings
  // and unrelated object properties alone.
  const define = Object.fromEntries(
    globals.flatMap((name) => [
      [name, "__node_free_" + name],
      ["globalThis." + name, "__node_global_" + name],
    ]),
  )
  const bundle = await rolldown({
    input: fileURLToPath(import.meta.resolve("@radiantops/motive-alchemy/client")),
    platform: "browser",
    tsconfig: false,
    transform: { define },
    external(id) {
      if (id.startsWith("node:") || isBuiltin(id))
        throw new Error("Node dependency in client bundle: " + id)
      return false
    },
    onLog(level, log, handler) {
      if (log.code === "UNRESOLVED_IMPORT") throw new Error(log.message)
      handler(level, log)
    },
  })
  try {
    const { output } = await bundle.generate({ format: "es" })
    const modules: string[] = []
    expect(
      output.some((file) => file.type === "chunk" && file.isEntry && file.exports.includes("connect")),
    ).toBe(true)
    for (const file of output) {
      if (file.type !== "chunk") continue
      modules.push(...file.moduleIds)
      for (const name of [...file.imports, ...file.dynamicImports])
        expect(output.map((other) => other.fileName)).toContain(name)
      for (const [id, module] of Object.entries(file.modules)) {
        // Effect probes for optional facilities with browser fallbacks.
        // Only these two modules may use the guarded globalThis checks.
        let code = module.code ?? ""
        if (id.endsWith("/effect/dist/internal/effect.js"))
          code = code.replace(
            /__node_global_process\?\.(?:getBuiltinModule\?\.\("node:async_hooks"\)|hrtime)/g,
            "",
          )
        if (
          id.endsWith("/effect/dist/Scheduler.js") &&
          code.includes('typeof __node_global_setImmediate === "function"')
        )
          code = code.replace(/__node_global_(?:set|clear)Immediate\b/g, "")
        const found = code.match(/__node_(?:free|global)_\w+/g)
        if (found) throw new Error(id + " uses Node globals: " + found.join(", "))
      }
    }
    expect(modules).toContain(fileURLToPath(new URL("../dist/internal/limits.js", import.meta.url)))
  } finally {
    await bundle.close()
  }
})
