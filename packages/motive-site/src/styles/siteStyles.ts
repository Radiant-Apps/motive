import { homeStyles } from "./homeStyles.js"
import { machineStyles } from "./machineStyles.js"
import { themeCss } from "@radiantops/motive-workbench/Theme"
import { siteThemeCss } from "../theme/index.js"
import { docSidebarNavStyles, navSearchStyles } from "./navSearchStyles.js"

const layers = "@layer motive-workbench, site-tokens, site-base, site-layout, site-components;"

// Keep typography and element defaults outside the independently styled
// workbench shell and diagram. Route-specific editorial styles attach via
// SiteApp.head so /workbench never matches unused editorial rules on scrub.
export const siteShellStyles: string = `
${layers}
@layer motive-workbench {
  ${themeCss}
}
${siteThemeCss}

@layer site-base {
  html[data-motive-theme] body { margin: 0; }
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    :scope {
      display: flow-root;
      min-block-size: 100dvh;
      background: var(--ms-canvas);
      color: var(--ms-ink);
      font: 400 16px/1.5 var(--ms-font);
      font-variant-numeric: tabular-nums lining-nums;
      text-rendering: optimizeLegibility;
      overflow-wrap: anywhere;
      isolation: isolate;
    }
    :scope, *, *::before, *::after { box-sizing: border-box; }
    :where(*, *::before, *::after) { min-inline-size: 0; }
    :where(h1,h2,h3,h4,p,ul,ol,li,dl,dd,pre,figure,blockquote) { margin: 0; }
    :where(h1,h2,h3,h4) { text-wrap: balance; line-height: 1.18; font-weight: 645; letter-spacing: -.027em; }
    :where(h1,h2,h3,h4,section[id],article[id]) { scroll-margin-block-start: calc(var(--ms-header) + 20px); }
    :where(button,input,select,textarea,summary) { font: inherit; color: inherit; }
    :where(button,summary,a) {
      cursor: pointer;
      transition: color 110ms ease, background-color 110ms ease, border-color 110ms ease, transform 90ms ease;
    }
    :where(button,summary) { min-inline-size: 24px; min-block-size: 24px; }
    :where(button) {
      display: inline-flex; align-items: center; justify-content: center; gap: 7px;
      background: transparent; border: 1px solid transparent; border-radius: var(--ms-key);
      padding: 4px 9px; font: 550 13px/1.4 var(--ms-font);
    }
    :where(button:disabled) { cursor: default; color: var(--ms-ink-muted); }
    :where(button:hover:enabled) { color: var(--ms-accent); background-color: var(--ms-accent-subtle); }
    :where(a) { color: var(--ms-accent); text-decoration-thickness: 1px; text-underline-offset: .2em; }
    :where(a:hover) { text-decoration-thickness: 2px; }
    :where(code,kbd,pre,samp) { font-family: var(--ms-mono); font-variant-ligatures: none; }
    :where(svg) { display: block; flex: none; }
    :where(button,input,select,summary,time,kbd,pre,code,table,dl) {
      font-variant-numeric: tabular-nums lining-nums;
    }
    :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
    ::selection { background: var(--ms-accent); color: var(--ms-on-accent); }
    [hidden] { display: none; }
    .ms-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
}

@layer site-layout {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-header {
      position: sticky; top: 0; z-index: 10; background: var(--ms-canvas);
      border-block-end: 1px solid var(--ms-hairline);
    }
    .ms-header-inner, .ms-page, .ms-home {
      width: min(var(--ms-page), 100% - 2 * var(--ms-gutter)); margin-inline: auto;
    }
    .ms-header-inner {
      min-block-size: calc(var(--ms-header) - 1px); display: flex; align-items: center;
      gap: clamp(18px, 3.25vw, 50px);
    }
    .ms-workbench { display: flex; flex-direction: column; min-height: calc(100dvh - var(--ms-header)); }
    .ms-workbench-frame { display: grid; flex: 1; grid-template-columns: minmax(0, 1fr); contain: layout style; }
  }
}

@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-brand, .ms-nav, .ms-utilities, .ms-nav a, .ms-search-trigger, .ms-github, .ms-theme-toggle {
      display: flex; align-items: center;
    }
    .ms-brand, .ms-nav a, .ms-fork, .ms-button { text-decoration: none; }
    .ms-brand {
      color: var(--ms-ink); font-size: 19px; font-weight: 685; letter-spacing: -.045em;
      gap: 9px; min-block-size: 34px; flex-shrink: 0;
    }
    .ms-mark { display: block; }
    .ms-brand, .ms-nav a { min-inline-size: 24px; white-space: nowrap; }
    .ms-nav { align-self: stretch; gap: clamp(14px, 2vw, 28px); }
    .ms-nav a {
      position: relative; align-self: stretch; color: var(--ms-ink-muted);
      font-weight: 525; font-size: 13px; letter-spacing: -.01em;
    }
    .ms-nav a:is(:hover, [aria-current="page"]) { color: var(--ms-ink); }
    .ms-nav a[aria-current="page"]::after {
      content: ""; position: absolute; inset: auto 0 -1px; height: 2px; background: var(--ms-accent);
    }
    .ms-utilities { gap: 9px; margin-inline-start: auto; }
    .ms-search-trigger, .ms-github, .ms-theme-toggle {
      min-block-size: 32px; min-inline-size: 32px; color: var(--ms-ink-muted);
      font-size: 13px; font-weight: 475; border-radius: 6px;
    }
    .ms-search-trigger { background: var(--ms-well); border-color: var(--ms-hairline); padding-inline: 9px; }
    .ms-search-trigger kbd { margin-inline-start: clamp(14px, 3.35vw, 48px); font: 12px var(--ms-font); }
    .ms-github, .ms-theme-toggle { justify-content: center; padding: 4px; }
    :is(.ms-github, .ms-theme-toggle, .ms-search-trigger):hover { background: var(--ms-accent-subtle); color: var(--ms-accent); }
    .ms-palette {
      width: min(680px, 100% - 24px); max-width: none; max-height: calc(100dvh - 24px);
      margin: min(12dvh, 100px) auto auto; padding: 0; background: var(--ms-surface-raised); color: var(--ms-ink);
      border: 1px solid var(--ms-border); border-radius: var(--ms-radius); font-size: 14px;
      box-shadow: 0 16px 48px rgb(0 0 0 / .18), 0 4px 14px rgb(0 0 0 / .1);
    }
    .ms-palette::backdrop { background: oklch(.12 .01 260 / .58); backdrop-filter: blur(6px); }
    @media (pointer: coarse) { .ms-palette::backdrop { background: oklch(.12 .01 260 / .74); backdrop-filter: none; } }
    .ms-palette-inner { display: flex; flex-direction: column; max-height: min(72dvh, 580px); }
    .ms-palette-search, .ms-palette-footer, .ms-palette-option { display: flex; align-items: center; gap: 12px; }
    .ms-palette-search {
      flex: none; padding: 10px 14px; border-block-end: 1px solid var(--ms-hairline); color: var(--ms-ink-muted);
    }
    .ms-palette-search input {
      flex: 1; min-height: 36px; color: var(--ms-ink); font-size: 16px; background: transparent;
      border-radius: 2px; border: 0; padding-inline: 4px; caret-color: var(--ms-accent);
    }
    .ms-palette-search input::placeholder { color: var(--ms-ink-muted); }
    .ms-palette-search button { border-color: var(--ms-border); font-size: 12px; min-height: 30px; }
    .ms-palette-results { display: block; position: relative; overflow-y: auto; overscroll-behavior: contain; padding: 4px; }
    .ms-palette-group, .ms-eyebrow {
      font: 560 12px/1.45 var(--ms-mono); color: var(--ms-ink-muted);
      letter-spacing: .055em; text-transform: uppercase;
    }
    .ms-palette-group { padding: 11px 10px 5px; }
    .ms-palette-option {
      padding: 9px 11px; min-height: 40px; justify-content: space-between; border-radius: var(--ms-inner);
      line-height: 1.4; cursor: pointer; border: 1px solid transparent; scroll-margin: 4px;
      transition: background-color 85ms ease, border-color 85ms ease;
    }
    .ms-palette-option:hover { background: var(--ms-well); }
    .ms-palette-option[aria-selected="true"] {
      background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: var(--ms-accent);
    }
    .ms-palette-option[data-has-copy="true"] { padding: 14px 16px; align-items: start; }
    .ms-palette-copy { display: grid; gap: 6px; }
    .ms-palette-copy strong { font-size: 15px; font-weight: 610; }
    .ms-palette-tag {
      display: inline-block; margin-inline: 4px 2px; padding: 0 6px; border: 1px solid var(--ms-border);
      border-radius: var(--ms-key); background: var(--ms-well); color: var(--ms-ink-muted); font-weight: 500;
    }
    .ms-palette-excerpt { color: var(--ms-ink-muted); font-size: 13px; line-height: 1.55; }
    .ms-palette mark { color: var(--ms-ink); background: var(--ms-accent-soft); border-radius: 3px; font-weight: 625; }
    .ms-palette-copy + .ms-palette-detail { flex: none; white-space: nowrap; padding-block-start: 2px; }
    .ms-palette-detail { color: var(--ms-ink-muted); text-align: end; font: 12px/1.5 var(--ms-mono); }
    .ms-palette-footer {
      justify-content: space-between; padding: 9px 14px; color: var(--ms-ink-muted); font-size: 12px;
      border-block-start: 1px solid var(--ms-hairline); flex-wrap: wrap;
    }
    .ms-palette-footer kbd { margin-inline: 12px 4px; }
    .ms-button {
      display: inline-flex; align-items: center; justify-content: center; gap: 7px;
      min-height: 38px; border: 1px solid var(--ms-border); background: var(--ms-surface-raised);
      box-shadow: var(--ms-key-shadow); color: var(--ms-ink); padding: 8px 15px;
      font: 550 13px/1.4 var(--ms-font); border-radius: 6px;
    }
    .ms-button:is(.ms-primary, [data-variant="primary"]) {
      color: var(--ms-canvas); background: var(--ms-ink); border-color: var(--ms-ink);
    }
    .ms-button:hover:not(:disabled) {
      background-color: var(--ms-accent-subtle); border-color: var(--ms-accent); color: var(--ms-accent);
    }
    .ms-button:is(.ms-primary,[data-variant="primary"]):hover {
      background: var(--ms-accent); color: var(--ms-on-accent);
    }
    .ms-button:active:not(:disabled) { transform: translateY(1px); box-shadow: none; }
    .ms-workbench-fallback {
      place-self: center; margin: var(--ms-gutter); max-width: 48ch; padding-block: 36px; display: grid;
      gap: 16px; justify-items: start;
    }
    .ms-workbench-fallback p { color: var(--ms-ink-muted); }
    .ms-workbench-bar {
      display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px var(--ms-gutter);
      border-block-end: 1px solid var(--ms-hairline); min-height: 44px; background: var(--ms-surface);
    }
    .ms-workbench-bar :is(a,button) {
      display: inline-flex; align-items: center; min-height: 32px; padding: 5px 10px;
      border-radius: var(--ms-key); color: var(--ms-ink-muted); text-decoration: none; font-size: 13px;
    }
    .ms-workbench-bar :is([aria-selected="true"],[aria-pressed="true"],[aria-current="page"],a:hover,button:hover) {
      color: var(--ms-accent); background: var(--ms-accent-subtle);
    }
    .ms-workbench-bar button { font-weight: 535; }
    .ms-workbench-bar button[aria-pressed="true"] { border-color: var(--ms-accent); }
    .ms-workbench-bar strong { margin-inline-end: 12px; font-size: 13px; }
    @media (max-width: 700px) {
      .ms-header-inner { gap: 16px; }
      .ms-workbench-bar { gap: 4px; padding-inline: 8px; }
      .ms-workbench-bar strong { flex-basis: 100%; }
      .ms-workbench-bar button { padding-inline: 6px; font-size: 12px; }
      .ms-search-trigger { background: transparent; border-color: transparent; padding-inline: 4px; }
      .ms-search-trigger :is(span,kbd) { display: none; }
      .ms-utilities { gap: 3px; }
      .ms-nav { gap: 14px; }
    }
    @media (max-width: 500px) {
      .ms-palette-option { display: grid; gap: 3px; }
      .ms-palette-option[data-has-copy="true"] { padding: 12px 10px; }
      .ms-palette-detail { text-align: start; }
    }
    @media (max-width: 370px) {
      .ms-button { padding-inline: 11px; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important; transition: none !important; scroll-behavior: auto !important;
      }
      .ms-button:active:not(:disabled) { transform: none; }
    }
    @media (forced-colors: active) {
      :focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
      .ms-mark, .ms-nav, .ms-file-type { --ms-accent: CanvasText; }
      .ms-nav [aria-current="page"] { text-decoration: underline 2px; }
      .ms-header button, .ms-copy, .ms-reset {
        --ms-accent: ButtonText; color: ButtonText; background: ButtonFace; border: 1px solid ButtonText;
      }
      .ms-palette-option[aria-selected="true"] { outline: 2px solid Highlight; outline-offset: -2px; }
      .ms-button, .ms-palette { border-color: ButtonText; }
      .ms-button:is(.ms-primary, [data-variant="primary"]) {
        color: ButtonText; background: ButtonFace; border: 2px solid ButtonText;
      }
    }
  }
}

@media (max-width:700px) {
  [data-motive-site] .motive-wb[data-live="true"] .mw-transport .mw-badge[data-live="true"] { display:none; }
}
[data-motive-site] .ms-workbench-frame > .site-workbench { padding-inline: clamp(12px, 2vw, 24px); }
html[data-route="workbench"] {
  scroll-padding-top: 52px;
}
[data-motive-site] .ms-workbench-frame :is(.site-scenario-bar button, .motive-wb, .motive-wb :focus) {
  scroll-margin-block-start: calc(var(--ms-header) + 4px);
}
${navSearchStyles}
`

