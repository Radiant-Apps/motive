import { Layout, ReadModel } from "@radiantops/motive-ui"
import { anatomyFor, StatechartDiagram } from "@radiantops/motive-workbench/Diagram"
import { playgroundStyles } from "../styles/playgroundStyles.js"
import { createSandboxFrame, loadSandboxRuntime } from "./sandboxFrame.js"
import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import { Predicate, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { assetFile } from "../client/assetFile.js"
import { guardLabel } from "../components/LessonDiagram.js"
import { renderInline, type SiteView } from "../components/Html.js"
import { SiteRoute, type SiteCatalog } from "../contracts.js"
import type { PlaygroundDiagnostic } from "./diagnostics.js"
import type { PlaygroundEditor } from "./PlaygroundEditor.js"
import {
  playgroundSiblings,
  resolvePlaygroundExamples,
  sqliteHostSetup,
  type SectionExample,
} from "./PlaygroundExamples.js"
import type {
  EventField,
  PlaygroundCheck,
  WorkOutcome,
  SandboxCommand,
  SandboxSnapshot,
  SandboxView,
} from "./sandboxWorker.js"

export interface PlaygroundPageProps {
  readonly catalog: SiteCatalog
  readonly exampleId?: string | undefined
  readonly polarity: ResolvedPolarity
  readonly mounted: boolean
}

type RecordedCommand = Extract<
  SandboxCommand,
  {
    type:
      | "send"
      | "advance"
      | "fireTimer"
      | "resolve"
      | "reject"
      | "resolveChild"
      | "rejectChild"
      | "prepare"
      | "witness"
  }
>
export interface SavedPlayground {
  readonly exampleId: string
  readonly runtimeMode: "indexeddb"
  readonly instanceId: string
  readonly sourceCode: string
  readonly sourceRevision: number
  readonly chartName: string
  readonly commands: readonly RecordedCommand[]
  readonly updatedAt: number
}

// Transactions belong to the page. Only the emitted module and validated
// simulator commands cross the opaque frame's private message channel.
export function playgroundStorage(factory: IDBFactory) {
  const name = "motive-site-playground-v1"
  let opened = false
  async function access(exampleId: string, write?: SavedPlayground | null) {
    // Opening a missing database creates it. A first visit in Memory must
    // leave the origin untouched, including when Reset is used.
    if (!write && !opened && factory.databases) {
      const databases = await factory.databases()
      if (!databases.some((db) => db.name === name)) return undefined
    }
    // Queue subsequent operations on the IDB connection queue, including
    // Clear saved immediately after the first write starts.
    opened = true
    return new Promise<SavedPlayground | undefined>((resolve, reject) => {
      const open = factory.open(name, 1)
      open.onupgradeneeded = () => open.result.createObjectStore("sessions", { keyPath: "exampleId" })
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        try {
          const tx = db.transaction("sessions", write === undefined ? "readonly" : "readwrite")
          const store = tx.objectStore("sessions")
          const read = write === undefined ? store.get(exampleId) : undefined
          if (write === null) store.delete(exampleId)
          else if (write) store.put(write)
          tx.onabort = () => reject(tx.error)
          tx.oncomplete = () => resolve(read?.result)
        } catch (error) {
          reject(error)
        } finally {
          db.close()
        }
      }
    })
  }
  return {
    read: (id: string) => access(id),
    write: (value: SavedPlayground) => access(value.exampleId, value),
    clear: (id: string) => access(id, null),
  }
}

interface Panel {
  readonly runtimeMode: "memory" | "indexeddb"
  readonly instanceId: string
  readonly saved: boolean
  readonly inspection: "now" | "diff" | "json"
  readonly ready: string
  readonly notice: string
  readonly error: string
  readonly busy: boolean
  readonly dirty: boolean
  readonly pane: "code" | "simulator"
  readonly expanded: boolean
  readonly query: string
  readonly model: ReadModel.StatechartReadModel | null
  readonly selected: string | null
  readonly snapshot: SandboxSnapshot | null
  /** The last answers stay on screen while the reader edits the chart they are about. */
  readonly checks: readonly PlaygroundCheck[]
  readonly diagnostics: readonly PlaygroundDiagnostic[]
}

export function initialPlaygroundPanel(): Panel {
  return {
    runtimeMode: "memory",
    instanceId: "",
    saved: false,
    inspection: "now",
    ready: "",
    notice: "",
    error: "",
    busy: false,
    dirty: false,
    pane: "code",
    expanded: false,
    query: "",
    model: null,
    selected: null,
    snapshot: null,
    checks: [],
    diagnostics: [],
  }
}

const panel = Schema.declare<Panel>(
  (value): value is Panel =>
    Predicate.hasProperty(value, "diagnostics") &&
    Array.isArray(value.diagnostics) &&
    Predicate.hasProperty(value, "ready") &&
    typeof value.ready === "string",
)
const tag = "motive-playground-editor"
const changed = "motive-playground-change"
type Binding = Pick<PlaygroundPageProps, "mounted" | "polarity" | "catalog"> & {
  readonly example: SectionExample
}

