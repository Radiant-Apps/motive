export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/guards"]) {
  .ms-lesson-prose, .ms-pagination { max-inline-size:60rem; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start:24px; }
  .ms-lesson-prose .ms-prose { max-inline-size:none; }
  .ms-prose p[id] { scroll-margin-block-start:calc(var(--ms-header) + 20px); }
  .ms-prose p { max-inline-size:var(--ms-measure); }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-table-scroll { max-inline-size:none; }
  .ms-prose .ms-table-scroll :is(td,th) { min-inline-size:0; overflow-wrap:normal; }
  .ms-prose .ms-table-scroll .ms-inline-code { white-space:nowrap; overflow-wrap:normal; }
  .ms-prose .ms-table-scroll code wbr { display:none; }
  .ms-lesson-prose .ms-inline-code { box-decoration-break:slice; }
  :is(#when-a-guard-fails,#put-the-guard-first) .ms-code-scroll {
    max-block-size:min(28rem,60dvh); overflow:auto;
  }
  #put-the-guard-first .ms-code-scroll .ms-source { white-space:pre; overflow-wrap:normal; }
  #put-the-guard-first .ms-code-scroll pre { inline-size:max-content; }
  .ms-source-fold summary, .ms-code-head .ms-copy { min-block-size:36px; }
  .ms-code-head .ms-copy { min-inline-size:36px; }
  @media (width >= 560px) {
    #structural-guards-and-proofs .ms-table-scroll :is(td,th):last-child { width:32%; }
  }
  .gd {
    container:door / inline-size; --pad:clamp(14px,1.5vw,20px);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    background:var(--ms-surface); color:var(--ms-ink); box-shadow:var(--ms-shadow);
    font:460 14px/1.5 var(--ms-font); font-variant-numeric:tabular-nums;
    overflow-wrap:anywhere; margin-block:1.25rem; text-wrap:wrap;
  }
  .gd h3 { margin:0; font:625 18px/1.35 var(--ms-font); padding:var(--pad) var(--pad) 10px; }
  .gd code, .gd input, .gd th, .gd td { font:500 13px/1.5 var(--ms-mono); }
  .gd-policy, .gd-row, .gd-outcome, .gd-rule {
    display:flex; align-items:center; flex-wrap:wrap; gap:8px;
  }
  .gd-policy { padding:0 var(--pad) 14px; column-gap:20px; color:var(--ms-ink-muted); }
  .gd-controls, .gd-log, .gd-current, .gd-cascade, .gd-code, .gd-pipeline, .gd-error {
    display:grid; gap:12px; padding:var(--pad); align-content:start; min-inline-size:0;
  }
  .gd :is(.gd-controls,.gd-live,.gd-log,.gd-example,.gd-error) { border-block-start:1px solid var(--ms-hairline); }
  .gd-fields { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto; align-items:end; gap:10px; }
  @container door (width >= 775px) {
    .gd-controls:has(.gd-fields) { grid-template-columns:1fr auto; align-items:end; }
    .gd-try { grid-column:1/-1; }
  }
  .gd label { display:grid; gap:5px; font:520 13px/1.5 var(--ms-mono); min-inline-size:0; }
  .gd :is(input,select,button) {
    padding:7px 12px; border-radius:var(--ms-key); border:1px solid var(--ms-border);
    color:var(--ms-ink); background:var(--ms-surface-raised); min-block-size:38px;
    min-inline-size:38px; scroll-margin-block:calc(var(--ms-header) + 14px);
  }
  .gd :is(input,select) { min-inline-size:0; inline-size:100%; background:var(--ms-well); font:500 16px/1.5 var(--ms-mono); }
  .gd-fields :is(input,select) { appearance:none; min-block-size:40px; }
  .gd-fields label:has(select) { position:relative; }
  .gd-fields label:has(select)::after {
    content:""; position:absolute; pointer-events:none; inset-inline-end:14px; inset-block-end:18px;
    inline-size:7px; block-size:7px; border:solid currentColor; border-width:0 2px 2px 0; transform:rotate(45deg);
  }
  .gd button { transition:transform 90ms ease; font:560 13px/1.4 var(--ms-font); box-shadow:var(--ms-key-shadow); }
  .gd button:disabled { color:var(--ms-ink-muted); background:var(--ms-well); border-color:var(--ms-hairline); box-shadow:none; cursor:default; }
  .gd-fields button, .gd-secondary button { min-block-size:40px; }
  .gd button:is([aria-pressed=true],:enabled:hover) { color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:currentColor; }
  .gd [aria-pressed=true] { box-shadow:inset 0 -2px var(--ms-accent); }
  :scope[data-polarity=dark] .gd button[aria-pressed=true] { color:#fff; border-color:var(--ms-accent); }
  .gd button:is([data-command=EnterPin],[data-command=Send]) { background:var(--ms-accent); border-color:var(--ms-accent); color:var(--ms-on-accent); }
  .gd :is(button,input,select):focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px; }
  .gd-try { color:var(--ms-ink-muted); gap:6px 12px; font-size:13px; }
  .gd-try button { color:var(--ms-accent); background:var(--ms-well); }

  .gd-live, .gd-example { display:grid; grid-template-columns:42% 1fr; background:var(--ms-well); }
  .gd-current > div:not(.gd-outcome), .gd-stage { display:grid; gap:2px; }
  .gd-current > div:not(.gd-outcome), .gd-stage span, .gd-log span { color:var(--ms-ink-muted); font-size:13px; }
  .gd-current code { color:var(--ms-ink); }
  .gd-current .gd-path { font-weight:610; color:var(--ms-accent); }
  .gd-outcome { gap:8px 14px; }
  .gd-outcome strong { border:1px solid; border-radius:5px; padding:2px 7px; }
  .gd [data-result] { color:var(--ms-ink-muted); }
  .gd :is([data-result=pass],[data-result=true],[data-result=Handled]) { color:var(--ms-ok); }
  .gd :is([data-result^=false],[data-result=Refused],.gd-refusal) { color:var(--ms-warn); }
  .gd-cascade, .gd-pipeline { border-inline-start:1px solid var(--ms-hairline); }
  .gd-rule { gap:3px 8px; justify-content:space-between; }
  .gd-cascade .gd-rule code { display:grid; grid-template-columns:13ch auto; column-gap:16px; }
  .gd-rule code span:first-child { color:var(--ms-ink-muted); }
  .gd-rule strong { font-size:12px; }
  .gd .gd-log table { margin:0; table-layout:auto; }
  .gd-log :is(th,td) { padding:6px 5px; }
  .gd-log tr:last-child td { border:0; }
  .gd-log :is(th,td):first-child { padding-inline-start:0; }
  .gd-options, .gd-cases { padding:6px var(--pad) var(--pad); }
  .gd-cases { padding-block-start:var(--pad); }
  .gd-cases button { flex:1 0 auto; white-space:nowrap; padding-inline:10px; }
  .gd-options button { font-family:var(--ms-mono); }
  .gd-example { grid-template-columns:52% 1fr; }
  .gd-code { display:block; white-space:pre; overflow:auto; overflow-wrap:normal; scrollbar-width:thin; }
  .gd-code:focus-visible { outline:2px solid var(--ms-accent); outline-offset:-3px; }
  .gd-example:has([data-result=error]) + div, .gd-error { border-end-start-radius:inherit; border-end-end-radius:inherit; }
  .gd-code strong { background:var(--ms-ok-soft); }
  .gd :is(.gd-error,[data-result=error]) { color:var(--ms-error); background:var(--ms-error-soft); }
  .gd-code [data-result=error] { text-decoration:wavy underline; text-underline-offset:3px; }
  .gd-stage code { text-wrap:balance; }
  .gd-stage { position:relative; padding-inline-start:20px; }
  .gd-stage::before {
    content:""; position:absolute; left:0; top:6px; width:8px; height:8px;
    border-radius:50%; background:var(--ms-well); border:2px solid var(--ms-accent);
  }
  .gd-stage[data-rejected]::before { border-color:var(--ms-error); background:var(--ms-error); }
  .gd-stage[data-rejected] code { color:var(--ms-error); }
  .gd-stage:not(:last-child)::after {
    content:""; position:absolute; left:5px; top:18px; bottom:-18px; border-left:1px solid var(--ms-border);
  }
  .gd-send { align-items:end; }
  .gd-readout { display:grid; gap:10px; }
  .gd-emission { background:var(--ms-ok-soft); color:var(--ms-ok); padding:10px; border-radius:var(--ms-key); }
  @container door (width < 775px) {
    .gd-live, .gd-example { grid-template-columns:1fr; }
    .gd-cascade, .gd-pipeline { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    .gd-current { grid-template-columns:1fr 1fr; }
    .gd-outcome,.gd-path { grid-column:1/-1; }
  }
  @container door (width < 540px) {
    .gd-policy { display:grid; grid-template-columns:1fr 1fr; gap:4px; }
    .gd-policy code { font-size:12px; }
    .gd-controls { gap:10px; }
    .gd-fields { gap:8px; }
    .gd-fields :is(input,select,button), .gd-row button { padding-inline:7px; min-block-size:40px; }
    .gd-row:not(.gd-cases) button { flex:auto; }
    .gd-cases button { padding-inline:12px; min-block-size:44px; border-radius:999px; }
    .gd-emission { font-size:12px; }
    .gd-try { display:grid; grid-template-columns:repeat(3,1fr); gap:3px 6px; align-items:stretch; }
    .gd-try span { grid-column:1/-1; }
    .gd-try button { padding:3px 0; text-wrap:balance; }
    .gd-current, .gd-cascade { gap:8px; }
    .gd-rule { align-items:baseline; }
    .gd-cascade .gd-rule code { grid-template-columns:1fr; }
    .gd-send label { flex-basis:100%; }
    .gd-code,.gd-rule code { font-size:12px; }
    .gd-log { gap:6px; }
    .gd-log :is(table,thead,tbody) { display:block; }
    .gd-log tr { display:grid; grid-template-columns:5ch 1fr auto; row-gap:2px; }
    .gd-log tr :is(th,td) { padding:7px 0 0; }
    .gd-log tr :is(th,td):not(:last-child) { border:0; }
    .gd-log tr :is(th,td):last-child { grid-column:1/-1; padding:0 0 7px; font-size:12px; color:var(--ms-ink-muted); }
  }
  @container door (width < 315px) {
    .gd-fields { grid-template-columns:1fr 1fr; }
    .gd-fields button { grid-column:1/-1; }
    .gd-policy { grid-template-columns:1fr; }
  }
  @media (forced-colors:active) {
    .gd { --ms-accent:CanvasText; }
    .gd :is(button,input,select) { border-color:ButtonText; }
    .gd button:disabled { border-color:GrayText; }
    .gd button:is([aria-pressed=true],[data-command=EnterPin],[data-command=Send]) { forced-color-adjust:none; color:ButtonFace; background:ButtonText; border-color:ButtonText; }
    .gd :is(button,input,select):focus-visible { outline-color:CanvasText; }
    .gd-code strong { border-bottom:2px solid; }
  }
 }
}`
