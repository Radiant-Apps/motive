export const styles = `@layer site-components {
 @scope ([data-lesson="recipes/build-a-machine"]) {
  .ms-lesson-article .ms-lesson-prose:first-child { margin-block-start: 24px; }
  .ms-lesson-article .ms-lesson-intro .ms-deck { max-inline-size: 110ch; }
  .ms-lesson-prose .ms-prose, .ms-lesson-prose .ms-table-scroll { max-inline-size: none; }
  .ms-lesson-prose .ms-prose :is(.ms-inline-code,a), .ms-lesson-prose .ms-prose { overflow-wrap: normal; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-prose .ms-inline-code { box-decoration-break:slice; }
  .ms-prose #starters .ms-inline-code { font-size:.875em; }
  .ms-prose > section > h2 { font-size: clamp(22px, 2vw, 28px); }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: clamp(42px, 5vw, 68px); }
  .ms-lesson-prose .ms-prose figure { max-inline-size: 80ch; }
  .ms-prose .ms-code-head { flex-wrap: wrap; }
  .ms-prose .ms-code-frame .ms-source { white-space: pre-wrap; overflow-wrap: normal; }
  .ms-prose .ms-code-scroll pre { inline-size: 100%; }
  .ms-prose .ms-code-scroll .ms-code-line { block-size: auto; min-block-size: 20px; }
  .ms-table-scroll { container: gallery-table / inline-size; }
  .ms-table-scroll table :is(th,td):nth-child(n) { min-width: 0; overflow-wrap: normal; text-wrap: pretty; }
  .ms-table-scroll table td:first-child { font-weight: 620; width: 17%; }
  .ms-table-scroll table td:nth-child(2) { width: 39%; }
  .ms-table-scroll table td:nth-child(3) { width: 22%; }
  .ms-table-scroll td[data-column] a { display:inline; line-height: 1.75; }
  @container gallery-table (width < 870px) {
    .ms-table-scroll table:has(td[data-column]):not(:has(thead a)) {
      display: block; font-size: 15px;
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody, & tr, & td { display: block; }
      & tr { padding-block: 14px; border-block-start: 1px solid var(--ms-border); }
      & td[data-column]:nth-child(n) { width:auto; padding: 4px 0; border:0; min-width:0; }
      & td[data-column]:first-child { font-size: 17px; }
      & td[data-column]::before { content:none; }
      & td[data-column]:nth-child(3) { color:var(--ms-ink-muted); }
    }
  }

  .eg {
    container: gallery / inline-size; margin-block: 16px 24px; font-size: 15px; line-height: 1.45;
    border:1px solid var(--ms-border); border-radius:var(--ms-radius); background:var(--ms-surface);
    box-shadow:var(--ms-shadow); font-variant-numeric: tabular-nums; text-wrap: pretty;
  }
  .eg :is(button,select,a) { scroll-margin-block:calc(var(--ms-header) + 14px) 20px; }
  .eg button { transition:none; min-block-size: 38px; color:var(--ms-ink); font-weight:560; }
  .eg :is(button,select,a):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .eg button:enabled:is(:hover,:focus-visible) { background:var(--ms-accent-subtle); color:var(--ms-ink); }
  .eg-bar,.eg-filters,.eg-title,.eg-actions,.eg-links,.eg-caption,.eg-targets,.eg-files {
    display:flex; align-items:center; flex-wrap:wrap; gap:8px;
  }
  .eg-bar,.eg-caption,.eg-title { justify-content:space-between; }
  .eg-bar { padding:12px 16px; border-block-end:1px solid var(--ms-border); }
  .eg-bar [role=status], .eg-caption > span { font:500 13px/1.5 var(--ms-mono); color:var(--ms-ink-muted); }
  .eg-filters { gap:4px; }
  .eg-filters button, .eg-actions button[aria-pressed] { gap:6px; padding:6px 10px; }
  .eg-filters button::before, .eg-actions button[aria-pressed]::before { content:"✓" / ""; visibility:hidden; width:1em; }
  .eg button[aria-pressed=true]::before { visibility:visible; }
  .eg :is(.eg-filters,.eg-actions) button:enabled[aria-pressed=true] {
    border-color:var(--ms-accent); background:var(--ms-accent); color:var(--ms-on-accent);
  }
  .eg-grid { display:grid; grid-template-columns:minmax(252px,31%) minmax(0,1fr); }
  .eg-list {
    display:flex; flex-direction:column; padding:8px; gap:3px; border-inline-end:1px solid var(--ms-border);
    max-block-size:clamp(510px,64dvh,720px); overflow-y:auto; scrollbar-width:thin;
  }
  .eg-list button {
    display:grid; justify-content:stretch; text-align:start; padding:12px 14px; gap:4px;
    flex:none; border-radius:var(--ms-inner); font-size:14px; font-weight:450; color:var(--ms-ink-muted);
  }
  .eg-list strong { color:var(--ms-ink); font-size:16px; font-weight:625; }
  .eg-list button strong::after { content:"›" / ""; float:right; font-size:1.2em; line-height:1; }
  .eg-list button[aria-pressed=true] { background:var(--ms-accent-subtle); border-color:var(--ms-accent); color:var(--ms-ink); }
  .eg-list button[aria-pressed=true] strong::after { content:"✓" / ""; color:var(--ms-accent); }
  .eg-tier { font:550 12px/1.5 var(--ms-font); color:var(--ms-accent); }
  .eg-tier[data-tier="browser-durable"] { color:var(--ms-ok); }
  .eg-tier[data-tier="node-host"] { color:var(--ms-warn); }
  .eg-title .eg-tier { border:1px solid currentColor; padding:3px 9px; border-radius:var(--ms-key); }
  .eg-detail { padding:clamp(16px,2.4cqi,30px); }
  .eg-detail .eg-title h3 { margin:0; font-size:clamp(21px,2.4cqi,26px); }
  .eg-proof { margin-block:6px; font-size:16px; }
  .eg-execution { color:var(--ms-ink-muted); max-inline-size:68ch; font-size:14px; }
  .eg-preview { margin-block-start:18px; padding:16px; background:var(--ms-well); border:1px solid var(--ms-hairline); border-radius:var(--ms-inner); }
  .eg-caption strong { font:600 14px/1.5 var(--ms-mono); }
  .eg-output { margin-block:14px 18px; display:grid; gap:5px; font:500 14px/1.5 var(--ms-mono); }
  .eg-path { display:flex; flex-wrap:wrap; gap:4px 8px; color:var(--ms-ink-muted); }
  .eg-path strong { color:var(--ms-ink); }
  .eg-path > span:last-child strong, .eg-output [data-result=Passed] { color:var(--ms-ok); }
  .eg-output [data-result=Violated] { color:var(--ms-error); }
  .eg-value { display:flex; flex-wrap:wrap; gap:2px 12px; }
  .eg-value > span:first-child { color:var(--ms-ink-muted); min-inline-size:12ch; }
  .eg-actions button { background:var(--ms-surface-raised); border-color:var(--ms-ink-muted); font:550 13px/1.4 var(--ms-mono); }
  .eg-actions button:enabled:is(:hover,:focus-visible) { border-color:var(--ms-accent); }
  .eg-actions button:disabled { color:var(--ms-ink-muted); background:transparent; border:1px dashed var(--ms-border); }
  .eg-actions button[data-command=Reset] { background:none; font-family:var(--ms-font); border-color:transparent; text-decoration:underline; text-underline-offset:3px; }
  .eg-links { gap:4px 20px; margin-block:12px 18px; }
  .eg-links a { padding-block:6px; font-weight:580; }
  .eg-footprint { border-block-start:1px solid var(--ms-hairline); padding-block-start:16px; }
  .eg-tree { display:grid; gap:6px; margin-block:12px; }
  .eg-branch,.eg-branch div,.eg-fact,.eg-packages > div { display:flex; align-items:baseline; flex-wrap:wrap; gap:5px 10px; }
  .eg-branch { font:500 13px/1.5 var(--ms-mono); }
  .eg-branch div { flex:1 1 15rem; gap:5px; }
  .eg-branch div span,.eg-targets code { border:1px solid var(--ms-border); padding:3px 8px; border-radius:var(--ms-key); }
  .eg-branch [data-active=true] { color:var(--ms-accent); background:var(--ms-accent-subtle); font-weight:680; }
  .eg-branch [data-active=true]::before {content:"● " / "Active ";}
  .eg-fact { margin-block:6px; font-size:14px; }
  .eg-fact dt { color:var(--ms-ink-muted); }
  .eg-fact dd,.eg-files,.eg-targets,.eg-packages { font:500 13px/1.55 var(--ms-mono); }
  .eg-detail > .eg-caption { margin-block:22px 10px; }
  .eg-packages > div { justify-content:space-between; padding-block:6px; border-block-end:1px solid var(--ms-hairline); }
  .eg-files { margin-block:16px; color:var(--ms-ink-muted); }
  .eg-picker { display:none; }
  @container gallery (width < 800px) {
    .eg-bar { padding:10px; }
    .eg-filters { flex:auto; }
    .eg-filters button { flex:auto; padding-inline:6px; }
  }
  @container gallery (width < 720px) {
    .eg-grid { display:block; }
    .eg-list { display:none; }
    .eg-picker { display:block; width:calc(100% - 28px); margin:14px 14px 0; padding:8px; min-block-size:44px; border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key); background:var(--ms-well); }
    .eg-detail { padding:14px; }
  }
  @container gallery (width < 545px) {
    .eg-filters { display:grid; grid-template-columns:1fr 1fr; width:100%; }
    .eg-filters button { line-height:1.35; padding:5px; }
    .eg-bar [role=status] { position:absolute; clip-path:inset(50%); }
    .eg-preview { padding:12px; }
    .eg-actions button { font-size:12px; padding-inline:7px; }
    .eg-output, .eg-caption strong { font-size:13px; }
    .eg-value { display:grid; }
  }
  @media (forced-colors:active) {
    :scope a[href] { color:LinkText; transition:none; }
    .eg button, .eg .eg-tier { border-color:CanvasText; color:CanvasText; }
    .eg .eg-list button:enabled[aria-pressed=true],.eg :is(.eg-filters,.eg-actions) button:enabled[aria-pressed=true],
    .eg .eg-branch [data-active=true] { forced-color-adjust:none; background:Highlight; color:HighlightText; border-color:Highlight; }
    .eg button[aria-pressed=true] :is(strong,.eg-tier),.eg button[aria-pressed=true] strong::after { color:HighlightText; }
    .eg :is(button,select,a):focus-visible { outline-color:CanvasText; }
  }
 }
}`