function fieldValue(field: EventField, value: string) {
  if (field.kind === "string") return value
  if (field.kind === "boolean") return value === "true"
  if (field.kind === "number" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  if (field.kind === "json") return JSON.parse(value) as unknown
  throw new Error("Enter a number for " + field.name + ".")
}

function installEditorHost() {
  if (typeof customElements === "undefined" || customElements.get(tag)) return
  customElements.define(
    tag,
    class extends HTMLElement {
      private config?: Binding
      private controller: AbortController | undefined
      private editor: PlaygroundEditor | undefined
      private sandbox: ReturnType<typeof createSandboxFrame> | undefined
      private revision = 0
      private sourceRevision = 0
      private storage: ReturnType<typeof playgroundStorage> | undefined
      private commands: RecordedCommand[] = []
      private pending: RecordedCommand | undefined
      private save(clear = false) {
        const example = this.config?.example
        if (
          !example ||
          example.mode !== "browser" ||
          !this.editor ||
          !this.storage ||
          (!clear && this.panel.runtimeMode !== "indexeddb")
        )
          return
        const saved = clear
          ? this.storage.clear(example.id)
          : this.storage.write({
              exampleId: example.id,
              runtimeMode: "indexeddb",
              instanceId: this.panel.instanceId,
              sourceCode: this.editor.source(),
              sourceRevision: this.sourceRevision,
              chartName: this.panel.snapshot?.chartName ?? "",
              commands: this.commands.slice(),
              updatedAt: Date.now(),
            })
        void saved.catch(() => {
          if (this.isConnected)
            this.update({
              runtimeMode: "memory",
              error: "IndexedDB could not save changes. This session is in memory.",
            })
        })
      }
      private panel = initialPlaygroundPanel()
      private readonly base = (document.documentElement.dataset.assetBase ?? "/assets").replace(/\/$/u, "")

      constructor() {
        super()
        this.addEventListener("pg-focus", (event) => {
          if (
            event instanceof CustomEvent &&
            (typeof event.detail === "string" || event.detail === null) &&
            event.detail !== this.panel.selected
          )
            this.update({ selected: event.detail })
        })
        this.addEventListener("change", (event) => {
          const select = event.target
          if (select instanceof HTMLInputElement && select.hasAttribute("data-pg-step")) {
            if (this.panel.busy) select.value = String(this.panel.snapshot?.selectedSeq ?? 1)
            else this.request({ type: "selectStep", seq: Number(select.value) })
            return
          }
          if (!(select instanceof HTMLSelectElement) || !select.hasAttribute("data-pg-example")) return
          const route = SiteRoute.Playground({ search: { example: select.value } })
          this.dispatchEvent(new CustomEvent("motive-navigate", { bubbles: true, detail: route }))
        })
        this.addEventListener("click", (event) => {
          const target = event.target instanceof Element && event.target.closest("[data-pg-action]")
          if (target) void this.action(target)
        })
        this.addEventListener("input", ({ target }) => {
          if (target instanceof HTMLInputElement && target.hasAttribute("data-pg-search"))
            this.update({ query: target.value })
        })
        this.addEventListener("keydown", (event) => {
          if (!(event.target instanceof HTMLInputElement) || !event.target.hasAttribute("data-pg-search"))
            return
          if (event.key === "Enter" && this.panel.query.trim()) {
            const option = this.querySelector<HTMLOptionElement>("[data-pg-example] optgroup option")
            if (!option) return
            const route = SiteRoute.Playground({ search: { example: option.value } })
            this.dispatchEvent(new CustomEvent("motive-navigate", { bubbles: true, detail: route }))
          }
        })
        this.addEventListener("submit", (event) => {
          const form = event.target
          if (!(form instanceof HTMLFormElement)) return
          if (
            !form.hasAttribute("data-pg-advance") &&
            !form.hasAttribute("data-pg-event") &&
            !form.hasAttribute("data-pg-fork-event") &&
            !form.hasAttribute("data-pg-outcome")
          )
            return
          event.preventDefault()
          if (form.hasAttribute("data-pg-advance"))
            this.advance(Number(new FormData(form).get("milliseconds")))
          else if (form.hasAttribute("data-pg-outcome")) this.complete(form)
          else this.send(form)
        })
      }

      set program(config: Binding) {
        if (this.config?.polarity !== config.polarity) this.editor?.setPolarity(config.polarity)
        this.config = config
        this.schedule()
      }
      connectedCallback() {
        this.schedule()
      }
      disconnectedCallback() {
        this.revision++
        this.stopSandbox()
        this.controller?.abort()
        this.controller = undefined
        this.editor = undefined
      }

      private update(change: Partial<Panel>) {
        this.panel = { ...this.panel, ...change }
        this.dispatchEvent(new CustomEvent(changed, { detail: this.panel, bubbles: true }))
      }
      private schedule() {
        if (!this.controller && this.config?.mounted)
          queueMicrotask(() => {
            if (this.controller || !this.isConnected || !this.config?.mounted) return
            this.controller = new AbortController()
            void this.mount(this.config, this.controller.signal)
          })
      }
      private async mount({ example, polarity, catalog }: Binding, signal: AbortSignal) {
        try {
          const host = this.querySelector<HTMLElement>("[data-pg-mount]")
          if (!host) throw new Error("The editor container is unavailable.")
          const browser = example.mode === "browser"
          const url = assetFile("playground-editor.js")
          const runtime: typeof import("./PlaygroundEditor.js") = await import(/* @vite-ignore */ url)
          if (signal.aborted) return
          let saved: SavedPlayground | undefined
          if (browser) {
            try {
              this.storage = playgroundStorage(window.indexedDB)
              saved = await this.storage.read(example.id)
            } catch {
              this.storage = undefined
            }
            if (signal.aborted) return
            this.sourceRevision = saved?.sourceRevision ?? 0
            this.update({
              saved: !!saved,
              instanceId: saved?.instanceId ?? crypto.randomUUID(),
              runtimeMode: saved?.runtimeMode ?? "memory",
            })
          }
          this.editor = await runtime.mountPlaygroundEditor(host, {
            assetBase: this.base,
            source: saved?.sourceCode ?? example.sourceCode,
            siblings: playgroundSiblings(catalog, example),
            filename: example.filename,
            polarity,
            signal,
            onStatus: (ready) => this.update({ ready }),
            onDiagnostics: (diagnostics) => this.update({ diagnostics }),
            onChange: () => {
              this.revision++
              this.commands = []
              this.sourceRevision++
              this.stopSandbox()
              this.update({
                snapshot: null,
                model: null,
                selected: null,
                busy: false,
                notice: "",
                error: "",
                dirty: true,
              })
              this.save()
            },
            ...(browser && {
              onRun: () => {
                void this.run()
              },
            }),
          })
          if (signal.aborted) return
          this.editor.setPolarity(this.config?.polarity ?? polarity)
          if (browser) await this.run(saved?.commands)
        } catch (cause) {
          if (!signal.aborted) {
            this.stopSandbox()
            this.update({
              ready: "",
              diagnostics: [],
              error: "Could not load the editor. " + String(cause),
              busy: false,
            })
          }
        }
      }

      private stopSandbox() {
        this.sandbox?.dispose()
        this.sandbox = undefined
      }
      private request(command: SandboxCommand) {
        if (!this.sandbox) return
        this.update({ busy: true, notice: "", error: "" })
        this.pending =
          command.type === "send" ||
          command.type === "advance" ||
          command.type === "prepare" ||
          command.type === "witness" ||
          command.type === "fireTimer" ||
          command.type === "resolve" ||
          command.type === "reject" ||
          command.type === "resolveChild" ||
          command.type === "rejectChild"
            ? command
            : undefined
        this.sandbox.request(command)
      }
      private async run(replay: readonly RecordedCommand[] = []) {
        if (!this.editor || this.panel.busy || this.config?.example.mode !== "browser") return
        const revision = ++this.revision
        this.commands = []
        let replayIndex = 0
        this.stopSandbox()
        this.update({ busy: true, error: "", notice: "", snapshot: null, model: null })
        this.editor.setIssues([])
        try {
          const [javascript, runtime] = await Promise.all([
            this.editor.emitJavaScript(),
            loadSandboxRuntime(),
          ])
          if (revision !== this.revision) return
          this.sandbox = createSandboxFrame(
            runtime,
            (snapshot) => {
              if (revision !== this.revision) return
              // A witness starts the instance over, so nothing before it needs replaying.
              if (!snapshot.error && this.pending?.type === "witness") this.commands = [this.pending]
              else if (!snapshot.error && this.pending) this.commands.push(this.pending)
              const next = replay[replayIndex++]
              if (next && !snapshot.error) {
                this.request(next)
                return
              }
              const visible = snapshot.fork ?? snapshot.pinned ?? snapshot
              const model = visible.document
                ? ReadModel.projectStatechart(visible.chartName, visible.document)
                : null
              this.update({
                snapshot,
                checks: snapshot.checks,
                model,
                error: snapshot.error ?? "",
                notice: "",
                busy: false,
                dirty: this.editor?.source() !== this.config?.example.sourceCode,
                selected: null,
              })
              if (!snapshot.error) this.save()
              this.editor?.setIssues(snapshot.issues)
            },
            (error) => {
              if (revision !== this.revision) return
              this.sandbox = undefined
              this.update({ error, busy: false, snapshot: null, model: null })
            },
          )
          this.request({ type: "load", javascript, instanceId: this.panel.instanceId })
        } catch (cause) {
          if (revision === this.revision) {
            this.stopSandbox()
            this.update({ error: String(cause), busy: false })
          }
        }
      }
      private advance(milliseconds: number) {
        if (this.panel.busy) return
        this.request({ type: this.panel.snapshot?.fork ? "forkAdvance" : "advance", milliseconds })
      }
      private complete(form: HTMLFormElement) {
        if (this.panel.busy) return
        const work = this.panel.snapshot?.runningWork.find((item) => item.ref === form.dataset.ref)
        const outcome = work?.outcomes.find(({ type }) => type === form.dataset.pgOutcome)
        if (!work || !outcome) return
        try {
          const raw = new FormData(form).get("payload")
          const payload: unknown = typeof raw === "string" && raw.trim() ? JSON.parse(raw) : undefined
          this.request({ type: outcome.type, ref: work.ref, payload })
        } catch {
          this.update({ error: "Enter a valid JSON outcome for " + work.label + "." })
        }
      }
      private send(form: HTMLFormElement) {
        const fork = form.dataset.pgForkEvent !== undefined
        const branch = fork ? this.panel.snapshot?.fork : this.panel.snapshot
        const event = branch?.acceptedEvents.find(
          (e) => e.tag === (form.dataset.pgForkEvent ?? form.dataset.pgEvent),
        )
        if (!event || this.panel.busy) return
        try {
          const values = new FormData(form)
          const fields = Object.fromEntries(
            event.fields.flatMap((field) => {
              const submitted = values.get(field.name)
              const raw = typeof submitted === "string" ? submitted : ""
              return !field.required && raw === "" ? [] : [[field.name, fieldValue(field, raw)]]
            }),
          )
          this.request({ type: fork ? "forkSend" : "send", tag: event.tag, fields })
        } catch (cause) {
          this.update({ error: "Check the event fields. " + String(cause) })
        }
      }
      private async action(target: Element) {
        const example = this.config?.example
        if (!example) return
        const source = this.editor?.source() ?? example.sourceCode
        switch (target.getAttribute("data-pg-action")) {
          case "runtime":
          case "clear-saved": {
            const persist = target.getAttribute("data-pg-runtime") === "indexeddb"
            if (persist && !this.storage) {
              this.update({ error: "IndexedDB is unavailable in this browser." })
              break
            }
            const clear = target.getAttribute("data-pg-action") === "clear-saved"
            this.update({
              runtimeMode: persist ? "indexeddb" : "memory",
              saved: persist || (!clear && this.panel.saved),
              notice: persist
                ? "Saving on this device."
                : clear
                  ? "Saved session cleared."
                  : this.panel.saved
                    ? "Saving paused. Reload to reopen your last save."
                    : "Memory only",
            })
            if (clear || persist) this.save(clear)
            break
          }
          case "now":
          case "diff":
          case "json": {
            const inspection = target.getAttribute("data-pg-action")
            if (inspection === "now" || inspection === "diff" || inspection === "json")
              this.update({ inspection })
            break
          }
          case "fork":
            if (this.panel.snapshot && !this.panel.busy)
              this.request({ type: "forkAt", seq: this.panel.snapshot.selectedSeq })
            break
          case "close-fork":
            if (!this.panel.busy) this.request({ type: "closeFork" })
            break
          case "run":
            await this.run()
            break
          case "reset":
            await this.run()
            break
          case "prepare":
            if (!this.panel.busy) this.request({ type: "prepare" })
            break
          case "witness":
            if (this.panel.busy || !this.panel.snapshot) break
            this.update({ pane: "simulator" })
            this.request({ type: "witness", check: Number(target.getAttribute("data-check")) })
            break
          case "fireTimer": {
            const ref = target.getAttribute("data-ref")
            if (ref && !this.panel.busy)
              this.request({ type: this.panel.snapshot?.fork ? "forkFireTimer" : "fireTimer", ref })
            break
          }
          case "expand":
            this.update({ expanded: !this.panel.expanded })
            break
          case "code":
            this.update({ pane: "code" })
            break
          case "simulator":
            this.update({ pane: "simulator" })
            break
          case "advance-ms":
            this.advance(Number(target.getAttribute("data-ms")))
            break
          case "advance": {
            const timers = (this.panel.snapshot?.fork ?? this.panel.snapshot)?.runningTimers ?? []
            if (timers.length) this.advance(Math.min(...timers.map((item) => item.remaining)))
            break
          }
          case "restore":
            if (this.panel.saved) this.save(true)
            this.update({ runtimeMode: "memory", saved: false })
            this.editor?.setSource(example.sourceCode)
            this.update({ dirty: false, notice: "Example restored" })
            await this.run()
            break
          case "copy":
            try {
              await navigator.clipboard.writeText(source)
              this.update({ notice: "Source copied" })
            } catch {
              this.update({ notice: "Clipboard unavailable. Select the source to copy it." })
            }
            break
          case "download": {
            const filename = target.getAttribute("data-file") ?? example.filename
            const text =
              filename === example.filename
                ? source
                : playgroundSiblings(this.config!.catalog, example)[filename]
            if (text === undefined) return
            const link = document.createElement("a")
            link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }))
            link.download = filename
            link.click()
            window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
            break
          }
          case "jump":
            this.update({ pane: "code", expanded: false })
            this.editor?.jumpTo(
              Number(target.getAttribute("data-line")),
              Number(target.getAttribute("data-column")),
            )
            break
        }
      }
    },
  )
}

