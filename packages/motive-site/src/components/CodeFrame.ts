import { Effect, Hash, Schema, Stream } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { scrollRegion, type SiteView } from "./Html.js"
import type { DocBlock, SourceHighlightRange } from "../contracts.js"

type Language = Extract<DocBlock, { _tag: "Code" }>["language"]
export interface CodeToken {
  readonly kind:
    | "plain"
    | "keyword"
    | "type"
    | "string"
    | "number"
    | "comment"
    | "punct"
    | "operator"
    | "fn"
  readonly text: string
}
type Lines = ReadonlyArray<ReadonlyArray<CodeToken>>

const keywords = new Set(
  (
    "abstract as async await break case catch class const continue debugger declare default delete do else enum export " +
    "extends false finally for from function get if implements import in infer instanceof interface is keyof let " +
    "namespace new null of override private protected public readonly return satisfies set static super switch " +
    "this throw true try type typeof undefined unique using var while with yield"
  ).split(" "),
)
const primitives = new Set("any bigint boolean never number object string symbol unknown void".split(" "))
const sql = new Set(
  (
    "ADD ALL ALTER AND AS ASC BEGIN BETWEEN BY CHECK COLUMN COMMIT CONFLICT CONSTRAINT CREATE DATABASE DEFAULT DELETE " +
    "DESC DO DROP EXISTS FALSE FOR FOREIGN FROM GROUP HAVING IF IN INDEX INNER INSERT INTO IS JOIN KEY LEFT LIMIT NOT " +
    "NOTHING NULL OFFSET ON OR ORDER OUTER PRIMARY REFERENCES RETURNING RIGHT ROLLBACK SELECT SET TABLE THEN TRANSACTION " +
    "TRUE UNION UNIQUE UPDATE VALUES WHEN WHERE WITH"
  ).split(" "),
)
const shell = new Set(
  "case do done echo elif else esac export fi for function if in local set then while".split(" "),
)

function wordKind(word: string, tail: string, language: Language, command: boolean): CodeToken["kind"] {
  if (language === "bash")
    return shell.has(word) ? "keyword" : command ? "fn" : word.startsWith("$") ? "type" : "plain"
  if (language === "sql") {
    if (sql.has(word.toUpperCase())) return "keyword"
    if (/^(?:BIGINT|BOOLEAN|INT|INTEGER|JSONB?|REAL|SERIAL|TEXT|TIMESTAMPTZ?|UUID|VARCHAR)$/iu.test(word))
      return "type"
  } else {
    if (keywords.has(word)) return "keyword"
    if (primitives.has(word) || /^\p{Lu}/u.test(word)) return "type"
  }
  return /^\s*\(/u.test(tail) ? "fn" : "plain"
}

// Scan only at the cursor. Quoted text, comments and template expressions
// can span lines. Nothing in the source is ever interpreted as HTML.
function tokenize(code: string, language: Language): Lines {
  const ts = language === "ts"
  const bash = language === "bash"
  const identifier = /[$_\p{ID_Start}][$_\p{ID_Continue}]*/uy
  const number =
    /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.[\d_]+)(?:[eE][+-]?[\d_]+)?)n?/uy
  const space = /\s+/uy
  const operator = /(?:===|!==|=>|==|!=|<=|>=|\?\.|\?\?|&&|\|\||\+\+|--|\*\*|\.\.\.|[=+*/%<>!&|?:^~-])/uy
  const depths: number[] = []
  let quote = ""
  let block = false
  return code.split(/\r\n?|\n/u).map((line) => {
    const tokens: CodeToken[] = []
    let offset = 0
    let command = true
    function take(kind: CodeToken["kind"], end: number) {
      const text = line.slice(offset, end)
      if (!text) return
      tokens.push({ kind, text })
      if (bash && text.trim()) command = text === "|" || text === "&&" || text === "||" || text === ";"
      offset = end
    }
    function match(pattern: RegExp) {
      pattern.lastIndex = offset
      return pattern.exec(line)?.[0]
    }
    while (offset < line.length) {
      const c = line.charAt(offset)
      if (block || (!quote && !bash && line.startsWith("/*", offset))) {
        const end = line.indexOf("*/", offset + (block ? 0 : 2))
        block = end < 0
        take("comment", block ? line.length : end + 2)
        continue
      }
      if (quote || c === "'" || c === '"' || (ts && c === "`")) {
        let i = offset
        if (!quote) {
          quote = c
          i++
        }
        while (i < line.length) {
          if (line[i] === "\\" && language !== "sql" && !(bash && quote === "'")) {
            i += 2
            continue
          }
          if (quote === "`" && line.startsWith("${", i)) {
            take("string", i)
            depths.push(0)
            quote = ""
            take("operator", i + 2)
            break
          }
          if (line[i++] === quote) {
            if (language === "sql" && line[i] === quote) {
              i++
              continue
            }
            quote = ""
            break
          }
        }
        if (i > offset) take("string", Math.min(i, line.length))
        if (ts && quote !== "`" && !line.endsWith("\\")) quote = ""
        continue
      }
      if (ts && depths.length && (c === "{" || c === "}")) {
        const depth = depths.pop() ?? 0
        if (c === "}" && depth === 0) {
          take("operator", offset + 1)
          quote = "`"
        } else {
          depths.push(depth + (c === "{" ? 1 : -1))
          take("punct", offset + 1)
        }
        continue
      }
      if (
        bash
          ? c === "#" && (!offset || /\s/u.test(line.charAt(offset - 1)))
          : line.startsWith(ts ? "//" : "--", offset)
      ) {
        take("comment", line.length)
        break
      }
      const blank = match(space)
      if (blank) {
        take("plain", offset + blank.length)
        continue
      }
      const word = match(identifier)
      if (word) {
        const end = offset + word.length
        take(wordKind(word, line.slice(end), language, command), end)
        continue
      }
      const digits = match(number)
      if (digits) {
        take("number", offset + digits.length)
        continue
      }
      const op = match(operator)
      if (op) take("operator", offset + op.length)
      else take("punct", offset + ((line.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1))
    }
    return tokens
  })
}

