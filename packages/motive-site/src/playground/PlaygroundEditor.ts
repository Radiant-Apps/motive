import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import { oklchToSrgb } from "@radiantops/motive-workbench/Theme"
import * as Schema from "effect/Schema"
import * as monaco from "monaco-editor"
import { assetFile, playgroundFile } from "../client/assetFile.js"
import { siteTokens, type SiteColorToken } from "../theme/tokens.js"
import {
  analyzeBrowserChartStyle,
  graphIssuesToDiagnostics,
  mergeDiagnostics,
  type PlaygroundDiagnostic,
} from "./diagnostics.js"
import type { SandboxSnapshot } from "./sandboxWorker.js"

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Metrics = Schema.Struct({ files: Count, bytes: Count })
const TypesManifest = Schema.Struct({
  version: Schema.Literal(2),
  paths: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  chunks: Schema.Array(Schema.String.check(Schema.isPattern(/^chunks\/chunk-\d+\.json$/u))),
  metrics: Schema.Struct({
    total: Metrics,
    packages: Schema.Record(
      Schema.String,
      Schema.Struct({ ...Metrics.fields, root: Schema.Literals(["lib", "dist"]) }),
    ),
  }),
})
const Library = Schema.Struct({
  path: Schema.String.check(
    Schema.isPattern(
      /^file:\/\/\/node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/(?:package\.json|(?:lib|dist)\/.+\.d\.ts)$/u,
    ),
  ),
  content: Schema.String,
  encoding: Schema.optionalKey(Schema.Literal("gzip")),
})
const TypesChunk = Schema.Struct({ libraries: Schema.Array(Library) })

async function loadJson(path: string): Promise<unknown> {
  const response = await fetch(path)
  if (!response.ok) throw new Error("Could not load " + path + " (" + response.status + ")")
  return response.json()
}

async function unpack({ path, content, encoding }: typeof Library.Type) {
  if (encoding === "gzip") {
    const bytes = Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
    content = await new Response(stream).text()
  }
  return { filePath: path, content }
}