function lessonLink(catalog: SiteCatalog, example: SectionExample) {
  const lesson = example.lessonId && catalog.getLesson(example.lessonId)
  if (lesson)
    return (
      SiteRoute.DocsLesson.href({ params: { section: lesson.sectionId, slug: lesson.slug } }) +
      (example.beatId ? "#" + encodeURIComponent(example.beatId) : "")
    )
}

function action<Msg>(h: SiteView<Msg>, id: string, label: string, disabled = false) {
  const paths: Record<string, string> = {
    run: "M5 3L14 8L5 13Z",
    restore: "M2 7a6 6 0 1 1 1.6 5M2 3v4h4",
    reset: "M2 7a6 6 0 1 1 1.6 5M2 3v4h4",
    copy: "M6 5h8v9H6zM10 3V2H2v9h2",
    download: "M8 2v9m-4-4 4 4 4-4M2 12v2h12v-2",
    advance: "M14 8A6 6 0 1 1 2 8a6 6 0 1 1 12 0M8 4v4l3 1",
  }
  return h.button
    .attrs({ type: "button", "data-pg-action": id, title: label, "aria-label": label })
    .disabled(disabled)
    .children(
      h.svg
        .attrs({
          width: "16",
          height: "16",
          viewBox: "0 0 16 16",
          fill: id === "run" ? "currentColor" : "none",
          stroke: "currentColor",
          "stroke-width": "1.35",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        })
        .children(h.path.attr("d", paths[id])),
      h.span(label),
    )
}

