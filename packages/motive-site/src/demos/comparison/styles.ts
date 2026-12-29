export const styles = `@layer motive-workbench, site-tokens, site-base, site-layout, site-components;
@layer site-components {
  @scope ([data-polarity="dark"] [data-lesson="understand/honest-comparison"]) {
    .hc-panel .hc-actions button[data-command]:disabled {
      background:var(--ms-well);
      color:color-mix(in oklab, var(--ms-ink-muted) 86%, var(--ms-well));
    }
  }
  @scope ([data-lesson="understand/honest-comparison"]) {
    .ms-lesson-article {
      --ms-measure: 71ch;
      max-inline-size: 78rem;
      padding-block-start: clamp(18px, 3vw, 42px);
      overflow-wrap: normal;
      container: comparison / inline-size;
    }
    .ms-lesson-intro h1 { grid-column: 1 / -1; line-height: 1.09; }
    .ms-lesson-intro .ms-deck { color: var(--ms-ink-muted); margin-block-start: 12px; font-size: 17px; }
    .ms-lesson-prose { margin-block-start: 24px; }
    .ms-prose > section, .ms-lesson-prose .ms-prose > section + section {
      margin-block-start: clamp(34px, 5vw, 60px);
      border-block-start: 1px solid var(--ms-hairline);
      padding-block-start: 24px;
    }
    .ms-lesson-article .ms-prose :is(p,li) { line-height: 1.6; }
    .ms-lesson-article .ms-prose p, .ms-lesson-article .ms-lesson-intro .ms-deck { max-inline-size: 71ch; }
    .ms-lesson-article .ms-lesson-intro .ms-deck { text-wrap: balance; }
    .ms-lesson-article .ms-prose { overflow-wrap: normal; }
    .ms-prose .ms-source-fold summary { color:var(--ms-accent); }
    .ms-lesson-prose .ms-prose figure .ms-source { padding-inline-start:0; text-indent:0; }
    .ms-prose h2 { letter-spacing: -.02em; line-height: 1.18; font-size: clamp(23px,2.1vw,30px); }
    .ms-prose h3 { margin-block-start: 1.5em; font-size: 19px; letter-spacing: -.014em; line-height: 1.3; }
    .ms-prose li + li { margin-block-start: 14px; }
    .ms-lesson-article .ms-inline-code {
      display:inline; vertical-align:baseline;
      white-space: nowrap; overflow-wrap:normal; font-size: .86em;
    }
    :is(code,pre,.ms-code-frame,.ms-code-scroll,.ms-source,.ms-inline-code,.hc-panel) {
      font-variant-ligatures: none; font-feature-settings: "liga" 0, "calt" 0;
    }
    .ms-lesson-prose :is(figure,.ms-source-fold) { max-inline-size: 55rem; }
    .ms-lesson-prose .ms-prose :is(.ms-code-scroll,pre) {
      white-space: pre; overflow-x: auto; overflow-wrap: normal;
      font-variant-ligatures: none; tab-size: 2;
    }
    .ms-lesson-prose .ms-prose figure .ms-code-scroll pre { inline-size: max-content; }
    .ms-lesson-prose :is(.ms-code-frame,.ms-code-line,.ms-source), .ms-lesson-prose figure .ms-source {
      white-space: pre; overflow-wrap: normal; word-break: normal;
    }
    .ms-table-scroll { border-radius: var(--ms-radius); border: 1px solid var(--ms-hairline); }
    .ms-prose .ms-table-scroll table { margin: 0; background: var(--ms-surface); font-size: 14px; overflow-wrap:normal; }
    .ms-prose .ms-table-scroll table :is(th,td) {
      padding: 13px 10px; min-width: 0; vertical-align: top; overflow-wrap:normal;
    }
    .ms-prose .ms-table-scroll :is(th,td):first-child { font-weight: 600; }
    .ms-prose .ms-table-scroll :is(th,td) + :is(th,td) { border-inline-start: 1px solid var(--ms-hairline); }
    .ms-prose .ms-table-scroll tr:last-child td { border-block-end: 0; }
    .ms-lesson-prose .ms-table-scroll .ms-inline-code { font-size: .83em; }
    .ms-table-scroll thead th { font-size: 14px; color: var(--ms-ink); font-weight: 600; background: var(--ms-well); }
    .ms-table-scroll tbody tr:hover { background: var(--ms-accent-subtle); }
    @container comparison (width < 850px) {
      .ms-prose .ms-table-scroll table:has(td[data-column]) {
        display:block;
        & thead { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%); }
        & tbody { display:block; }
        & tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); padding:0; border:0; }
        & td[data-column] { display:block; border:0; padding:12px 16px; }
        & td:first-child { grid-column:1/-1; background:var(--ms-well); font-size:15px; }
        & td:first-child::before { display:none; }
        & td:not(:first-child)::before {
          display:block; content:attr(data-column) / ""; margin-block-end:4px;
          color:var(--ms-ink-muted); font-size:13px; font-weight:600;
        }
      }
    }
    @container comparison (width < 500px) {
      .ms-prose .ms-table-scroll table:has(td[data-column]) tr { grid-template-columns:minmax(0,1fr); }
      .ms-prose :is(ul,ol) { padding-inline-start: 1.1em; }
      .ms-lesson-prose .ms-inline-code { font-size: .805em; }
    }
    @media (width < 560px) {
      .ms-lesson-article:not(.ms-curriculum) { padding-block-start: 20px; }
    }
    .ms-prose .hc-panel {
      margin-block: 26px; font-size: 14px; line-height: 1.45; text-wrap: wrap; overflow-wrap: normal;
      background: var(--ms-surface); border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-radius); box-shadow: var(--ms-shadow); padding: clamp(12px, 2vw, 22px);
      font-variant-numeric: tabular-nums; scroll-margin-block-start: calc(var(--ms-header) + 12px);
    }
    .hc-panel > h3 { margin: 0 0 16px; font-size: 20px; }
    .hc-panel :is(.hc-options,.hc-actions) {
      display:flex; align-items:stretch; flex-wrap:wrap; gap:8px;
    }
    .hc-panel[aria-busy=true] [data-command] { pointer-events:none; }
    .hc-panel button:not(.ms-copy) {
      display:flex; align-items:center; justify-content:center; gap:6px;
      padding: 7px 12px; min-block-size:38px; max-inline-size:100%;
      border-radius: var(--ms-inner); border: 1px solid var(--ms-border);
      font-weight: 550; line-height:1.35; font-size:13px; color:var(--ms-ink);
      scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
    }
    .hc-panel button:not(.ms-copy):disabled {
      border-color: var(--ms-hairline); cursor:default; color:var(--ms-ink-muted);
      background:var(--ms-canvas);
    }
    .hc-panel button:not(.ms-copy):enabled:hover { background:var(--ms-accent-subtle); color:var(--ms-accent); }
    .hc-panel .hc-options {
      padding:4px; gap:4px; background:var(--ms-well); border-radius:var(--ms-inner);
      display:grid; grid-template-columns:repeat(2,minmax(0,1fr));
    }
    .hc-panel .hc-options button:not(.ms-copy) {
      border-color:transparent; padding-inline:8px; text-wrap:balance; color:var(--ms-ink-muted);
    }
    .hc-panel .hc-options button[aria-pressed=true]:disabled {
      color:var(--ms-ink); background:var(--ms-surface); font-weight:650;
      border-color:transparent; box-shadow:var(--ms-shadow);
    }
    .hc-actions { margin-block:16px; }
    .hc-panel .hc-actions button:enabled:not([data-command="Reset"]) { border-color:var(--ms-accent); color:var(--ms-accent); }
    .hc-panel .hc-actions button[data-command="Reset"] {
      flex:none; margin-inline-start:auto; font-weight:500;
    }
    .hc-panel .hc-actions button[data-command="Reset"]:enabled {
      color:var(--ms-ink-muted); border-color:var(--ms-hairline);
    }
    .hc-panel .hc-split {
      display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px;
      border-block-start: 1px solid var(--ms-hairline); padding-block-start:16px;
    }
    .hc-panel .hc-proof {
      margin-block-start:16px; border-block-start:1px solid var(--ms-hairline); padding-block-start:14px;
    }
    .ms-lesson-article .hc-panel p.hc-proof-lead {
      margin:0 0 12px; font-size:13px; color:var(--ms-ink-muted); max-inline-size:none;
    }
    .hc-panel .hc-proof .hc-split { border:0; padding:0; }
    .hc-panel .hc-pane { display:flex; flex-direction:column; gap:12px; min-width:0; }
    .hc-pane h4 { margin:0; font-size:16px; line-height:1.25; font-weight:620; letter-spacing:-.01em; }
    .hc-panel .hc-data { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; }
    .hc-panel .hc-pane :is(.hc-paths,pre) {
      padding:12px; margin:0; background:var(--ms-well); border:1px solid var(--ms-hairline);
      border-radius: var(--ms-inner); font: 450 13px/1.55 var(--ms-mono);
      font-variant-ligatures: none; color:var(--ms-ink);
    }
    .hc-panel .hc-paths { display:grid; gap:4px; }
    .hc-paths > div > span { display:inline-block; color:var(--ms-accent); }
    .hc-paths span span { color:var(--ms-ink-muted); padding-inline-start:5px; }
    .hc-panel .hc-diagnostic { color:var(--ms-warn); }
    .hc-panel .hc-field { display:grid; grid-template-columns:minmax(0,1fr); gap:3px; }
    .hc-field > span { font-size:13px; color:var(--ms-ink-muted); }
    .hc-field[data-tone=ok] > div { color:var(--ms-ok); }
    .hc-field[data-tone=active] > div { color:var(--ms-accent); }
    .hc-field[data-tone=warn] > div, .hc-panel .hc-field[data-tone=warn] pre { color:var(--ms-warn); }
    .hc-pane code { font: 500 13px/1.5 var(--ms-mono); font-variant-ligatures:none; }
    .hc-panel .hc-pane .hc-source {
      width:100%; justify-content:space-between; align-self:flex-start; border-color:transparent;
      padding:6px 0; margin-block-start:auto; color:var(--ms-accent);
    }
    .hc-source span:first-child::before { content:"＋ "; }
    .hc-source[aria-expanded=true] span:first-child::before { content:"− "; }
    .hc-source span + span { font-weight:450; color:var(--ms-ink-muted); }
    /* Keep each drawer after its toggle in reading order. Wide layouts share the first row. */
    @container comparison (width >= 640px) {
      .hc-panel .hc-pane { grid-row:1; }
    }
    .hc-panel .hc-drawer { grid-column:1/-1; display:grid; grid-template-columns:minmax(0,1fr); gap:12px; }
    .hc-panel .hc-drawer .ms-code-frame { margin:0; }
    .hc-panel .hc-drawer .ms-source { font-size:inherit; }
    .hc-panel .hc-drawer .ms-code-scroll {
      max-block-size:calc(22lh + var(--ms-scrollbar, 0px)); overflow:auto;
      padding-block-end:1lh; container-type:scroll-state;
      display:grid; grid:max-content / minmax(100%,max-content);
    }
    .hc-panel .hc-drawer .ms-code-scroll pre { grid-area:1/1; }
    .hc-panel .hc-drawer .ms-code-scroll::before,
    .hc-panel .hc-drawer .ms-code-scroll::after {
      grid-area:1/1; position:sticky; z-index:1; pointer-events:none;
    }
    @container scroll-state(scrollable: right) {
      .hc-panel .hc-drawer .ms-code-scroll::before {
        content:""; justify-self:end; right:0; width:20px;
        background:linear-gradient(to left,var(--ms-code-bg),transparent);
      }
    }
    @container scroll-state(scrollable: bottom) {
      .hc-panel .hc-drawer .ms-code-scroll::after {
        content:""; align-self:end; bottom:-1lh; height:24px;
        background:linear-gradient(to top,var(--ms-code-bg),transparent);
      }
    }
    @media (width < 480px) {
      .hc-panel .hc-drawer .ms-code-scroll { font-size:11.5px; }
      .hc-panel .hc-drawer .ms-code-line { column-gap:6px; padding-inline:4px; }
    }
    @media (width <= 390px) {
      .hc-panel .hc-drawer .ms-code-line { grid-template-columns:1fr; border:0; }
      .hc-panel .hc-drawer .ms-line-number { display:none; }
    }
    .hc-panel .hc-pane .hc-diary { list-style:none; margin:0; padding:0; }
    .hc-pane .hc-diary li {
      display:flex; align-items:baseline; gap:10px; margin:0; padding-block:5px;
      border-block-end:1px solid var(--ms-hairline);
    }
    .hc-diary li > span { min-inline-size:3ch; color:var(--ms-ink-muted); }
    .hc-diary li:last-child { color:var(--ms-accent); }
    @container comparison (640px <= width < 850px) {
      .hc-panel .hc-actions { gap:6px; }
      .hc-panel .hc-actions button:not(.ms-copy) { padding-inline:7px; }
      .hc-panel .hc-drawer .ms-code-scroll { font-size:12px; }
      .hc-panel .hc-drawer .ms-code-line { column-gap:7px; padding-inline:6px; }
    }
    @container comparison (width < 640px) {
      .hc-panel .hc-split,.hc-panel .hc-options { grid-template-columns:minmax(0,1fr); }
      .hc-panel .hc-pane ~ .hc-pane { border-block-start:1px solid var(--ms-hairline); padding-block-start:14px; }
      .hc-panel .hc-actions { gap:6px; }
      .hc-panel .hc-actions button:not([data-command="Reset"]) { flex:1 1 auto; margin:0; padding-inline:9px; }
      .hc-panel .hc-options button:not(.ms-copy) { min-block-size:40px; }
      .hc-panel .hc-pane code { font-size:12px; }
      .hc-panel .hc-pane :is(.hc-paths,pre) { font-size:12px; padding-inline:8px; }
    }
  }
}`
