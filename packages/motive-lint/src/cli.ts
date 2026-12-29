#!/usr/bin/env node
import { realpathSync } from "node:fs"
import { fileURLToPath } from "node:url"
import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import * as NodeServices from "@effect/platform-node/NodeServices"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Runtime from "effect/Runtime"
import * as Schema from "effect/Schema"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import manifest from "../package.json" with { type: "json" }
import { fixChartStyle, type ChartStyleFixAuthority, type WorkspacePackage } from "./fix.js"
import {
  analyzeChartSource,
  ChartStyleRule,
  checkChartStyle,
  type ChartDiagnostic,
  discoverSourceFiles,
} from "./style.js"

class ChartStyleFailure extends Schema.TaggedError<ChartStyleFailure, { readonly brand: unique symbol }>()(
  "ChartStyleFailure",
  {},
) {
  override readonly [Runtime.errorExitCode] = 1
  override readonly [Runtime.errorReported] = false
}

class ChartStyleFixRequired extends Schema.TaggedError<
  ChartStyleFixRequired,
  { readonly brand: unique symbol }
>()("ChartStyleFixRequired", {
  flag: Schema.Literals(["--allow-api-changes", "--allow-identity-changes"]),
}) {
  override readonly [Runtime.errorExitCode] = 2
  override readonly [Runtime.errorReported] = false
  override get message() {
    return this.flag + " requires --fix"
  }
}

class ChartStyleSourcesNotFound extends Schema.TaggedError<
  ChartStyleSourcesNotFound,
  { readonly brand: unique symbol }
>()("ChartStyleSourcesNotFound", {}) {
  override readonly [Runtime.errorExitCode] = 2
  override readonly [Runtime.errorReported] = false
  override get message() {
    return "No source files found. Pass the files to check or a directory containing TypeScript or JavaScript."
  }
}

const noSources = Effect.gen(function* () {
  const error = new ChartStyleSourcesNotFound()
  yield* Console.error(error.message)
  return yield* error
})

const PackageManifest = Schema.Struct({
  name: Schema.String,
  exports: Schema.optional(Schema.Unknown),
})

// Prefer a source condition when present. NodeNext packages often expose a conditional
// import pointing at the built .js file while discovery supplies the corresponding .ts file.
const exportTarget = (value: unknown): string | null => {
  if (typeof value === "string") return value
  if (!Schema.is(Schema.Record(Schema.String, Schema.Unknown))(value)) return null
  for (const condition of ["source", "import", "default", "require", "types"]) {
    const path = exportTarget(value[condition])
    if (path) return path
  }
  return null
}

const loadWorkspacePackages = Effect.fnUntraced(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const packages: Array<WorkspacePackage> = []
  for (const root of ["packages", "apps"]) {
    const directory = path.join(cwd, root)
    if (!(yield* fs.exists(directory)) || (yield* fs.lstat(directory)).type !== "Directory") continue
    for (const entry of (yield* fs.readDirectory(directory)).sort()) {
      if (
        entry.startsWith(".") ||
        entry === "dist" ||
        entry === "node_modules" ||
        (yield* fs.lstat(path.join(directory, entry))).type !== "Directory"
      )
        continue
      const manifestPath = path.join(directory, entry, "package.json")
      if (!(yield* fs.exists(manifestPath)) || (yield* fs.lstat(manifestPath)).type !== "File") continue
      const manifest = yield* Schema.decodeEffect(Schema.fromJsonString(PackageManifest))(
        yield* fs.readFileString(manifestPath),
      )
      const exports: Record<string, string | null> = {}
      const map = manifest.exports
      if (
        Schema.is(Schema.Record(Schema.String, Schema.Unknown))(map) &&
        Object.keys(map).some((key) => key.startsWith("."))
      ) {
        for (const [specifier, target] of Object.entries(map)) exports[specifier] = exportTarget(target)
      } else {
        exports["."] = exportTarget(map) ?? "./src/index.ts"
      }
      packages.push({ name: manifest.name, directory: `${root}/${entry}`, exports })
    }
  }
  return packages
})

const isStyleRule = Schema.is(ChartStyleRule)

const reportDiagnostics = Effect.fnUntraced(function* (
  diagnostics: ReadonlyArray<ChartDiagnostic>,
  files: number,
) {
  for (const diagnostic of diagnostics) {
    yield* Console.error(
      `${diagnostic.path}:${diagnostic.line}:${diagnostic.column}: [${diagnostic.rule}] ${diagnostic.message}`,
    )
  }
  const fixable = diagnostics.filter((diagnostic) => diagnostic.fixable).length
  const advisories = diagnostics.filter((diagnostic) => !isStyleRule(diagnostic.rule)).length
  const counts = advisories
    ? `${fixable} fixable, ${advisories} advisory`
    : `${fixable} fixable, ${diagnostics.length - fixable} refusals`
  yield* Console.error(
    `chart ${advisories ? "lint" : "style"}: ${diagnostics.length} diagnostics (${counts}) across ${files} files`,
  )
})