function eventForm<Msg>(
  h: SiteView<Msg>,
  event: SandboxSnapshot["acceptedEvents"][number],
  busy: boolean,
  fork = false,
) {
  return h.form
    .key((fork ? "fork-" : "") + event.tag)
    .attrs({
      "data-pg-event": fork ? undefined : event.tag,
      "data-pg-fork-event": fork ? event.tag : undefined,
      "aria-label": "Send " + event.tag,
    })
    .children(
      event.fields.map(({ name, kind, value, required }) => {
        const content = required ? (kind === "json" ? JSON.stringify(value) : String(value)) : ""
        return h.label.key(name).children(
          h.span(name, !required && " (optional)"),
          kind === "boolean"
            ? h.select
                .attr("name", name)
                .value(content)
                .children(
                  !required && h.option.attr("value", "").children("Omit"),
                  h.option.attr("value", "true").children("true"),
                  h.option.attr("value", "false").children("false"),
                )
            : h.input.attrs({
                name,
                value: content,
                type: kind === "number" ? "number" : "text",
                step: kind === "number" ? "any" : undefined,
                autocomplete: "off",
                placeholder: kind === "json" ? "JSON" : undefined,
              }),
        )
      }),
      h.button
        .attrs({ type: "submit", "aria-label": "Send " + event.tag })
        .disabled(busy)
        .children(event.tag, h.span.attr("aria-hidden", "true").children("→")),
    )
}

function leaves(paths: readonly string[]) {
  return paths.filter((path) => path && !paths.some((other) => other.startsWith(path + "."))).join(" + ")
}

