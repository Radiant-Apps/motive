import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { SiteRoute, type SourceHighlightRange } from "../contracts.js"
import { deployTargetIds, deployTargets, serverCode, type DeployTargetId } from "../data/deployTargets.js"
import { CodeFrame } from "./CodeFrame.js"
import type { SiteView } from "./Html.js"

const Target = Schema.Literals(deployTargetIds)
const terms = ["SqlClient", "Storage", "Replicas", "Fencing", "Wake", "Transport & Auth"] as const

// Target imports may wrap after `from` to fit the code column; mark both lines.
const targetSpecifier =
  /^(?:import .* from |\s+)"(?:@alchemy\.run\/|@radiantops\/motive-alchemy\/(?!platform)|alchemy\/Command|\.\/vault\.ts)/u

// Mark only the lines that change between plans. A blank line ends a host
// declaration and the shared state property ends the provider expression.
function highlights(code: string): SourceHighlightRange[] {
  const ranges: SourceHighlightRange[] = []
  let block: string | undefined
  const lines = code.split("\n")
  for (const [index, line] of lines.entries()) {
    if (!line || line.trim() === "state,") block = undefined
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
        fixed,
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
              ? h.span(h.span.class("ms-iae-qualifier").children("Fly + "), "Neon")
              : h.span(name, h.span.class("ms-iae-qualifier").children(label.slice(name.length))),
          )
      }),
    )
}

function ledger<Msg>(h: SiteView<Msg>, id: DeployTargetId) {
  const { resources, guarantees } = deployTargets[id]
  return h.div
    .class("ms-iae-ledger")
    .children(
      h.div
        .class("ms-iae-resources")
        .children(
          h.strong("Planned Alchemy Resources"),
          h.ul.children(
            resources.map(([kind, detail, badge]) =>
              h.li.children(
                h.code(kind),
                h.span(detail),
                badge &&
                  (typeof badge === "string"
                    ? h.span.class("ms-iae-badge").children(badge)
                    : h.code.class("ms-iae-badge").children(badge.code)),
              ),
            ),
          ),
        ),
      h.div
        .class("ms-iae-guarantees")
        .children(
          h.strong("Storage, Fencing & Wake Behavior"),
          h.dl.children(terms.map((term) => h.div.children(h.dt(term), h.dd(guarantees[term])))),
        ),
    )
}