export const siteEditorialStyles: string = `
${layers}
${docSidebarNavStyles}
${homeStyles}
${machineStyles}
@layer site-layout {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-layout { --lesson-pad: clamp(24px, 2.5vw, 48px); }
    motive-doc-sections { display: block; }
    .ms-lesson-sidebar {
      position: sticky; inset-block-start: var(--ms-header); overflow: auto; overscroll-behavior: contain;
      padding: 32px 10px; max-block-size: calc(100dvh - var(--ms-header)); scrollbar-width: thin;
      &:not(:has(:focus-visible)) {
        mask-image: linear-gradient(transparent 6px, black 30px, black calc(100% - 30px), transparent calc(100% - 6px));
      }
    }
    .ms-lesson-article {
      --ms-measure: 64ch; width: 100%; max-inline-size: 1440px; margin-inline: auto;
      border-inline-start: 1px solid var(--ms-hairline); padding: clamp(24px, 3dvh, 44px) var(--lesson-pad) 80px;
    }
    .ms-lesson-article:not(.ms-curriculum) .ms-lesson-intro {
      display: grid; grid-template-columns: minmax(0, 1fr) auto;
      column-gap: var(--lesson-pad); align-items: start;
    }
    .ms-lesson-intro header { display: contents; }
    .ms-lesson-intro .ms-deck { grid-column: 1 / -1; }
    .ms-lesson-context { grid-column: 2; grid-row: 1 / 3; align-self: center; justify-self: end; max-inline-size: 360px; }
    .ms-lesson-context:empty { display: none; }
    @media (width >= 1024px) {
      .ms-lesson-article:not(.ms-curriculum) { padding-block-start: 12px; }
      .ms-lesson-intro h1 { grid-column: 1; }
    }
    .ms-applications > div, .ms-boundary-columns {
      display: grid; grid-template-columns: repeat(var(--columns, 2), minmax(0, 1fr));
    }
    .ms-lesson {
      display: grid; grid-template-columns: minmax(0, 32fr) minmax(0, 68fr); align-items: start;
      gap: clamp(24px, 2.5vw, 40px); margin-block-start: 10px;
      border-block-start: 1px solid var(--ms-hairline); padding-block-start: 8px;
      scroll-margin-block-start: var(--ms-header);
    }
    .ms-lesson-stage {
      position: sticky; inset-block-start: calc(var(--ms-header) + 16px); z-index: 2;
      display: flex; flex-direction: column; container: ms-stage / inline-size;
      max-block-size: calc(100dvh - var(--ms-header) - 32px);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
      background: var(--ms-surface); box-shadow: var(--ms-shadow);
    }
    .ms-lesson-panel { overflow: auto; min-block-size: 0; scrollbar-width: thin; }
    .ms-lesson-stage > :not(.ms-lesson-panel) { flex: none; }
    .ms-lesson-article :is(.ms-exercises,.ms-lesson-prose) { margin-block-start: clamp(40px, 5vw, 72px); }
    @media (width < 1024px) {
      .ms-lesson-sidebar { display: none; }
      .ms-lesson-article {
        --lesson-pad: var(--ms-gutter); max-inline-size: 800px; border: 0; padding-block: 16px 52px;
      }
      .ms-lesson-article:not(.ms-curriculum) .ms-lesson-intro { align-items: center; column-gap: 8px; }
      .ms-lesson-context { grid-row: 1; }
      .ms-lesson-intro h1, .ms-lesson-context:has(details[open]) { grid-column: 1 / -1; }
      .ms-lesson-context:has(details[open]) { grid-row: auto; justify-self: stretch; max-inline-size: none; }
      .ms-terminology details { display: block; }
      .ms-lesson {
        --reading-height: clamp(34svh, 100svh - 456px, 39svh);
        --stage-bottom: calc(100svh - var(--reading-height));
        --step-offset: var(--stage-bottom);
        display: flex; flex-direction: column; align-items: stretch; gap: 0;
        padding-block-start: 0; margin-block-start: 12px;
      }
      .ms-lesson-stage {
        order: -1; inset-block-start: var(--ms-header);
        block-size: calc(var(--stage-bottom) - var(--ms-header));
        overflow: auto; scrollbar-width: thin;
      }
      .ms-lesson-panel { flex: 1; min-block-size: 96px; }
    }
    @media (width < 1024px) and (max-height: 500px) {
      /* Let the diagram scroll away so the reader has room below the step controls. */
      .ms-lesson {
        --stage-bottom: var(--ms-header);
        --reading-height: calc(100svh - var(--ms-header));
      }
      .ms-lesson-stage {
        position: static; block-size: max(264px, var(--reading-height)); max-block-size: none;
      }
    }
    @media (max-width: 760px) {
      .ms-boundary-columns { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 560px) {
      .ms-applications > div { grid-template-columns: minmax(0, 1fr); }
    }
    .ms-deck {
      max-inline-size: var(--ms-measure); color: var(--ms-ink-muted);
      line-height: 1.5; font-size: clamp(16px, 1.25vw, 18px); text-wrap: pretty;
    }
    .ms-actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .ms-doc-actions { margin-block-start: 10px; font-size: 13px; }
    .ms-doc-nav { display: none; }
    .ms-doc-index { border-block-end: 1px solid var(--ms-hairline); background: var(--ms-surface); }
    .ms-doc-index summary { padding: 12px var(--ms-gutter); font-size: 14px; font-weight: 600; }
    .ms-doc-index nav { padding: 0 var(--ms-gutter) 12px; }
    .ms-not-found {
      margin-inline: auto; inline-size: min(var(--ms-page), 100% - 2 * var(--ms-gutter));
      min-block-size: calc(100dvh - var(--ms-header) - 184px); padding-block: 40px;
      display: grid; align-content: center; gap: 20px;
    }
    .ms-not-found h1 { font-size: clamp(36px, 5vw, 68px); letter-spacing: -.045em; }
    @media (min-width: 1024px) {
      .ms-doc-nav { display: block; }
      .ms-doc-index { display: none; }
    }
  }
}

@layer site-components {
  @scope ([data-motive-site]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-reset {
      display: inline-flex; align-items: center; justify-content: center; gap: 7px;
      min-height: 32px; border: 1px solid var(--ms-border); background: var(--ms-surface-raised);
      box-shadow: var(--ms-key-shadow); color: var(--ms-ink); padding: 5px 11px;
      font: 550 13px/1.4 var(--ms-font); border-radius: 6px;
    }
    .ms-reset:hover:not(:disabled) {
      background-color: var(--ms-accent-subtle); border-color: var(--ms-accent); color: var(--ms-accent);
    }
    .ms-reset:active:not(:disabled) { transform: translateY(1px); box-shadow: none; }
    :is(.ms-reset,.ms-lesson-actions button):disabled {
      box-shadow: none; background: var(--ms-canvas); color: var(--ms-ink-muted); border-color: var(--ms-hairline);
    }
    :scope[data-polarity="dark"] :is(.ms-reset,.ms-lesson-actions button):disabled {
      background: var(--ms-well); border-style: solid; border-color: var(--ms-hairline);
      color: oklch(0.78 0.014 260);
    }
    .ms-fork { display: inline-flex; align-items: center; min-height: 32px; font-weight: 560; }
    :scope[data-polarity="dark"] :is(.ms-lesson-facts span,.ms-lesson-readouts dt,.ms-line-number) { color: oklch(.81 .014 260); }
    .ms-reset { font-size: 12px; min-height: 30px; padding: 4px 9px; }

    :is(.ms-fork,.ms-lesson-playground) {
      text-decoration-line: underline; text-underline-offset: .21em; text-decoration-thickness: 1px;
    }
    .ms-lesson-page .ms-doc-section a {
      display: flex; align-items: center; min-block-size: 30px; padding: 5px 8px;
      border-inline-start: 2px solid transparent; color: var(--ms-ink-muted); text-decoration: none;
    }
    .ms-sidebar-link { color: var(--ms-ink); font-weight: 540; }
    .ms-lesson-page :is(.ms-sidebar-link,.ms-doc-section a):is(:hover,[aria-current]) {
      color: var(--ms-accent); border-inline-start-color: currentColor; background: var(--ms-accent-subtle);
    }
    .ms-lesson-drawer nav { max-block-size: min(62dvh, 640px); overflow: auto; overscroll-behavior: contain; }
    .ms-lesson-article { line-height: 1.58; }
    .ms-on-page summary { color: var(--ms-ink-muted); font: 500 12px/1.5 var(--ms-font); padding: 6px 10px; }
    .ms-lesson-article.ms-curriculum { padding-block-start: clamp(22px, 3vw, 44px); }
    .ms-curriculum > * { max-inline-size: 1040px; margin-inline: auto; }
    .ms-curriculum :is(ul,ol) { padding: 0; list-style: none; }
    .ms-guide-hero .ms-eyebrow { color: var(--ms-accent); }
    .ms-guide-hero h1 {
      font-size: clamp(36px, 3.8vw, 56px); font-weight: 680; letter-spacing: -.045em;
      line-height: 1.06; margin-block: 6px 12px;
    }
    .ms-guide-hero .ms-deck { max-inline-size: 72ch; }
    .ms-guide-meta {
      display: flex; flex-wrap: wrap; align-items: center; gap: 0 18px; margin-block-start: 10px;
      font-size: 14px; font-weight: 520; color: var(--ms-ink-muted);
    }
    .ms-guide-hero a { display: inline-flex; align-items: center; min-block-size: 32px; font-size: 14px; }
    .ms-guide-start { margin-block-start: 26px; }
    .ms-guide-start h2 { margin-block-end: 12px; font-size: 21px; }
    .ms-guide-features, .ms-guide-list {
      display: grid; gap: 18px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
    }
    .ms-guide-features a, .ms-guide-topics :is(a,li > div), .ms-guide-card {
      padding: clamp(16px, 1.5vw, 22px); border-radius: var(--ms-radius);
      background: var(--ms-surface-raised); border: 1px solid var(--ms-border);
      color: var(--ms-ink); box-shadow: var(--ms-shadow); text-decoration: none;
    }
    .ms-guide-features a {
      display: grid; grid-template-columns: 1fr auto; align-content: start; align-items: center; gap: 5px 10px;
    }
    .ms-guide-label, .ms-guide-count {
      justify-self: start; padding: 3px 8px; border-radius: 999px;
      color: var(--ms-ink-muted); background: var(--ms-well); font: 530 12px/1.4 var(--ms-mono);
    }
    .ms-guide-label { color: var(--ms-accent); background: var(--ms-accent-subtle); }
    .ms-guide-arrow { flex: none; color: var(--ms-accent); font-size: 20px; line-height: 1; }
    .ms-guide-features strong {
      grid-column: 1 / -1; font-size: 21px; font-weight: 655; line-height: 1.25;
      letter-spacing: -.025em; margin-block-start: 10px;
    }
    .ms-guide-description, .ms-guide-topics p, .ms-guide-card p {
      grid-column: 1 / -1; font-size: 14px; line-height: 1.5; text-wrap: pretty; color: var(--ms-ink-muted);
    }
    :is(.ms-guide-features,.ms-guide-topics,.ms-guide-jumps) a:is(:hover,:focus-visible) {
      color: var(--ms-accent); border-color: var(--ms-accent);
    }
    .ms-guide-jumps { display: flex; flex-wrap: wrap; gap: 8px; margin-block-start: 20px; }
    .ms-guide-jumps a {
      display: inline-flex; align-items: center; gap: 8px; padding: 6px 9px 6px 14px;
      color: var(--ms-ink); border: 1px solid var(--ms-border); border-radius: 999px;
      font-size: 14px; font-weight: 555; text-decoration: none; background: var(--ms-surface);
    }
    .ms-guide-jumps a:is(:hover,:focus-visible) { background: var(--ms-accent-subtle); }
    .ms-guide-track {
      margin-block-start: clamp(32px, 4vw, 56px); padding-block-start: 22px;
      border-block-start: 1px solid var(--ms-hairline);
    }
    .ms-guide-track h2 { font-size: clamp(24px, 2.2vw, 32px); letter-spacing: -.035em; }
    .ms-guide-track:target h2 { color: var(--ms-accent); }
    .ms-guide-track > p { margin-block: 6px 18px; color: var(--ms-ink-muted); }
    .ms-guide-list {
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
    }
    .ms-guide-card { background: var(--ms-surface); box-shadow: var(--ms-key-shadow); }
    .ms-guide-card header, .ms-guide-card li a {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .ms-guide-card h3, .ms-guide-topics h2 { font-size: 19px; }
    .ms-guide-card a { color: var(--ms-ink); text-decoration: none; }
    .ms-guide-card h3 a { display: inline-flex; align-items: center; gap: 8px; min-block-size: 28px; }
    .ms-guide-card .ms-guide-count { flex: none; }
    .ms-guide-card p { margin-block-start: 6px; }
    .ms-guide-card ul { margin-block: 14px -8px; }
    .ms-guide-card li { border-block-start: 1px solid var(--ms-hairline); }
    .ms-guide-card li a {
      margin-inline: -8px; padding: 9px 8px; min-block-size: 40px; border-radius: var(--ms-key);
      font-size: 15px; line-height: 1.4; font-weight: 510;
    }
    .ms-guide-card li .ms-guide-arrow { color: var(--ms-ink-muted); font-size: 16px; }
    .ms-guide-card a:is(:hover,:focus-visible) { color: var(--ms-accent); text-decoration: underline; }
    .ms-guide-card li a:is(:hover,:focus-visible) { background: var(--ms-accent-subtle); }
    .ms-guide-card li a:is(:hover,:focus-visible) .ms-guide-arrow { color: currentColor; }
    .ms-guide-topics { display: grid; gap: 14px; margin-block-start: 26px; }
    .ms-guide-topics :is(a,li > div) {
      display: grid; align-items: center; grid-template-columns: 1fr auto auto; gap: 8px 12px;
    }
    .ms-guide-topics p { max-inline-size: 78ch; font-size: 16px; }
    @media (width < 390px) {
      .ms-guide-meta > span { flex-basis: 100%; }
    }
    @media (width < 540px) {
      .ms-guide-features { gap: 12px; }
      .ms-guide-features strong { margin-block-start: 4px; }
      .ms-guide-jumps { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .ms-guide-jumps a { padding: 6px 8px; justify-content: space-between; gap: 4px; font-size: 13px; }
      .ms-guide-jumps .ms-guide-count { padding-inline: 5px; }
      .ms-guide-card li a { min-block-size: 44px; }
      .ms-guide-topics :is(a,li > div) { grid-template-columns: 1fr auto; }
      .ms-guide-topics h2 { grid-column: 1 / -1; }
    }
    .ms-source-fold { margin-block: 20px; max-inline-size: var(--ms-measure); }
    .ms-source-fold summary {
      padding: 10px 14px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-key);
      background: var(--ms-surface); font-size: 14px; overflow-wrap: anywhere;
    }
    .ms-source-fold summary > span:last-child { margin-inline-start: 12px; color: var(--ms-ink-muted); font-size: 13px; }
    /* The frame already names the file. Keep the native disclosure and Copy side by side. */
    .ms-lesson-prose .ms-prose .ms-source-fold[open]:has(> summary > code) {
      position: relative;
      & > summary {
        position: absolute; z-index: 1; inset: 0 8em auto 0; min-block-size: 44px;
        background: transparent; border: 0; align-items: center;
      }
      & > summary :is(code,span) {
        position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%);
      }
      & > figure { margin-block-start: 0; max-inline-size: 100%; }
      & .ms-code-head { padding-inline-start: 36px; }
      & .ms-file { flex: 1 1 0; overflow-wrap: anywhere; }
    }
    @container ms-code (max-width: 520px) {
      .ms-lesson-prose figure .ms-code-line { column-gap: 7px; padding-inline: 4px 6px; }
      .ms-lesson-prose figure .ms-source { padding-inline-start: 2ch; text-indent: -2ch; }
    }
    .ms-lesson-intro header .ms-eyebrow { color: var(--ms-accent); }
    .ms-lesson-intro h1 {
      margin-block: 4px 6px; font-size: clamp(36px, 3vw, 48px);
      line-height: 1.04; letter-spacing: -.023em; font-weight: 675;
    }
    .ms-lesson-article :is(p, dd) { text-wrap: pretty; }
    .ms-lesson-prose p {
      max-inline-size: var(--ms-measure); line-height: 1.58;
    }
    .ms-lesson-intro .ms-deck { max-inline-size: none; line-height: 1.42; font-size: 16px; font-weight: 470; }
    .ms-lesson-intro .ms-doc-actions { margin-block-start: 0; display: flex; flex-wrap: wrap; gap: 4px 20px; }
    .ms-lesson-intro .ms-doc-actions a { display: inline-flex; align-items: center; min-block-size: 32px; font-size: 14px; }
    :is(.ms-lesson-article, .pg-summary) .ms-inline-code {
      color: var(--ms-ink); font-size: .905em; font-weight: 500;
      background: color-mix(in srgb, var(--ms-ink) 8%, transparent);
      border-radius: 4px; padding: .1em .18em; box-decoration-break: slice;
      word-break: normal; overflow-wrap: break-word;
    }
    .ms-terminology {
      padding: 5px 10px; background: var(--ms-surface); border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner);
    }
    .ms-terminology :is(summary,h2) { color: var(--ms-ink); font-size: 13px; font-weight: 620; }
    .ms-terminology dl { font-size: 14px; line-height: 1.56; }
    .ms-terminology dl > div { margin-block-start: 13px; }
    .ms-terminology dl > div + div { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 12px; }
    .ms-terminology dt { font-weight: 625; }
    .ms-terminology dd { margin-block-start: 2px; color: var(--ms-ink-muted); }
    .ms-applications { margin-block: 42px; }
    :is(.ms-applications,.ms-exercises,.ms-lesson-prose) h2 { font-size: clamp(24px, 2.2vw, 32px); letter-spacing: -.035em; }
    .ms-applications > div { column-gap: 28px; margin-block-start: 18px; }
    .ms-applications > div > section { padding-block: 15px 20px; border-block-start: 1px solid var(--ms-hairline); }
    .ms-applications .ms-eyebrow { font-size: 11px; color: var(--ms-accent); }
    .ms-applications h3 { font-size: 18px; margin-block: 5px 7px; }
    .ms-applications h3 a { display: inline-block; min-block-size: 24px; }
    .ms-applications p, .ms-boundary-card p, .ms-exercises p { color: var(--ms-ink-muted); font-size: 15px; line-height: 1.58; }
    .ms-boundary-card { margin-block: 18px 32px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); background: var(--ms-surface); }
    .ms-boundary-card > h2 {
      font-size: clamp(20px, 2vw, 26px); padding: 12px 16px; border-block-end: 1px solid var(--ms-hairline);
    }
    .ms-boundary-columns section { padding: 12px 16px; }
    .ms-boundary-columns section + section { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-boundary-columns h3 { color: var(--ms-accent); }
    .ms-boundary-columns strong { display: block; font-size: 18px; line-height: 1.35; letter-spacing: -.018em; margin-block: 8px; }
    .ms-boundary-card figcaption {
      background: var(--ms-well); border-end-start-radius: inherit; border-end-end-radius: inherit;
      border-block-start: 1px solid var(--ms-hairline);
      padding: 14px 24px; font-size: 14px; line-height: 1.55; font-weight: 525;
    }
    .ms-lesson-prose { max-inline-size: none; font-size: 16px; line-height: 1.58; }
    .ms-lesson-prose .ms-prose > section + section { margin-block-start: 40px; }
    .ms-lesson-prose :is(.ms-callout,figure,ul,ol,.ms-table-scroll) { max-inline-size: var(--ms-measure); }
    .ms-lesson-prose figure .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: 100%; }
    .ms-lesson-prose figure .ms-code-line { block-size: auto; min-block-size: 20px; }
    .ms-exercises { padding-block-start: 28px; border-block-start: 1px solid var(--ms-hairline); }
    .ms-exercises ol { margin-block-start: 18px; list-style: none; padding: 0; }
    .ms-exercises li {
      display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
      border-block-start: 1px solid var(--ms-hairline); padding-block: 18px;
    }
    .ms-exercises p { max-inline-size: var(--ms-measure); margin-block: 3px 8px; }
    .ms-exercises .ms-lesson-badge { flex: none; white-space: nowrap; }
    .ms-exercises button { color: var(--ms-accent); padding-inline: 0; min-height: 30px; }
    .ms-exercises button:hover { text-decoration: underline; }
    @media (width < 1024px) {
      .ms-terminology { padding: 0; }
      .ms-terminology summary { padding: 4px 9px; }
      .ms-terminology dl { padding: 0 16px 16px; }
      .ms-terminology dl > div:first-child { margin-block-start: 0; }
    }
    @media (max-width: 760px) {
      .ms-boundary-card > h2, .ms-boundary-columns section, .ms-boundary-card figcaption { padding: 16px; }
      .ms-boundary-columns section + section { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
    }
    @media (max-width: 560px) {
      .ms-applications { margin-block-start: 28px; }
      .ms-applications > div > section { padding-block: 12px 16px; }
      .ms-lesson-intro h1 { font-size: clamp(28px, 8.2vw, 38px); }
      .ms-exercises li { gap: 8px; }
    }
    .ms-code-frame {
      display: flex; flex-direction: column; border: 1px solid var(--ms-hairline);
      background: var(--ms-code-bg); border-radius: var(--ms-inner); color: var(--ms-ink);
      container: ms-code / inline-size;
    }
    .ms-code-head, .ms-file {
      display: flex; align-items: center; justify-content: space-between; gap: 6px 12px; flex-wrap: wrap;
    }
    .ms-code-head {
      min-height: 43px; background: var(--ms-surface); border-block-end: 1px solid var(--ms-hairline);
      border-radius: inherit; border-end-start-radius: 0; border-end-end-radius: 0;
      padding: 5px 10px 5px 14px; flex-wrap: nowrap; gap: 6px 10px;
    }
    .ms-file { flex: 0 0 auto; justify-content: flex-start; flex-wrap: nowrap; gap: 8px; font: 500 12px/1.4 var(--ms-mono); }
    .ms-file-type {
      color: var(--ms-accent); font-size: 12px; letter-spacing: -.035em; font-weight: 700; flex: none;
    }
    .ms-code-actions { display: inline-flex; align-items: center; gap: 6px; flex: none; }
    .ms-clipboard { display: inline-flex; flex: none; }
    .ms-copy { min-height: 30px; font-size: 12px; color: var(--ms-ink-muted); }
    .ms-code-scroll {
      display: block; position: relative; overflow: auto; max-block-size: calc(round(down, min(62dvh, 640px), 20px) + var(--ms-scrollbar, 0px));
      scroll-snap-type: y proximity; overscroll-behavior-inline: contain;
      font: 400 13px/20px var(--ms-mono); font-variant-numeric: lining-nums tabular-nums;
      font-variant-ligatures: none; tab-size: 2; scrollbar-width: thin; overflow-anchor: none;
    }
    .ms-prose .ms-code-scroll { max-block-size: none; overflow-y: visible; overflow-x: auto; }
    .ms-code-scroll pre { min-inline-size: 100%; inline-size: max-content; }
    .ms-code-scroll:focus-visible { outline-offset: -3px; }
    .ms-code-line {
      display: grid; grid-template-columns: auto 1fr; align-items: start; scroll-snap-align: start;
      block-size: 20px; padding-inline: 9px 13px; column-gap: 12px;
      border-inline-start: 2px solid transparent; white-space: normal;
      transition: background-color 110ms ease, border-color 110ms ease;
    }
    .ms-line-number {
      inline-size: max(2ch, var(--ms-digits) * 1ch); text-align: end; font-size: 12px; line-height: inherit;
      color: var(--ms-ink-muted); user-select: none; font-variant-numeric: tabular-nums lining-nums;
    }
    .ms-source { white-space: pre; overflow-wrap: normal; }
    .ms-code-line[data-highlight] { background: var(--ms-accent-subtle); border-inline-start-color: var(--ms-accent); }
    .ms-annotations {
      display: flex; flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; overflow: hidden;
      gap: 3px 10px; align-items: center;
    }
    .ms-line-label {
      color: var(--ms-accent); font: 550 12px/1.5 var(--ms-font);
      border-inline-start: 2px solid; padding-inline-start: 7px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    :is(.ms-source,motive-code-morph) [data-token="keyword"] { color: var(--ms-syn-keyword); font-weight: 590; }
    :is(.ms-source,motive-code-morph) [data-token="type"] { color: var(--ms-syn-type); }
    :is(.ms-source,motive-code-morph) [data-token="string"] { color: var(--ms-syn-string); }
    :is(.ms-source,motive-code-morph) [data-token="number"] { color: var(--ms-syn-number); }
    :is(.ms-source,motive-code-morph) [data-token="comment"] { color: var(--ms-syn-comment); font-style: italic; }
    :is(.ms-source,motive-code-morph) [data-token="punct"] { color: var(--ms-syn-punct); }
    :is(.ms-source,motive-code-morph) [data-token="operator"] { color: var(--ms-syn-operator); }
    :is(.ms-source,motive-code-morph) [data-token="fn"] { color: var(--ms-syn-fn); }
    @container ms-code (max-width: 560px) {
      .ms-copy span { display: none; }
      .ms-copy { padding-inline: 7px; }
    }
    @container ms-code (max-width: 410px) {
      .ms-code-head { flex-wrap: wrap; }
      .ms-annotations { order: 1; width: 100%; flex-wrap: wrap; padding-block-end: 2px; }
      .ms-line-label { white-space: normal; }
    }
    @container ms-code (max-width: 570px) {
      .ms-code-scroll { font-size: 12px; }
      .ms-code-line { column-gap: 9px; padding-inline: 7px 10px; }
      .ms-code-head { padding-inline: 12px 8px; }
    }

    .ms-lesson, .ms-lesson-status, .ms-lesson-progress, .ms-exercises, .ms-lesson-badge {
      font-variant-numeric: tabular-nums lining-nums;
    }
    .ms-lesson-beats section {
      position: relative; padding: 18px 0 26px 22px; border-inline-start: 1px solid var(--ms-hairline);
      scroll-margin-block: calc(var(--ms-header) + 56px) 32px;
    }
    .ms-lesson-beats section:first-of-type { padding-block-start: 4px; }
    .ms-lesson-beats [data-selected="true"] { border-inline-start: 2px solid var(--ms-accent); padding-inline-start: 21px; }
    @media (width >= 1024px) {
      .ms-lesson-beats:has(.ms-lesson-progress) {
        & section { min-block-size: clamp(190px, 26dvh, 280px); transition: color 160ms ease, border-color 160ms ease; }
        & section:last-of-type { min-block-size: calc(100dvh - var(--ms-header) - 88px); }
        & [data-selected="false"] { color: var(--ms-ink-muted); }
      }
    }
    .ms-lesson-beats h2 { font-size: clamp(21px, 1.85vw, 28px); letter-spacing: -.03em; line-height: 1.18; }
    .ms-lesson-beats h2 button {
      scroll-margin-block-start: calc(var(--ms-header) + 16px);
      display: grid; justify-content: start; gap: 8px; color: inherit; font: inherit;
      letter-spacing: inherit; text-align: start; text-wrap: balance; padding: 0; border: 0; border-radius: 2px;
    }
    .ms-lesson-beats button:hover:enabled { color: var(--ms-accent); background: transparent; }
    .ms-lesson-beats [data-selected="true"] .ms-eyebrow { color: var(--ms-accent); }
    .ms-lesson-beats .ms-eyebrow { display: flex; align-items: center; gap: 8px; }
    .ms-lesson-beats button[aria-current] .ms-eyebrow::after {
      content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor;
    }
    .ms-lesson-beats p { font-size: 16px; line-height: 1.58; max-inline-size: 62ch; margin-block-start: 12px; }
    .ms-lesson-beats p.ms-lesson-note { color: var(--ms-ink-muted); font-size: 14px; }
    .ms-lesson-beats .ms-lesson-note[data-adaptive] {
      color: var(--ms-ink); padding: 10px 13px; background: var(--ms-accent-subtle); border-radius: var(--ms-key);
    }
    @media (width >= 1024px) {
      .ms-lesson-beats [data-selected="false"] .ms-lesson-note[data-adaptive] { display: none; }
    }
    .ms-lesson-stage-head, .ms-lesson-controls, .ms-lesson-controls-placeholder, .ms-lesson-status,
    .ms-lesson-status > span, .ms-lesson-tabs, .ms-lesson-progress, .ms-lesson-actions, .ms-lesson-trace-head {
      display: flex; align-items: center; gap: 6px;
    }
    .ms-lesson-progress { position: sticky; inset-block-start: var(--ms-header); z-index: 1; background: var(--ms-canvas); margin-block-end: 12px; justify-content: space-between; border-block-end: 1px solid var(--ms-hairline); padding-block-end: 8px; }
    .ms-lesson-tabs { gap: 0; }
    @media (width >= 1024px) {
      .ms-lesson-progress::after, .ms-lesson-beats::after {
        content: ""; display: block; height: 14px; pointer-events: none;
        background: linear-gradient(var(--ms-canvas), transparent);
      }
      .ms-lesson-progress { margin-block-end: 24px; }
      .ms-lesson-progress::after {
        position: absolute; inset: 100% 0 auto; height: 32px;
        background: linear-gradient(var(--ms-canvas) 22%, transparent);
      }
      .ms-lesson-beats::after { position: sticky; bottom: 0; transform: rotate(180deg); }
    }
    .ms-lesson-tabs button {
      scroll-margin-block-start: calc(var(--ms-header) + 12px);
      min-height: 37px; border: 0; color: var(--ms-ink-muted); padding: 5px 12px 3px; font-weight: 570;
      border-block-end: 2px solid transparent; border-radius: 0;
    }
    .ms-lesson-tabs button[aria-selected="true"] { color: var(--ms-accent); border-block-end-color: currentColor; }
    .ms-lesson-tabs button:focus-visible, .ms-lesson-panel:focus-visible { outline-offset: -3px; }
    .ms-lesson-progress { font: 520 12px/1.45 var(--ms-mono); white-space: nowrap; }
    .ms-lesson-progress button { min-block-size: 32px; min-inline-size: 30px; padding-inline: 5px; gap: 5px; }
    .ms-lesson-progress button:disabled { color: var(--ms-ink-muted); border-color: transparent; }
    .ms-lesson-progress button:enabled { color: var(--ms-accent); }
    .ms-lesson-stage-head {
      justify-content: space-between; flex-wrap: wrap; padding: 0 12px 0 4px; gap: 2px 10px; border-start-start-radius: inherit; border-start-end-radius: inherit;
      background: var(--ms-surface); border-block-end: 1px solid var(--ms-hairline);
    }
    .ms-lesson-stage-head .ms-file { flex-shrink: 1; }
    .ms-lesson-stage-head .ms-file:not(:has(.ms-file-type)) { border-inline-start:1px solid var(--ms-border); padding-inline-start:12px; color:var(--ms-ink-muted); font:500 12px/1.5 var(--ms-mono); }
    .ms-lesson-playground {
      margin-inline-start: auto; display: inline-block; padding-block: 5px;
      white-space: nowrap; text-decoration-skip-ink: none; font: 560 13px/1.4 var(--ms-font);
    }
    .ms-lesson-playground:hover { text-decoration: underline; }
    .ms-lesson-controls, .ms-lesson-controls-placeholder {
      padding: 5px 12px; flex-wrap: wrap; justify-content: space-between; gap: 6px 10px;
      min-block-size: 43px;
      background: var(--ms-surface-raised); border-block-end: 1px solid var(--ms-hairline);
    }
    @media (width < 1024px) {
      .ms-lesson-controls-placeholder { display: none; }
    }
    .ms-lesson-actions { flex: 1 1 auto; flex-wrap: wrap; font-size: 13px; color: var(--ms-ink-muted); }
    .ms-lesson-actions button, .ms-lesson-status .ms-reset {
      border: 1px solid var(--ms-border); min-block-size: 32px; padding-inline: 9px;
      color: var(--ms-ink); line-height: 1.35; background: var(--ms-surface);
    }
    .ms-lesson-actions button { font: 520 12px/1.4 var(--ms-mono); }
    .ms-lesson-actions:has(.ms-lesson-action-group) { align-items: stretch; gap: 5px; min-inline-size: 0; }
    .ms-lesson-action-group {
      display: flex; align-items: center; flex-wrap: wrap; gap: 4px; flex: 1 1 100%; min-inline-size: 0;
    }
    .ms-lesson-action-group + .ms-lesson-action-group {
      border-block-start: 1px solid var(--ms-hairline); padding-block-start: 5px;
    }
    .ms-lesson-group-label { font: 520 11px/1.45 var(--ms-mono); color: var(--ms-ink-muted); flex: 0 0 12ch; }
    .ms-lesson-action-group button { min-block-size: 30px; min-inline-size: 24px; padding-inline: 6px; }
    @container ms-stage (width < 510px) {
      .ms-lesson-group-label { flex-basis: 100%; }
    }
    @container ms-stage (min-width: 510px) {
      .ms-lesson-action-group { padding-inline-start: 90px; }
      .ms-lesson-group-label { flex-basis: 86px; margin-inline-start: -90px; }
    }
    .ms-lesson-actions button:enabled:hover, .ms-lesson-status .ms-reset:hover {
      color: var(--ms-accent); border-color: currentColor; background-color: var(--ms-accent-subtle);
    }
    .ms-lesson-actions button[aria-pressed] { border-radius: 999px; padding-inline: 9px; }
    .ms-lesson-actions button:enabled[aria-pressed="true"] {
      background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent);
    }
    @container ms-stage (min-width: 510px) {
      .ms-lesson-actions:has([data-action="clean"]) {
        gap: 3px;
        & .ms-lesson-action-group + .ms-lesson-action-group { padding-block-start: 3px; }
        & button { min-block-size: 26px; }
      }
    }
    .ms-lesson-actions button:enabled:active { transform: translateY(1px); }
    .ms-lesson-actions button[data-action="run"]:not(:hover) {
      background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    }
    .ms-lesson-actions {
      & [data-action="Paint"] { --paint: #245dc9; }
      & [data-action="Paint-amber"] { --paint: #d78b18; }
      & [data-action="Paint-sage"] { --paint: #6e986d; }
      & [data-action^="Paint"]::before {
        content: ""; display: inline-block; inline-size: .8em; block-size: .8em;
        margin-inline-end: .5em; border-radius: 50%; background: var(--paint);
      }
    }
    .ms-program-output {
      padding: 9px 14px; color: var(--ms-ink-muted); background: var(--ms-well);
      border-block-end: 1px solid var(--ms-hairline); font: 480 12px/1.5 var(--ms-mono);
      font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
    }
    .ms-program-output > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 12px; }
    .ms-program-output strong { color: var(--ms-accent); }
    .ms-program-output code { flex-basis: 100%; color: var(--ms-ink); }
    .ms-lesson-status { margin-inline-start: auto; color: var(--ms-ink-muted); font: 450 12px/1.4 var(--ms-mono); gap: 10px; }
    .ms-lesson-badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 3px 7px; border-radius: var(--ms-key);
      color: var(--ms-ink-muted); background: var(--ms-well); font: 560 12px/1.4 var(--ms-font);
    }
    .ms-lesson-badge[data-tone="warn"] { color: var(--ms-warn); background: var(--ms-warn-soft); }
    .ms-lesson-badge[data-tone="ok"] { color: var(--ms-ok); background: var(--ms-ok-soft); }
    .ms-lesson-topology, .ms-lesson-evidence, .ms-lesson-source {
      background: var(--ms-surface); border-end-start-radius: var(--ms-radius); border-end-end-radius: var(--ms-radius);
    }
    .ms-lesson-drawing { display: block; block-size: clamp(240px, 32dvh, 360px); overflow: auto; }
    .ms-lesson-facts { border-block-start: 1px solid var(--ms-hairline); display: flex; flex-wrap: wrap; gap: 4px 10px; padding: 6px 12px; font: 500 12px/1.5 var(--ms-mono); }
    .ms-lesson-facts span { background: var(--ms-well); color: var(--ms-ink-muted); padding: 2px 5px; border-radius: 4px; }
    .ms-lesson-facts [data-brushed] { background: var(--ms-accent-soft); color: var(--ms-accent); }
    .ms-lesson-configuration, .ms-lesson-evidence { padding: 10px 14px; border-block-start: 1px solid var(--ms-hairline); }
    .ms-lesson-configuration { display: grid; align-items: baseline; grid-template-columns: auto 1fr; gap: 0 12px; }
    .ms-lesson-configuration .ms-lesson-readouts { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,175px),1fr)); gap: 0 12px; }
    .ms-lesson-configuration .ms-lesson-readouts > div { gap: 2px 16px; padding-block: 4px; }
    .ms-more-reads {
      grid-column: 1 / -1; justify-self: start; min-block-size: 28px; padding: 0;
      color: var(--ms-accent); font-size: 12px;
    }
    .ms-call {
      grid-column: 1 / -1; display: flex; align-items: center; justify-content: center;
      flex-wrap: wrap; gap: 6px 14px; margin-block-end: 10px; padding: 7px;
      color: var(--ms-ink-muted); background: var(--ms-well); border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-inner); font: 500 12px/1.4 var(--ms-mono); font-variant-numeric: tabular-nums;
    }
    .ms-call svg { display: block; inline-size: min(100%, 168px); }
    .ms-call strong { font-weight: 560; }
    .ms-call[data-level="Live"] { color: var(--ms-accent); }
    .ms-call[data-level="Muted"] :is(.ms-call-slash,strong) { color: var(--ms-error); }
    .ms-call-action {
      min-inline-size: 96px; min-block-size: 34px; padding: 4px 12px;
      border: 1px solid var(--ms-border); background: var(--ms-surface-raised);
      color: var(--ms-ink); font: 580 13px/1.4 var(--ms-font); box-shadow: var(--ms-key-shadow);
    }
    .ms-call-action:enabled:hover { color: var(--ms-accent); border-color: currentColor; }
    .ms-call-action:enabled:active { box-shadow: inset 0 1px 3px #0003; }
    .ms-call-action:disabled {
      color: var(--ms-ink-muted); background: transparent; border-color: var(--ms-hairline); box-shadow: none;
    }
    @media (prefers-reduced-motion: no-preference) {
      .ms-call-bar { transition: height 140ms ease-out, y 140ms ease-out; }
      .ms-call-action:enabled:active { transform: translateY(1px); }
    }
    @container ms-stage (min-width: 740px) {
      .ms-call { flex-direction: column; }
      .ms-call-action { inline-size: min(100%, 168px); }
      .ms-lesson-configuration:has(.ms-call) .ms-lesson-readouts > div {
        display: flex; justify-content: space-between; flex-wrap: wrap; gap: 2px; font-size: 11px;
      }
    }
    .ms-lesson-source > [data-morph-state] { align-self: flex-start; margin: 4px 8px; }
    .ms-lesson-source code {
      --source-gutter: calc(26px + (var(--ms-digits) + 1.5) * 1ch);
      display: block; position: relative; font-kerning: none;
    }
    .ms-lesson-source .ms-source-rows { display: block; }
    .ms-lesson-source .ms-source-rows .ms-code-line {
      grid-template-columns: var(--source-gutter) 1fr; column-gap: 0; padding-inline: 0 12px;
      border-inline-start: 0; block-size: 1lh;
    }
    /* Scroll to the same row before the custom element upgrades as on later beats. */
    [data-long-preview] [data-reveal] { scroll-initial-target: nearest; }
    .ms-lesson-source .ms-source-rows [data-highlight] { box-shadow: inset 2px 0 var(--ms-accent); }
    .ms-lesson-source .ms-source-rows .ms-line-number { width: auto; margin-inline: 4px 9px; }
    .ms-source-rows .ms-source { color: transparent; forced-color-adjust: none; }
    .ms-source-rows :is(.ms-source, .ms-brush-token)::selection { color: transparent; background: var(--ms-accent-soft); }
    .ms-lesson-source button.ms-import-fold {
      position: absolute; left: 0; padding: 0; min-block-size: 24px; inline-size: 24px; user-select: none;
      margin-top: -2px; font: 600 18px/1 var(--ms-mono); background: var(--ms-code-bg);
      color: var(--ms-ink); z-index: 2;
    }
    .ms-import-fold[aria-expanded=true] span { transform: rotate(90deg); }
    motive-code-morph {
      position: absolute; inset: 0 0 0 var(--source-gutter); user-select: none;
      pointer-events: none; white-space: pre;
    }
    /* In-flight glyphs must not grow the scroll range of a shorter excerpt. */
    motive-code-morph[data-gliding] { overflow: clip; overflow-clip-margin: 4px; }
    motive-code-morph > span { position: absolute; top: 0; left: 0; transform: var(--position); }
    motive-code-morph [data-token="bracket-1"] { color: var(--ms-syn-operator); }
    motive-code-morph [data-token="bracket-2"] { color: var(--ms-syn-type); }
    motive-code-morph [data-token="bracket-3"] { color: var(--ms-syn-number); }
    motive-code-morph [data-token="bracket-4"] { color: var(--ms-syn-keyword); }
    motive-code-morph [data-token="bracket-5"] { color: var(--ms-syn-string); }
    motive-code-morph [data-token="bracket-6"] { color: var(--ms-syn-fn); }
    motive-code-morph [data-entering]::before {
      content: ""; position: absolute; z-index: -1; inset-block: 0;
      left: calc(-1 * var(--source-highlight-before)); right: calc(-1 * var(--source-highlight-after));
      background: color-mix(in oklch, var(--ms-ok) 10%, transparent);
    }
    .ms-brush-token { cursor: text; }
    .ms-brush-token:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 1px; }
    motive-code-morph [data-token][data-brushed] {
      background: var(--ms-accent); color: var(--ms-on-accent); border-radius: 2px;
    }
    motive-code-morph [data-token][data-brushed]::before { display:none; }
    @media (forced-colors: active) {
      motive-code-morph [data-entering] { text-decoration: underline; }
      .ms-source-rows :is(.ms-source, .ms-brush-token)::selection { background: Highlight; }
      .ms-call { --ms-well: Canvas; --ms-hairline: GrayText; --ms-border: CanvasText; color: CanvasText; }
      .ms-call svg { forced-color-adjust: none; }
      .ms-call[data-level="Live"] svg { color: Highlight; }
      .ms-call[data-level="Muted"] .ms-call-slash { color: CanvasText; }
      .ms-call-action:enabled { border-color: ButtonText; }
      motive-code-morph [data-token][data-brushed] {
        forced-color-adjust: none; background-color: Highlight; color: HighlightText;
      }
      .ms-brush-token:focus-visible { outline: 2px solid Highlight; }
    }
    .ms-lesson-preview { display: none; }
    @media (width >= 1024px) {
      .ms-lesson-panel .ms-lesson-preview { display: block; border-block-start: 1px solid var(--ms-hairline); }
      .ms-lesson-preview .ms-code-head { min-block-size: 32px; padding-block: 0; }
      .ms-lesson-preview button { color: var(--ms-accent); font-size: 13px; min-block-size: 30px; }
    }
    @media (min-width: 1024px) {
      .ms-lesson-graph[data-layout="nested"] .ms-lesson-drawing { block-size: clamp(380px, 48dvh, 500px); }
      .ms-lesson-stage:has(.ms-lesson-actions button:nth-child(6)) .ms-lesson-graph[data-layout="nested"] .ms-lesson-drawing {
        block-size: clamp(380px, 44dvh, 460px);
      }
      .ms-lesson-graph[data-layout="parallel"] .ms-lesson-drawing { block-size: clamp(456px, 53.5dvh, 580px); }
      @container ms-stage (width < 740px) {
        .ms-lesson-graph[data-layout="parallel"] .ms-lesson-drawing { block-size: 525px; }
      }
      @container ms-stage (min-width: 640px) {
        .ms-lesson-topology[data-diagrams="multi"] {
          display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
          & .ms-lesson-graph + .ms-lesson-graph { border-inline-start: 1px solid var(--ms-hairline); }
          & .ms-lesson-graph[data-layout] .ms-lesson-drawing { block-size: clamp(196px, 26dvh, 260px); }
          & .ms-lesson-configuration { grid-column: 1 / -1; padding-block: 6px; }
          & .ms-lesson-configuration:has(.ms-more-reads) { grid-template-columns: auto 1fr auto; }
          & .ms-more-reads { grid-area: 1 / 3; justify-self: end; }
          & .ms-lesson-configuration :is(h3,.ms-lesson-paths) { margin-block-end: 5px; }
          & .ms-lesson-readouts { grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px),1fr)); }
        }
      }
      @container ms-stage (min-width: 740px) {
        .ms-lesson-topology:has(.ms-lesson-graph:first-child:not([data-layout="wide"]) + .ms-lesson-configuration) {
          display: grid; grid-template-columns: minmax(0, 1fr) minmax(204px, 30.5%); grid-template-rows: auto 1fr;
          &:has([data-layout="parallel"]) { grid-template-columns: minmax(0, 1fr) 188px; }
          & .ms-lesson-graph { display: contents; }
          & .ms-lesson-drawing { grid-column: 1; grid-row: 1; }
          & [data-layout="compact"] .ms-lesson-drawing { block-size: clamp(304px, 38dvh, 410px); }
          & .ms-lesson-configuration {
            grid-area: 1 / 2; display: block; border-block-start: 0; padding: 10px;
            border-inline-start: 1px solid var(--ms-hairline);
          }
          & .ms-lesson-configuration .ms-lesson-readouts { grid-template-columns: minmax(0,1fr); }
          & .ms-lesson-facts { grid-column: 1 / -1; grid-row: 2; }
          & [data-layout="parallel"] .ms-lesson-facts:has(> :only-child) {
            grid-area: 1 / 1; place-self: start; z-index: 1; border: 0;
            max-inline-size: calc(100% - 252px); padding-block: 5px;
          }
        }
      }
      @container ms-stage (min-width: 510px) {
        .ms-lesson-topology:not([data-diagrams]):has(.ms-lesson-graph[data-layout="wide"]) {
          & .ms-lesson-drawing { block-size: clamp(260px, 31dvh, 360px); }
          & .ms-lesson-configuration { padding-block: 6px; }
          & .ms-lesson-configuration:has(.ms-more-reads) { grid-template-columns: auto 1fr auto; }
          & .ms-more-reads { grid-area: 1 / 3; justify-self: end; }
          & .ms-lesson-configuration :is(h3,.ms-lesson-paths) { margin-block-end: 5px; }
          & .ms-lesson-readouts { grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px),1fr)); gap: 0 20px; }
        }
        .ms-lesson-actions:has(button:nth-child(6)) { gap: 4px; }
        .ms-lesson-actions:has(button:nth-child(6)) button { padding-inline: 5px; }
        .ms-lesson-status > span { gap: 3px; }
        .ms-lesson-preview .ms-code-scroll { font-size: 12px; line-height: 18px; }
        .ms-lesson-panel:has([data-layout="parallel"]) .ms-lesson-preview .ms-code-scroll { line-height: 17px; padding-block: 2px; }
        .ms-lesson-preview .ms-code-line { padding-inline: 6px; column-gap: 8px; }
      }
    }
    @media (min-width:1024px) and (max-height:840px) {
      @container ms-stage (min-width:630px) {
        .ms-lesson-topology:not([data-diagrams]):has(.ms-lesson-graph[data-layout="wide"]) {
          & .ms-lesson-drawing { block-size:clamp(210px,28dvh,236px); }
          & .ms-lesson-readouts { grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:0 10px; }
        }
        .ms-lesson-configuration .ms-lesson-readouts > div { padding-block:2px; }
      }
    }
    @container ms-stage (width < 540px) {
      .ms-lesson-stage-head .ms-file { display: none; }
      .ms-lesson-tabs button { padding-inline: 6px; }
    }
    @container ms-stage (width < 405px) {
      .ms-lesson-stage-head { padding-block-end: 2px; }
      .ms-lesson-playground span { display: none; }
      .ms-lesson-playground { font-size: 12px; }
      .ms-lesson-configuration { grid-template-columns: minmax(0,1fr); }
      .ms-lesson-drawing { block-size: 300px; }
    }
    .ms-lesson-panel h3 { font-size: 14px; letter-spacing: -.01em; margin-block-end: 9px; }
    .ms-lesson-paths { display: flex; flex-wrap: wrap; gap: 6px; margin-block-end: 12px; }
    .ms-lesson-paths code span { display: inline-block; max-inline-size: 100%; }
    .ms-lesson-paths code {
      color: var(--ms-accent); background: var(--ms-accent-subtle); border-radius: var(--ms-key);
      font: 520 12px/1.5 var(--ms-mono); padding: 3px 7px;
    }
    .ms-lesson-readouts { font: 480 12px/1.55 var(--ms-mono); }
    .ms-lesson-readouts > div {
      display: grid; grid-template-columns: minmax(0,1fr); gap: 2px;
      border-block-start: 1px solid var(--ms-hairline); padding-block: 6px;
    }
    .ms-lesson-readouts dt { color: var(--ms-ink-muted); }
    .ms-lesson-readouts dt span { display: inline-block; max-inline-size: 100%; }
    .ms-lesson-readouts dd { font-weight: 530; }
    .ms-lesson-readouts [data-tone="active"] dd { color: var(--ms-accent); }
    .ms-lesson-readouts [data-tone="ok"] dd { color: var(--ms-ok); }
    .ms-lesson-readouts [data-tone="warn"] dd { color: var(--ms-warn); }
    .ms-lesson-readouts [data-tone="error"] dd { color: var(--ms-error); }
    .ms-lesson-evidence dl + h3 { margin-block-start: 22px; }
    .ms-lesson-trace { list-style: none; padding: 0; font-size: 13px; }
    .ms-lesson-trace li { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 10px; }
    .ms-lesson-trace-head { flex-wrap: wrap; font: 520 12px/1.45 var(--ms-mono); gap: 5px 10px; }
    .ms-lesson-trace-head > span:first-child, .ms-lesson-trace p { color: var(--ms-ink-muted); }
    .ms-lesson-trace-head .ms-lesson-badge { margin-inline-start: auto; }
    .ms-lesson-trace p { margin-block: 4px 6px; }
    .ms-lesson-panel .ms-code-frame { border: 0; border-radius: 0; }
    .ms-lesson-panel[data-panel="Source"] { display: flex; flex-direction: column; }
    .ms-lesson-source, .ms-lesson-source .ms-code-scroll { min-block-size: 0; min-inline-size: 0; max-inline-size: 100%; }
    .ms-lesson-source .ms-code-scroll { max-block-size: none; padding-block: 6px; font-size: 12.5px; overflow-x: auto; container: ms-source / scroll-state; }
    @container ms-source scroll-state(scrollable: x) {
      .ms-code-scroll pre { display: grid; }
      .ms-code-scroll pre > code { grid-area: 1 / 1; }
      .ms-code-scroll pre::before, .ms-code-scroll pre::after {
        grid-area: 1 / 1; width: 24px; position: sticky; z-index: 1; pointer-events: none;
      }
    }
    @container ms-source scroll-state(scrollable: left) {
      .ms-code-scroll pre::before {
        content: ""; justify-self: start; left: 0; background: linear-gradient(to right, var(--ms-code-bg), transparent);
      }
    }
    @container ms-source scroll-state(scrollable: right) {
      .ms-code-scroll pre::after {
        content: ""; justify-self: end; right: 0; background: linear-gradient(to left, var(--ms-code-bg), transparent);
      }
    }
    .ms-lesson-source .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-panel .ms-lesson-preview .ms-code-scroll[data-long-preview] {
      padding-block: 0; block-size: calc(9lh + var(--ms-scrollbar, 0px));
    }
    .ms-lesson-preview:has([data-morph-state]) .ms-code-scroll { line-height: 20px; }
    .ms-lesson-source .ms-code-line { block-size: auto; min-block-size: 1lh; }
    .ms-lesson-source .ms-source { white-space: pre; overflow-wrap: normal; }
    .ms-lesson-source .ms-line-number {
      display: flex; justify-content: space-between; inline-size: calc(1.5ch + var(--ms-digits) * 1ch);
    }
    .ms-lesson-source .ms-line-number:not(:has(span)) { justify-content: flex-end; }
    .ms-source-rows .ms-code-line[data-changed] { background: transparent; }
    .ms-code-line[data-changed] .ms-line-number span { color: var(--ms-ok); font-weight: 700; }
    .ms-code-line[data-changed][data-highlight] { border-inline-start-width: 3px; }
    @container ms-stage (width < 472px) {
      .ms-lesson-tabs button { padding-inline: 5px; }
    }
    @media (width < 1024px) {
      /* Let the whole inspector scroll with the page. Only the pager sticks below the header.
         The compact call monitor already fits inside its pinned stage. */
      .ms-lesson:has(.ms-lesson-configuration):not(:has(.ms-call)) {
        --stage-bottom: var(--ms-header);
        --reading-height: 0px;
        --step-selection: manual;
        gap: 8px;
        & .ms-lesson-stage { position: static; block-size: auto; max-block-size: none; }
        & .ms-lesson-panel { flex: none; }
        & .ms-lesson-facts { padding-inline: 8px; column-gap: 4px; }
        & .ms-lesson-configuration { display: flex; flex-wrap: wrap; padding-block: 8px; }
        & .ms-lesson-configuration :is(h3,.ms-lesson-paths) { margin-block-end: 6px; }
        & .ms-lesson-readouts { flex-basis: 100%; }
        & .ms-lesson-readouts > div {
          display: flex; flex-wrap: wrap; justify-content: space-between; padding-block: 2px;
        }
      }
      .ms-lesson-beats:has(.ms-lesson-progress) {
        --step-offset: calc(var(--stage-bottom) + 45px);
      }
      .ms-lesson-progress { inset-block-start: var(--stage-bottom); margin: 0; padding: 0; }
      .ms-lesson-progress button, .ms-lesson-tabs button { min-block-size: 44px; }
      .ms-lesson-tabs button { scroll-margin-block-start: var(--ms-header); }
      .ms-lesson-beats section, .ms-lesson-beats h2 button { scroll-margin-block-start: var(--step-offset); }
      /* Keep the next heading below the focus line and leave room to land on the last one. */
      .ms-lesson-beats section[data-selected] {
        min-block-size: calc(var(--reading-height) / 2); padding: 18px 0 24px 14px; border-inline-start-width: 2px;
      }
      .ms-lesson-beats section:last-of-type { min-block-size: var(--reading-height); }
      .ms-lesson-controls { max-block-size: 35%; overflow: auto; }
      .ms-lesson-actions button, .ms-lesson-status .ms-reset {
        min-inline-size: 44px; min-block-size: 40px; overflow-wrap: anywhere;
      }
      .ms-lesson-status { gap: 8px; }
      .ms-lesson-stage-head { gap: 0 6px; padding: 0 6px; }
      .ms-lesson-topology:has(.ms-call) {
        display: grid; block-size: 100%; grid-template-rows: minmax(192px, 1fr) auto;
        & .ms-lesson-drawing { block-size: 100%; }
        & .ms-call { flex-direction: row; }
      }
      @container ms-stage (width < 540px) {
        /* The monitor already names the active leaf. Evidence lists all reads. */
        .ms-lesson-configuration:has(.ms-call) {
          display: block; padding: 6px;
          & > :not(.ms-call) { display: none; }
        }
        .ms-call {
          display: grid; grid-template-columns: minmax(0, 168px) auto auto;
          gap: 8px; padding: 4px 6px; margin: 0;
        }
        .ms-call-action { min-inline-size: 76px; min-block-size: 40px; padding-inline: 6px; }
      }
    }
    @media (max-width: 520px) {
      .ms-lesson-drawer > summary { padding-block: 7px; }
      .ms-lesson-article:not(.ms-curriculum) { padding-block-start: 4px; }
      .ms-lesson-intro h1 { margin-block: 1px 4px; }
      .ms-lesson-intro .ms-deck { font-size: 15px; line-height: 1.36; }
      .ms-lesson { margin-block-start: 6px; }
      .ms-lesson-beats h2 button { gap: 5px; }
      .ms-lesson-beats p { font-size: 15px; line-height: 1.5; margin-block-start: 8px; }
      .ms-lesson-drawing { block-size: clamp(192px, 29svh, 280px); }
      .ms-lesson-tabs button { font-size: 12px; padding-inline: 7px; }
      .ms-lesson-controls, .ms-lesson-configuration, .ms-lesson-evidence { padding-inline: 10px; }
      .ms-lesson-controls { padding-block: 4px; row-gap: 4px; }
    }
    @media (width < 420px) {
      .ms-lesson-controls { padding: 2px 8px; gap: 3px 6px; }
      .ms-lesson-actions, .ms-lesson-status, .ms-lesson-status > span { gap: 4px; }
      .ms-lesson-actions button, .ms-lesson-status .ms-reset { padding-inline: 7px; }
    }
    @media (max-width: 359px) {
      .ms-lesson-tabs button { padding-inline: 4px; }
      .ms-lesson-progress button { min-inline-size: 24px; padding-inline: 3px; }
      .ms-lesson-progress { font-size: 11px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .ms-lesson-actions button:enabled:active { transform: none; }
    }
    @media (forced-colors: active) {
      :is(.ms-lesson-tabs button[aria-selected="true"],.ms-lesson-beats button[aria-current]) { text-decoration: underline 2px; }
      .ms-lesson-badge, .ms-lesson-paths code { border: 1px solid CanvasText; }
      :scope[data-polarity] .ms-lesson-actions button:disabled {
        forced-color-adjust: none; color: GrayText; border-color: GrayText; background: ButtonFace;
      }
      .ms-code-line[data-changed] .ms-line-number span { color: CanvasText; }
    }
    .ms-prose table {
      border-collapse: collapse; width: 100%; text-align: start; table-layout: fixed; font-size: 14px; line-height: 1.5;
    }
    .ms-prose :is(td, th) {
      padding: 16px 20px; vertical-align: baseline; text-align: start;
      border-block-end: 1px solid var(--ms-hairline); overflow-wrap: anywhere;
    }
    .ms-prose :is(td, th):first-child { padding-inline-start: 0; }
    .ms-prose :is(td, th):last-child { padding-inline-end: 0; }
    .ms-prose thead th {
      font-size: 12px; font-weight: 555; color: var(--ms-ink-muted);
      border-block-end-color: var(--ms-border); padding-block: 10px;
    }
    .ms-lesson-prose .ms-iae :is(figure,ul) { max-inline-size:none; }
    .ms-prose { max-inline-size: var(--ms-measure); line-height: 1.5; text-wrap: pretty; }
    .ms-prose :is(p,ul,ol,figure,table,.ms-callout,.ms-code-frame) { margin-block: 1em; }
    .ms-prose :is(ul,ol) { padding-inline-start: 1.4em; }
    .ms-prose li + li { margin-block-start: .6em; }
    .ms-prose li::marker { color: var(--ms-ink-muted); }
    .ms-prose :is(td,th) { padding: 10px 8px; }
    .ms-prose :is(p,li) a { padding-block: 3px; }
    .ms-prose td a { display: inline-block; max-inline-size: 100%; overflow-wrap: anywhere; min-block-size: 24px; padding-block: 3px; }
    .ms-prose figcaption { color: var(--ms-ink-muted); font-size: 13px; }
    .ms-prose .ms-code-frame { text-wrap: wrap; }
    .ms-callout {
      background: var(--ms-accent-subtle); border-inline-start: 2px solid var(--ms-accent);
      padding: 13px 16px; font-size: 14px; line-height: 1.5;
    }
    .ms-callout[data-tone="guarantee"] { background: var(--ms-ok-soft); border-color: var(--ms-ok); }
    .ms-callout[data-tone="warning"] { background: var(--ms-warn-soft); border-color: var(--ms-warn); }
    .ms-prose .ms-callout p { margin: 5px 0 0; }
    .ms-callout[data-tone="guarantee"] strong { color: var(--ms-ok); }
    .ms-callout[data-tone="warning"] strong { color: var(--ms-warn); }
    .ms-callout[data-tone="note"] strong { color: var(--ms-accent); }
    .ms-table-scroll { overflow-x: auto; margin-block: 1em; }
    .ms-table-scroll table { margin: 0; table-layout: auto; }
    .ms-table-scroll :is(th,td) { min-width: 12ch; vertical-align: top; overflow-wrap: break-word; }
    /* Four columns fit a phone, with room for a package's name in the first. Longer names break. */
    @media (width < 760px) {
      .ms-table-scroll table { font-size: 12.5px; }
      .ms-table-scroll :is(th,td) { box-sizing: border-box; min-width: 7.3em; padding-inline: 4px; overflow-wrap: anywhere; }
      .ms-table-scroll :is(th,td):first-child { min-width: 10.2em; }
      .ms-table-scroll :is(th,td):nth-child(2) { min-width: 7.7em; }
      .ms-table-scroll :is(th,td):last-child { min-width: 3.6em; }
      #scale .ms-table-scroll {
        & table { table-layout: fixed; }
        & :is(th,td) { min-width: 0; }
        & th:first-child { width: 26%; }
        & th:nth-child(2) { width: 36%; }
      }
    }
    .ms-prose figure .ms-code-frame { margin-block: 0 8px; }
    .ms-prose figure { margin-block: 1.5em; }
    .ms-exercises summary {
      color: var(--ms-accent); min-block-size: 32px; padding-block: 5px;
      font-size: 14px; font-weight: 550;
    }
    .ms-exercises summary:is(:hover,:focus-visible) { text-decoration: underline; }

    /* Explicit steps keep one lab mounted without coupling it to article scroll. */
    [data-page-layout]:not([data-page-layout="story"]) {
      & .ms-lesson-article { line-height: 1.5; overflow-wrap: anywhere; }
      & :is(.ms-deck,.ms-lesson-beats p,.ms-lesson-prose p,.ms-exercises p) {
        max-inline-size: var(--ms-measure); line-height: 1.5;
      }
      & .ms-lesson-intro h1, & h2 { text-wrap: balance; }
      & .ms-lesson { display: block; margin-block-start: 28px; padding-block-start: 16px; }
      & .ms-lesson-progress { position: static; max-inline-size: 24rem; margin-block-end: 12px; }
      & .ms-lesson-progress::after, & .ms-lesson-beats::after,
      & .ms-lesson-beats section[data-selected="false"] { display: none; }
      & .ms-lesson-beats section[data-selected="true"] {
        min-block-size: 0; padding: 0 0 16px; border: 0; scroll-margin-block-start: calc(var(--ms-header) + 64px);
      }
      & .ms-lesson-stage { position: static; block-size: auto; max-block-size: none; }
      & .ms-lesson-panel:not([data-panel="Topology"]) { max-block-size: min(65dvh, 640px); }
      & .ms-lesson-prose:first-child { margin-block-start: 24px; }
      & .ms-lesson-prose :is(.ms-boundary-card,.ms-table-scroll) { max-inline-size: none; }
      & .ms-lesson-prose .ms-prose { max-inline-size: none; }
      & .ms-lesson-prose a { overflow-wrap: anywhere; }
    }
    /* Stack lookup cells at phone widths. Keep column headings in the
       accessibility tree, and never hide an interactive header. */
    @media (width < 560px) {
      .ms-table-scroll table:has(td[data-column]):not(:has(thead a)) {
        font-size: 14px;
        & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
        & tbody, & tr, & td { display: block; }
        & tr { padding-block: 10px; border-block-start: 1px solid var(--ms-border); }
        & td[data-column] { min-width: 0; padding: 5px 0; border: 0; }
        & td::before {
          display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
          font-size: 12px; font-weight: 555;
        }
      }
    }
    [data-page-layout="hub"] {
      & .ms-applications > div {
        grid-template-columns: repeat(auto-fit,minmax(min(100%, 17rem),1fr)); gap: 16px;
      }
      & .ms-applications > div > section {
        position: relative; padding: 18px; border: 1px solid var(--ms-border);
        border-radius: var(--ms-inner); background: var(--ms-surface);
      }
      & .ms-applications h3 a::after { content: ""; position: absolute; inset: 0; }
      & .ms-applications p a { position: relative; }
      & .ms-applications section:has(a:is(:hover,:focus-visible)) { border-color: var(--ms-accent); }
      & .ms-lesson { max-inline-size: 56rem; }
    }
    [data-page-layout="reference"] {
      & .ms-prose > section + section { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 20px; margin-block-start: 24px; }
      & .ms-prose h2, & .ms-lesson-beats h2 { font-size: clamp(20px, 2vw, 24px); }
      & .ms-prose :is(figure,.ms-source-fold) { max-inline-size: 60rem; }
      & .ms-lesson { max-inline-size: 48rem; }
      & .ms-lesson-preview { display: none; }
    }
    [data-page-layout="explorer"] {
      & .ms-lesson { margin-block-start: 16px; }
      & .ms-lesson-stage { border-color: var(--ms-border); }
      & .ms-lesson-graph[data-layout] .ms-lesson-drawing { block-size: clamp(280px, 46dvh, 580px); }
      @container ms-stage (min-width: 640px) {
        & .ms-lesson-topology[data-diagrams="multi"] {
          display: grid; grid-template-columns: repeat(2,minmax(0,1fr));
          & .ms-lesson-configuration { grid-column: 1 / -1; }
        }
      }
      @container ms-stage (min-width: 1060px) {
        & .ms-lesson-panel[data-panel="Topology"]:not(:has([data-diagrams="multi"])) {
          display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
          & .ms-lesson-preview { border-block-start: 0; border-inline-start: 1px solid var(--ms-hairline); }
        }
      }
    }
    .ms-pagination {
      margin-block-start: 40px; padding-block-start: 16px; border-block-start: 1px solid var(--ms-hairline);
      display: flex; align-items: start; justify-content: space-between; gap: 14px; font-size: 14px;
    }
    .ms-pagination a {
      min-height: 32px; display: flex; flex-direction: column; justify-content: center;
      text-decoration: none; font-weight: 540;
    }
    .ms-pagination a:hover { text-decoration: underline; }
    .ms-pagination a[rel="next"] { margin-inline-start: auto; text-align: end; }
    .ms-pagination span { color: var(--ms-ink-muted); font-size: 12px; }
    .ms-doc-layout { display: grid; grid-template-columns: minmax(0, 1fr); }
    .ms-doc-nav, .ms-outline, .ms-doc-index { font-size: 13px; }
    :is(.ms-doc-nav, .ms-outline, .ms-doc-index) :is(ul,ol) { list-style: none; padding: 0; }
    :is(.ms-doc-nav, .ms-outline, .ms-doc-index) a {
      display: flex; align-items: center; min-height: 32px; padding: 6px 9px; text-decoration: none;
      color: var(--ms-ink-muted); border-inline-start: 2px solid transparent;
    }
    :is(.ms-doc-nav, .ms-outline, .ms-doc-index) a:is(:hover,[aria-current]) {
      color: var(--ms-accent); border-color: var(--ms-accent); background: var(--ms-accent-subtle);
    }
    :is(.ms-doc-nav,.ms-doc-index,.ms-outline) :is(strong,h2,h3) {
      display: block; margin: 18px 0 7px; padding-inline: 10px; font-size: 13px; font-weight: 635;
    }
    .ms-on-page .ms-outline { margin: 5px 0 9px 10px; border-inline-start: 1px solid var(--ms-hairline); }
    .ms-on-page .ms-outline a { padding-block: 4px; min-height: 28px; font-size: 12px; line-height: 1.45; }
    @media (min-width: 1024px) {
      .ms-doc-layout { grid-template-columns: clamp(160px, 14vw, 220px) minmax(0,1fr); align-items: start; }
    }
    @media (prefers-reduced-motion: reduce) {
      .ms-reset:active:not(:disabled) { transform: none; }
    }
    @media (forced-colors: active) {
      .ms-code-line[data-highlight] { border-inline-start-color: Highlight; }
      .ms-lesson-article .ms-inline-code { padding-inline: 0; }
      .ms-lesson-page a[href] { --ms-accent: LinkText; }
      .ms-lesson-page :is(.ms-pagination, .ms-prose) a[href] { color: LinkText; text-decoration: underline; }
      .ms-lesson-page .ms-doc-section a[aria-current] {
        --ms-accent: CanvasText; background: Canvas; border-inline-start-color: CanvasText;
        text-decoration: underline 2px; text-underline-offset: .2em;
      }
    }
  }
}

[data-motive-site] .ms-lesson-drawing [data-heading] { display: none; }
[data-motive-site] .ms-lesson-drawing [data-toolbar] { justify-content: flex-end; padding: 1px 6px; }
@media (width < 1024px) {
  [data-motive-site] .ms-lesson-drawing [data-motive-chart][data-mode="viewport"] [data-stage] {
    touch-action: pan-y pinch-zoom;
  }
}
@media (max-width: 520px) {
  [data-motive-site] .ms-lesson-drawing [data-motive-chart][data-mode="viewport"] {
    grid-template-rows: minmax(0,1fr);
  }
  [data-motive-site] .ms-lesson-drawing [data-toolbar] {
    position: absolute; inset: 6px 5px; padding: 0; border: 0; pointer-events: none;
  }
  [data-motive-site] .ms-lesson-drawing [data-stage] { margin-inline-end: 48px; }
  [data-motive-site] .ms-lesson-drawing [data-tools] {
    flex-direction: column; gap: 2px; pointer-events: auto;
  }
  [data-motive-site] .ms-lesson-drawing [data-tools] button[data-zoom] { min-width: 38px; }
  [data-motive-site] .ms-lesson-drawing [data-legend] {
    top: 0; right: 44px; width: min(252px,100% - 48px); max-height: 194px; overflow: auto; pointer-events: auto;
  }
}
[data-motive-site] .ms-lesson-drawing [data-document-tree] article:has(> [data-region]) { grid-template-columns: repeat(2,minmax(0,1fr)); }
[data-motive-site] .ms-lesson-drawing [data-document-tree] article > :is(strong,span) { grid-column: 1 / -1; }
@layer site-components {
  .pg-runtime, .pg-time {
    display: flex; align-items: center; flex-wrap: wrap; gap: 7px;
  }
  .pg-page :is(.pg-runtime,.pg-time) button {
    border: 1px solid var(--ms-border); border-radius: var(--ms-key); background: var(--ms-surface-raised);
    color: var(--ms-ink); min-block-size: 34px; min-inline-size: 28px; padding: 6px 10px; max-width: 100%;
  }
  .pg-page :is(.pg-runtime,.pg-time) button:hover:enabled {
    border-color: var(--ms-accent); color: var(--ms-accent); background: var(--ms-accent-subtle);
  }
  .pg-page :is(.pg-runtime,.pg-time) button[aria-pressed="true"] {
    color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
  }
  .pg-time input { accent-color: var(--ms-accent); }
  .pg-facts dt { font: 500 13px/1.55 var(--ms-font); }
  .pg-facts dd { white-space: pre-wrap; }
  .pg-time strong { color: var(--ms-ink-muted); }
  .pg-simulation { scroll-padding-block-start: 84px; }
  .pg-simulation > .pg-head {
    position: sticky; top: 0; z-index: 2; background: var(--ms-surface);
    border-block-end: 1px solid var(--ms-hairline);
  }
  .pg-simulation > .pg-head + div { border-block-start: 0; }
  .pg-runtime { flex: 1 0 100%; gap: 5px; }
  .pg-runtime code { white-space: nowrap; font-size: 12px; margin-inline: 6px; }
  .pg-page .pg-runtime [data-pg-action="clear-saved"] { margin-inline-start: auto; }
  .pg-facts { display: grid; gap: 5px; margin-block-start: 10px; }
  .pg-facts div { display: grid; grid-template-columns: minmax(0, min(39%, 9rem)) minmax(0, 1fr); gap: 10px; }
  .pg-facts dt { color: var(--ms-ink-muted); }
  .pg-facts dd { font: 500 13px/1.55 var(--ms-mono); }
  @container playground (max-width: 1150px) {
    .pg-simulation { scroll-padding-block-start: 108px; }
    .pg-runtime code { order: 1; flex-basis: 100%; margin-inline: 0; }
    .pg-page .pg-simulation .pg-runtime button[data-pg-runtime] { margin-inline-start: 0; }
  }
  .pg-history { padding: 9px 14px; font-size: 13px; }
  .pg-history summary { display: list-item; padding-block: 5px; color: var(--ms-accent); min-height: 28px; }
  .pg-time input { min-height: 28px; flex: 1 1 90px; width: 100%; margin: 0; }
  .pg-time input:disabled { flex-basis: 48px; }
  .pg-branches { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 6px; margin-block: 6px; }
  .pg-branches code, .pg-history pre { padding: 8px; background: var(--ms-code-bg); font-size: 12px; }
  .pg-branches code + code { color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .pg-history pre { max-height: 240px; overflow: auto; white-space: pre-wrap; margin-top: 6px; }
  @container playground (min-width:809px) {
    .pg-page .pg-workspace[data-expanded="true"] .pg-simulation { grid-template-rows: auto auto auto 1fr; }
    .pg-page .pg-workspace[data-expanded="true"] .pg-topology { grid-row: 2/5; }
  }
  @media (prefers-reduced-motion:reduce) {
    .pg-time button, .pg-runtime button { transition: none; }
  }
}

`

export const siteStyles: string = siteShellStyles + "\n" + siteEditorialStyles