function diagram<Msg>(
  h: SiteView<Msg>,
  data: SandboxView,
  model: ReadModel.StatechartReadModel,
  selected: string | null,
  polarity: ResolvedPolarity,
) {
  const { states, activePaths } = data
  const root = model.root.identity.id
  const describe = (fact: ReadModel.TransitionFact, from: string) =>
    (fact.alternatives ?? [fact]).map((arm) =>
      h.code(
        from,
        " → ",
        arm.targets.map((target) => target.path || root).join(", ") || "stay",
        arm.guard && " [" + guardLabel(arm.guard) + "]",
      ),
    )
  const last = data.trace.at(-1)
  const ids = (paths: readonly string[]) =>
    paths.map((path) => new Layout.SemanticId({ value: "state:" + path }))
  const bridge = h.id("pg-diagram")
  const select = (id: string | null) =>
    document
      .getElementById(bridge)
      ?.dispatchEvent(new CustomEvent("pg-focus", { detail: id, bubbles: true }))
  function inspector() {
    if (selected?.startsWith("transition:")) {
      const edge = anatomyFor(model).edges.find((item) => item.id.value === selected)
      if (!edge?.fact) return
      const { fact, label } = edge
      return h.div
        .class("pg-inspect")
        .children(h.span("Transition"), h.strong(label), describe(fact, fact.identity.sourcePath || root))
    }
    const current = selected?.startsWith("state:") ? selected.slice(6) : (activePaths.at(-1) ?? "")
    const focus = states.find((s) => s.path === current)
    if (!focus) return
    const facet = data.facets[current]
    const fields =
      typeof facet === "object" && facet ? Object.entries(facet).filter(([name]) => name !== "_tag") : []
    return h.div.class("pg-inspect").children(
      h.span(activePaths.includes(current) ? "Active" : "Inactive"),
      h.strong(focus.path || focus.label),
      fields.map(([key, value]) => h.code(key, " = ", JSON.stringify(value))),
      selected !== null &&
        anatomyFor(model).edges.flatMap(({ fact, label }) =>
          fact?.identity.sourcePath === current ? describe(fact, label) : [],
        ),
    )
  }
  return h.div.class("pg-topology").children(
    h.div
      .class("pg-stage")
      .attr("id", bridge)
      .children(
        // The document scope supplies the same LayoutElkjs worker as Workbench.
        StatechartDiagram(h, {
          key: "playground-chart",
          props: {
            model,
            layout: null,
            polarity,
            focusedId: selected,
            signals: {
              active: ids(activePaths),
              entered: ids(last?.entered ?? []),
              exited: ids(last?.exited ?? []),
              executed: (last?.transitions ?? []).map(({ traceId, ...ran }) => ({
                id: new Layout.SemanticId({ value: "transition:" + traceId }),
                ...ran,
              })),
              unresolved: [],
            },
            onFocus: select,
            onOpenAnatomy: select,
          },
        }),
      ),
    inspector(),
  )
}

function workForm<Msg>(h: SiteView<Msg>, work: WorkOutcome, busy: boolean) {
  return h.div
    .key(work.ref)
    .class("pg-work")
    .children(
      h.h3(work.kind, " · ", work.label),
      work.input !== undefined && h.code(JSON.stringify(work.input)),
      work.outcomes.map(({ type, sample }) => {
        const label = type.startsWith("resolve") ? "Resolve" : "Reject"
        return h.form
          .key(type)
          .attrs({ "data-pg-outcome": type, "data-ref": work.ref })
          .children(
            sample &&
              h.textarea
                .attrs({
                  name: "payload",
                  rows: "1",
                  "aria-label": label + " " + work.label + " with JSON",
                  spellcheck: "false",
                })
                .prop("defaultValue", sample),
            h.button
              .attrs({ type: "submit", "aria-label": label + " " + work.label })
              .disabled(busy)
              .children(label),
          )
      }),
    )
}

function runtimeControls<Msg>(h: SiteView<Msg>, view: Panel) {
  const durable = view.runtimeMode === "indexeddb"
  return h.div
    .class("pg-runtime")
    .attrs({ role: "group", "aria-label": "Session storage" })
    .children(
      (["memory", "indexeddb"] as const).map((mode) =>
        h.button
          .attrs({
            type: "button",
            "data-pg-action": "runtime",
            "data-pg-runtime": mode,
            "aria-pressed": view.runtimeMode === mode ? "true" : "false",
          })
          .disabled(!view.ready || view.busy)
          .children(mode === "memory" ? "Memory" : "IndexedDB"),
      ),
      durable &&
        h.code
          .attrs({ "data-pg-instance": view.instanceId, title: view.instanceId })
          .children(
            "IndexedDB · ",
            view.instanceId.slice(0, 8),
            " · ",
            view.snapshot?.fork
              ? "Fork #" + view.snapshot.fork.seq
              : view.snapshot?.pinned
                ? "Pinned #" + view.snapshot.selectedSeq
                : "Step #" + (view.snapshot?.liveSeq ?? 0),
          ),
      view.saved &&
        h.button.attrs({ type: "button", "data-pg-action": "clear-saved" }).children("Clear saved session"),
    )
}

function timeline<Msg>(h: SiteView<Msg>, data: SandboxSnapshot, view: Panel) {
  const { liveSeq, selectedSeq, fork } = data
  return h.div.class("pg-history pg-timeline").children(
    h.div.class("pg-time").children(
      h.strong(
        fork
          ? "Fork from #" + fork.baseSeq
          : selectedSeq === liveSeq
            ? "Live at #" + liveSeq
            : "Pinned at #" + selectedSeq + " · Live at #" + liveSeq,
      ),
      h.input
        .attrs({
          type: "range",
          min: "1",
          max: String(liveSeq),
          step: "1",
          "aria-label": "Inspect committed step",
          // Native disabling during each sandbox round trip drops keyboard focus.
          "aria-disabled": view.busy ? "true" : undefined,
          "data-pg-step": "",
        })
        .value(String(selectedSeq))
        .disabled(!!fork || liveSeq < 2),
      !fork &&
        h.button
          .attrs({ type: "button", "data-pg-action": "fork" })
          .disabled(view.busy)
          .children("Fork Here"),
      (fork || data.pinned) &&
        h.button
          .attrs({ type: "button", "data-pg-action": "close-fork" })
          .disabled(view.busy)
          .children("Return to Live"),
    ),
    fork &&
      h.div
        .class("pg-branches")
        .children(
          h.code("Live #", String(liveSeq), " · ", leaves(data.activePaths) || data.chartName),
          h.code("Fork #", String(fork.seq), " · ", leaves(fork.activePaths) || fork.chartName),
        ),
  )
}

