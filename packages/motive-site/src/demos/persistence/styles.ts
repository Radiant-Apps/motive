export const styles = `
@scope ([data-lesson="run-and-observe/persistence-and-recovery"]) {
 .ms-lesson-article { font-variant-numeric: tabular-nums; }
 .ms-prose { container: recovery / inline-size; }
 .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.24; }
 .ms-prose > section + section { padding-block-start: 28px; border-block-start:1px solid var(--ms-hairline); }
 .ms-prose > section > h3 { margin-block: 1.6em .65em; }
 .ms-prose :is(p,li) { max-inline-size:70ch; line-height:1.62; text-wrap:pretty; }
 .ms-prose :is(p,li) a { padding-block: 3px; }
 .ms-prose .ms-inline-code { overflow-wrap:anywhere; box-decoration-break:slice; }
 .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size:none; }
 .ms-table-scroll table { table-layout:fixed; }
 .ms-table-scroll :is(td,th) { padding:12px; min-inline-size:0; overflow-wrap:anywhere; }
 .ms-table-scroll :is(th,td):first-child { font-weight:620; width:21%; }
 .ms-table-scroll th:last-child { width:46%; }
 #diagnostics .ms-table-scroll th:first-child { width:31%; }
 #diagnostics .ms-table-scroll th:last-child { width:44%; }
 .ms-table-scroll th { background:var(--ms-well); }
 .ms-prose .ms-code-frame :is(pre,code,.ms-code-line) { white-space:pre-wrap; overflow-wrap:anywhere; }
 @container recovery (width < 810px) {
   .ms-table-scroll {
    & :is(table,tbody,tr,td) { display:block; }
    & table thead { position:absolute; block-size:1px; inline-size:1px; clip-path:inset(50%); overflow:hidden; }
    & tbody tr { display:grid; grid-template-columns:minmax(0,1fr); gap:8px; padding-block:16px; border-block-start:1px solid var(--ms-hairline); }
    & td[data-column] { border:0; width:auto; padding:0; font-size:14px; }
    & td[data-column]:first-child { width:auto; font-size:16px; }
    & td:first-child::before { display:none; }
    & td:not(:first-child)::before { display:block; content:attr(data-column) / ""; color:var(--ms-ink-muted); font-size:13px; font-weight:570; }
   }
 }
 .pr-lab {
   --pad:clamp(14px,2.6cqi,24px); --rule:1px solid var(--ms-hairline);
   container: receipt / inline-size; border:1px solid var(--ms-border); border-radius:var(--ms-radius);
   margin-block:24px; background:var(--ms-surface); box-shadow:var(--ms-shadow);
   font:14px/1.5 var(--ms-font); font-variant-numeric:tabular-nums;
 }
 .pr-lab :is(div,button,dt,dd,dl,small,strong) { min-inline-size:0; overflow-wrap:anywhere; }
 .pr-lab :is(dl,dt,dd,h3,h4) { margin:0; }
 .pr-lab h3 { font-size:clamp(18px,2.6cqi,22px); }
 .pr-head { display:flex; gap:12px; justify-content:space-between; align-items:center; padding:12px var(--pad); border-block-end:var(--rule); }
 .pr-lab :is(small,dt) { display:block; font-size:13px; color:var(--ms-ink-muted); }
 .pr-note { padding:14px var(--pad) 0; max-inline-size:86ch; }
 .pr-controls { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:8px; padding:16px var(--pad); }
 .pr-lab button { transition:none; padding:8px; min-block-size:42px; border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key); background:var(--ms-surface-raised); font:590 14px/1.35 var(--ms-font); color:var(--ms-ink); text-wrap:balance; cursor:pointer; }
 .pr-head button { flex:none; min-block-size:34px; padding:5px 10px; border-color:transparent; color:var(--ms-accent); background:transparent; }
 .pr-lab button:disabled { color:var(--ms-ink-muted); background:var(--ms-well); border-color:var(--ms-border); cursor:default; }
 .pr-lab button:enabled:hover { color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:var(--ms-accent); }
 .pr-lab button:is([aria-pressed=true],:enabled:is(.pr-race button,[data-command=restart])) { color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent); }
 .pr-lab button:focus-visible { outline:3px solid var(--ms-accent); outline-offset:3px; }
 .pr-lane { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); margin-inline:var(--pad); background:var(--ms-well); border-radius:var(--ms-key); }
 .pr-lane > div { display:grid; align-content:start; gap:3px; padding:14px; position:relative; text-align:center; }
 .pr-lane [data-active=true] strong { color:var(--ms-accent); }
 .pr-lane > div + div:before { position:absolute; content:""; inset-inline-start:0; inset-block:18%; border-inline-start:var(--rule); }
 .pr-lane small:before { display:inline-block; content:""; width:8px; height:8px; margin-inline-end:6px; border:1px solid currentColor; border-radius:50%; }
 .pr-lane [data-active=true] small:before { background:var(--ms-accent); border-color:var(--ms-accent); }
 .pr-lane strong { font-size:16px; font-weight:640; }
 .pr-result { display:grid; align-content:center; grid-template-columns:minmax(15rem,1fr) 2fr; align-items:center; gap:12px; padding:12px var(--pad); background:var(--ms-accent-subtle); min-block-size:calc(3lh + 24px); }
 .pr-result:last-child { border-radius:0 0 var(--ms-radius) var(--ms-radius); }
 .pr-policy + .pr-lane { margin-block-end:16px; }
 .pr-result strong { color:var(--ms-accent); font-size:15px; }
 .pr-records { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
 .pr-table { padding:16px var(--pad); border-block-start:var(--rule); }
 .pr-table:nth-child(even) { border-inline-start:var(--rule); }
 .pr-table:last-child:nth-child(odd) { grid-column:1/-1; }
 .pr-table h4 { font:620 14px/1.6 var(--ms-mono); margin-block-end:6px; }
 .pr-table dl > div { display:flex; justify-content:space-between; align-items:baseline; gap:6px; padding-block:2px; }
 .pr-table dd { font:520 13px/1.5 var(--ms-mono); text-align:end; }
 @container receipt (width < 700px) {
   .pr-controls:not(.pr-cuts,.pr-options) { grid-auto-flow:row; grid-template-columns:repeat(2,minmax(0,1fr)); }
   .pr-retries button:last-child { grid-column:1/-1; }
   .pr-result { grid-template-columns:1fr; gap:4px; min-block-size:calc(5lh + 28px); align-content:start; }
   .pr-records { grid-template-columns:1fr; }
   .pr-table:nth-child(even) { border-inline-start:0; }
   .pr-table { padding-block:12px; }
   .pr-lane > div { padding:12px 4px; }
   .pr-lane strong { font-size:14px; }
   .pr-lane small:before { display:none; }
 }
 @container receipt (width < 460px) {
   .pr-lane > div { grid-template-rows:auto minmax(42px,auto); }
   .pr-lane small { font-size:12px; }
   .pr-controls { gap:6px; }
   .pr-cuts { grid-auto-flow:row; }
   .pr-lab button { font-size:13px; }
   .pr-table dd { font-size:12px; }
   .pr-options { grid-template-columns: 43% 1fr; }
 }
 @media (forced-colors: active) {
   .pr-lab { --ms-accent:CanvasText; --ms-on-accent:Canvas; border-color:CanvasText; }
   .pr-lab button { border-color:ButtonText; }
   .pr-lab button[aria-pressed=true] { border-color:Highlight; text-decoration:underline; }
   .pr-lab button:disabled { forced-color-adjust:none; color:ButtonText; background:ButtonFace; border-style:dashed; border-color:GrayText; }
   .pr-lab button:focus-visible { outline-color:Highlight; }
   .pr-result { border-block:1px solid CanvasText; }
 }
}
`