export function tokenizeTypeScript(code: string): ReadonlyArray<ReadonlyArray<CodeToken>> {
  return tokenize(code, "ts")
}
export function tokenizeBash(code: string): Lines {
  return tokenize(code, "bash")
}
export function tokenizeSql(code: string): Lines {
  return tokenize(code, "sql")
}

const CopyStatus = Schema.Literals(["Copy", "Copied", "Copy unavailable"])
class Copy extends Command.Service<Copy>()("@radiantops/motive-site/CopySource", {
  args: { code: Schema.String },
  mode: "switch",
  stream: true,
  success: CopyStatus,
}) {}
const clipboard = Copy.toLayer(({ code }) =>
  Stream.concat(
    Stream.fromEffect(
      Effect.tryPromise(() => navigator.clipboard.writeText(code)).pipe(
        Effect.match({ onSuccess: () => "Copied" as const, onFailure: () => "Copy unavailable" as const }),
      ),
    ),
    Stream.fromEffect(Effect.as(Effect.sleep(2200), "Copy" as const)),
  ),
)

export const CopyButton = Component.provide(
  Html.component({
    name: "MotiveCopyButton",
    props: Schema.Struct({
      code: Schema.String,
      install: Schema.optionalKey(Schema.Boolean),
      /** Shown in place of the text it copies, when that text is too long for a button. */
      label: Schema.optionalKey(Schema.String),
    }),
    model: CopyStatus,
    message: Schema.Literals(["Write", "Copy", "Copied", "Copy unavailable"]),
    restore: false,
  }).make({
    init: () => "Copy" as const,
    update: ($, action) => (action === "Write" ? $.run(Copy.make($.props)) : action),
    view: (h, status) =>
      h.span.class("ms-clipboard").children(
        h.button
          .class(h.props.install || h.props.label ? "ms-install" : "ms-copy")
          .attrs({
            type: "button",
            "aria-label": h.props.label ?? (h.props.install ? "Copy " + h.props.code : "Copy code"),
          })
          .on("click", "Write")
          .children(
            h.props.install && h.code(status === "Copy" ? h.props.code : status),
            h.props.label && h.span(status === "Copy" ? h.props.label : status),
            h.svg
              .attrs({
                width: "15",
                height: "15",
                viewBox: "0 0 16 16",
                fill: "none",
                stroke: "currentColor",
                "stroke-width": "1.3",
                "stroke-linejoin": "round",
                "aria-hidden": "true",
              })
              .children(
                status === "Copied"
                  ? h.path.attr("d", "M2.5 8.5 6.4 12 14 4")
                  : [
                      h.rect.attrs({ x: "5.5", y: "5.5", width: "8.5", height: "9", rx: "1.5" }),
                      h.path.attr(
                        "d",
                        "M10.5 3.5v-.6A1.4 1.4 0 0 0 9.1 1.5H3.4A1.4 1.4 0 0 0 2 2.9v6.2a1.4 1.4 0 0 0 1.4 1.4H4",
                      ),
                    ],
              ),
            !h.props.install && !h.props.label && h.span(status),
          ),
        h.span
          .class("ms-sr-only")
          .attrs({ role: "status", "aria-live": "polite" })
          .children(
            status === "Copy"
              ? ""
              : status === "Copied"
                ? h.props.label
                  ? "Copied"
                  : "Code copied"
                : status,
          ),
      ),
  }),
  clipboard,
)

