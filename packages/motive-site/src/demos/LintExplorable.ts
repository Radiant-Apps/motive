import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../components/CodeFrame.js"
import { breakIdentifier, scrollRegion, type SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { diffLines } from "../lessons/authoring.js"
import { exhibits } from "./lint/exhibits.js"
import { rules, severity } from "./lint/presets.js"
import { styles } from "./lint/styles.js"

const { sources, diagnostics, runs } = exhibits
const files = ["invoice.ts", "billing.ts"] as const
const presets = ["recommended", "application", "migration"] as const
const apiFlag = "--allow-api-changes"
const identityFlag = "--allow-identity-changes"
const Model = Schema.Struct({
  fix: Schema.Boolean,
  preset: Schema.Literals(presets),
  api: Schema.Boolean,
  identity: Schema.Boolean,
  file: Schema.Literals(files),
  selected: Schema.Int,
})
const Message = Schema.Union([
  Schema.Literals(["Check", "--fix", apiFlag, identityFlag, "Reset", ...presets, ...files]),
  Schema.Int,
])
type UI = SiteView<typeof Message.Type>
type State = typeof Model.Type
type Run = (typeof runs)[keyof typeof runs]
const initial: State = {
  fix: false,
  preset: "application",
  api: false,
  identity: false,
  file: "invoice.ts",
  selected: -1,
}

function button(h: UI, label: Exclude<typeof Message.Type, number>, pressed?: boolean, changed = false) {
  return h.button
    .attrs({
      type: "button",
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
      "aria-label": changed ? label + " (changed)" : undefined,
      "data-changed": changed ? "" : undefined,
    })
    .on("click", label)
    .children(label)
}

function controls(h: UI, state: State) {
  const { fix, preset, api, identity } = state
  const defaults =
    !api &&
    !identity &&
    preset === initial.preset &&
    state.file === initial.file &&
    state.selected === initial.selected
  return h.div
    .class("lint-controls")
    .children(
      h.div
        .attrs({ role: "group", "aria-label": "Run mode" })
        .children(
          button(h, "Check", !fix),
          button(h, "--fix", fix),
          h.button.attr("type", "button").disabled(defaults).on("click", "Reset").children("Reset"),
        ),
      fix
        ? h.div
            .attrs({ role: "group", "aria-label": "Fix authority" })
            .children(button(h, apiFlag, api), button(h, identityFlag, identity))
        : h.div
            .attrs({ role: "group", "aria-label": "Oxlint preset" })
            .children(presets.map((name) => button(h, name, preset === name))),
    )
}

function activeRun({ fix, api, identity }: State) {
  if (!fix) return { authority: undefined, result: undefined }
  if (api && identity) return { authority: "migrationFixAuthority", result: runs.migration }
  if (api) return { authority: 'publicApi: "change"', result: runs.api }
  if (identity) return { authority: 'durableIdentity: "change"', result: runs.identity }
  return { authority: "sourceFixAuthority", result: runs.source }
}

function command(h: UI, { preset, api, identity }: State, authority: string | undefined) {
  const args = authority
    ? ["motive-lint", "--fix", ...(api ? [apiFlag] : []), ...(identity ? [identityFlag] : []), ...files]
    : ["oxlint", ...files]
  const levels = diagnostics.map((d) => severity(d.rule, preset))
  const errors = levels.filter((level) => level === "error").length
  const warnings = levels.filter((level) => level === "warn").length
  return h.div
    .class("lint-command")
    .children(
      !authority && h.strong("Oxlint preset preview · " + preset),
      h.code(args.flatMap((arg, index) => [index > 0 && " ", h.span(arg)])),
      h.span(authority ?? (errors ? errors + " errors · exit 1" : warnings + " warnings · exit 0")),
    )
}

// Walk both line numbers so removals retain their original coordinates.
function sourceLines(before: string, after: string) {
  const { added, removed } = diffLines(before, after)
  const original = tokenizeTypeScript(before.trimEnd())
  const revised = before === after ? original : tokenizeTypeScript(after.trimEnd())
  const lines = []
  let oldLine = 1
  let newLine = 1
  while (oldLine <= original.length || newLine <= revised.length) {
    if (removed.includes(oldLine)) {
      lines.push({ line: oldLine, mark: "-", tokens: original[oldLine - 1]! })
      oldLine++
    } else {
      const addition = added.includes(newLine)
      lines.push({ line: newLine, mark: addition ? "+" : "", tokens: revised[newLine - 1]! })
      if (!addition) oldLine++
      newLine++
    }
  }
  return lines
}

function source(h: UI, state: State, run: Run | undefined) {
  const { file, selected, preset } = state
  const selectedLine = !run && diagnostics[selected]?.path === file ? diagnostics[selected].line : undefined
  const before = sources[file]
  const after = run?.files[file] ?? before
  return h.div.class("lint-source").children(
    h.div
      .class("lint-files")
      .attrs({ role: "group", "aria-label": "Source file" })
      .children(
        files.map((name) =>
          button(
            h,
            name,
            name === file,
            run?.changed.some((path) => path === name),
          ),
        ),
        run && h.small(before === after ? "Unchanged" : "Changed"),
      ),
    scrollRegion(h, file + ":" + (selectedLine ?? 0) + ":" + (run?.applied ?? "check"))
      .attrs({
        class: "lint-code",
        role: "region",
        "aria-label": file + (run ? " diff" : " source"),
        tabindex: "0",
      })
      .children(
        sourceLines(before, after).map(({ line, mark, tokens }, index) => {
          const finding =
            !run &&
            diagnostics.some(
              (d) => d.path === file && d.line === line && severity(d.rule, preset) !== "off",
            )
          return h.div
            .class("lint-line")
            .attrs({
              "data-line": String(line),
              "data-reveal": selectedLine === line || (!selectedLine && index === 0) ? "" : undefined,
              "data-current": selectedLine === line ? "" : undefined,
              "data-mark": mark || (finding ? "!" : undefined),
            })
            .children(
              h.span.attr("aria-hidden", "true").children(String(line)),
              h.b.children(
                mark && h.span.class("ms-sr-only").children(mark === "+" ? "Added " : "Removed "),
                h.span.attr("aria-hidden", "true").children(mark || (finding ? "!" : "")),
              ),
              h.code
                .class("ms-source")
                .children(tokens.map(({ text, kind }) => h.span.attr("data-token", kind).children(text))),
            )
        }),
      ),
  )
}

function findings(h: UI, { preset, selected, file }: State) {
  if (file === "billing.ts")
    return h.div
      .class("lint-findings")
      .children(
        h.strong.attr("role", "status").children("billing.ts · 0 findings (consumer file)"),
        h.div
          .class("lint-consumer")
          .children(
            "This file imports the state classes. Select invoice.ts to inspect the findings or switch to --fix to see which imports change.",
          ),
      )
  const reports = diagnostics.map((d) => severity(d.rule, preset))
  const count = reports.filter((level) => level !== "off").length
  return h.div.class("lint-findings").children(
    h.strong
      .attr("role", "status")
      .children("invoice.ts · " + count + " of " + reports.length + " diagnostics enabled"),
    h.div.class("lint-list").children(
      diagnostics.map((d, index) => {
        const current = file === d.path && selected === index
        return h.button
          .class("lint-finding")
          .attrs({
            type: "button",
            "aria-pressed": current ? "true" : "false",
            "data-severity": reports[index],
          })
          .on("click", index)
          .children(
            h.span
              .class("lint-location")
              .children(h.strong(d.rule), h.b(reports[index]), h.span("L" + d.line + ":" + d.column)),
            h.code(rules[d.rule]),
            h.span(d.message),
            current && h.code.class("lint-excerpt").children(sources[d.path].split("\n")[d.line - 1]),
          )
      }),
    ),
  )
}

function report(h: UI, run: Run) {
  const totals = {
    Applied: run.applied,
    Rewritten: run.changed.length,
    Refusals: run.refusals.length,
    Remaining: run.remaining.length,
  }
  return h.div.class("lint-report").children(
    h.div
      .class("lint-totals")
      .attr("role", "status")
      .children(Object.entries(totals).map(([name, n]) => h.span.children(name, h.strong(String(n))))),
    run.refusals.length > 0 &&
      h.div.children(
        h.strong("Refusals"),
        run.refusals.map(({ declaration, reason }) => h.div.children(h.code(declaration), h.span(reason))),
      ),
    h.div.children(
      h.strong("API update set · " + run.apiChanges.length),
      run.apiChanges.map(({ path, from, to, files }) =>
        h.div.children(
          h.code(path + ": '" + from + "' → '" + to + "'"),
          h.span("Update set: " + files.join(", ")),
        ),
      ),
    ),
    h.div.children(
      h.strong("Tag migration manifest · " + run.identityChanges.length),
      run.identityChanges.map(({ path, kind, from, to, declaration }) =>
        h.div.children(
          h.code(`identity migration: ${path}: ${kind} '${from}' -> '${to}' (${declaration})`),
        ),
      ),
      h.div
        .class("lint-checkpoints")
        .children(
          h.strong("Stored checkpoints rewritten: 0"),
          run.identityChanges.some(({ from }) => from === "InvoiceRoot")
            ? h.span.children(
                "Preserve the durable chart name with ",
                h.code.children(breakIdentifier(h, 'Statechart.named(newInvoice, "InvoiceRoot")')),
                ". Use that result as ",
                h.code("to"),
                " in ",
                h.code("Migration.make"),
                ", then run the migration for stored instances.",
              )
            : run.identityChanges.length > 0 &&
                h.span(
                  "Declare the tag change with Migration.make and run the migration for stored instances.",
                ),
        ),
    ),
  )
}

const Panel = Html.component({
  name: "LintExplorable",
  props: Schema.Struct({}),
  model: Model,
  message: Message,
  restore: false,
}).make({
  init: () => initial,
  update: ({ model }, event) => {
    if (typeof event === "number") return { ...model, selected: event, file: "invoice.ts" }
    switch (event) {
      case "Check":
      case "--fix":
        return { ...model, fix: event === "--fix" }
      case apiFlag:
        return { ...model, api: !model.api }
      case identityFlag:
        return { ...model, identity: !model.identity }
      case "Reset":
        return { ...initial, fix: model.fix }
      case "invoice.ts":
      case "billing.ts":
        return { ...model, file: event }
      default:
        return { ...model, preset: event }
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, state) {
    const { authority, result } = activeRun(state)
    return h.div
      .class("lint-lab")
      .attrs({
        role: "group",
        "aria-label": "Motive lint analyzer",
        "data-explorable": "lint-analyzer",
      })
      .children(
        controls(h, state),
        command(h, state, authority),
        h.div
          .class("lint-panes")
          .children(source(h, state, result), result ? report(h, result) : findings(h, state)),
      )
  },
})

export const renderLint: Explorable["render"] = (h, key) => Panel(h, { key, props: {} })