function inspector<Msg>(
  h: SiteView<Msg>,
  inspection: NonNullable<SandboxSnapshot["inspection"]>,
  view: Panel,
) {
  return h.div.class("pg-history pg-inspector").children(
    h.details.children(
      h.summary(
        "Workbench inspector · ",
        String(inspection.visits),
        inspection.visits === 1 ? " visit" : " visits",
      ),
      h.div.class("pg-time").children(
        (["now", "diff", "json"] as const).map((id, i) =>
          h.button
            .attrs({
              type: "button",
              "data-pg-action": id,
              "aria-pressed": view.inspection === id ? "true" : "false",
            })
            .children(["Now", "Diff", "JSON"][i]),
        ),
      ),
      view.inspection === "json"
        ? h.pre.children(inspection.json)
        : h.dl
            .class("pg-facts")
            .children(
              Object.entries(
                view.inspection === "now"
                  ? { "Active states": inspection.now, ...inspection.facts.now }
                  : { ...inspection.facts.diff, "Executed transitions": inspection.diff },
              ).map(([key, value]) => h.div.key(key).children(h.dt(key), h.dd(value))),
            ),
    ),
  )
}

function virtualClock<Msg>(h: SiteView<Msg>, snapshot: SandboxView, busy: boolean) {
  const { now } = snapshot
  const time = now > 86400000 ? new Date(now).toISOString().slice(11, 23) + " UTC" : now + " ms"
  return h.div.class("pg-clock pg-stepping").children(
    h.div
      .class("pg-clock")
      .children(h.strong("Virtual clock"), h.code.attr("aria-live", "polite").children(time)),
    h.form.attrs({ "data-pg-advance": "", "aria-label": "Advance virtual clock" }).children(
      h.label.children(
        h.span("Milliseconds"),
        h.input.attrs({
          type: "number",
          name: "milliseconds",
          min: "0",
          step: "any",
          value: "800",
          required: "",
        }),
      ),
      h.button.attrs({ type: "submit" }).disabled(busy).children("Advance"),
    ),
    h.div.class("pg-quick").children(
      [600, 800, 1600].map((ms) =>
        h.button
          .attrs({ type: "button", "data-pg-action": "advance-ms", "data-ms": String(ms) })
          .disabled(busy)
          .children("+" + ms + " ms"),
      ),
    ),
    snapshot.runningTimers.length > 0 && action(h, "advance", "Advance to next deadline", busy),
  )
}

export function PlaygroundSimulator<Msg>(
  h: SiteView<Msg>,
  example: SectionExample,
  view: Panel,
  polarity: ResolvedPolarity,
  catalog: SiteCatalog,
) {
  if (example.mode === "host")
    return h.section.class("pg-host").children(
      h.h2("Host Runtime · Typecheck & Download"),
      example.id === "alchemy-host"
        ? h.div
            .class("pg-companion")
            .children(
              h.p("Download ", example.filename, " and run the SQLite host locally."),
              h.pre.children(h.code(sqliteHostSetup)),
            )
        : h.p("Download ", example.filename, " and any companion files below into your project."),
      ...Object.entries(playgroundSiblings(catalog, example)).map(([name, code]) =>
        h.div
          .key(name)
          .class("pg-companion")
          .children(
            h.button
              .attrs({ type: "button", "data-pg-action": "download", "data-file": name })
              .children("Download ", name),
            h.details.children(h.summary("View ", name), h.pre.children(h.code(code))),
            name.endsWith(".d.ts") &&
              h.p(
                "This declaration describes the private adapter. Supply its implementation in your host project.",
              ),
          ),
      ),
      h.p(
        "The browser only typechecks this example; it does not start a Node process, open a database, or deploy infrastructure.",
      ),
    )
  const { snapshot: live, busy, dirty } = view
  const snapshot = live?.fork ?? live?.pinned ?? live
  const names = Array.from(
    example.sourceCode.matchAll(/\bclass\s+(\w+)\s+extends\s+State\./gu),
    (match) => match[1],
  )
  return h.section
    .class("pg-simulation")
    .attrs({ "aria-label": "Browser Simulator", "aria-busy": busy ? "true" : "false" })
    .children(
      h.div.class("pg-head").children(
        h.h2("Browser Simulator"),
        snapshot &&
          h.span
            .class("pg-running")
            .attrs({ role: "status", "data-status": snapshot.status })
            .children(snapshot.status),
        snapshot &&
          h.button
            .attrs({
              type: "button",
              "data-pg-action": "expand",
              "aria-pressed": view.expanded ? "true" : "false",
              title: view.expanded ? "Restore split view" : "Expand simulator",
              "aria-label": view.expanded ? "Restore split view" : "Expand simulator",
            })
            .children(
              h.svg
                .attrs({
                  viewBox: "0 0 16 16",
                  width: "16",
                  height: "16",
                  fill: "none",
                  stroke: "currentColor",
                  "stroke-width": "1.5",
                  "aria-hidden": "true",
                })
                .children(
                  h.path.attr(
                    "d",
                    view.expanded
                      ? "M6 2v4H2m12 4h-4v4M6 6 2 2m8 8 4 4"
                      : "M2 6V2h4m4 12h4v-4M2 2l5 5m7 7L9 9",
                  ),
                ),
            ),
        snapshot && action(h, "reset", "Restart", busy),
        runtimeControls(h, view),
      ),
      snapshot && view.model
        ? diagram(h, snapshot, view.model, view.selected, polarity)
        : h.div
            .class("pg-preview")
            .children(
              h.p(
                dirty
                  ? "Run your edits to update the chart."
                  : busy
                    ? "Starting the chart…"
                    : view.ready
                      ? "Run the chart to start a simulation."
                      : "Declared states",
              ),
              !dirty && !view.ready && h.div.children(names.map((name) => h.code(name))),
            ),
      live && live.liveSeq > 0 && timeline(h, live, view),
      snapshot &&
        !(live?.pinned && !live.fork) &&
        snapshot.status !== "Invalid" &&
        h.div.class("pg-events").children(
          live?.fork && snapshot.runningWork.length > 0
            ? h.p
                .class("pg-summary")
                .children(
                  "This fork simulates Activities and child charts without accepting results. Return to Live discards the fork. You can supply results only for work still pending on live.",
                )
            : snapshot.trace.length === 1 &&
                !dirty &&
                h.p.class("pg-summary").children(renderInline(h, example.summary)),
          snapshot.acceptedEvents.length > 0 && h.h3("Send event"),
          snapshot.acceptedEvents.map((event) => eventForm(h, event, busy, !!live?.fork)),
          !live?.fork && snapshot.runningWork.map((work) => workForm(h, work, busy)),
          !live?.fork &&
            snapshot.canPrepare &&
            h.button
              .attrs({ type: "button", "data-pg-action": "prepare" })
              .disabled(busy)
              .children("Prepare v2"),
          !snapshot.acceptedEvents.length &&
            !snapshot.runningTimers.length &&
            !snapshot.runningWork.length &&
            !snapshot.hasTimers &&
            h.p(
              snapshot.status === "Done"
                ? "Complete. Restart to try another path."
                : snapshot.trace.length === 1
                  ? "This example shows the initial state only. Choose another example to send events."
                  : "No further actions here. Restart or choose another example.",
            ),
          snapshot.runningTimers.map((timer) =>
            h.div
              .key(timer.ref)
              .class("pg-clock")
              .children(
                h.code(
                  timer.label,
                  " · ",
                  timer.remaining % 60000 === 0
                    ? timer.remaining / 60000 + " min"
                    : timer.remaining / 1000 + " s",
                  timer.deadline > 86400000 &&
                    " · " + new Date(timer.deadline).toISOString().slice(11, 19) + " UTC",
                ),
                h.button
                  .attrs({
                    type: "button",
                    "data-pg-action": "fireTimer",
                    "data-ref": timer.ref,
                    "aria-label": "Fire " + timer.label + " now",
                  })
                  .disabled(busy)
                  .children("Fire now"),
              ),
          ),
          (snapshot.hasTimers || snapshot.runningTimers.length > 0) && virtualClock(h, snapshot, busy),
        ),
      live?.inspection && inspector(h, live.inspection, view),
      h.div
        .class("pg-trace")
        .children(
          h.h3("Step trace"),
          snapshot?.trace.length
            ? h.ol
                .attr("aria-live", "polite")
                .children(
                  [...snapshot.trace]
                    .reverse()
                    .map((step) =>
                      h.li.children(
                        h.span(String(step.seq).padStart(2, "0")),
                        h.code(step.trigger),
                        h.span(step.outcome === "Step" ? "→" : step.outcome),
                        h.strong(leaves(step.paths) || step.root),
                      ),
                    ),
                )
            : h.p("Each step will show the event and the active state."),
        ),
    )
}

