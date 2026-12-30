import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `
@scope ([data-lesson="components/repeated-placements-and-occurrence-identity"]) {
  .ms-lesson-article, .ms-lesson-prose .ms-prose { max-inline-size: 72rem; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 16px; }
  .ms-prose > p:first-child { margin-block-start: 0; }
  .ms-prose > p + section { margin-block-start: 32px; }
  .ms-prose { container: placements / inline-size; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(p,li), .ms-deck { line-height: 1.58; max-inline-size: 68ch; }
  .ms-prose h2 { text-wrap: balance; line-height: 1.22; }
  .ms-prose > section + section { padding-block-start: 20px; border-block-start: 1px solid var(--ms-hairline); }
  .ms-inline-code { box-decoration-break: slice; overflow-wrap: anywhere; }
  ${hubSourceFold}
  .ms-prose figure, .ms-lesson-prose .ms-prose .ms-source-fold { max-inline-size: none; }
  .ms-prose .ms-code-scroll pre { inline-size: 100%; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(td,th) { overflow-wrap: anywhere; padding: 12px; }
  .ms-table-scroll th:first-child { width: 34%; }
  .ms-table-scroll th:nth-child(2) { width: 20%; }
  .rp-lab {
    --pad: clamp(12px,2.4cqi,22px);
    margin-block: 24px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); color: var(--ms-ink); font-size: 14px; line-height: 1.5;
    font-variant-numeric: tabular-nums; scroll-margin-block-start: calc(var(--ms-header) + 12px);
  }
  .rp-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .rp-lab code { font: 500 13px/1.55 var(--ms-mono); }
  .rp-bar, .rp-pair { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; }
  .rp-bar { padding: 12px var(--pad); color: var(--ms-ink-muted); align-items: center; }
  .rp-bar strong { font-size: 16px; color: var(--ms-ink); }
  .rp-bar code:first-of-type { margin-inline-start: auto; }
  .rp-pair { justify-content: space-between; }
  .rp-field { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 .4em; }
  .rp-lab button {
    min-block-size: 40px; padding: 7px 10px; line-height: 1.35; text-wrap: balance;
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); cursor: pointer;
  }
  .rp-lab :is(button,summary) { scroll-margin-block: calc(var(--ms-header) + 16px); }
  .rp-lab .rp-events button:where(:not(:last-child)), .rp-lab .rp-rules button:where(:nth-child(-n+3)) {
    background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent);
  }
  .rp-lab button:enabled:hover { box-shadow: inset 0 0 0 1px currentColor; }
  .rp-lab button:disabled { color: var(--ms-ink-muted); border-style: dashed; cursor: default; }
  .rp-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .rp-actions { display: flex; flex-wrap: wrap; padding: 14px var(--pad); gap: 8px; }
  .rp-actions button { flex: auto; }
  .rp-lane button { transition: none; }
  .rp-lane[data-armed] button { background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent); }
  .rp-events { padding-block-start: 0; }
  .rp-columns, .rp-trace { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .rp-columns { border-block: 1px solid var(--ms-border); grid-template-rows: repeat(3,auto); }
  .rp-columns:has(+ .rp-receipt) { border-block-end: 0; }
  .rp-lane {
    padding: var(--pad); display: grid; gap: 6px; grid-row: span 3; grid-template-rows: subgrid;
    border-block-start: 3px solid transparent;
  }
  .rp-lane + .rp-lane { border-inline-start: 1px solid var(--ms-border); }
  .rp-lane[data-changed] { background: var(--ms-accent-subtle); border-block-start-color: var(--ms-accent); }
  .rp-lane[data-sibling] { background: var(--ms-warn-soft); border-block-start: 3px double var(--ms-warn); }
  .rp-lane[data-sibling] b { color: var(--ms-warn); }
  .rp-lane > strong code { font-weight: 650; font-size: 16px; }
  .rp-lane b, .rp-receipt strong { color: var(--ms-accent); }
  .rp-mount {
    display: grid; gap: 4px; margin-block: 6px; border-top: 1px solid var(--ms-border);
    padding-block-start: 12px; color: var(--ms-ink-muted);
  }
  .rp-mount > code, .rp-mount strong { color: var(--ms-ink); }
  .rp-mount div code { font-weight: 650; }
  .rp-mount .rp-field:first-of-type { color: var(--ms-ink); }
  .rp-receipt[data-tone="commit"] strong::before { content: "✓ " / ""; }
  .rp-receipt[data-tone="rejected"] { background: var(--ms-error-soft); }
  .rp-receipt[data-tone="rejected"] strong { color: var(--ms-error); border-inline-start: 3px solid; padding-inline-start: 8px; }
  .rp-receipt[data-tone="rejected"] strong::before { content: "× " / ""; }
  .rp-receipt[data-tone="stale"] strong { color: var(--ms-warn); border-inline-start: 3px double; padding-inline-start: 8px; }
  .rp-receipt[data-tone="neutral"] strong { color: var(--ms-ink-muted); }
  .rp-receipt { display: grid; gap: 6px; padding: var(--pad); background: var(--ms-well); border-top: 1px solid var(--ms-border); }
  .rp-receipt:last-child { border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .rp-refs { padding-inline: var(--pad); border-top: 1px solid var(--ms-hairline); }
  .rp-refs summary { padding-block: 10px; cursor: pointer; }
  .rp-refs div { display: grid; margin-block-end: 12px; }
  .rp-trace { gap: 12px; margin-block-start: 6px; }
  .rp-trace strong { display: block; margin-block-end: 4px; }
  .rp-receipt [data-sibling], .rp-receipt[data-crossed] :is(b, .rp-pair strong) { color: var(--ms-warn); }
  .rp-receipt [data-sibling] { border-inline-start: 2px solid; padding-inline-start: 6px; }
  @container placements (width < 760px) {
    .ms-prose .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
    .ms-table-scroll thead { position: absolute; clip-path: inset(50%); inline-size: 1px; block-size: 1px; overflow: hidden; }
    .ms-table-scroll tr { padding-block: 10px; border-block-start: 1px solid var(--ms-border); }
    .ms-prose .ms-table-scroll td[data-column]:nth-child(n) { border: 0; padding: 3px 0; }
    .ms-prose .ms-table-scroll td[data-column]::before { content: none; }
    .ms-prose .ms-table-scroll td[data-column]:nth-child(2)::before {
      content: attr(data-column) ": " / ""; display: inline; font-size: inherit; font-weight: 555;
    }
    .ms-prose .ms-table-scroll td:first-child { font-weight: 650; }
    .ms-table-scroll td:nth-child(2) { color: var(--ms-ink-muted); }
    .rp-actions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .rp-lab button { padding-inline: 5px; font-size: 13px; }
    .rp-lane > strong code { font-size: 14px; }
  }
  @container placements (width < 500px) {
    .rp-lab code { font-size: 12px; }
    .rp-lab { font-size: 13px; }
    .rp-bar { gap: 4px 8px; }
    .rp-bar strong { font-size: 14px; }
    .rp-lane { padding-inline: 8px; }
    .rp-mount { gap: 3px; }
    .rp-lane > strong code { text-wrap: balance; }
    .rp-mount strong { text-wrap: balance; }
    .rp-trace { grid-template-columns: minmax(0,1fr); }
    .rp-trace code { line-height: 1.7; }
  }
  @container placements (width < 325px) {
    .rp-rules { grid-template-columns: minmax(0,1.2fr) minmax(0,1fr); }
  }
  @media (forced-colors: active) {
    .ms-lesson-sidebar .ms-doc-section a { border-inline-start: 0; padding-inline-start: 10px; }
    .ms-lesson-sidebar .ms-doc-section a[aria-current] { text-decoration: underline 2px; }
    .rp-lab { --ms-accent: CanvasText; --ms-on-accent: Canvas; --ms-warn: CanvasText; --ms-error: CanvasText; }
    .rp-lane:not([data-changed]) { border-block-start-color: Canvas; }
    .ms-code-line:not([data-highlight]) { border-inline-start: 0; }
    .rp-lab button:enabled, .rp-lab button:disabled { forced-color-adjust: none; color: ButtonText; background: ButtonFace; border-color: ButtonText; }
    .rp-lane[data-armed] button:enabled { color: ButtonFace; background: ButtonText; }
    .rp-lab :focus-visible { outline-color: Highlight; }
    .rp-lane[data-changed] { border-block-start-color: CanvasText; }
  }
}
`
