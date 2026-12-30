export const styles = `@layer site-components {
 @scope ([data-lesson="recursive-systems/child-lifecycle-and-restart"]) {
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose { container: lifecycle / inline-size; max-inline-size: 1120px; }
  .ms-lesson-intro .ms-deck, .ms-lesson-prose .ms-prose :is(p,ul) { max-inline-size: 68ch; }
  .ms-lesson-prose .ms-prose p { line-height: 1.59; }
  .ms-lesson-prose .ms-prose .ms-inline-code { font-size: .86em; padding-inline: .16em; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose h2 { font-size:clamp(22px,2.5cqi,28px); text-wrap:balance; }
  .ms-lesson-prose .ms-prose > section[id^="beat-"] { margin:0; border:0; padding:0; }
  .ms-lesson-prose .ms-prose > section[id^="beat-"] + section { margin-block-start:28px; }
  .ms-prose > section > h3 { margin-block:1.7em .65em; text-wrap:balance; }
  .ms-pagination { flex-wrap:wrap; }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) { min-width:0; overflow-wrap:break-word; }
  .cl-bench {
    --pad: clamp(12px,2cqi,22px);
    margin-block:26px; padding:var(--pad); border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    color:var(--ms-ink); background:var(--ms-surface); box-shadow:var(--ms-shadow);
    font:500 14px/1.5 var(--ms-font); font-variant-numeric:tabular-nums; overflow-wrap:anywhere;
  }
  .cl-bench h3 { margin:0 0 16px; font:630 clamp(18px,2.1cqi,22px)/1.25 var(--ms-font); text-wrap:balance; }
  .cl-bench button, .cl-full summary {
    min-block-size:36px; padding:7px 11px; border:1px solid var(--ms-border); border-radius:var(--ms-key);
    background:var(--ms-surface-raised); color:var(--ms-ink); font:570 13px/1.35 var(--ms-font); text-wrap:balance;
    scroll-margin-block:calc(var(--ms-header) + 12px) 12px;
  }
  .cl-bench button:enabled:hover, .cl-full summary:hover { border-color:var(--ms-accent); color:var(--ms-accent); }
  .cl-bench :is(button,summary):focus-visible { outline:2px solid var(--ms-accent); outline-offset:2px; }
  .cl-switch,.cl-tabs { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:6px; }
  .cl-switch button { min-height:43px; font-size:14px; }
  .cl-bench :is(.cl-switch,.cl-tabs,.cl-damage) button[aria-pressed=true] {
    color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent);
  }
  .cl-bench :is(.cl-switch,.cl-tabs) button[aria-pressed=true]::before { content:"✓ " / ""; }
  .cl-intro { padding-block:16px; font-size:15px; text-wrap:pretty; }
  .cl-intro strong { color:var(--ms-accent); }
  .cl-tabs { grid-auto-columns:1fr 1fr 1.35fr; }
  .cl-tabs button { padding-inline:5px; }
  .cl-split { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(0,1fr); gap:var(--pad); }
  .cl-split > * { min-inline-size:0; }
  .cl-ledger table { margin:0; table-layout:fixed; width:100%; }
  .cl-ledger table :is(td,th):nth-child(n) { padding:6px; vertical-align:middle; min-inline-size:0; }
  .cl-ledger table th:first-child { padding-inline-start:5px; width:29%; }
  .cl-ledger tr[data-field] td { cursor:pointer; }
  .cl-ledger tr[data-field]:hover th button { text-decoration-color:currentColor; }
  .cl-ledger table td { font:500 13px/1.5 var(--ms-mono); }
  .cl-ledger table + details { margin-block-start:14px; }
  .cl-ledger td strong { font-weight:600; }
  .cl-ledger td small { display:block; font:520 12px/1.5 var(--ms-font); color:var(--ms-ink-muted); }
  .cl-ledger tr[data-change=true] td:last-child { background:var(--ms-accent-subtle); }
  .cl-ledger tr[data-change=true] td:last-child :is(strong,small) { color:var(--ms-accent); }
  .cl-ledger th button { min-block-size:30px; text-align:start; padding:3px 5px; border-color:transparent; background:transparent; text-decoration:underline; text-underline-offset:3px; text-decoration-color:var(--ms-border); }
  .cl-ledger th button[aria-pressed=true] { background:var(--ms-accent-subtle); color:var(--ms-accent); border-color:currentColor; }
  .cl-full summary { cursor:pointer; }
  .cl-full > div { display:grid; justify-items:start; padding:10px 0; gap:8px; font-size:13px; }
  .cl-full code { user-select:all; }
  .cl-inline { display:none; }
  .cl-checks { grid-column:1/-1; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; align-items:start; }
  .cl-checks > .cl-plans { grid-column:1/-1; }
  .cl-checks > div:not(.cl-plans) { display:grid; gap:4px; }
  .cl-checks [role=status]:not(:empty) { padding:8px; background:var(--ms-well); }
  .cl-plans { border-inline-start:2px solid var(--ms-accent); padding-inline-start:12px; font-size:13px; }
  .cl-caption { font-size:13px; color:var(--ms-ink-muted); }
  .cl-wire { align-self:start; border-radius:var(--ms-inner); background:var(--ms-well); padding:14px; }
  .cl-caption { padding-block:12px; }
  .cl-caption strong { color:var(--ms-ink); }
  .cl-damage { display:flex; gap:6px; flex-wrap:wrap; border-block:1px solid var(--ms-hairline); padding-block:10px; }
  .cl-damage strong { width:100%; font-size:13px; }
  .cl-damage button { padding:5px 8px; min-block-size:32px; }
  .cl-fault { margin-block:12px; padding:10px; border-inline-start:3px solid; color:var(--ms-error); background:var(--ms-error-soft); font-size:13px; }
  .cl-fault div:last-of-type { margin-block:8px; color:var(--ms-ink); }
  .cl-copy { margin-block-start:10px; font:600 13px/1.4 var(--ms-font); }
  .cl-focus .cl-copy + .cl-json { background:var(--ms-error-soft); color:var(--ms-error); }
  .cl-focus .cl-copy:last-of-type + .cl-json { background:var(--ms-surface); color:var(--ms-ink-muted); }
  .cl-json { margin:12px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; font:500 12px/1.48 var(--ms-mono); }
  .cl-focus { margin-block:16px; font:500 13px/1.5 var(--ms-mono); }
  .cl-focus .cl-json { color:var(--ms-accent); background:var(--ms-accent-subtle); padding:10px; border-inline-start:3px solid; margin-block-start:6px; }
  .cl-json span { display:block; }
  .cl-json [data-match=true] { color:var(--ms-accent); font-weight:650; background:var(--ms-accent-subtle); box-shadow:-3px 0 var(--ms-accent); }
  @container lifecycle (width < 840px) {
    .cl-split,.cl-checks { grid-template-columns:minmax(0,1fr); }
    .cl-inline { display:table-row; }
    .cl-inline td { width:auto; }
    .cl-inline .cl-json { margin-block-start:3px; padding:6px 8px; }
    .cl-inline .cl-focus { margin-block:4px; }
    .cl-checks { grid-row:2; margin-block-start:8px; }
    .cl-wire { margin-block-start:8px; }
  }
  @container lifecycle (width < 600px) {
    .ms-prose .ms-table-scroll table { display:block; }
    .ms-table-scroll thead { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%); }
    .ms-table-scroll tbody { display:grid; gap:12px; }
    .ms-table-scroll tbody tr { display:block; border-block-start:1px solid var(--ms-border); }
    .ms-prose .ms-table-scroll table td[data-column] { display:grid; grid-template-columns:38% 1fr; padding:5px 0; border:none; }
    .ms-table-scroll td::before { content:attr(data-column) / ""; color:var(--ms-ink-muted); font-weight:550; }
    .ms-source [data-token]:not([data-token="comment"]) { display:inline-block; text-indent:0; }
    .cl-switch { grid-auto-flow:row; }
    .cl-switch button { min-height:37px; }
    .cl-intro { padding:12px 4px; font-size:14px; }
    .cl-ledger table :is(td,th):nth-child(n) { padding:5px; font-size:12px; }
    .cl-ledger table th:first-child { width:35%; padding-inline-start:8px; }
    .cl-ledger th button { padding:4px 1px; font-size:12px; }
    .cl-wire { padding:10px; }
    .cl-prefix { display:none; }
    .cl-tabs button { padding:7px 2px; }
    .cl-ledger tr[data-field] td { padding-inline:6px; }
    .cl-json { font-size:12px; }
    .cl-bench { --pad:8px; }
  }
  @container lifecycle (width < 370px) {
    .cl-tabs { grid-auto-flow:row; grid-template-columns:1fr 1fr; }
    .cl-tabs button:last-child { grid-column:1/-1; }
    .cl-ledger table th:first-child { width:36%; }
    .cl-ledger tr[data-field] td { padding-inline:4px; }
  }
  @media (forced-colors:active) {
    .cl-bench {
      forced-color-adjust:none; color:CanvasText; background:Canvas; box-shadow:none;
      --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-error:CanvasText; --ms-accent:CanvasText;
      --ms-on-accent:Canvas; --ms-surface-raised:Canvas; --ms-accent-subtle:Canvas; --ms-error-soft:Canvas;
      --ms-border:CanvasText; --ms-hairline:CanvasText; --ms-well:Canvas;
    }
    .cl-bench .cl-damage button[aria-pressed=true] {
      background:CanvasText; color:Canvas; border-color:CanvasText; text-underline-offset:3px;
    }
    .cl-json [data-match=true] { border-inline-start:3px solid; }
    .cl-ledger tr[data-change=true] td:last-child { border-inline-start:2px solid; }
    .cl-bench button[aria-pressed=true] { text-decoration:underline 2px; }
  }
 }
}`