function diagnostics(h: SiteView<Panel>, view: Panel, host: boolean) {
  return h.section
    .class("pg-diagnostics")
    .attr("aria-label", "Diagnostics")
    .children(
      h.div
        .class("pg-head")
        .children(
          h.h2("Diagnostics"),
          h.span.class("pg-count").attr("role", "status").children(String(view.diagnostics.length)),
          h.span.class("pg-checks").children("TypeScript · motive-lint", !host && " · Graph"),
        ),
      view.diagnostics.length
        ? h.ol.children(
            view.diagnostics.map((item) =>
              h.li.children(
                h.button
                  .attrs({
                    type: "button",
                    "data-pg-action": "jump",
                    "data-severity": item.severity,
                    "data-line": String(item.line),
                    "data-column": String(item.column),
                  })
                  .children(
                    h.span(
                      item.source,
                      " · ",
                      item.code,
                      " · ",
                      String(item.line),
                      ":",
                      String(item.column),
                    ),
                    h.span(item.message),
                  ),
              ),
            ),
          )
        : !view.ready &&
            h.p
              .attr("role", "status")
              .children(
                view.error
                  ? "TypeScript unavailable. Showing the source preview."
                  : "Waiting for TypeScript…",
              ),
    )
}

const plural = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s")

/** What a check found, in one sentence. The steps follow it. */
function verdict({ status, bounds, untried, unreachable, violation, error }: PlaygroundCheck): string {
  if (status === "Failed") return "This check could not run. " + (error ?? "")
  if (violation) {
    const { kind, name, steps } = violation
    const after = steps.length ? " after " + plural(steps.length, "step") : " at the start"
    switch (kind) {
      case "Deadlock":
        return "Stuck" + after + ". Still running, and nothing can happen next."
      case "InvariantViolation":
        return "“" + name + "” is false" + after + "."
      case "TransitionViolation":
        return "Step " + steps.length + " breaks “" + name + "”."
      case "LivenessViolation":
        return violation.cycle.length
          ? "“" + name + "” may never happen. This path repeats forever."
          : "“" + name + "” never happens on this path."
      case "UnreachableState":
        return "Your inputs never reach " + name + "."
    }
  }
  if (status === "Partial") {
    const why: string[] = []
    if (bounds.length) why.push("stopped at " + bounds.join(" and ") + " before it finished")
    if (untried.length) why.push("had no way to " + untried.join(" or "))
    return "No violations found within bounds; the search " + why.join(", and ") + "."
  }
  return (
    "Every check held across all reachable states for these inputs." +
    (unreachable.length ? " They never reach " + unreachable.join(", ") + "." : "")
  )
}

function checks(h: SiteView<Panel>, view: Panel) {
  if (!view.checks.length) return
  const stale = !view.snapshot
  return h.section
    .class("pg-checks-panel")
    .attrs({ "aria-label": "Check", "data-stale": stale ? "" : undefined })
    .children(
      h.div.class("pg-head").children(
        h.h2("Check"),
        h.span
          .class("pg-checks")
          .attr("role", "status")
          .children(stale ? (view.busy ? "Checking…" : "Run your edits to check again") : "ModelCheck"),
      ),
      view.checks.map((check, index) => {
        const { name, status, states, transitions, violation } = check
        return h.article
          .key(index + name)
          .attr("data-status", status)
          .children(
            h.header.children(
              h.strong.class("pg-verdict").children(status),
              view.checks.length > 1 && h.code(name),
              status !== "Failed" &&
                h.span(plural(states, "state") + " · " + plural(transitions, "transition")),
            ),
            h.p(verdict(check)),
            violation &&
              (violation.steps.length > 0 || violation.cycle.length > 0) &&
              h.div.class("pg-witness").children(
                h.ol.children(
                  violation.steps.map((step, i) => h.li.key(i + step).children(h.code(step))),
                  violation.cycle.map((step, i) =>
                    h.li
                      .key("again" + i + step)
                      .attr("data-again", "")
                      .children(h.code(step), h.span("repeats")),
                  ),
                ),
                h.button
                  .attrs({
                    type: "button",
                    "data-pg-action": "witness",
                    "data-check": String(index),
                    "aria-label": "Load the steps " + name + " found into the timeline",
                  })
                  .disabled(stale || view.busy)
                  .children("Step through it"),
              ),
          )
      }),
    )
}