export const deployStyles = `@layer motive-workbench, site-tokens, site-base, site-layout, site-components;
@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-iae {
      container: ms-iae / inline-size; background: var(--ms-surface);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
      font: 400 13px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
      text-wrap: wrap; scroll-margin-block-start: calc(var(--ms-header) + 12px);
    }
    .ms-home > .ms-iae { margin-block-start: clamp(60px, 7vw, 100px); box-shadow: var(--ms-shadow); }
    .ms-prose .ms-iae { margin-block: 1.5rem; }
    .ms-iae-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      padding: 15px 18px; gap: 4px 16px;
    }
    .ms-iae-head > div { display: grid; gap: 3px; }
    .ms-iae .ms-iae-head .ms-eyebrow { margin: 0; text-transform: none; letter-spacing: 0; }
    .ms-iae-head h2 { font-size: clamp(23px, 2.2cqi, 30px); letter-spacing: -.035em; }
    .ms-iae-head strong { font-size: 16px; font-weight: 620; letter-spacing: -.015em; }
    .ms-iae-head a { display: inline-flex; align-items: center; min-height: 32px; font-weight: 560; text-decoration: none; }
    .ms-iae-head a:hover { text-decoration: underline; }
    .ms-iae-tabs {
      display: flex; flex-wrap: wrap; position: sticky; top: var(--ms-header); z-index: 1;
      background: var(--ms-canvas); border-block: 1px solid var(--ms-hairline);
    }
    .ms-iae-tabs button {
      flex: 1 0 auto; min-height: 40px; padding: 7px 14px 5px; color: var(--ms-ink-muted);
      font-weight: 550; letter-spacing: -.01em; white-space: nowrap;
      border: 0; border-block-end: 2px solid transparent; border-radius: 0;
      scroll-margin-block-start: var(--ms-header); font-variant-numeric: tabular-nums lining-nums;
      transition: color 110ms ease, background-color 110ms ease;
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
    [data-iae-invariant] > summary {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
      padding: 10px 12px; background: var(--ms-surface);
    }
    [data-iae-invariant] > summary::before {
      content: ""; width: 7px; height: 7px; border: solid currentColor; border-width: 0 1.5px 1.5px 0;
      transform: rotate(-45deg); color: var(--ms-ink-muted);
    }
    [data-iae-invariant][open] > summary::before { transform: rotate(45deg); }
    [data-iae-invariant] > summary:focus-visible { outline-offset: -3px; }
    @supports selector(details::details-content) {
      @container ms-iae (width > 860px) {
        /* Only the two-column layout differs from the keyboard order in the markup. */
        .ms-iae-plan { reading-flow: grid-rows; }
        [data-iae-invariant] > summary { display: none; }
        [data-iae-invariant]::details-content { content-visibility: visible; }
      }
    }
    [data-iae-target], .ms-iae-ledger > div + div { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-iae .ms-iae-plan .ms-code-frame { margin: 0; border: 0; border-radius: 0; }
    .ms-iae .ms-code-scroll { max-block-size: none; line-height: 18px; padding-block: 10px; }
    .ms-iae .ms-code-scroll pre { inline-size: 100%; }
    .ms-iae .ms-code-scroll pre > code { display: block; }
    .ms-iae .ms-code-line { block-size: auto; min-block-size: 18px; transition: none; }
    .ms-iae .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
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
    @media (max-height: 840px) {
      @container ms-iae (min-width: 861px) {
        .ms-iae-head { padding-block: 9px; }
        .ms-iae .ms-code-scroll { padding-block: 6px; }
        .ms-iae-ledger > div { padding-block: 7px; }
        .ms-iae-resources li, .ms-iae-guarantees dl > div { padding-block: 3px; }
      }
    }
    @container ms-iae (max-width: 860px) {
      .ms-iae-plan, .ms-iae-ledger { grid-template-columns: minmax(0, 1fr); }
      .ms-iae-plan { grid-template-areas: "stack" "ledger" "server"; }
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
      .ms-iae-tabs { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); }
      .ms-iae-tabs button {
        grid-column: span 3; min-height: 36px; font-size: 12px; padding-inline: 4px; white-space: normal;
      }
      .ms-iae-tabs button:nth-child(n+5) { grid-column: span 4; }
      .ms-iae-resources li { padding-block: 7px; }
    }
    @container ms-iae (max-width: 520px) {
      .ms-iae-qualifier { display: none; }
      [data-iae-invariant][open] > summary { padding-inline-end: 44px; }
    }
    @container ms-iae (max-width: 440px) {
      .ms-iae-head, .ms-iae-ledger > div { padding: 12px; }
      .ms-iae .ms-code-line { column-gap: 7px; padding-inline: 4px 6px; }
      .ms-iae-resources li { gap: 4px 10px; }
      .ms-iae .ms-iae-badge { margin-inline-start: 0; }
    }
    @container ms-iae (max-width: 340px) {
      .ms-iae-ledger > div { padding-block: 5px; }
      .ms-iae-ledger strong { margin-block-end: 3px; }
      .ms-iae-resources li, .ms-iae-guarantees dl > div { padding-block: 2px; gap: 1px 6px; line-height: 17px; }
      .ms-iae-resources code, .ms-iae-guarantees dd { line-height: 1.35; }
    }
    @media (forced-colors: active) {
      .ms-iae-tabs [aria-selected="true"] { text-decoration: underline 2px; }
    }
  }
}`

export const DeployInstrument = Html.component({
  name: "MotiveDeployInstrument",
  props: Schema.Struct({ home: Schema.Boolean }),
  model: Target,
  message: Target,
  restore: false,
}).make({
  init: () => "docker" as const,
  update: (_, target) => target,
  head: () => [HtmlHead.style(deployStyles)],
  view(h, id) {
    const target = deployTargets[id]
    return h.section
      .class("ms-iae")
      .attrs({ "aria-label": "Infrastructure as Effects", "data-iae": "" })
      .children(
        h.div
          .class("ms-iae-head")
          .children(
            h.div.children(
              h.span.class("ms-eyebrow").children("@radiantops/motive-alchemy"),
              h.props.home ? h.h2("Infrastructure as Effects") : h.strong("Desk deployment plan"),
            ),
            h.props.home &&
              h.a
                .attr(
                  "href",
                  SiteRoute.DocsLesson.href({ params: { section: "deployment", slug: "overview" } }) +
                    "#infrastructure-as-effects",
                )
                .children("Deployment guide →"),
          ),
        tabs(h, id),
        h.div
          .class("ms-iae-plan")
          .attrs({ id: h.id("plan"), role: "tabpanel", "aria-labelledby": h.id("target", id) })
          .children(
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
            h.lazy(invariant<DeployTargetId>),
          ),
      )
  },
})