function installTheme(polarity: ResolvedPolarity) {
  const color = (name: SiteColorToken) =>
    "#" +
    oklchToSrgb(siteTokens[polarity][name])
      .map((n) =>
        Math.round(n * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  const syntax = (token: string, name: SiteColorToken) => ({ token, foreground: color(name).slice(1) })
  monaco.editor.defineTheme("motive-" + polarity, {
    base: polarity === "light" ? "vs" : "vs-dark",
    inherit: true,
    rules: [
      syntax("", "ink"),
      syntax("identifier", "ink"),
      syntax("type.identifier", "syn-type"),
      syntax("keyword", "syn-keyword"),
      syntax("string", "syn-string"),
      syntax("number", "syn-number"),
      syntax("comment", "syn-comment"),
      syntax("delimiter", "syn-punct"),
      syntax("operator", "syn-operator"),
      syntax("function", "syn-fn"),
    ],
    colors: {
      "editor.background": color("code-bg"),
      "editor.foreground": color("ink"),
      "editorCursor.foreground": color("accent"),
      "editor.lineHighlightBackground": color("accent-subtle"),
      "editor.selectionBackground": color("accent-soft"),
      "editorLineNumber.foreground": color("ink-muted"),
      "editorLineNumber.activeForeground": color("accent"),
      "editorWidget.background": color("surface-raised"),
      "editorWidget.foreground": color("ink"),
      "editorWidget.border": color("border"),
      "editorError.foreground": color("error"),
      "editorWarning.foreground": color("warn"),
      focusBorder: color("accent"),
    },
  })
}

async function installLanguage(assetBase: string) {
  // The language request itself precedes Monaco's asynchronous provider
  // registration. Wait for its diagnostics provider to start the worker.
  const started = new Promise<void>((resolve) => {
    globalThis.MonacoEnvironment = {
      getWorker(_id, label) {
        const ts = label === "typescript" || label === "javascript"
        const worker = new Worker(
          assetFile(ts ? "monaco-ts-worker.js" : "monaco-editor-worker.js", assetBase),
          {
            type: "module",
            name: "motive-" + label,
          },
        )
        if (label === "typescript") resolve()
        return worker
      },
    }
  })
  installTheme("light")
  installTheme("dark")
  const manifest = Schema.decodeUnknownSync(TypesManifest)(await loadJson(playgroundFile("manifest.json")))
  const chunks = await Promise.all(
    manifest.chunks.map(async (path) =>
      Schema.decodeUnknownSync(TypesChunk)(await loadJson(playgroundFile(path))),
    ),
  )
  const libraries = await Promise.all(chunks.flatMap((chunk) => chunk.libraries.map(unpack)))
  for (const { filePath } of libraries) {
    const name = /^file:\/\/\/node_modules\/((?:@[\w.-]+\/)?[\w.-]+)\//u.exec(filePath)?.[1]
    if (!name || !Object.hasOwn(manifest.metrics.packages, name) || filePath.split("/").includes(".."))
      throw new Error("Unexpected declaration path " + filePath)
  }
  const declarations = libraries.filter(({ filePath }) => filePath.endsWith(".d.ts"))
  const count = new Set(declarations.map(({ filePath }) => filePath)).size
  if (count !== manifest.metrics.total.files || !count || count !== declarations.length)
    throw new Error("The declaration manifest does not match the downloaded libraries.")
  const paths = Object.fromEntries(
    Object.entries(manifest.paths).map(([name, files]) => [name, [...files]]),
  )
  const { typescriptDefaults: defaults, ModuleKind, ScriptTarget } = monaco.typescript
  // The 0.58 declarations still list only Classic and NodeJs. Its bundled
  // TypeScript 5.9 compiler implements Bundler (100).
  const bundler: number = 100
  defaults.setCompilerOptions({
    noUncheckedSideEffectImports: true,
    strict: true,
    moduleResolution: bundler,
    module: ModuleKind.ESNext,
    target: ScriptTarget.ESNext,
    allowNonTsExtensions: true,
    noEmit: false,
    allowImportingTsExtensions: true,
    rewriteRelativeImportExtensions: true,
    noErrorTruncation: true,
    skipLibCheck: true,
    baseUrl: "file:///",
    paths,
  })
  defaults.setDiagnosticsOptions({ noSemanticValidation: false, noSyntaxValidation: false })
  defaults.setEagerModelSync(true)
  defaults.setExtraLibs(libraries)
  return { started }
}

function editorCss(assetBase: string) {
  return new Promise<void>((resolve, reject) => {
    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = assetFile("playground-editor.css", assetBase)
    link.onload = () => resolve()
    link.onerror = () => {
      link.remove()
      reject(new Error("The editor stylesheet could not be loaded."))
    }
    document.head.append(link)
  })
}

function markerDiagnostic(marker: monaco.editor.IMarker): PlaygroundDiagnostic {
  const code = typeof marker.code === "string" ? marker.code : marker.code?.value
  return {
    source: "typescript",
    code: code ? "TS" + code : "TypeScript",
    severity:
      marker.severity === monaco.MarkerSeverity.Error
        ? "error"
        : marker.severity === monaco.MarkerSeverity.Warning
          ? "warning"
          : "info",
    message: marker.message,
    line: marker.startLineNumber,
    column: marker.startColumn,
    endLine: marker.endLineNumber,
    endColumn: marker.endColumn,
  }
}

export interface PlaygroundEditor {
  readonly source: () => string
  readonly setSource: (source: string) => void
  readonly setPolarity: (polarity: ResolvedPolarity) => void
  readonly setIssues: (issues: SandboxSnapshot["issues"]) => void
  readonly jumpTo: (line: number, column: number) => void
  readonly emitJavaScript: () => Promise<string>
  readonly dispose: () => void
}
interface MountOptions {
  readonly assetBase: string
  readonly source: string
  readonly siblings: Readonly<Record<string, string>>
  readonly filename: string
  readonly polarity: ResolvedPolarity
  readonly signal: AbortSignal
  readonly onStatus: (status: string) => void
  readonly onChange: () => void
  readonly onRun?: () => void
  readonly onDiagnostics: (diagnostics: readonly PlaygroundDiagnostic[]) => void
}

let language: ReturnType<typeof installLanguage> | undefined
let stylesheet: Promise<void> | undefined
let revision = 0

export async function mountPlaygroundEditor(
  host: HTMLElement,
  options: MountOptions,
): Promise<PlaygroundEditor> {
  language ??= installLanguage(options.assetBase).catch((error: unknown) => {
    language = undefined
    throw error
  })
  stylesheet ??= editorCss(options.assetBase).catch((error: unknown) => {
    stylesheet = undefined
    throw error
  })
  const [{ started }] = await Promise.all([language, stylesheet])
  options.signal.throwIfAborted()
  const folder = "/workspace/" + ++revision + "/"
  const siblings = Object.entries(options.siblings).map(([file, code]) =>
    monaco.typescript.typescriptDefaults.addExtraLib(code, monaco.Uri.file(folder + file).toString()),
  )
  const uri = monaco.Uri.file(folder + options.filename)
  const model = monaco.editor.createModel(options.source, "typescript", uri)
  model.updateOptions({
    tabSize: 2,
    insertSpaces: true,
    bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
  })
  const editor = monaco.editor.create(host, {
    model,
    ariaLabel: "TypeScript source for " + options.filename,
    theme: "motive-" + options.polarity,
    automaticLayout: true,
    fontSize: 13,
    lineHeight: 21,
    fontLigatures: false,
    fontFamily: getComputedStyle(host).getPropertyValue("--ms-mono").trim() || "monospace",
    minimap: { enabled: false },
    lineNumbersMinChars: 3,
    glyphMargin: false,
    padding: { top: 14, bottom: 14 },
    scrollBeyondLastLine: false,
    wordWrap: "on",
    wrappingIndent: "indent",
    fixedOverflowWidgets: true,
    scrollbar: { alwaysConsumeMouseWheel: false },
  })
  if (options.onRun) editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, options.onRun)
  let graph: readonly PlaygroundDiagnostic[] = []
  let style = analyzeBrowserChartStyle(options.source)
  let styleTimer: number | undefined
  const report = () => {
    const markers = monaco.editor.getModelMarkers({ resource: uri }).map(markerDiagnostic)
    options.onDiagnostics(mergeDiagnostics(markers, style, graph))
  }
  const markers = monaco.editor.onDidChangeMarkers((uris) => {
    if (uris.some((item) => item.toString() === uri.toString())) report()
  })
  const changes = model.onDidChangeContent(() => {
    graph = []
    options.onChange()
    window.clearTimeout(styleTimer)
    styleTimer = window.setTimeout(() => {
      style = analyzeBrowserChartStyle(model.getValue())
      report()
    }, 180)
  })
  const worker = async () => (await monaco.typescript.getTypeScriptWorker())(uri)
  function dispose() {
    window.clearTimeout(styleTimer)
    markers.dispose()
    changes.dispose()
    editor.dispose()
    model.dispose()
    for (const file of siblings) file.dispose()
  }
  options.signal.addEventListener("abort", dispose, { once: true })
  let deadline: number | undefined
  try {
    await Promise.race([
      started.then(async () => {
        options.signal.throwIfAborted()
        const service = await worker()
        await Promise.all([
          service.getSyntacticDiagnostics(uri.toString()),
          service.getSemanticDiagnostics(uri.toString()),
        ])
      }),
      new Promise<never>((_, reject) => {
        deadline = window.setTimeout(
          () => reject(new Error("The TypeScript service did not start.")),
          30_000,
        )
      }),
    ])
    options.signal.throwIfAborted()
    options.onStatus("TypeScript ready")
    report()
  } catch (cause) {
    if (!options.signal.aborted) dispose()
    throw cause
  } finally {
    window.clearTimeout(deadline)
  }
  return {
    source: () => model.getValue(),
    setSource: (value) => model.setValue(value),
    setPolarity: (polarity) => monaco.editor.setTheme("motive-" + polarity),
    setIssues(findings) {
      graph = graphIssuesToDiagnostics(findings, model.getValue())
      report()
    },
    jumpTo(line, column) {
      editor.setPosition({ lineNumber: line, column })
      editor.revealLineInCenter(line)
      editor.focus()
    },
    async emitJavaScript() {
      const result = await (await worker()).getEmitOutput(uri.toString())
      const js = result.outputFiles.find((item) => item.name.endsWith(".js"))
      if (result.emitSkipped || !js) throw new Error("TypeScript could not emit this program.")
      return js.text
    },
    dispose,
  }
}
