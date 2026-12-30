export const styles = `@layer site-components {
 @scope ([data-lesson="data-and-queries/data-and-facets"]) {
  .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-lesson-article .ms-prose > section > :is(p,ol,ul) {
    max-inline-size: 66ch; font-size: clamp(16px,1.18vw,17px); line-height: 1.62;
  }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px,2vw,28px); line-height: 1.2; max-inline-size: 38ch; }
  .ms-lesson-prose .ms-prose > section > h3 { margin-block: 34px 12px; font-size: clamp(18px,1.5vw,21px); }
  .ms-lesson-article .ms-lesson-prose .ms-prose code.ms-inline-code {
    padding-inline: .16em; box-decoration-break: slice; font-size: .87em; overflow-wrap: break-word; word-break: normal;
  }
  .ms-prose table :is(th,td) { min-width: 0; overflow-wrap: break-word; }
  .ms-prose td code[data-long-identifier] { display:inline-block; max-inline-size:100%; }
  .ms-prose h3 > span[id] { display:block; scroll-margin-block-start:inherit; }
  @media (width >= 560px) {
    .ms-prose .ms-table-scroll table:has(th:nth-child(2):last-child) { table-layout:fixed; }
    .ms-prose .ms-table-scroll th:first-child:nth-last-child(2) { width:48%; }
  }
  @media (width < 560px) {
    .ms-lesson-prose .ms-prose .ms-table-scroll table:has(th:nth-child(2):last-child) td[data-column]::before { content:none; }
    .ms-lesson-prose .ms-prose .ms-table-scroll td:first-child:nth-last-child(2) { font-weight:600; }
  }
  @media (width <= 520px) {
    .ms-lesson-article:not(.ms-curriculum) { padding-block-start:14px; }
  }
  .ms-prose table { width: 100%; }
  .ms-prose .ms-source-fold summary { min-block-size: 44px; }
  @container ms-code (width < 720px) {
    .ms-lesson-prose figure .ms-source { white-space: pre; overflow-wrap: normal; }
    .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
  }
  .df-lab {
    container: df / inline-size; margin-block: 18px 24px; border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    background: var(--ms-surface); color: var(--ms-ink); font: 480 14px/1.5 var(--ms-font);
    font-variant-numeric: tabular-nums; overflow-wrap: anywhere; text-wrap: wrap;
  }
  .df-lab > * { --pad: clamp(12px,2.1cqi,20px); }
  .df-lab code,.df-lab button { font: 500 13px/1.55 var(--ms-mono); font-variant-ligatures: none; }
  .df-buttons,.df-trace,.df-tuple,.df-values { display:flex; align-items:baseline; flex-wrap:wrap; gap: 8px; }
  .df-buttons { padding: var(--pad); align-items:center; }
  .df-lab button {
    min-block-size:42px; padding:6px 12px; border:1px solid var(--ms-border); border-radius:var(--ms-key);
    color:var(--ms-ink); background:var(--ms-surface-raised); scroll-margin-block:calc(var(--ms-header) + 16px);
  }
  .df-lab button:disabled { opacity:1; color:color-mix(in srgb,var(--ms-ink-muted) 82%,var(--ms-ink)); border-style:dashed; background:var(--ms-well); }
  .df-lab button:enabled:hover { border-color:currentColor; background:var(--ms-well); }
  .df-lab :is(button[aria-pressed=true],button[data-command=StartRollout]:enabled) {
    background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent);
  }
  .df-lab .df-faults button[aria-pressed=true] {
    background:var(--ms-error); color:var(--ms-surface); border-color:var(--ms-error);
  }
  .df-buttons:has(button:focus-visible) button:is([aria-pressed=true],[data-command=StartRollout]:enabled):not(:focus-visible) {
    background:var(--ms-ink); color:var(--ms-surface); border-color:var(--ms-ink);
  }
  .df-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .df-trace,.df-feedback:not(:empty) {
    background:var(--ms-well); color:var(--ms-accent); padding:10px var(--pad);
    border-block:1px solid var(--ms-hairline);
  }
  .df-trace { align-items:center; justify-content:space-between; padding-block:6px; }
  .df-trace [role=status] { display:flex; gap:10px; align-items:baseline; }
  .df-trace button { min-block-size:34px; padding-block:4px; }
  .df-tree { padding: 4px var(--pad) 8px; }
  .df-tree > div {
    display:grid; grid-template-columns: 145px minmax(0,1fr) 105px; gap:4px 12px;
    align-items:first baseline; padding-block:10px;
  }
  .df-tree > div + div { border-block-start:1px solid var(--ms-hairline); }
  .df-tree dt code { font-weight:650; }
  [data-depth="1"] { --indent: 1; }
  [data-depth="2"] { --indent: 2; }
  [data-depth="3"] { --indent: 3; }
  .df-tree dt { padding-inline-start:calc(var(--indent,0) * 14px); }
  .df-tree [data-depth]:not([data-depth="0"]) dt::before { content:"";display:inline-block;width:7px;height:7px;
    border-block-end:1px solid var(--ms-border); border-inline-start:1px solid var(--ms-border); margin-inline:-11px 4px; vertical-align:3px; }
  .df-change { justify-self:end; font-size:13px; font-weight:650; color:var(--ms-accent); }
  .df-lab .df-values { gap: 1px 14px; color: var(--ms-ink-muted); }
  .df-values b { color:var(--ms-ink); font-weight:550; }
  [data-change=""] dt { color:var(--ms-ink-muted); }
  [data-change="Survived"] .df-change { color:var(--ms-ok); }
  [data-change="Exited → None"] .df-change { color:var(--ms-warn); }
  .df-set { display:flex; flex-wrap:wrap; gap:12px 28px; padding:var(--pad); }
  .df-set .df-buttons { padding:0; gap:6px; }
  .df-set strong { flex-basis:100%; }
  .df-set button,.df-window button { min-block-size:36px; padding:5px 10px; }
  .df-tuple { padding:10px var(--pad); gap:4px 12px; background:var(--ms-well); border-block:1px solid var(--ms-hairline); }
  .df-tuple [data-fault=true],.df-feedback[data-rejected=true] { color:var(--ms-error); }
  .df-feedback { display:flex; flex-wrap:wrap; gap:4px 12px; }
  .df-compare,.df-shapes { display:grid; grid-template-columns:minmax(300px,1fr) minmax(0,2fr); }
  .df-compare > div,.df-shapes > div { min-width:0; padding:12px var(--pad); }
  .df-compare > div + div,.df-shapes > div + div { border-inline-start:1px solid var(--ms-hairline); }
  .df-compare > div > .df-values { display:grid; margin-block-start:6px; }
  .df-compare > div > .df-values code { display:grid; grid-template-columns:14ch minmax(0,1fr); }
  .df-aborted { display:block; color:var(--ms-ink-muted); }
  .df-compare:has(.df-aborted) {
    grid-template-columns:minmax(0,1fr);
    & > div + div { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    & > div > .df-values { display:flex; gap:4px 18px; }
    & > div > .df-values code { display:inline; }
  }
  .df-compare .df-tree { padding:0; }
  .df-compare .df-tree > div { grid-template-columns:118px minmax(0,1fr); padding-block:7px; }
  .df-window { padding-block:10px; border-block:1px solid var(--ms-hairline); }
  .df-window strong { margin-inline-end:6px; }
  .df-shapes { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .df-shapes > div { display:flex; flex-direction:column; }
  .df-shapes dt code { font-weight:650; }
  .df-shapes dd { display:flex; flex:1; flex-direction:column; gap:8px; margin-block-start:8px; }
  .df-shapes dd code { white-space:pre-wrap; }
  .df-shapes dd code + code { margin-block-start:auto; color:var(--ms-ink-muted); }
  @container df (width < 820px) {
    .df-shapes,.df-compare { grid-template-columns:minmax(0,1fr); }
    .df-shapes > div + div,.df-compare > div + div { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
  }
  @container df (width < 600px) {
    .df-buttons { gap:6px; }
    .df-buttons button,.df-trace button { font-size:12px; padding:5px 6px; min-block-size:34px; }
    .df-lab > .df-buttons:not(.df-window) button { flex:1 0 auto; }
    .df-set { display:grid; }
    .df-faults { display:grid; grid-template-columns: repeat(2,minmax(0,1fr)); align-items:stretch; }
    .df-faults strong { grid-column:1/-1; }
    .df-window strong { margin-inline-end:0; }
    .df-tree > div,.df-compare .df-tree > div { grid-template-columns: minmax(0,1fr) auto; padding-block:7px; gap:2px 6px; }
    .df-tree .df-values { grid-column:1/-1; padding-inline-start:calc(var(--indent,0) * 14px); }
    .df-change { grid-column:2; grid-row:1; }
  }
  @media (forced-colors:active) {
    .ms-lesson-article { --ms-accent:CanvasText; }
    .df-lab button { border-color:ButtonText; }
    .df-lab button:disabled { forced-color-adjust:none; color:CanvasText; background:Canvas; border-color:GrayText; }
    .df-lab .df-buttons :is(button[aria-pressed=true],button[data-command=StartRollout]:enabled) {
      forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:ButtonText;
      text-decoration:underline 2px; text-underline-offset:3px;
    }
    .df-lab button:focus-visible { outline-color:CanvasText; }
    .df-tuple [data-fault=true] { text-decoration:underline; }
  }
 }
}`
