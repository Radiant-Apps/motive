export const styles = `@layer site-components {
  @scope ([data-lesson="state-modeling/atomic-states"]) {
    .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-prose > section > :is(p,ul) { max-inline-size: 64ch; text-wrap: pretty; }
    .ms-prose > section { max-inline-size: min(64ch, 760px); }
    .ms-lesson-article .ms-prose .ms-inline-code { box-decoration-break: slice; padding-inline: .16em; font-variant-ligatures: none; overflow-wrap: anywhere; }
    .ms-prose p a { display:inline-block; min-block-size:24px; max-inline-size:100%; }
    .ms-prose h2 { line-height: 1.2; text-wrap: balance; }
    .ms-prose .ms-table-scroll { container: outcomes / inline-size; }
    .ms-prose .ms-table-scroll table { table-layout: fixed; }
    .ms-prose .ms-table-scroll :is(th,td) { padding: 12px 8px; vertical-align: top; min-inline-size: 0; }
    @container outcomes (width >= 680px) {
      .ms-table-scroll th:nth-child(1) { width: 17%; }
      .ms-table-scroll th:nth-child(2) { width: 14%; }
      .ms-table-scroll th:nth-child(3) { width: 29%; }
      .ms-table-scroll th:nth-child(4) { width: 10%; }
    }
    @container outcomes (width < 680px) {
      .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
      .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      .ms-table-scroll tr { padding-block: 10px; border-block-start: 1px solid var(--ms-border); }
      .ms-table-scroll td[data-column] { padding: 5px 0; border: 0; }
      .ms-table-scroll td[data-column]::before { display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 13px; font-weight: 570; }
    }
    .ms-prose .as-instrument {
      container: atomic / inline-size; margin-block: 24px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
      background: var(--ms-surface); box-shadow: var(--ms-shadow); color: var(--ms-ink);
      font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; scroll-margin-block-start: calc(var(--ms-header) + 12px);
    }
    .as-instrument > * { --pad:clamp(12px,2.3cqi,20px); }
    .as-instrument :is(button,div,dl,dt,dd,h3,h4) { min-inline-size: 0; margin: 0; }
    .as-instrument :is(dl,.as-log,.as-path,.as-status) {
      font: 500 13px/1.55 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums lining-nums;
    }
    .as-bar,.as-status,.as-path { display: flex; flex-wrap:wrap; gap: 4px 12px; align-items:center; justify-content:space-between; }
    .as-bar { flex-wrap:nowrap; padding: 10px var(--pad); border-block-end: 1px solid var(--ms-hairline); }
    .as-instrument :is(h3,h4) { font-size: 17px; line-height: 1.3; text-wrap:balance; }
    .as-instrument button {
      color:var(--ms-ink); background: var(--ms-surface-raised); border:1px solid var(--ms-ink-muted);
      border-radius:var(--ms-inner); min-block-size:40px; padding:7px 10px; font: 570 13px/1.35 var(--ms-font);
      cursor:pointer; scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
    }
    .as-bar button { flex:none; min-block-size: 34px; }
    .as-bar button::before { content: "↺ " / ""; }
    .as-instrument button:hover:enabled { color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:currentColor; }
    .as-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index:1; }
    .as-instrument button:disabled { opacity:1; color:var(--ms-ink-muted); background:var(--ms-well); border-color:var(--ms-border); cursor:default; }
    .as-switch,.as-actions { display:flex; gap:8px; }
    .as-instrument .as-switch { margin:var(--pad); padding:3px; background:var(--ms-well); border-radius:var(--ms-inner); gap:4px; }
    .as-switch button { flex:1; padding-inline:4px; min-block-size:36px; background:transparent; border-color:transparent; }
    .as-actions { flex-wrap:wrap; padding:var(--pad); }
    .as-actions[data-entered] { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); }
    .as-track button { flex:1; }
    .as-instrument :is(button[aria-pressed=true],.as-actions[data-entered=false] button:last-child,.as-actions[data-entered=true] button[data-command=ClearSignal],.as-track button:enabled) {
      background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent);
    }
    .as-instrument button:hover:enabled { text-decoration:underline; text-underline-offset:.2em; }
    .as-snapshot { padding-inline:var(--pad); }
    .as-status { font-size:15px; }
    .as-instrument :is(dt,.as-path span,.as-log,.as-status span) { color:var(--ms-ink-muted); }
    .as-status [data-status=Running],.as-log strong { color:var(--ms-ok); }
    .as-status [data-status=Done] { color:var(--ms-ink-muted); }
    .as-instrument [data-result=Refused] { color:var(--ms-warn); }
    .as-instrument :is([data-result^=InstanceEnded],[data-status=Error]) { color:var(--ms-error); }
    .as-path { justify-content:start; padding-block:10px; }
    .as-path strong { font-weight:520; }
    .as-fields,.as-comparison,.as-tracks { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
    .as-comparison { grid-template-columns: 2fr 3fr; }
    .as-fields { background:var(--ms-well); border-radius:var(--ms-inner); }
    .as-fields > div,.as-comparison > div { padding:10px var(--pad); }
    .as-fields > div:nth-child(n+3) { border-block-start:1px solid var(--ms-hairline); }
    .as-instrument dd { font-weight:620; }
    .as-log,.as-comparison { border-block-start:1px solid var(--ms-hairline); background:var(--ms-well); border-end-start-radius:var(--ms-radius); border-end-end-radius:var(--ms-radius); }
    .as-log { display:grid; align-content:start; gap:4px; padding:12px var(--pad); min-block-size:calc(3lh + 34px); }
    .as-log strong { display:inline-block; }
    .as-log > div:first-child { color:var(--ms-ink); }
    [data-explorable=interlocking] .as-path { padding:var(--pad); background:var(--ms-well); }
    .as-track { padding:var(--pad); display:grid; grid-template-rows:auto 1fr auto; gap:12px; }
    .as-track + .as-track { border-inline-start:1px solid var(--ms-border); }
    .as-track dl { display:grid; gap:8px; }
    .as-track .as-actions { padding:0; }
    @container atomic (width < 640px) {
      .as-instrument :is(dl,.as-log,.as-path) { font-size:12px; }
      .as-switch { flex-direction:column; }
      .as-tracks,.as-comparison { grid-template-columns:minmax(0,1fr); }
      .as-track + .as-track { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
      .as-track { gap:8px; }
      .as-track dl > div { display:flex; flex-wrap:wrap; gap:2px 6px; justify-content:space-between; }
      .as-track dt { overflow-wrap:anywhere; }
      .as-actions[data-entered] { grid-template-columns:repeat(6,minmax(0,1fr)); }
      .as-actions[data-entered] button { grid-column:span 2; }
      .as-actions[data-entered] button:nth-last-child(-n+2) { grid-column:span 3; }
      .as-actions button { padding-inline:4px; }
      .as-fields { grid-template-columns:minmax(0,1fr); }
      .as-fields > div { padding:6px 10px; display:flex; flex-wrap:wrap; justify-content:space-between; gap:2px 8px; }
      .as-fields > div + div { border-block-start:1px solid var(--ms-hairline); }
      .as-fields > div:last-child { display:grid; }
      .as-log { min-block-size:calc(6lh + 34px); }
      .as-log span { display:inline-block; }
      .as-instrument .as-switch { margin-block:10px; }
      .as-instrument h3 { font-size:16px; }
      .as-status { font-size:13px; }
    }
    @media (width < 460px) {
      .ms-lesson-article .ms-prose .ms-inline-code { font-size:.82em; }
      .ms-prose > section > ul { padding-inline-start:1em; }
    }
    @media (prefers-reduced-motion: reduce) { .as-instrument button { transition:none; } }
    @media (forced-colors: active) {
      .as-instrument button { border-color:ButtonText; }
      .as-instrument button:disabled { color:GrayText; border-color:GrayText; }
      .as-instrument button[aria-pressed=true] { forced-color-adjust:none; color:HighlightText; background:Highlight; text-decoration:underline; }
      .as-instrument button:focus-visible { outline-color:Highlight; }
    }
  }
}`
