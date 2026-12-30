import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { type Explorable, type SourceHighlightRange } from "../contracts.js"
import { deployTargetIds, deployTargets, serverCode, type DeployTargetId } from "../data/deployTargets.js"
import { CodeFrame } from "./CodeFrame.js"
import type { SiteView } from "./Html.js"

const Target = Schema.Literals(deployTargetIds)
const terms = ["SqlClient", "Storage", "Replicas", "Fencing", "Wake", "Transport & Auth"] as const

// Target imports may wrap after `from` to fit the code column; mark both lines.
const targetSpecifier =
  /^(?:import .* from |\s+)"(?:@alchemy\.run\/|@radiantops\/motive-alchemy\/(?!platform)|alchemy\/Command|\.\/vault\.ts)/u

// The shared live Layer and stack state bound the target-specific declarations.
function highlights(code: string): SourceHighlightRange[] {
  const ranges: SourceHighlightRange[] = []
  let block: string | undefined
  const lines = code.split("\n")
  for (const [index, line] of lines.entries()) {
    if (line.startsWith("const live =") || line.trim() === "state,") block = undefined
    if (/^const (host|origin) = /u.test(line)) block = "Configuration"
    if (line.includes("providers: Motive.providers(")) block = "Providers"
    const targetImport =
      targetSpecifier.test(line) ||
      (line.endsWith(" from") && targetSpecifier.test(lines[index + 1] ?? "")) ||
      line.startsWith("import { Config,")
    const label = targetImport ? "Target" : block
    if (label) ranges.push({ startLine: index + 1, endLine: index + 1, label })
  }
  return ranges
}

function invariant<Msg>(h: SiteView<Msg>) {
  const fixed = h.span.class("ms-iae-fixed").children("0 lines changed in server.ts")
  return h.details
    .attr("data-iae-invariant", "")
    .children(
      h.summary.children(
        h.span
          .class("ms-file")
          .children(h.span.class("ms-file-type").attr("aria-hidden", "true").children("TS"), "server.ts"),
        h.span.class("ms-iae-fixed").children("0 lines changed"),
      ),
      CodeFrame(h, { filename: "server.ts", code: serverCode, headerAction: fixed }),
    )
}

function tabs(h: SiteView<DeployTargetId>, current: DeployTargetId) {
  return h.div
    .class("ms-iae-tabs")
    .attrs({ role: "tablist", "aria-label": "Deployment target" })
    .children(
      deployTargetIds.map((id, index) => {
        const { label } = deployTargets[id]
        const [name = label] = label.split(" ")
        return h.button
          .key(id)
          .attrs({
            id: h.id("target", id),
            type: "button",
            role: "tab",
            "aria-label": label,
            "data-iae-tab": id,
            "aria-controls": h.id("plan"),
            "aria-selected": id === current ? "true" : "false",
            tabindex: id === current ? "0" : "-1",
          })
          .on("click", id)
          .on(
            "keydown",
            ({ key, meta, ctrl, alt, composing }) => {
              if (meta || ctrl || alt || composing) return undefined
              const next =
                key === "Home"
                  ? deployTargetIds[0]
                  : key === "End"
                    ? deployTargetIds.at(-1)
                    : key === "ArrowLeft"
                      ? deployTargetIds.at(index - 1)
                      : key === "ArrowRight"
                        ? deployTargetIds[(index + 1) % deployTargetIds.length]
                        : undefined
              if (next && typeof document !== "undefined") {
                const tab = document.getElementById(h.id("target", next))
                tab?.focus({ preventScroll: true })
                tab?.scrollIntoView({ inline: "nearest", block: "nearest" })
              }
              return next
            },
            { preventDefault: true },
          )
          .children(
            id === "neon"
              ? h.span(label)
              : h.span(name, h.span.class("ms-iae-qualifier").children(label.slice(name.length))),
          )
      }),
    )
}

