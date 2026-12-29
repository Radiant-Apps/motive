import { readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { format } from "oxfmt"
import ts from "typescript-ts6"

const environments: Record<string, string> = {
  motive: "Browser & host",
  "motive-storage": "SQL host",
  "motive-cluster": "Cluster runner",
  "motive-rpc": "Client & RPC host",
  "motive-browser": "Tab & SharedWorker",
  "motive-ui": "Browser & host",
  "motive-ui-effect": "Browser & SSR",
  "motive-layout-elkjs": "Browser worker",
  "motive-workbench": "Browser & SSR",
  "motive-lint": "Node tooling",
  "motive-alchemy": "Deployment host",
}

function environment(directory: string, path: string) {
  if (directory === "motive-alchemy" && (path === "." || path === "./contracts"))
    return "Portable descriptor"
  if (directory === "motive-alchemy" && path === "./client") return "Browser & host"
  if (directory === "motive-lint" && path === "./config") return "Configuration data"
  if (directory === "motive-lint" && path === "./graph") return "Browser & host"
  if (path === "./testing") return "Test host"
  if (path === "./driver") return "Engine adapter"
  return environments[directory]
}

// Resolve stars against JavaScript only. Normal NodeNext resolution would
// silently substitute a sibling .d.ts, including the very types we must exclude.
function runtimeExports(entries: Map<string, string>) {
  const options = { allowJs: true, noLib: true, noEmit: true, types: [], module: ts.ModuleKind.NodeNext }
  const host = ts.createCompilerHost(options)
  host.fileExists = (file) => !file.endsWith(".ts") && ts.sys.fileExists(file)
  const program = ts.createProgram([...entries.values()], options, host)
  const checker = program.getTypeChecker()
  return (specifier: string) => {
    const file = program.getSourceFile(entries.get(specifier)!)
    const module = file && checker.getSymbolAtLocation(file)
    if (!file || !module) throw Error("Build before generating the reference. Missing JS for " + specifier)
    return new Set(checker.getExportsOfModule(module).map((symbol) => symbol.getName()))
  }
}

// A type-only star forwards the original symbols without an alias node.
function typeOnlyStars(checker: ts.TypeChecker, file: ts.SourceFile) {
  const erased = new Set<ts.Symbol>()
  for (const statement of file.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.isTypeOnly || statement.exportClause) continue
    const source = checker.getSymbolAtLocation(statement.moduleSpecifier!)
    if (!source) throw Error("Unresolved type export in " + file.fileName)
    for (const symbol of checker.getExportsOfModule(source)) erased.add(symbol)
  }
  return erased
}

function symbolKind(
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  runtime: Set<string>,
  erased: Set<ts.Symbol>,
) {
  const flags = ts.SymbolFlags
  let typeOnly = erased.has(symbol)
  const visited = new Set<ts.Symbol>()
  let target = symbol
  while (target.flags & flags.Alias && !visited.has(target)) {
    visited.add(target)
    if (
      target.declarations?.some(
        (node: ts.Node) => ts.isTypeOnlyExportDeclaration(node) || ts.isTypeOnlyImportDeclaration(node),
      )
    )
      typeOnly = true
    target = checker.getImmediateAliasedSymbol(target) ?? checker.getAliasedSymbol(target)
  }
  if (typeOnly || !runtime.has(symbol.getName()))
    return target.flags & flags.Interface ? "interface" : "type"
  if (target.flags & flags.Module) return "namespace"
  if (target.flags & flags.Class) return "class"
  if (target.flags & flags.Function) return "function"
  if (target.flags & flags.Enum) return "enum"
  if (target.flags & flags.Value) return "value"
  if (target.flags & flags.Interface) return "interface"
  return "type"
}

const output = "packages/motive-site/src/lessons/wave2f/apiReferenceData.ts"
export async function generateApiReference({ repoRoot }: { repoRoot: string }) {
  const files = new Map<string, string>()
  const entries = new Map<string, string>()
  const packages = Object.keys(environments).map((directory) => {
    const dir = resolve(repoRoot, "packages", directory)
    const { name, description, version, exports } = JSON.parse(
      readFileSync(join(dir, "package.json"), "utf8"),
    )
    const subpaths = Object.keys(exports)
      .filter((key) => !["./package.json", "./internal"].includes(key) && !key.includes("*"))
      .sort()
      .map((key) => {
        const types = exports[key].import?.types ?? exports[key].types
        if (!types?.startsWith("./dist/") || !types.endsWith(".d.ts"))
          throw Error("Missing declarations for " + name + key)
        const specifier = name + key.slice(1)
        const js = exports[key].import?.default ?? exports[key].default
        if (!js?.startsWith("./dist/") || !js.endsWith(".js"))
          throw Error("Missing JavaScript entry for " + specifier)
        entries.set(specifier, join(dir, js))
        files.set(specifier, join(dir, types))
        return {
          specifier,
          environment: environment(directory, key),
          stability: key === "./driver" || key === "./experimental" ? key.slice(2) : "public",
          symbols: [] as { name: string; kind: string }[],
        }
      })
    return { name, version, description, subpaths }
  })
  const program = ts.createProgram([...files.values()], {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
    types: [],
    noEmit: true,
  })
  const checker = program.getTypeChecker()
  const exportsFor = runtimeExports(entries)
  let symbolCount = 0
  for (const path of packages.flatMap((pkg) => pkg.subpaths)) {
    const file = program.getSourceFile(files.get(path.specifier)!)
    const module = file && checker.getSymbolAtLocation(file)
    if (!file || !module) throw Error("Build before generating the reference. Missing " + path.specifier)
    const runtime = exportsFor(path.specifier)
    const erased = typeOnlyStars(checker, file)
    path.symbols = checker
      .getExportsOfModule(module)
      .map((symbol) => ({ name: symbol.getName(), kind: symbolKind(checker, symbol, runtime, erased) }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    symbolCount += path.symbols.length
  }
  const data = { packageCount: packages.length, subpathCount: files.size, symbolCount, packages }
  const source =
    "// Generated by scripts/generate-api-reference.ts --write after pnpm run build.\n" +
    "export const apiReferenceData = " +
    JSON.stringify(data) +
    " as const\n"
  const result = await format(output, source, { semi: false, printWidth: 108 })
  if (result.errors.length) throw Error(JSON.stringify(result.errors))
  return result.code
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = resolve(import.meta.dirname, "../../..")
  const code = await generateApiReference({ repoRoot })
  if (process.argv.includes("--write")) writeFileSync(join(repoRoot, output), code)
  else process.stdout.write(code)
}
