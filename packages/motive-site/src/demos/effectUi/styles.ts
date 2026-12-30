export const styles = `@layer site-components {
 @scope ([data-lesson="effect-ui/overview"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article .ms-lesson-prose { max-inline-size: 896px; margin-block-start: 1.5rem; }
  .ms-prose :is(p,li) a { display: inline; text-underline-offset: 3px; box-decoration-break: clone; overflow-wrap: normal; }
  .ms-prose > section + section { padding-block-start: 2rem; border-block-start: 1px solid var(--ms-hairline); }
  .ms-lesson-prose h2 { font-size: clamp(23px,2.1vw,29px); letter-spacing: -.025em; max-inline-size: 42ch; }
  .ms-lesson-prose .ms-prose :is(p,ol,ul) { max-inline-size: 66ch; font-size: clamp(16px,1.2vw,17px); line-height: 1.56; }
  .ms-lesson-prose figure .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }
  .ms-lesson-prose figure .ms-source [data-token] { overflow-wrap: anywhere; }
  .ms-prose li + li { margin-block-start: 1em; }
  .ms-prose li::marker { color: var(--ms-accent); font-weight: 620; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-inline-size: 0; overflow-wrap: break-word; }
  .ms-lesson-prose .ms-prose .ms-table-scroll { max-inline-size: none; }
  .ms-lesson-prose .ms-table-scroll td:first-child { font-weight: 620; }
  .ms-lesson-prose .ms-prose figure { max-inline-size: none; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(td,th,figcaption) a, .ms-code-actions a, .ms-doc-actions a { display: inline-block; min-block-size: 24px; }
  .ms-prose .ms-source-fold { max-inline-size: none; }
  .ms-prose .ms-source-fold summary { min-block-size: 40px; }
  .ms-lesson-prose .ms-prose .ms-inline-code { overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-lesson-prose .ms-table-scroll table { inline-size: 100%; }
  @media (width < 560px) {
    .ms-table-scroll thead tr { inline-size:max-content; }
  }
  .eui-instrument {
    --pad: clamp(14px,1.5vw,20px);
    container: eui / inline-size;
    margin-block: 1.6rem; background: var(--ms-surface); border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 500 15px/1.5 var(--ms-font); font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .eui-instrument :is(button,dd,dl,dt,h3) { min-inline-size: 0; margin: 0; }
  .eui-instrument h3 { font: 650 19px/1.28 var(--ms-font); letter-spacing: -.015em; text-wrap: balance; }
  .eui-bar,.eui-switch,.eui-label,.eui-body { display:flex; align-items:center; gap: 8px; flex-wrap: wrap; }
  .eui-heading,.eui-switch,.eui-actions,.eui-row,.eui-case,.eui-instrument [role=alert],.eui-opening { padding: var(--pad); }
  .eui-heading { justify-content:space-between; flex-wrap:nowrap; padding-block:12px; }
  .eui-heading button { flex:none; }
  .eui-instrument :is(.eui-switch,.eui-grid,.eui-strip,.eui-row,.eui-pair,.eui-actions,.eui-opening) { border-block-start: 1px solid var(--ms-hairline); }
  .eui-instrument button {
    font: 565 14px/1.4 var(--ms-font); color: var(--ms-ink); text-wrap: balance;
    min-block-size: 38px; padding: 7px 11px; background: var(--ms-surface-raised);
    border: 1px solid var(--ms-border); border-radius: var(--ms-key); box-shadow: var(--ms-key-shadow);
    scroll-margin-block: calc(var(--ms-header) + 16px) 24px;
  }
  .eui-heading button,.eui-row > button { color: var(--ms-ink-muted); background:none; box-shadow:none; }
  .eui-instrument button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-style:solid; opacity:.42; box-shadow:none; }
  .eui-instrument button:enabled:is(:hover,:focus-visible) { border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .eui-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .eui-instrument button[aria-pressed=true] { background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent); }
  .eui-instrument button[aria-pressed=true]:enabled:is(:hover,:focus-visible) { background:var(--ms-accent); color:var(--ms-on-accent); }
  .eui-switch .eui-bar { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .eui-switch button { white-space:nowrap; }
  .eui-switch.eui-modes { padding-block:0; }
  .eui-modes .eui-bar { gap:16px; }
  .eui-instrument .eui-modes button:enabled { padding-block:12px; background:none; border:0; border-radius:0; box-shadow:none; color:var(--ms-ink-muted); }
  .eui-instrument .eui-modes button:enabled:is(:hover,:focus-visible,[aria-pressed=true]) { color:var(--ms-accent); background:none; }
  .eui-instrument .eui-modes button[aria-pressed=true] { box-shadow:inset 0 -3px var(--ms-accent); }
  .eui-instrument .eui-modes button:focus-visible { outline-offset:-3px; }
  .eui-grid,.eui-strip,.eui-pair { display:grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .eui-strip,.eui-grid,.eui-case dl { background:var(--ms-well); padding:var(--pad); gap:16px; }
  .eui-group { border-inline-start:3px solid var(--ms-accent); }
  .eui-private { border-color:var(--ms-ink-muted); }
  .eui-ownership,.eui-telemetry { display:flex; align-items:center; flex-wrap:wrap; gap:6px 12px; padding:12px var(--pad); border-block-start:1px solid var(--ms-hairline); }
  .eui-ownership { font-size:14px; background:var(--ms-accent-subtle); }
  .eui-private .eui-ownership { background:var(--ms-well); }
  .eui-ownership strong { font:600 14px/1.5 var(--ms-mono); color:var(--ms-accent); margin-inline-end:auto; }
  .eui-private strong { color:var(--ms-ink); }
  .eui-ownership span { white-space:nowrap; }
  .eui-telemetry { font-size:13px; color:var(--ms-ink-muted); justify-content:space-between; }
  .eui-handoff { display:grid; grid-template-columns:1fr 1fr 1.4fr; gap:32px; padding:var(--pad); background:var(--ms-well); border-block-start:1px solid var(--ms-hairline); }
  .eui-handoff > div { position:relative; min-inline-size:0; }
  .eui-handoff > div + div::before { content:"→" / ""; position:absolute; inset-inline-start:-25px; color:var(--ms-ink-muted); }
  .eui-badge { display:inline-block; max-inline-size:100%; padding:3px 8px; border-radius:var(--ms-key); font:600 13px/1.45 var(--ms-mono); }
  .eui-badge[data-tone=ok] { background:var(--ms-ok-soft); color:var(--ms-ok); }
  .eui-badge[data-tone=warn] { background:var(--ms-warn-soft); color:var(--ms-warn); }
  .eui-badge[data-tone=error] { background:var(--ms-error-soft); color:var(--ms-error); }
  .eui-badge[data-tone=muted] { background:var(--ms-surface-raised); color:var(--ms-ink-muted); }
  .eui-instrument dd,.eui-body strong,.eui-case > strong,.eui-label b { font: 550 14px/1.55 var(--ms-mono); }
  .eui-instrument :is(dt,small),.eui-switch > span,.eui-case > span { color:var(--ms-ink-muted); font: 530 14px/1.45 var(--ms-font); }
  .eui-instrument dt { margin-block-end:4px; }
  .eui-instrument small { display:block; margin-block-start:3px; font-size:13px; }
  .eui-strip > div:first-child dd,.eui-body strong,.eui-case > strong { color:var(--ms-accent); }
  .eui-strip > div:first-child dd { font-size:21px; line-height:1.1; }
  .eui-switch { gap:14px; padding-block:12px; }
  .eui-row { display:grid; align-items:center; grid-template-columns: 168px minmax(0,1fr) auto; gap:16px; }
  .eui-label { font-weight:600; flex-wrap:nowrap; }
  .eui-label b { text-align:center; flex:none; min-inline-size:26px; line-height:26px; color:var(--ms-accent); background:var(--ms-accent-subtle); border-radius:var(--ms-key); }
  .eui-private .eui-label b { color:var(--ms-ink-muted); background:var(--ms-well); }
  .eui-body { justify-content:space-between; gap:8px 16px; }
  .eui-actions { display:grid; gap:12px; }
  .eui-actions strong { display:block; font-size:14px; margin-block-end:6px; }
  .eui-actions [role=status] { color:var(--ms-ink); background:var(--ms-well); padding:8px 12px; border-radius:var(--ms-key); }
  .eui-case { display:grid; grid-template-columns:minmax(0,1fr); align-content:start; gap:10px; min-inline-size:0; }
  .eui-case + .eui-case { border-inline-start:1px solid var(--ms-hairline); }
  .eui-case > strong { font-size:16px; }
  .eui-case dl { display:grid; grid-template-columns:minmax(0,1fr); border-radius:var(--ms-inner); gap:10px; }
  .eui-case .eui-bar { margin-block:6px; }
  .eui-case dt { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:5px; }
  .eui-case dd { font-size:13px; overflow-wrap:anywhere; }
  .eui-case dd[data-failed=true] { white-space:pre-wrap; }
  .eui-case dd[data-failed=true], .eui-instrument [role=alert] { color:var(--ms-error); }
  @container eui (width < 740px) {
    .eui-handoff { grid-template-columns:minmax(0,1fr); gap:16px; }
    .eui-handoff > div { padding-inline-start:24px; }
    .eui-handoff > div + div::before { content:"↓" / ""; inset-inline-start:0; }
    .eui-ownership { font-size:13px; }
    .eui-ownership strong { font-size:13px; }
    .eui-row { grid-template-columns:1fr auto; gap:10px; }
    .eui-body { grid-area:2/1/3/3; align-items:flex-start; flex-direction:column; }
    .eui-instrument button { min-block-size:44px; }
  }
  @container eui (width < 610px) {
    .eui-grid,.eui-pair { grid-template-columns:minmax(0,1fr); }
    .eui-case + .eui-case { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    .eui-switch .eui-bar { flex:auto; }
    .eui-switch { gap:8px; }
    .eui-instrument button { font-size:13px; padding-inline:9px; }
    .eui-label { font-size:14px; }
    .eui-label b { min-inline-size:21px; }
    .eui-actions:not(.eui-scenarios) button { flex:auto; }
  }
  @media (forced-colors: active) {
    .eui-instrument button:disabled { color: GrayText; border-color: GrayText; opacity:1; }
    .eui-instrument button[aria-pressed=true], .eui-instrument .eui-modes button[aria-pressed=true]:enabled { forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:Highlight; }
    .eui-instrument button:enabled:is(:hover,:focus-visible) { outline:2px solid Highlight; }
  }
 }
}`