function ledger<Msg>(h: SiteView<Msg>, id: DeployTargetId) {
  const { resources, guarantees, secretBoundary } = deployTargets[id]
  const value = (text: string) =>
    text
      .split(" · ")
      .flatMap((part, i) => (i ? [h.span.class("ms-iae-divider").children(" · "), part] : [part]))
  return h.div.class("ms-iae-ledger").children(
    h.div
      .class("ms-iae-resources")
      .children(
        h.strong("Planned Alchemy Resources"),
        h.ul.children(
          resources.map(([kind, detail, badge]) =>
            h.li.children(
              h.code(kind),
              h.span(value(detail)),
              badge &&
                (typeof badge === "string"
                  ? h.span.class("ms-iae-badge").children(badge)
                  : h.code.class("ms-iae-badge").children(badge.code)),
            ),
          ),
        ),
      ),
    h.div.class("ms-iae-guarantees").children(
      h.strong("Storage, Fencing, Wake & Secrets"),
      h.dl.children(
        terms.map((term) => h.div.children(h.dt(term), h.dd(value(guarantees[term])))),
        h.div.children(h.dt("Secrets"), h.dd(secretBoundary)),
      ),
    ),
  )
}

export const deployStyles = `@layer motive-workbench, site-tokens, site-base, site-layout, site-components;
@layer site-components {
  @scope ([data-lesson="deployment/overview"]) {
    :is([data-iae-invariant], .ms-source-fold) > summary {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
      padding: 10px 12px; background: var(--ms-surface);
    }
    :is([data-iae-invariant], .ms-source-fold) > summary::before {
      content: ""; width: 7px; height: 7px; border: solid currentColor; border-width: 0 1.5px 1.5px 0;
      transform: rotate(-45deg); color: var(--ms-ink-muted);
    }
    :is([data-iae-invariant], .ms-source-fold)[open] > summary::before { transform: rotate(45deg); }
    .ms-lesson-prose .ms-source-fold {
      max-inline-size: var(--ms-measure); position: relative;
      & summary { min-block-size: 43px; }
      & summary .ms-file { margin: 0; color: var(--ms-ink); font-size: 12px; }
      & summary .ms-file-type { margin: 0; font-size: 12px; color: var(--ms-accent); }
      & summary > span:last-child { margin-inline-start: auto; }
      &[open] summary {
        position: absolute; z-index: 1; inset: 0 5rem auto 0; background: transparent;
        border-color: transparent;
      }
      &[open] summary > span:last-child, &[open] .ms-code-head .ms-file { display: none; }
      &[open] .ms-code-head { justify-content: flex-end; }
      &[open] figure { margin-block-start: 0; }
    }
    @media (max-width: 560px) {
      .ms-lesson-prose .ms-source-fold[open] summary { inset-inline-end: 3rem; }
    }
    :scope .ms-lesson-article .ms-inline-code { margin-inline: 0; padding-inline: .18em; }
    :scope .ms-lesson-prose .ms-prose code.ms-inline-code {
      overflow-wrap: break-word; word-break: normal; box-decoration-break: slice;
    }
    #rpc-transport-and-operations li .ms-inline-code { display: inline-block; max-inline-size: 100%; }
    .ms-cli-flag { white-space: nowrap; }
    @media (width < 360px) {
      .ms-lesson-prose .ms-prose code.ms-inline-code { font-size: 12.5px; }
    }
    .ms-prose figure .ms-code-scroll { container: ms-source / scroll-state; }
    .ms-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-prose figure .ms-code-scroll .ms-source {
      white-space: pre; overflow-wrap: normal; text-indent: 0; padding-inline-start: 0;
    }
    #target-operations-matrix td:first-child .ms-inline-code {
      display: block; margin-block-start: 3px; background: none; padding: 0;
      font: 500 12px/1.5 var(--ms-mono); color: var(--ms-ink-muted);
    }
    @media (width >= 640px) {
      #target-operations-matrix td:first-child { min-inline-size: 17ch; }
    }
  }
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-iae {
      container: ms-iae / inline-size; background: var(--ms-surface);
      display: grid; grid-template-columns: minmax(0, 1fr) auto;
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
      font: 400 13px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
      text-wrap: wrap; scroll-margin-block-start: calc(var(--ms-header) + 12px);
    }
    .ms-prose .ms-iae { margin-block: 1.5rem; }
    .ms-iae > * { grid-column: 1 / -1; }
    .ms-iae-head {
      display: flex; align-items: center; gap: 10px; padding: 6px 14px;
      border-block-end: 1px solid var(--ms-hairline);
    }
    .ms-iae-head code { font: 500 12px/1.5 var(--ms-mono); color: var(--ms-ink-muted); }
    [data-lesson="deployment/overview"] .ms-prose {
      /* Keep one measure across the different heading, body and callout font sizes. */
      --ms-measure: 750px;
      & h2 { max-inline-size: var(--ms-measure); }
      & h2 + h3 { margin-block-start: 1.5rem; }
    }
    @media (width < 640px) {
      #target-operations-matrix .ms-table-scroll table {
        display: block; font-size: 14px;
        & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
        & tbody { display: grid; gap: 12px; }
        & tr {
          display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: 10px;
          padding: 14px; background: var(--ms-surface); border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner);
        }
        & td[data-column] { display: block; min-width: 0; border: 0; padding: 0; }
        & td:first-child { font-size: 16px; font-weight: 620; text-wrap: balance; }
        & td:nth-child(-n+2)::before { content: none; }
        & td:nth-child(n+3) { grid-column: 1 / -1; }
        & td:nth-child(3) { padding-block-start: 10px; border-block-start: 1px solid var(--ms-hairline); }
        & td:nth-child(n+3)::before {
          display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
          font-size: 12px; font-weight: 555;
        }
      }
    }
    [data-lesson="deployment/overview"] .ms-lesson-prose { margin-block-start: 24px; }
    @media (width < 1024px) {
      [data-lesson="deployment/overview"] .ms-lesson-context {
        grid-row: auto; grid-column: 1 / -1; justify-self: start;
      }
    }
    [data-lesson="deployment/overview"] [data-proof] {
      display: inline-block; white-space: nowrap;
      font-weight: 560; font-size: 12px; padding: 3px 9px; border-radius: 16px;
      color: var(--ms-ok); background: var(--ms-ok-soft);
    }
    [data-lesson="deployment/overview"] [data-proof="preview"] { color: var(--ms-warn); background: var(--ms-warn-soft); }
    .ms-iae-tabs {
      display: flex; overflow-x: auto; scrollbar-width: thin;
      background: var(--ms-canvas); border-block-end: 1px solid var(--ms-hairline);
      border-radius: var(--ms-radius) var(--ms-radius) 0 0;
    }
    .ms-iae-tabs button {
      flex: 1 0 auto; min-height: 40px; padding: 7px 14px 5px; color: var(--ms-ink-muted);
      font-weight: 550; letter-spacing: -.01em; white-space: nowrap;
      border: 0; border-block-end: 2px solid transparent; border-radius: 0;
      scroll-margin-block-start: var(--ms-header); font-variant-numeric: tabular-nums lining-nums;
      transition: color 110ms ease, background-color 110ms ease;
    }
    @container ms-iae (min-width: 1080px) {
      .ms-iae-tabs { grid-column: 1; border-start-end-radius: 0; }
      .ms-iae-head { grid-column: 2; inline-size: 260px; border-inline-start: 1px solid var(--ms-hairline); }
    }
    .ms-iae-tabs button:hover { background: var(--ms-well); color: var(--ms-ink); }
    .ms-iae-tabs button[aria-selected="true"] {
      color: var(--ms-accent); background: var(--ms-accent-subtle); border-block-end-color: currentColor;
    }
    .ms-iae-tabs button:focus-visible { outline-offset: -4px; }
    .ms-iae-plan, .ms-iae-ledger { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .ms-iae-plan { grid-template-areas: "server stack" "ledger ledger"; }
    [data-iae-target] { grid-area: stack; background: var(--ms-code-bg); }
    [data-iae-invariant] { grid-area: server; background: var(--ms-code-bg); position: relative; }
    [data-iae-invariant] > summary:focus-visible { outline-offset: -3px; }
    @supports selector(details::details-content) {
      @container ms-iae (width > 860px) {
        .ms-iae [data-iae-invariant] > summary { display: none; }
        [data-iae-invariant]::details-content { content-visibility: visible; }
      }
    }
    [data-iae-target], .ms-iae-ledger > div + div { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-iae .ms-iae-plan .ms-code-frame { margin: 0; border: 0; border-radius: 0; }
    .ms-iae .ms-code-scroll { max-block-size: none; line-height: 18px; padding-block: 10px; }
    .ms-iae .ms-code-scroll pre > code { display: block; }
    .ms-iae .ms-code-line { block-size: auto; min-block-size: 18px; transition: none; }
    .ms-iae-fixed, .ms-iae-badge {
      display: inline-flex; align-items: center; width: fit-content; background: var(--ms-ok-soft);
      color: var(--ms-ok); border-radius: var(--ms-key); padding: 2px 6px; font-size: 12px; font-weight: 550;
    }
    .ms-iae-fixed { gap: 6px; }
    .ms-iae-fixed::before {
      content: ""; width: 9px; height: 5px; border-inline-start: 1.5px solid;
      border-block-end: 1.5px solid; transform: translateY(-1px) rotate(-45deg);
    }
    .ms-iae-ledger { grid-area: ledger; border-block-start: 1px solid var(--ms-hairline); }
    .ms-iae-ledger > div { padding: 12px 16px; display: flex; flex-direction: column; }
    .ms-iae-ledger strong { font-weight: 620; letter-spacing: -.01em; margin-block-end: 7px; }
    .ms-iae .ms-iae-resources ul { list-style: none; padding: 0; margin: 0; }
    .ms-iae-resources li, .ms-iae-guarantees dl > div {
      display: flex; flex-wrap: wrap; gap: 3px clamp(8px, 1cqi, 12px); align-items: center;
      border-block-start: 1px solid var(--ms-hairline); padding-block: 4px; line-height: 20px;
    }
    .ms-iae .ms-iae-resources li + li { margin: 0; }
    .ms-iae-resources code, .ms-iae-guarantees dd { font: 500 12px/1.5 var(--ms-mono); }
    .ms-iae-resources li > span:first-of-type, .ms-iae-guarantees dt { color: var(--ms-ink-muted); }
    .ms-iae .ms-iae-badge {
      margin-inline-start: auto; background: var(--ms-well); color: var(--ms-ink); line-height: 16px;
    }
    .ms-iae-guarantees dl > div { justify-content: space-between; }
    @media (max-height: 960px) {
      @container ms-iae (min-width: 861px) {
        .ms-iae .ms-code-head { min-height: 36px; padding-block: 2px; }
        .ms-iae .ms-code-scroll { padding-block: 4px; line-height: 16px; }
        .ms-iae .ms-code-line { min-block-size: 16px; }
        .ms-iae-ledger > div { padding: 8px 16px; }
        .ms-iae-ledger strong { margin-block-end: 4px; }
        .ms-iae-resources li, .ms-iae-guarantees dl > div { padding-block: 3px; }
      }
    }
    @container ms-iae (max-width: 860px) {
      .ms-iae-plan, .ms-iae-ledger { grid-template-columns: minmax(0, 1fr); }
      .ms-iae-plan { grid-template-areas: "server" "stack" "ledger"; }
      [data-iae-target] { border-inline-start: 0; }
      [data-iae-invariant], .ms-iae-ledger > div + div {
        border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline);
      }
      /* A hidden Copy button must not start a color transition on a theme change. */
      [data-iae-invariant]:not([open]) .ms-code-frame { display: none; }
      [data-iae-invariant][open] > summary { padding-inline-end: 90px; border-block-end: 1px solid var(--ms-hairline); }
      [data-iae-invariant] .ms-code-head {
        position: absolute; inset-block-start: 0; inset-inline-end: 0; border: 0; background: transparent;
      }
      [data-iae-invariant] .ms-code-head :is(.ms-file, .ms-iae-fixed) { display: none; }
      .ms-iae-tabs button { min-height: 40px; padding-inline: 12px; }
      .ms-iae-resources li { padding-block: 7px; }
    }
    @container ms-iae (width < 640px) {
      .ms-iae-tabs { flex-wrap: wrap; gap: 6px; padding: 8px; }
      .ms-iae-tabs button {
        flex: 1 0 21%; min-height: 36px; padding: 5px 4px;
        border: 1px solid var(--ms-border); border-radius: var(--ms-key);
      }
      .ms-iae-tabs button[aria-selected="true"] { border-color: currentColor; }
      .ms-iae-qualifier { display: none; }
      .ms-iae-guarantees dl > div { display: grid; grid-template-columns: 8.5em minmax(0,1fr); align-items: baseline; }
      .ms-iae-guarantees dd { text-align: start; }
      .ms-iae-resources li { display: grid; grid-template-columns: minmax(0,1fr) auto; }
      .ms-iae-resources li > span:first-of-type { grid-column: 1; }
      .ms-iae .ms-iae-badge { grid-column: 2; grid-row: 1 / 3; }
      .ms-iae-divider { display: block; font-size: 0; line-height: 0; }
    }
    @container ms-iae (max-width: 520px) {
      [data-iae-invariant][open] > summary { padding-inline-end: 44px; }
    }
    /* Soft-wrap at token boundaries without changing the source copied or compiled. */
    @container ms-code (max-width: 460px) {
      .ms-iae .ms-code-scroll pre { inline-size: 100%; }
      .ms-iae .ms-source {
        white-space: pre-wrap; overflow-wrap: anywhere; padding-inline-start: 2ch; text-indent: -2ch;
      }
      .ms-iae .ms-source [data-token="string"] {
        display: inline-block; vertical-align: top; max-inline-size: 100%; text-indent: 0;
      }
    }
    @container ms-iae (max-width: 440px) {
      .ms-iae-ledger > div { padding: 12px; }
      .ms-iae .ms-code-line { column-gap: 7px; padding-inline: 4px 6px; }
      .ms-iae-resources li { gap: 4px 10px; }
    }
    @container ms-iae (max-width: 340px) {
      .ms-iae-ledger > div { padding-block: 5px; }
      .ms-iae-resources li > code:first-child { grid-column: 1 / -1; }
      .ms-iae .ms-iae-badge { grid-row: 2; }
      .ms-iae-ledger strong { margin-block-end: 3px; }
      .ms-iae-resources li, .ms-iae-guarantees dl > div { padding-block: 2px; gap: 1px 6px; line-height: 17px; }
      .ms-iae-resources code, .ms-iae-guarantees dd { line-height: 1.35; }
    }
    @media (forced-colors: active) {
      .ms-iae-tabs [aria-selected="true"] { text-decoration: underline 2px; }
    }
  }
}`