const agentPrompt =
  "Read https://motive.radiantops.com/llms.txt, then look at my project. Tell me what Motive is good for, " +
  "where it would help here and where it wouldn't. Show me how to integrate it, and suggest one small thing to try first."

/** The two ways to begin: install it yourself, or hand your agent the question. */
export const StartButtons = <Msg>(h: SiteView<Msg>, key: string): ReadonlyArray<View.Content<Msg>> => [
  CopyButton(h, {
    key: key + "-install",
    props: { code: "pnpm add effect @radiantops/motive", install: true },
  }),
  CopyButton(h, {
    key: key + "-agent",
    props: { code: agentPrompt, label: "Copy instructions for your agent" },
  }),
]

export interface CodeFrameProps<Msg> {
  /** Supply a section/block key if a page repeats the same snippet. */
  readonly key?: string
  readonly code: string
  readonly language?: Language
  readonly filename?: string
  readonly highlightLines?: readonly SourceHighlightRange[]
  readonly changedLines?: readonly number[]
  readonly revealLine?: number
  readonly headerAction?: View.Content<Msg>
  readonly showLabels?: boolean
}

// The catalog is immutable. Bound the cache so a new code sample cannot
// keep older visits alive. Reusing token arrays also lets h.lazy skip spans.
const cache = new Map<string, Lines>()
function source(code: string, language: Language) {
  const key = language + ":" + code
  const cached = cache.get(key)
  if (cached) return cached
  const lines = tokenize(code, language)
  if (cache.size >= 16) cache.delete(cache.keys().next().value ?? "")
  cache.set(key, lines)
  return lines
}
function tokensView<Msg>(h: SiteView<Msg>, tokens: ReadonlyArray<CodeToken>) {
  return h.span.class("ms-source").children(
    tokens.map(({ kind, text }) => {
      // Commented examples are a single token. Let a wrapped call or diagnostic
      // break at its punctuation without changing the text readers copy.
      const content =
        kind === "comment" && /\S{24}/u.test(text)
          ? text.split(/(?=<)|(?<=[.(])/u).flatMap((part, i) => (i ? [h.wbr, part] : [part]))
          : text
      return h.span.attr("data-token", kind).children(content)
    }),
  )
}

export function CodeFrame<Msg>(h: SiteView<Msg>, props: CodeFrameProps<Msg>): View.Content<Msg> {
  const { code, filename } = props
  const language = props.language ?? "ts"
  const highlights = props.highlightLines ?? []
  const reveal = props.revealLine ?? highlights[0]?.startLine ?? 1
  const lines = source(code, language)
  const lineView = (tokens: readonly CodeToken[], index: number) => {
    const line = index + 1
    const range = highlights.some((span) => span.startLine <= line && line <= span.endLine)
    return h.span
      .key(String(line))
      .class("ms-code-line")
      .attrs({
        "data-line": String(line),
        "data-reveal": reveal === line ? "" : undefined,
        "data-highlight": range ? "" : undefined,
        "data-changed": props.changedLines?.includes(line) ? "" : undefined,
      })
      .children(
        h.span.class("ms-line-number").attr("aria-hidden", "true").children(String(line)),
        h.lazy(tokensView<Msg>, tokens),
      )
  }
  return h.div
    .class("ms-code-frame")
    .attr("data-language", language)
    .children(
      h.div.class("ms-code-head").children(
        h.span.class("ms-file").children(
          h.span
            .class("ms-file-type")
            .attr("aria-hidden", "true")
            .children(language === "bash" ? "$" : language.toUpperCase()),
          filename ?? (language === "ts" ? "TypeScript" : language === "sql" ? "SQL" : "Shell"),
        ),
        props.showLabels !== false &&
          highlights.length > 0 &&
          h.div
            .class("ms-annotations")
            .children(
              [...new Set(highlights.map((range) => range.label))].map((label) =>
                h.span.class("ms-line-label").children(label),
              ),
            ),
        h.div.class("ms-code-actions").children(
          props.headerAction,
          CopyButton(h, {
            key: `${props.key ?? filename ?? language}:${Hash.string(code)}`,
            props: { code },
          }),
        ),
      ),
      scrollRegion(h, `${filename ?? language}:${reveal}`)
        .attrs({
          class: "ms-code-scroll",
          role: "region",
          tabindex: "0",
          "aria-label": filename ?? "Source code",
        })
        .children(
          h.pre(
            h.code
              .style({ "--ms-digits": String(String(lines.length).length) })
              .children(lines.map(lineView)),
          ),
        ),
    )
}