const Playground = Html.component({
  name: "MotivePlayground",
  props: Schema.declare<PlaygroundPageProps>(
    (value): value is PlaygroundPageProps =>
      Predicate.hasProperty(value, "catalog") &&
      Predicate.hasProperty(value, "mounted") &&
      Predicate.hasProperty(value, "polarity"),
  ),
  model: panel,
  message: panel,
  restore: false,
}).make({
  init: initialPlaygroundPanel,
  update: (_, next) => next,
  head: () => [HtmlHead.style(playgroundStyles)],
  view(h, view) {
    installEditorHost()
    const { catalog, exampleId, polarity, mounted } = h.props
    const examples = resolvePlaygroundExamples(catalog)
    const example = examples.find((item) => item.id === exampleId) ?? examples[0]!
    const host = example.mode === "host"
    const lesson = lessonLink(catalog, example)
    const query = view.query.trim().toLowerCase()
    const filtered = examples.filter((item) =>
      [item.section, item.title, item.id].join(" ").toLowerCase().includes(query),
    )
    const sections = [...new Set(filtered.map((item) => item.section))]
    return h.main
      .class("ms-page pg-page")
      .attrs({ "data-playground": example.id, "data-polarity": polarity })
      .children(
        h
          .el(tag)
          .prop("program", { example, mounted, polarity, catalog } satisfies Binding)
          .on(changed, (event) =>
            Predicate.hasProperty(event, "detail") && Schema.is(panel)(event.detail)
              ? event.detail
              : undefined,
          )
          .children(
            h.div.class("pg-title").children(
              h.h1.class("ms-sr-only").children("Playground"),
              h.input.attrs({
                type: "search",
                "data-pg-search": "",
                "aria-label": "Filter examples",
                placeholder: "Filter examples…",
                autocomplete: "off",
              }),
              h.label.children(
                h.select
                  .attrs({ "data-pg-example": "", "aria-label": "Example" })
                  .value(query ? "" : example.id)
                  .children(
                    !!query &&
                      h.option
                        .attrs({ value: "", disabled: "" })
                        .children(
                          filtered.length
                            ? filtered.length === 1
                              ? "1 match"
                              : filtered.length + " matches"
                            : "No matches",
                        ),
                    sections.map((section) =>
                      h
                        .el("optgroup")
                        .attr("label", section)
                        .children(
                          filtered
                            .filter((item) => item.section === section)
                            .map((item) =>
                              h.option
                                .key(item.id)
                                .attrs({
                                  value: item.id,
                                  selected: !query && item.id === example.id ? "" : undefined,
                                })
                                .children(item.title),
                            ),
                        ),
                    ),
                  ),
              ),
              h.div.class("pg-actions").children(
                h.div
                  .class("pg-tools")
                  .attrs({ role: "group", "aria-label": "Source actions" })
                  .children(
                    !host && action(h, "run", view.busy ? "Running…" : "Run", !view.ready || view.busy),
                    action(h, "restore", "Restore original", !view.ready),
                    action(h, "copy", "Copy source"),
                    action(h, "download", "Download .ts"),
                  ),
                lesson && h.a.attr("href", lesson).children("Open lesson →"),
              ),
            ),
            h.div
              .class("pg-switch")
              .attrs({ role: "group", "aria-label": "Playground view" })
              .children(
                h.button
                  .attrs({
                    type: "button",
                    "data-pg-action": "code",
                    "aria-pressed": view.pane === "code" ? "true" : "false",
                  })
                  .children("Code"),
                h.button
                  .attrs({
                    type: "button",
                    "data-pg-action": "simulator",
                    "aria-pressed": view.pane === "simulator" ? "true" : "false",
                  })
                  .children(host ? "Files" : "Simulator"),
              ),
            exampleId !== undefined &&
              example.id !== exampleId &&
              h.p
                .class("pg-error")
                .attr("role", "alert")
                .children("Unknown example “", exampleId, "”. Showing ", example.title, " instead."),
            view.notice && h.span.class("pg-notice").attr("role", "status").children(view.notice),
            view.error && h.p.class("pg-error").attr("role", "alert").children(view.error),
            h.div
              .class("pg-workspace")
              .attrs({ "data-pane": view.pane, "data-expanded": String(view.expanded && !!view.snapshot) })
              .children(
                h.section
                  .class("pg-source")
                  .attr("aria-label", "Source editor")
                  .children(
                    h.div.class("pg-head").children(
                      h.strong(h.span.class("pg-ts").children("TS"), example.filename),
                      h.span
                        .class("pg-ready")
                        .attrs({ role: "status", "data-ready": String(!!view.ready) })
                        .children(view.ready || (view.error ? "Source preview" : "Loading TypeScript…")),
                    ),
                    h.div
                      .class("pg-code")
                      .attr("data-ready", String(!!view.ready))
                      .children(
                        h.pre.attr("tabindex", "0").children(h.code(example.sourceCode)),
                        h.div.attr("data-pg-mount", ""),
                      ),
                  ),
                PlaygroundSimulator(h, example, view, polarity, catalog),
                !host && checks(h, view),
                diagnostics(h, view, host),
              ),
          ),
      )
  },
})

export function PlaygroundPage<Msg>(h: SiteView<Msg>, props: PlaygroundPageProps): View.Content<Msg> {
  return Playground(h, { key: props.exampleId ?? "call", props })
}