const Plan = Html.component({
  name: "DeploymentPlanExplorer",
  props: Schema.Struct({}),
  model: Target,
  message: Target,
  restore: false,
}).make({
  init: () => "docker" as const,
  update: (_, target) => target,
  head: () => [HtmlHead.style(deployStyles)],
  view(h, id) {
    const target = deployTargets[id]
    const live = target.proofStatus === "verified-live"
    return h.section
      .class("ms-iae")
      .attrs({
        "aria-label": "Deployment Plan Explorer",
        "data-iae": "",
        "data-explorable": "deployment-plan",
      })
      .children(
        tabs(h, id),
        h.div
          .class("ms-iae-head")
          .attr("aria-live", "polite")
          .children(
            h.span
              .attr("data-proof", live ? "live" : "preview")
              .children(live ? "Verified live" : "Preview"),
            h.code(target.subpaths.join(" · ")),
          ),
        h.div
          .class("ms-iae-plan")
          .attrs({ id: h.id("plan"), role: "tabpanel", "aria-labelledby": h.id("target", id) })
          .children(
            h.lazy(invariant<DeployTargetId>),
            h.div.attr("data-iae-target", id).children(
              CodeFrame(h, {
                code: target.code,
                filename: "alchemy.run.ts",
                highlightLines: highlights(target.code),
                showLabels: false,
                revealLine: 1,
              }),
            ),
            ledger(h, id),
          ),
      )
  },
})

export const DeploymentPlanExplorer: Explorable = {
  _tag: "Explorable",
  title: "Deployment Plan Explorer",
  outcome:
    "Compare seven compiled alchemy.run.ts stacks around the same server.ts, with planned resources, storage, fencing, deadline wakes, and secrets.",
  render: (h, key) => Plan(h, { key, props: {} }),
}
