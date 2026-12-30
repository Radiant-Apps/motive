export const styles = `@layer site-components {
 @scope ([data-lesson="data-and-queries/data-and-facets"]) {
  .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-lesson-article .ms-prose > section > :is(p,ol,ul) {
    max-inline-size: 66ch; font-size: clamp(16px,1.18vw,17px); line-height: 1.62;
  }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px,2vw,28px); line-height: 1.2; max-inline-size: 38ch; }
  .ms-lesson-prose .ms-prose > section > h3 { margin-block: 34px 12px; font-size: clamp(18px,1.5vw,21px); }
  .ms-lesson-article .ms-lesson-prose .ms-prose code.ms-inline-code {
    padding-inline: .16em; box-decoration-break: slice; font-size: .87em; overflow-wrap: anywhere; word-break: normal;
  }
  .ms-prose table :is(th,td) { min-width: 0; overflow-wrap: anywhere; }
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
  .df-buttons { padding: var(--pad); }
  .df-lab button {
    min-block-size:42px; padding:6px 12px; border:1px solid var(--ms-border); border-radius:var(--ms-key);
    color:var(--ms-ink); background:var(--ms-surface-raised); scroll-margin-block:calc(var(--ms-header) + 16px);
  }
  .df-lab button:disabled { opacity:1; color:var(--ms-ink-muted); border-style:dashed; background:var(--ms-well); }
  .df-lab button:enabled:hover { color:var(--ms-accent); border-color:var(--ms-accent); background:var(--ms-accent-subtle); }
  .df-lab :is(button[aria-pressed=true],button[data-command=StartRollout]:enabled) {
    background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent);
  }
  .df-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .df-trace,.df-feedback:not(:empty) {
    background:var(--ms-well); color:var(--ms-accent); padding:10px var(--pad);
    border-block:1px solid var(--ms-hairline);
  }
  .df-tree { padding: 4px var(--pad) 8px; }
  .df-tree > div {
    display:grid; grid-template-columns: 145px minmax(0,1fr) 105px; gap:4px 12px;
    align-items:first baseline; padding-block:10px;
  }
  .df-tree > div + div { border-block-start:1px solid var(--ms-hairline); }
  .df-tree dt code,.df-compare .df-values > code:first-child:not(:has(b)) { font-weight:650; }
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
  .df-faults { padding-block-start:0; }
  .df-tuple { padding:0 var(--pad) var(--pad); gap:4px 12px; }
  .df-tuple strong,.df-tuple [data-fault=true],.df-feedback[data-rejected=true] { color:var(--ms-error); }
  .df-feedback { display:grid; gap:4px; }
  .df-compare,.df-shapes { display:grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .df-compare > div,.df-shapes > div { padding:var(--pad); }
  .df-compare > div + div,.df-shapes > div + div { border-inline-start:1px solid var(--ms-hairline); }
  .df-compare .df-values { margin-block-start:6px; }
  .df-compare .df-values code:first-child:not(:has(b)) { color:var(--ms-accent); }
  .df-window { align-items:center; border-block-start:1px solid var(--ms-hairline); }
  .df-window strong { margin-inline-end:6px; }
  .df-shapes { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .df-shapes dt code { font-weight:650; }
  .df-shapes dd code { display:block; white-space:pre-wrap; margin-block-start:8px; }
  .df-shapes dd code + code { color:var(--ms-accent); }
  @container df (width < 790px) {
    .df-shapes { grid-template-columns:minmax(0,1fr); }
    .df-shapes > div + div { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
  }
  @container df (width < 600px) {
    .df-buttons { display:grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .df-buttons button:last-child:nth-child(odd):not(.df-window button) { grid-column:1/-1; }
    .df-buttons button { font-size:12px; padding-inline:4px; min-block-size:38px; }
    .df-window strong { grid-column:1/-1; }
    .df-tree > div { grid-template-columns: minmax(0,1fr) auto; padding-block:7px; gap:2px 6px; }
    .df-tree .df-values { grid-column:1/-1; padding-inline-start:calc(var(--indent,0) * 14px); }
    .df-change { grid-column:2; grid-row:1; }
    .df-compare { grid-template-columns:minmax(0,1fr); }
    .df-compare > div + div { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
  }
  @media (forced-colors:active) {
    .df-lab button { border-color:ButtonText; }
    .df-lab button:disabled { color:GrayText; border-color:GrayText; }
    .df-lab :is(button[aria-pressed=true],button[data-command=StartRollout]:enabled) {
      forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:ButtonText;
      text-decoration:underline 2px; text-underline-offset:3px;
    }
    .df-lab button:focus-visible { outline-color:CanvasText; }
    .df-tuple [data-fault=true] { text-decoration:underline; }
  }
 }
}`
