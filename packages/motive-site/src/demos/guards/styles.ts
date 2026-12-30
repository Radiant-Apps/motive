export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/guards"]) {
  .ms-lesson-prose { max-inline-size:60rem; }
  .ms-lesson-prose .ms-prose { max-inline-size:none; }
  .ms-prose p { max-inline-size:var(--ms-measure); }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-table-scroll { max-inline-size:none; }
  .ms-prose .ms-table-scroll :is(td,th) { min-inline-size:0; overflow-wrap:anywhere; }
  .ms-lesson-prose .ms-inline-code { box-decoration-break:slice; }
  :is(#when-a-guard-fails,#put-the-guard-first) .ms-code-scroll {
    max-block-size:min(28rem,60dvh); overflow:auto;
  }
  :is(#when-a-guard-fails,#put-the-guard-first) .ms-code-line[data-reveal] { background:var(--ms-accent-subtle); }
  .ms-source-fold summary, .ms-code-head .ms-copy { min-block-size:36px; }
  .ms-code-head .ms-copy { min-inline-size:36px; }
  @media (width >= 560px) {
    #when-a-guard-fails .ms-table-scroll :is(td,th):last-child { width:12%; }
    #structural-guards-and-proofs .ms-table-scroll :is(td,th):last-child { width:30%; }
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
  .gd-fields { display:grid; grid-template-columns:1fr 1fr auto; gap:12px; }
  .gd label, .gd-level { display:grid; gap:5px; font:520 13px/1.5 var(--ms-mono); min-inline-size:0; }
  .gd :is(input,button) {
    padding:7px 12px; border-radius:var(--ms-key); border:1px solid var(--ms-border);
    color:var(--ms-ink); background:var(--ms-surface-raised); min-block-size:38px;
    min-inline-size:38px; scroll-margin-block:calc(var(--ms-header) + 14px);
  }
  .gd input { min-inline-size:0; inline-size:100%; background:var(--ms-well); font-size:16px; }
  .gd button { transition:transform 90ms ease; font:560 13px/1.4 var(--ms-font); box-shadow:var(--ms-key-shadow); }
  .gd button:disabled { color:var(--ms-ink-muted); background:var(--ms-well); border-style:dashed; box-shadow:none; cursor:default; }
  .gd .gd-level button { font:610 15px/1 var(--ms-mono); flex:1; }
  .gd button:is([aria-pressed=true],:enabled:hover) { color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:currentColor; }
  .gd [aria-pressed=true] { box-shadow:inset 0 -2px currentColor; }
  .gd button:is([data-command=EnterPin],[data-command=Send]) { background:var(--ms-accent); border-color:var(--ms-accent); color:var(--ms-on-accent); }
  .gd :is(button,input):focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px; }
  .gd-try { color:var(--ms-ink-muted); gap:6px 12px; font-size:13px; }
  .gd-try button { color:var(--ms-accent); padding:4px 2px; min-block-size:28px; background:none; border-color:transparent; box-shadow:none; text-decoration:underline; text-underline-offset:3px; }
  .gd-presets button { min-block-size:32px; padding:5px 10px; }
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
  .gd-rule code span { display:inline-block; color:var(--ms-ink-muted); min-inline-size:14ch; }
  .gd-rule strong { font-size:12px; }
  .gd .gd-log table { margin:0; table-layout:auto; }
  .gd-log :is(th,td) { padding:6px 5px; }
  .gd-log tr:last-child td { border:0; }
  .gd-log :is(th,td):first-child { padding-inline-start:0; }
  .gd-options, .gd-cases { padding:6px var(--pad) var(--pad); }
  .gd-cases { display:grid; align-items:stretch; grid-template-columns:repeat(5,auto); }
  .gd-cases button { padding-inline:7px; }
  .gd-options button { font-family:var(--ms-mono); }
  .gd-example { grid-template-columns:52% 1fr; }
  .gd-code { display:block; white-space:pre-wrap; }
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
  .gd-stage:not(:last-child)::after {
    content:""; position:absolute; left:5px; top:18px; bottom:-18px; border-left:1px solid var(--ms-border);
  }
  .gd-send { align-items:end; }
  .gd-readout { display:grid; gap:10px; }
  .gd-emission { background:var(--ms-ok-soft); color:var(--ms-ok); padding:10px; border-radius:var(--ms-key); }
  @container door (width < 760px) {
    .gd-cases { grid-template-columns:repeat(6,1fr); }
    .gd-cases button { grid-column:span 2; }
    .gd-cases button:nth-child(n+4) { grid-column:span 3; }
  }
  @container door (width < 775px) {
    .gd-live, .gd-example { grid-template-columns:1fr; }
    .gd-cascade, .gd-pipeline { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    .gd-current { grid-template-columns:1fr 1fr; }
    .gd-outcome,.gd-path { grid-column:1/-1; }
  }
  @container door (width < 540px) {
    .gd-policy { display:grid; grid-template-columns:repeat(auto-fit,minmax(148px,1fr)); gap:4px; }
    .gd-policy code { font-size:12px; }
    .gd-cases { grid-template-columns:repeat(2,1fr); }
    .gd-cases button:nth-child(n) { grid-column:auto; }
    .gd-cases button:first-child { grid-column:1/-1; }
    .gd-fields { grid-template-columns:1fr 1fr; }
    .gd-level { grid-column:1/-1; }
    .gd-controls { gap:10px; }
    .gd-row button { flex:auto; padding-inline:7px; min-block-size:40px; }
    .gd-try button { min-block-size:30px; padding-inline:0; }
    .gd-try { gap:2px 6px; }
    .gd-presets { display:grid; grid-template-columns:1.12fr 1fr 1.06fr; align-items:stretch; }
    .gd-presets button { padding-inline:3px; }
    .gd-rule { align-items:baseline; }
    .gd-rule code span { display:block; }
    .gd-send label { flex-basis:100%; }
    .gd-code,.gd-rule code { font-size:12px; }
    .gd-log tr { display:grid; grid-template-columns:4ch 1fr auto; }
    .gd-log :is(th,td):last-child { grid-column:1/-1; padding:0 0 6px; color:var(--ms-ink-muted); }
    .gd-log tr :is(th,td):not(:last-child) { border:0; }
    .gd-log th:last-child { position:absolute; clip-path:inset(50%); }
  }
  @media (forced-colors:active) {
    .gd :is(button,input) { border-color:ButtonText; }
    .gd button:disabled { border-color:GrayText; }
    .gd button:is([aria-pressed=true],[data-command=EnterPin],[data-command=Send]) { forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:Highlight; }
    .gd :is(button,input):focus-visible { outline-color:Highlight; }
    .gd-code strong { border-bottom:2px solid; }
  }
 }
}`
