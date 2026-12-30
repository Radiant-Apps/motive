export const styles = `
@scope ([data-lesson="run-and-observe/client-reads-and-timeline"]) {
  .ms-lesson-article { --ms-measure:64ch; font-variant-numeric:lining-nums tabular-nums; }
  .ms-lesson-prose,.ms-pagination { max-inline-size:58rem; }
  .ms-lesson-article .ms-deck,.ms-prose > section > :is(p,ul) {
    max-inline-size:64ch; line-height:1.62; text-wrap:pretty;
  }
  .ms-prose h2 { line-height:1.22; text-wrap:balance; }
  .ms-prose :is(p,li) a { padding-block:3px; box-decoration-break:clone; }
  .ms-prose li + li { margin-block-start:.7em; }
  .ms-lesson-article .ms-inline-code { white-space:normal; overflow-wrap:anywhere; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size:100%; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size:0; overflow-wrap:anywhere; line-height:1.5; }
  .ms-table-scroll th { background:var(--ms-well); color:var(--ms-ink); }
  .ms-table-scroll td code { background:transparent; padding:0; }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout:fixed; }
    #diagnostics th:first-child { width:34%; }
  }
  .cr-lab {
    --pad:clamp(12px,2.6cqi,22px); container:reads / inline-size; margin-block:1.8rem;
    background:var(--ms-surface); color:var(--ms-ink);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
    font:500 14px/1.5 var(--ms-font);
  }
  .cr-lab,.cr-lab * { min-inline-size:0; overflow-wrap:anywhere; font-variant-numeric:lining-nums tabular-nums; }
  .cr-lab :is(h3,dl,dd) { margin:0; }
  .cr-lab h3 { font-size:clamp(17px,2.6cqi,21px); line-height:1.3; text-wrap:balance; }
  .cr-lab :is(code,dd) { font:500 13px/1.55 var(--ms-mono); font-variant-numeric:lining-nums tabular-nums; }
  .cr-head,.cr-actions,.cr-summary,.cr-result,.cr-options {
    display:flex; align-items:center; gap:8px; flex-wrap:wrap;
  }
  .cr-head,.cr-summary,.cr-result { justify-content:space-between; padding:12px var(--pad); }
  .cr-head { flex-wrap:nowrap; }
  .cr-loading,.cr-lab [role=alert] { padding:var(--pad); }
  .cr-actions { padding:0 var(--pad) var(--pad); }
  .cr-lab button {
    transition:none; cursor:pointer; min-block-size:40px; min-inline-size:40px; max-inline-size:100%; padding:7px 12px;
    color:var(--ms-ink); background:var(--ms-surface-raised); border:1px solid var(--ms-ink-muted);
    border-radius:var(--ms-key); font:580 14px/1.4 var(--ms-font); font-variant-numeric:lining-nums tabular-nums;
    text-wrap:balance; scroll-margin-block:calc(var(--ms-header) + 16px) 16px;
  }
  .cr-head button { flex:none; }
  .cr-actions button,.cr-options button { flex:auto; }
  .cr-lab button[data-active=true] { background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent); }
  .cr-lab button:disabled { cursor:default; color:var(--ms-ink-muted); background:var(--ms-well); border-style:dashed; opacity:1; }
  .cr-lab button:enabled:hover { text-decoration:underline; text-underline-offset:3px; }
  .cr-lab button:focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px; }
  .cr-summary,.cr-result,.cr-output { background:var(--ms-well); border-block:1px solid var(--ms-border); }
  .cr-summary code,.cr-result span,.cr-strip strong { color:var(--ms-accent); font-weight:680; }
  .cr-result { border-block-end:0; border-radius:0 0 var(--ms-radius) var(--ms-radius); }
  .cr-readings,.cr-columns,.cr-pair,.cr-wire { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .cr-readings,.cr-wire { grid-template-columns:minmax(0,1fr) minmax(0,2fr); }
  .cr-readings,.cr-columns > div,.cr-wire { padding:var(--pad); }
  .cr-lab dt,.cr-pair div code,.cr-quiet,.cr-strip span { color:var(--ms-ink-muted); font-size:13px; }
  .cr-instance,.cr-streams,.cr-output,.cr-tail,.cr-gap { display:grid; align-content:start; gap:8px; }
  .cr-instance { padding-inline-end:10px; }
  .cr-pair > * { padding-inline-start:12px; border-inline-start:1px solid var(--ms-border); }
  .cr-pair div code { display:block; }
  .cr-pair[data-seq] { border-block-start:1px solid var(--ms-hairline); padding-block-start:6px; }
  .cr-pair[data-seq]:last-child { color:var(--ms-accent); }
  .cr-quiet { font-style:italic; }
  .cr-output dt,.cr-quiet { color:color-mix(in oklab,var(--ms-ink-muted) 65%,var(--ms-ink)); }
  .cr-lab [data-tone] { border-inline-start:3px solid currentColor; padding-inline-start:8px; font-weight:680; }
  .cr-lab [data-tone=warning] { color:var(--ms-warn); }
  .cr-lab [data-tone=error] { color:var(--ms-error); }
  .cr-wire { border-block-start:1px solid var(--ms-hairline); }
  .cr-wire > div { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 8px; }
  .cr-wire > div + div { padding-inline-start:12px; }
  .cr-strip { display:grid; grid-template-columns:repeat(auto-fit,minmax(5rem,1fr)); gap:8px; padding:var(--pad); border-block-end:1px solid var(--ms-border); }
  .cr-strip div { display:grid; align-content:start; text-align:center; padding:8px; border:1px solid var(--ms-accent); border-radius:var(--ms-inner); }
  .cr-strip [data-pruned=true] { border:1px dashed var(--ms-ink-muted); }
  .cr-strip :is(strong,s) { font-size:18px; }
  .cr-columns > div + div { border-inline-start:1px solid var(--ms-border); }
  .cr-options { margin-block:12px; }
  .cr-output { padding:12px; border:1px solid var(--ms-border); border-radius:var(--ms-inner); }
  .cr-output dl > div { display:flex; justify-content:space-between; gap:4px 10px; flex-wrap:wrap; }
  .cr-gap { border-inline-start:3px solid var(--ms-error); padding-inline-start:10px; color:var(--ms-error); }
  @container reads (width < 680px) {
    .cr-readings,.cr-columns,.cr-wire { grid-template-columns:minmax(0,1fr); gap:14px; }
    .cr-columns { gap:0; }
    .cr-strip { grid-template-columns:repeat(3,minmax(0,1fr)); }
    .cr-strip div { padding-inline:3px; }
    .cr-strip > span { grid-column:1/-1; }
    .cr-columns > div + div { border-inline-start:0; border-block-start:1px solid var(--ms-border); }
    .cr-instance { display:flex; flex-wrap:wrap; gap:8px 18px; padding:0; }
    .cr-pair > :first-child:where(:not([data-tone])),.cr-wire > div + div { padding-inline-start:0; border:0; }
    .cr-pair > :first-child { padding-inline-end:8px; }
    .cr-pair > :last-child { padding-inline-start:8px; }
    .cr-pair code,.cr-pair div code { font-size:12px; }
    .cr-pair[data-seq] code { white-space:pre-line; }
    .cr-actions { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
    .cr-actions button { padding-inline:6px; }
  }
  @container reads (width < 380px) {
    .cr-summary,.cr-result { display:grid; gap:4px; }
    .cr-pair code { white-space:normal; text-wrap:balance; }
  }
  @media (forced-colors:active) {
    .cr-lab {
      --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-accent:CanvasText; --ms-error:CanvasText; --ms-warn:CanvasText;
      --ms-surface:Canvas; --ms-well:Canvas; --ms-hairline:CanvasText; --ms-border:CanvasText;
    }
    .cr-lab [data-tone],.cr-gap { border-inline-start:4px solid CanvasText; }
    .cr-lab button,.cr-lab button[data-active=true] {
      color:ButtonText; background:ButtonFace; border-color:ButtonText;
    }
    .cr-lab button[data-active=true] { outline:1px solid ButtonText; }
    .cr-lab button:focus-visible { outline:3px solid Highlight; }
    .cr-lab button:disabled { color:CanvasText; border-color:CanvasText; }
  }
}
`
