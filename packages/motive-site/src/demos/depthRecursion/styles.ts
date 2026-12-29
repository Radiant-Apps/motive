export const styles = `@layer site-components {
 @scope ([data-lesson="recursive-systems/depth-and-recursion-queries"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose { container: depth-page / inline-size; max-inline-size: 1120px; }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: 44px; padding-block-start: 30px; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px,2vw,28px); letter-spacing: -.022em; max-inline-size: 48ch; }
  .ms-lesson-prose .ms-prose > section > p { max-inline-size: 68ch; line-height: 1.58; }
  .ms-lesson-prose .ms-prose .ms-inline-code { padding-inline: .16em; font-size: .86em; overflow-wrap: break-word; }
  .ms-pagination { flex-wrap: wrap; overflow-wrap: break-word; }
  /* Let long expressions wrap between syntax tokens, keeping each identifier intact. */
  @container depth-page (width < 480px) {
    .ms-source [data-token]:not([data-token="comment"]) { display: inline-block; text-indent: 0; }
  }
  .ms-prose .ms-table-scroll { margin-block: 24px; }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) { min-width: 0; overflow-wrap: break-word; }
  .ms-lesson-prose .ms-prose .ms-table-scroll td .ms-inline-code { padding:0; background:transparent; }
  .ms-table-scroll th { text-wrap: balance; }
  .ms-table-scroll td:first-child { font: 560 13px/1.5 var(--ms-mono); }
  #ancestry-vs-group-depth td:not(:first-child) { font-variant-numeric: tabular-nums; }
  @container depth-page (width >= 920px) {
    #ancestry-vs-group-depth th:first-child { inline-size: 23%; }
  }
  /* Compare spawn modes side by side, keeping the seven facts aligned. */
  .ms-prose #refusal-channels .ms-table-scroll table { display:block; }
  .ms-prose #refusal-channels thead { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%); }
  .ms-prose #refusal-channels tbody { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap: 0 24px; }
  .ms-prose #refusal-channels tbody tr { display:grid; grid-row:span 7; grid-template-rows:subgrid; border-block-start:2px solid var(--ms-border); }
  .ms-prose #refusal-channels table td[data-column] { display:block; padding:10px 4px 10px 0; border-block-end:1px solid var(--ms-hairline); }
  .ms-prose #refusal-channels td::before {
    display:block; content:attr(data-column) / ""; color:var(--ms-ink-muted); font:570 12px/1.5 var(--ms-font); margin-block-end:3px;
  }
  @container depth-page (width < 920px) {
    .ms-prose #refusal-channels tbody { grid-template-columns: 1fr; gap: 24px; }
    .ms-prose #refusal-channels table td[data-column] { display:block; padding-inline-start:30%; position:relative; }
    .ms-prose #refusal-channels td::before { position:absolute; inset-inline-start:0; inline-size:27%; }
    .ms-prose #ancestry-vs-group-depth table { display:block; font-size:14px; }
    #ancestry-vs-group-depth thead { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%); }
    #ancestry-vs-group-depth tbody { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr)); gap: 18px; }
    #ancestry-vs-group-depth tbody tr { display:block; border-block-start:1px solid var(--ms-border); }
    #ancestry-vs-group-depth table td[data-column] { display:block; padding:5px 0; border:0; }
    #ancestry-vs-group-depth td::before {
      display:block; content:attr(data-column) / ""; color:var(--ms-ink-muted); font:570 12px/1.5 var(--ms-font);
    }
  }
  @container depth-page (width < 480px) {
    .ms-prose #refusal-channels table td[data-column] { padding-inline-start:0; }
    .ms-prose #refusal-channels td::before { position:static; inline-size:auto; }
  }

  .dq-panel {
    --pad:clamp(12px,2cqi,22px);
    margin-block:32px; border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    background:var(--ms-surface); box-shadow:var(--ms-shadow); overflow-wrap:break-word;
    font:500 14px/1.5 var(--ms-font); font-variant-numeric:tabular-nums;
  }
  .dq-panel h3 { margin:0; padding:var(--pad) var(--pad) 0; font-size:clamp(18px,2.3cqi,22px); line-height:1.25; }
  .dq-panel button {
    min-block-size:40px; min-inline-size:0; padding:7px 10px; border:1px solid var(--ms-border);
    border-radius:var(--ms-key); background:var(--ms-surface-raised); color:var(--ms-ink);
    font:560 14px/1.4 var(--ms-font); text-wrap:balance; scroll-margin-block:calc(var(--ms-header) + 10px) 16px;
  }
  .dq-controls { display:grid; gap:10px; padding:var(--pad); }
  .dq-options { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:4px; padding:3px; border:1px solid var(--ms-hairline); border-radius:calc(var(--ms-key) + 4px); background:var(--ms-well); }
  .dq-options button { display:inline-flex; align-items:center; justify-content:center; gap:6px; background:transparent; border-color:transparent; box-shadow:none; }
  .dq-actions { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-block-start:4px; }
  .dq-actions button:last-child { margin-inline-start:auto; }
  .dq-panel button:disabled { color:var(--ms-ink-muted); border-style:dashed; background:var(--ms-well); box-shadow:none; }
  .dq-panel button:enabled:is(:hover,:focus-visible) { border-color:var(--ms-accent); }
  .dq-panel button:focus-visible { outline:2px solid var(--ms-accent); outline-offset:2px; }
  .dq-options button[aria-pressed=true] {
    background:var(--ms-surface-raised); border:1.5px solid var(--ms-accent); color:var(--ms-ink);
  }
  .dq-actions button:enabled:not(:last-child) {
    color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent);
  }
  .dq-options button[aria-pressed=true]::before { content:"✓" / ""; }
  .dq-options button[aria-pressed=false] { padding-inline:19px; }
  .dq-pair { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); border-block-start:1px solid var(--ms-hairline); }
  .dq-stack { display:grid; align-content:start; gap:14px; padding:var(--pad); background:var(--ms-well); border-end-start-radius:var(--ms-radius); }
  .dq-stack button { position:relative; display:grid; grid-template-columns:1fr auto; gap:3px 6px; padding:11px 12px; text-align:start; }
  .dq-stack button + button::before { position:absolute; content:""; inset-block-end:100%; inset-inline-start:20px; height:16px; border-inline-start:1px solid var(--ms-border); }
  .dq-stack button[aria-pressed=true] { background:var(--ms-accent-subtle); border-color:var(--ms-accent); box-shadow:inset 3px 0 var(--ms-accent); }
  .dq-stack button[aria-pressed=true] strong { color:var(--ms-accent); }
  .dq-stack button[aria-pressed=true] strong::before { content:"▸ " / ""; }
  .dq-stack small { color:var(--ms-ink-muted); font-size:13px; }
  .dq-id,.dq-counts { grid-column:1/-1; }
  .dq-id { color:var(--ms-ink-muted); font:500 12.5px/1.45 var(--ms-mono); }
  .dq-counts { margin-block-start:3px; font-size:13px; }
  .dq-refused { padding:10px 12px; border:1px dashed; border-radius:var(--ms-key); color:var(--ms-error); }
  .dq-inspector { padding:var(--pad); border-inline-start:1px solid var(--ms-hairline); }
  .dq-summary { font-size:13px; font-weight:600; margin-block-end:4px; }
  .dq-depths { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
  .dq-depths .dq-field strong:not([data-error=true]) { font-size:28px; color:var(--ms-accent); }
  .dq-inspector, .dq-field, .dq-field strong { min-inline-size:0; }
  .dq-field { display:grid; grid-template-columns:minmax(0,1fr); gap:3px; padding-block:9px; font:500 13px/1.5 var(--ms-mono); }
  .dq-inspector > .dq-field, .dq-evidence .dq-field + .dq-field { border-block-start:1px solid var(--ms-hairline); }
  .dq-field span { color:var(--ms-ink-muted); }
  .dq-field strong { font-weight:550; white-space:pre-wrap; overflow-wrap:break-word; }
  .dq-error-label { display:block; font:650 13px/1.5 var(--ms-font); }
  .dq-panel [data-error=true] { color:var(--ms-error); }
  .dq-evidence > strong { display:block; margin-block-start:12px; padding-block-start:14px; border-block-start:1px solid var(--ms-border); font-size:16px; }
  @container depth-page (width < 660px) {
    .dq-pair { grid-template-columns:minmax(0,1fr); }
    .dq-inspector { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    .dq-stack button { padding-block:7px; }
    .dq-options { grid-auto-flow:row; }
  }
  @container depth-page (width < 430px) {
    .dq-depths { grid-template-columns:1fr; gap:0; }
    .dq-depths .dq-field strong:not([data-error=true]) { font-size:22px; }
    .dq-actions button { flex:auto; }
  }
  @media (prefers-reduced-motion:reduce) {
    .dq-panel button { transition:none; transform:none; }
  }
  @media (forced-colors:active) {
    .dq-panel {
      --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-accent:CanvasText; --ms-error:CanvasText;
      --ms-border:CanvasText; --ms-hairline:CanvasText; --ms-surface:Canvas; --ms-well:Canvas; --ms-surface-raised:Canvas;
      forced-color-adjust:none; background:Canvas; color:CanvasText; box-shadow:none;
    }
    .dq-panel button:enabled { background:Canvas; color:CanvasText; border-color:CanvasText; box-shadow:none; }
    .dq-panel .dq-actions button:enabled:not(:last-child) { background:Canvas; color:CanvasText; text-decoration:underline; }
    .dq-panel button:enabled[aria-pressed=true], .dq-panel button:enabled[aria-pressed=true] * {
      --ms-accent:SelectedItemText; --ms-ink-muted:SelectedItemText;
      color:SelectedItemText; background:SelectedItem;
    }
    .dq-panel [data-error=true] { border-inline-start:3px solid; padding-inline-start:10px; }
    .dq-stack button[aria-pressed=true] { border-width:2px; }
    .dq-panel button:focus-visible { outline:3px solid CanvasText; }
    .dq-panel button:disabled { color:CanvasText; border-style:dashed; }
  }
 }
}`