const command = Command.make(
  "motive-lint",
  {
    files: Argument.String("path").pipe(Argument.variadic()),
    unsourcedListeners: Flag.Boolean("unsourced-listeners").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Report listeners without an accepted command, raise or mounted Activity send."),
    ),
    shadowedHandlers: Flag.Boolean("shadowed-handlers").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Report handlers hidden by an earlier unconditional rule on the same state."),
    ),
    unconditionalSelfLoops: Flag.Boolean("unconditional-self-loops").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Report unguarded always rules that target their own state."),
    ),
    fix: Flag.Boolean("fix").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Rewrite the source where that cannot change behavior, exports or saved tags."),
    ),
    allowApiChanges: Flag.Boolean("allow-api-changes").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "With --fix, also rename exports, and update their uses in the files that were read.",
      ),
    ),
    allowIdentityChanges: Flag.Boolean("allow-identity-changes").pipe(
      Flag.withDefault(false),
      Flag.withDescription("With --fix, authorize durable literal changes and print a migration manifest."),
    ),
  },
  ({ allowApiChanges, allowIdentityChanges, files, fix, ...advisories }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const cwd = path.resolve(".")

      if (!fix && (allowApiChanges || allowIdentityChanges)) {
        const error = new ChartStyleFixRequired({
          flag: allowApiChanges ? "--allow-api-changes" : "--allow-identity-changes",
        })
        yield* Console.error(error.message)
        return yield* error
      }

      const targets = yield* discoverSourceFiles(cwd, files)
      if (targets.length === 0) return yield* noSources

      const advisory =
        advisories.unsourcedListeners || advisories.shadowedHandlers || advisories.unconditionalSelfLoops
      const diagnostics: ChartDiagnostic[] = []
      let refused = false
      if (fix) {
        const discovered = allowApiChanges && files.length > 0 ? yield* discoverSourceFiles(cwd) : []
        const registry = new Map<string, string>()
        for (const file of new Set([...discovered, ...targets])) {
          registry.set(path.relative(cwd, file), yield* fs.readFileString(file))
        }
        const packages = allowApiChanges ? yield* loadWorkspacePackages(cwd) : []
        const authority: ChartStyleFixAuthority = {
          durableIdentity: allowIdentityChanges ? "change" : "preserve",
          publicApi: allowApiChanges ? "change" : "preserve",
        }
        const result = fixChartStyle(
          registry,
          packages,
          authority,
          new Set(targets.map((file) => path.relative(cwd, file))),
        )
        for (const changed of result.changed) {
          yield* fs.writeFileString(path.join(cwd, changed), result.files.get(changed) ?? "")
        }
        for (const refusal of result.refusals) {
          yield* Console.error(`${refusal.path}: '${refusal.declaration}' refused: ${refusal.reason}`)
        }
        for (const change of result.apiChanges) {
          yield* Console.log(
            `api change: ${change.path}: '${change.from}' -> '${change.to}'; update set: ${change.files.join(", ")}`,
          )
        }
        for (const change of result.identityChanges) {
          yield* Console.log(
            `identity migration: ${change.path}: ${change.kind} '${change.from}' -> '${change.to}' (${change.declaration})`,
          )
        }
        yield* Console.log(
          `chart style fix: ${result.applied} fixes applied, ${result.changed.length} files rewritten, ${result.refusals.length} refusals`,
        )
        refused = result.refusals.length > 0
        diagnostics.push(...result.remaining)
        if (advisory) {
          for (const file of targets) {
            const name = path.relative(cwd, file)
            const findings = analyzeChartSource(name, result.files.get(name) ?? "", advisories)
            diagnostics.push(...findings.filter((d) => !isStyleRule(d.rule)))
          }
        }
      } else if (advisory) {
        for (const file of targets)
          diagnostics.push(
            ...analyzeChartSource(path.relative(cwd, file), yield* fs.readFileString(file), advisories),
          )
      } else {
        const result = yield* checkChartStyle({ cwd, files: targets })
        diagnostics.push(...result.diagnostics)
      }
      if (refused || diagnostics.length > 0) {
        yield* reportDiagnostics(diagnostics, targets.length)
        return yield* new ChartStyleFailure()
      }

      yield* Console.log(
        fix
          ? `✓ chart style: clean after fix across ${targets.length} selected source files`
          : `✓ chart style: ${targets.length} source files checked`,
      )
    }),
).pipe(
  Command.withDescription(
    "Check state machine source for style and optional listener, handler and loop diagnostics.",
  ),
)

const program = Command.run(command, { version: manifest.version }).pipe(Effect.provide(NodeServices.layer))

const isMain = (): boolean => {
  try {
    return (
      import.meta.main ||
      (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
    )
  } catch {
    // Some consumers supply a virtual or already-removed entry point.
    return false
  }
}

if (isMain()) NodeRuntime.runMain(program)
