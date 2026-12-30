export const styles = `@layer site-components {
@scope ([data-lesson="resource-boundaries/scoped-acquisition-and-release"]) {
  .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-prose > section > :is(p,ul,ol) { max-inline-size: 68ch; text-wrap: pretty; }
  .ms-prose > section { max-inline-size: 780px; min-inline-size: 0; }
  .ms-prose h2 { text-wrap:balance; line-height:1.22; }
  .ms-prose :is(h2,h3,span)[id] { scroll-margin-block-start:calc(var(--ms-header) + 42px); }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-prose .ms-inline-code { box-decoration-break:slice; overflow-wrap:anywhere; padding-inline:.14em; }
  @media (width >= 900px) {
    .ms-lesson-article .ms-prose :is(p,li) .ms-inline-code { white-space:nowrap; }
    .ms-prose .ms-inline-code wbr { display:none; }
  }
  .ms-prose figure .ms-code-scroll { container:ms-source / scroll-state; }
  .ms-prose figure .ms-code-scroll pre { inline-size:max-content; }
  .ms-prose figure .ms-code-scroll .ms-source { white-space:pre; overflow-wrap:normal; word-break:normal; }
  .ms-prose .ms-source-fold summary { overflow-wrap:anywhere; padding-block:10px; }
  .ms-source-fold .ms-code-head .ms-file { display:none; }
  @media (width < 560px) {
    .ms-prose .ms-source-fold summary span { display:block; margin-inline-start:1.2em; }
    .ms-prose .ms-source-fold[open] summary { padding-inline-end:44px; }
  }
  @media (width >= 560px) { .ms-prose .ms-source-fold[open] summary { padding-inline-end:90px; } }
  .ms-prose .ms-source-fold[open] figure { margin-block-start:0; position:relative; }
  .ms-source-fold[open] .ms-code-head {
    position:absolute; inset:auto 6px 100% auto; background:none; border:0; padding:0; min-block-size:42px;
  }
  .ms-prose .ms-table-scroll { container:scopedTable / inline-size; }
  .ms-prose .ms-table-scroll :is(th,td) { vertical-align:top; padding:12px 10px; text-wrap:pretty; }
  @container scopedTable (width >= 620px) {
    .ms-prose .ms-table-scroll table { table-layout:auto; }
    .ms-prose .ms-table-scroll :is(td,th,.ms-inline-code) { overflow-wrap:normal; word-break:normal; }
    .ms-prose .ms-table-scroll td .ms-inline-code { display:inline-block; inline-size:max-content; white-space:nowrap; }
  }
  @container scopedTable (width < 620px) {
    .ms-table-scroll :is(table,tbody,tr,td) { display:block; }
    .ms-table-scroll thead { position:absolute; inline-size:1px; block-size:1px; clip-path:inset(50%); overflow:hidden; }
    .ms-prose .ms-table-scroll table tbody tr { padding:10px 12px; border-block-start:1px solid var(--ms-hairline); }
    .ms-prose .ms-table-scroll table tbody td[data-column] { padding:4px 0; border:0; min-inline-size:0; }
    .ms-prose .ms-table-scroll table tbody td[data-column]::before { display:none; }
    .ms-prose .ms-table-scroll table tbody td[data-column="After a crash"]::before { display:block; content:"After a crash"; }
    .ms-prose .ms-table-scroll td:first-child code { font-size:clamp(12px,4.4cqi,14px); }
    .ms-table-scroll td:first-child { font-weight:650; }
  }
  .ms-prose .sd-lab {
    container:draftLab / inline-size; margin-block:24px; border:1px solid var(--ms-border); border-radius:var(--ms-radius); background:var(--ms-surface);
    color:var(--ms-ink); box-shadow:var(--ms-shadow); font:500 14px/1.5 var(--ms-font); font-variant-numeric:tabular-nums;
  }
  .sd-lab > * { --pad:clamp(12px,2.5cqi,20px); }
  .sd-lab :is(h3,h4,div,dl,dt,dd,button) { margin:0; min-inline-size:0; }
  .sd-lab :is(h3,h4) { line-height:1.3; font-weight:650; color:var(--ms-ink); }
  .sd-lab h3 { font-size:18px; }
  .sd-lab h4 { font-size:15px; margin-block-end:10px; }
  .sd-header,.sd-path,.sd-lane dl > div { display:flex; justify-content:space-between; gap:6px 12px; align-items:baseline; }
  .sd-header,.sd-path { align-items:center; padding:12px var(--pad); }
  .sd-actions { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; padding:0 var(--pad) var(--pad); }
  [data-explorable="DraftPublication"] .sd-actions { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .sd-lab button {
    min-block-size:44px; padding:7px 8px; border:1px solid var(--ms-ink-muted); border-radius:var(--ms-inner);
    background:var(--ms-surface-raised); color:var(--ms-ink); font:600 14px/1.3 var(--ms-font); cursor:pointer;
    scroll-margin-block:calc(var(--ms-header) + 14px) 12px;
  }
  .sd-header button { min-block-size:36px; flex:none; padding-inline:12px; }
  .sd-header button::before { content:"↺ " / ""; }
  .sd-lab button:disabled {
    opacity:1; background:light-dark(var(--ms-well),oklch(.12 .012 262)); color:light-dark(var(--ms-ink-muted),oklch(.65 .018 260));
    border-color:color-mix(in oklab,var(--ms-ink-muted) 70%,var(--ms-surface)); border-style:dashed; cursor:default;
  }
  .sd-lab[data-finished=true] .sd-header button,
  .sd-lab button:is(:enabled:hover,[data-command=acquire]:enabled,[data-command=complete]:enabled,[data-command=publish]:enabled) {
    color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent);
  }
  .sd-lab button:enabled:active { box-shadow:inset 0 0 0 2px currentColor; }
  @media (prefers-reduced-motion:no-preference) {
    .sd-lab button { transition:transform 110ms ease-out; }
    .sd-lab button:enabled:active { transform:translateY(1px); }
  }
  .sd-lab :focus-visible { outline:2px solid var(--ms-accent); outline-offset:2px; }
  .sd-path strong,.sd-id code,.sd-lane dt code,.sd-trace,.sd-source { font:500 13px/1.55 var(--ms-mono); font-variant-ligatures:none; }
  .sd-path { background:var(--ms-accent-subtle); color:var(--ms-accent); flex-wrap:wrap; }
  .sd-path span { font-weight:650; }
  .sd-lab [data-tone=ok] { color:var(--ms-ok); }
  .sd-lab [data-tone=warn] { color:var(--ms-warn); }
  .sd-lanes { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .sd-lane { padding:var(--pad); }
  .sd-lane + .sd-lane { border-inline-start:1px solid var(--ms-hairline); }
  .sd-lane dl > div { padding-block:4px; flex-wrap:wrap; gap:0 6px; }
  .sd-lane dt,.sd-id,.sd-file strong,.sd-file div span { color:var(--ms-ink-muted); }
  .sd-lane dd { overflow-wrap:anywhere; color:var(--ms-ink); }
  .sd-id { grid-column:1/-1; padding:0 var(--pad) var(--pad); font-size:12px; display:flex; gap:0 12px; flex-wrap:wrap; }
  .sd-id code { white-space:nowrap; }
  .sd-trace { border-block:1px solid var(--ms-hairline); padding:10px var(--pad); overflow-wrap:anywhere; }
  .sd-source { padding-block:10px; background:var(--ms-code-bg); }
  .sd-source:last-child { border-radius:0 0 var(--ms-radius) var(--ms-radius); }
  .sd-note { padding:10px var(--pad); color:var(--ms-ink-muted); font-size:13px; border-block-start:1px solid var(--ms-hairline); }
  .sd-file strong { display:block; padding:6px var(--pad); }
  .sd-file div { display:grid; grid-template-columns:3ch minmax(0,1fr); gap:1ch; border-inline-start:3px solid transparent; padding:3px var(--pad); }
  .sd-file div span { text-align:end; }
  .sd-file code { font:inherit; white-space:normal; padding-inline-start:2ch; text-indent:-2ch; overflow-wrap:anywhere; }
  .sd-file div[data-active=true] { background:var(--ms-accent-subtle); border-color:var(--ms-accent); font-weight:650; }
  @container draftLab (width < 670px) {
    .sd-actions { grid-template-columns:repeat(2,minmax(0,1fr)); }
    .sd-lanes { grid-template-columns:1fr; }
    .sd-lane + .sd-lane { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    .sd-source,.sd-lane dd,.sd-path,.sd-path strong,.sd-trace { font-size:12px; }
  }
  @container draftLab (width < 400px) {
    .sd-lab button { font-size:13px; }
    .sd-path { flex-direction:column; align-items:start; }
    .sd-lane dt { font-size:13px; }
  }
  @media (forced-colors:active) {
    .sd-lab,.sd-lane,.sd-trace { border-color:CanvasText; }
    .sd-lab button:enabled { forced-color-adjust:none; background:ButtonFace; color:ButtonText; border-color:ButtonText; }
    .sd-lab[data-finished=true] .sd-header button,
    .sd-lab button:is(:enabled:hover,[data-command=acquire]:enabled,[data-command=complete]:enabled,[data-command=publish]:enabled) {
      forced-color-adjust:none; background:Highlight; color:HighlightText; border-color:Highlight;
    }
    .sd-lab button:disabled { color:GrayText; border-color:GrayText; }
    .sd-lab :focus-visible { outline-color:Highlight; }
    .sd-file div { border-inline-start-color:Canvas; }
    .sd-file div span { position:relative; white-space:nowrap; }
    .sd-file div[data-active=true] { border-inline-start:3px solid Highlight; }
    .sd-file div[data-active=true] span::before { content:"▸" / ""; position:absolute; inset-inline-end:2.4ch; color:Highlight; }
    @container ms-source scroll-state(scrollable: right) {
      .ms-code-scroll pre::after { border-inline-end:3px double CanvasText; }
    }
  }
}
}`
