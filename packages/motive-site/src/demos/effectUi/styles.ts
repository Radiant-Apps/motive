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
  .ms-lesson-prose .ms-prose .ms-inline-code { overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-table-scroll table { inline-size: 100%; }
  @media (width < 560px) {
    .ms-lesson-prose .ms-prose .ms-inline-code { box-decoration-break: slice; }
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
  .eui-instrument button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-style:dashed; box-shadow:none; }
  .eui-instrument button:enabled:is(:hover,:focus-visible) { border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .eui-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .eui-instrument button[aria-pressed=true] { background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent); }
  .eui-instrument button[aria-pressed=true]::before { content: "✓ " / ""; }
  .eui-grid,.eui-strip,.eui-pair { display:grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .eui-strip,.eui-grid,.eui-case dl { background:var(--ms-well); padding:var(--pad); gap:16px; }
  .eui-strip { grid-template-columns: 1.1fr 1.3fr .85fr 1fr; }
  .eui-instrument dd,.eui-body strong,.eui-case > strong,.eui-label b { font: 550 14px/1.55 var(--ms-mono); }
  .eui-instrument :is(dt,small),.eui-switch > span,.eui-case > span,.eui-off { color:var(--ms-ink-muted); font: 530 14px/1.45 var(--ms-font); }
  .eui-instrument dt { margin-block-end:4px; }
  .eui-instrument small { display:block; margin-block-start:3px; font-size:13px; }
  .eui-strip > div:first-child dd,.eui-body strong,.eui-case > strong { color:var(--ms-accent); }
  .eui-strip > div:first-child dd { font-size:21px; line-height:1.1; }
  .eui-switch { gap:14px; padding-block:12px; }
  .eui-row { display:grid; align-items:center; grid-template-columns: 168px minmax(0,1fr) auto; gap:16px; }
  .eui-label { font-weight:600; flex-wrap:nowrap; }
  .eui-label b { text-align:center; flex:none; min-inline-size:26px; line-height:26px; color:var(--ms-accent); background:var(--ms-accent-subtle); border-radius:var(--ms-key); }
  .eui-body { justify-content:space-between; gap:8px 16px; }
  .eui-actions { display:grid; gap:12px; }
  .eui-case { display:flex; flex-direction:column; gap:10px; min-inline-size:0; }
  .eui-case + .eui-case { border-inline-start:1px solid var(--ms-hairline); }
  .eui-case > strong { font-size:16px; }
  .eui-case dl { display:grid; margin-block-start:auto; border-radius:var(--ms-inner); gap:10px; }
  .eui-case .eui-bar { margin-block:6px; }
  .eui-case dd { white-space:pre-wrap; font-size:13px; }
  .eui-case [data-failed=true] dd, .eui-instrument [role=alert] { color:var(--ms-error); }
  @container eui (width < 740px) {
    .eui-strip { grid-template-columns:repeat(2,minmax(0,1fr)); }
    .eui-row { grid-template-columns:1fr auto; gap:10px; }
    .eui-body,.eui-off { grid-area:2/1/3/3; }
    .eui-body { align-items:flex-start; flex-direction:column; }
    .eui-instrument button { min-block-size:44px; }
  }
  @container eui (width < 610px) {
    .eui-grid,.eui-pair { grid-template-columns:minmax(0,1fr); }
    .eui-case + .eui-case { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    .eui-switch .eui-bar { flex:auto; }
    .eui-switch button { flex:1 1 114px; }
    .eui-instrument button { font-size:13px; padding-inline:9px; }
    .eui-label { font-size:14px; }
    .eui-label b { min-inline-size:21px; }
    .eui-actions button { flex:auto; }
  }
  @media (forced-colors: active) {
    .eui-instrument button:disabled { color: GrayText; border-color: GrayText; }
    .eui-instrument button[aria-pressed=true] { forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:Highlight; }
    .eui-instrument button:enabled:is(:hover,:focus-visible) { outline:2px solid Highlight; }
  }
 }
}`
