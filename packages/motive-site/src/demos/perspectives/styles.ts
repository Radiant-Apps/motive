export const styles = `
@scope ([data-lesson="run-and-observe/selections-and-perspectives"]) {
 .ms-lesson-article { max-inline-size: 70rem; }
 .ms-lesson-intro .ms-deck { max-inline-size: 68ch; }
 .ms-lesson-article .ms-lesson-prose { margin-block-start: 24px; }
 .ms-prose { container: perspectives / inline-size; }
 .ms-prose :is(p,li) a { padding-block: 3px; }
 .ms-prose :is(figure, .ms-table-scroll, .ms-source-fold) { max-inline-size: none; }
 .ms-prose :is(h2,h3) { line-height:1.22; text-wrap:balance; }
 .ms-prose > section > h3 { margin-block:1.5em .6em; }
 .ms-prose > section + section { padding-block-start:28px; border-block-start:1px solid var(--ms-hairline); }
 .ms-prose :is([id], summary, button) { scroll-margin-block:calc(var(--ms-header) + 16px) 16px; }
 .ms-prose .ms-inline-code { overflow-wrap:anywhere; }
 #diagnostics td:last-child .ms-inline-code { display:inline-block; max-inline-size:100%; }
 .ms-table-scroll table { table-layout:fixed; }
 .ms-table-scroll :is(th,td) { min-inline-size:0; overflow-wrap:anywhere; padding:12px; }
 .ms-table-scroll th:last-child { width:38%; }
 .ms-table-scroll th { background:var(--ms-well); }
 .sp-instrument {
   --pad:clamp(12px,2.3cqi,22px); --line:1px solid var(--ms-hairline);
   background:var(--ms-surface); color:var(--ms-ink); margin-block:20px;
   border:1px solid var(--ms-border); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
   font:14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums;
 }
 .sp-instrument :is(h3,h4,div,button,span,dl,dt,dd,strong) { min-inline-size:0; overflow-wrap:anywhere; margin:0; }
 .sp-instrument h3 { font-size:19px; letter-spacing:normal; }
 .sp-instrument h4 { font-size:16px; }
 .sp-instrument button {
   padding:7px 12px; min-block-size:38px; border-radius:var(--ms-key);
   border:1px solid var(--ms-ink-muted); font:580 13px/1.35 var(--ms-font);
   background:var(--ms-surface-raised); color:var(--ms-ink); text-wrap:balance;
 }
 .sp-instrument button:disabled {
   background:var(--ms-well); color:var(--ms-ink-muted); border-color:transparent; cursor:not-allowed;
   @media (forced-colors:active) {
     forced-color-adjust:none; background:Canvas; color:GrayText; border:1px dashed GrayText;
   }
 }
 .sp-instrument button:enabled:hover { color:var(--ms-accent); border-color:var(--ms-accent); }
 .sp-instrument button:enabled:is([aria-pressed=true],
   [data-next=await] [data-command=await], [data-next=assign] [data-command=assign],
   [data-next=note] [data-command=note], [data-next=resolve] [data-command=resolve]) {
   color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent);
   @media (forced-colors:active) {
     forced-color-adjust:none; color:ButtonFace; background:ButtonText; border-color:ButtonText;
   }
 }
 .sp-instrument button:focus-visible { outline:3px solid var(--ms-accent); outline-offset:3px; }
 .sp-bar,.sp-commands,.sp-actions,.sp-choices,.sp-path,.sp-flat,.sp-card > div {
   display:flex; align-items:center; flex-wrap:wrap; gap:8px;
 }
 .sp-bar,.sp-commands,.sp-flat { justify-content:space-between; }
 .sp-bar { padding:12px var(--pad); border-block-end:var(--line); }
 .sp-commands { padding:14px var(--pad); }
 .sp-path { font:13px/1.5 var(--ms-mono); gap:6px 14px; }
 .sp-instrument :is(dt,small,.sp-path span,.sp-flat span,.sp-result span,.sp-card > span) { color:var(--ms-ink-muted); font-size:13px; }
 .sp-meter { background:var(--ms-well); border-block-start:var(--line); padding:16px var(--pad); display:grid; gap:12px; }
 .sp-result,.sp-card { display:grid; gap:5px; }
 .sp-result,.sp-flat strong,.sp-tree,.sp-verdict strong,.sp-reads,.sp-card > span,.sp-card > div { font:13px/1.5 var(--ms-mono); }
 .sp-result strong { font-size:clamp(18px,3cqi,24px); color:var(--ms-accent); }
 .sp-levels { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
 .sp-levels > div {
   display:grid; gap:4px; background:var(--ms-surface); padding:10px 12px;
   border-inline-start:3px solid var(--ms-ink-muted); border-radius: 0 var(--ms-key) var(--ms-key) 0;
 }
 .sp-levels [data-some=true] { border-color:var(--ms-accent); background:var(--ms-accent-subtle); }
 .sp-levels strong { font:650 16px/1.3 var(--ms-mono); }
 .sp-flat { gap:4px 10px; }
 .sp-panel { display:grid; gap:14px; padding:var(--pad); border-block-start:var(--line); }
 .sp-key { display:flex; justify-content:space-between; align-items:baseline; flex-wrap:wrap; gap:4px 10px; }
 .sp-choices button { flex:1 1 auto; }
 .sp-tree { display:grid; gap:20px 10px; grid-template-columns:repeat(3,minmax(0,1fr)); position:relative; }
 .sp-tree > div {
   display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:3px 10px;
   border:1px dashed var(--ms-ink-muted); padding:8px; border-radius:var(--ms-key);
 }
 .sp-tree > div:first-child { grid-column:1/-1; position:relative; }
 .sp-tree > div:first-child::before { content:""; position:absolute; inset:100% auto -11px 50%; border-inline-start:1px solid var(--ms-ink-muted); }
 .sp-tree > div:first-child::after {
   content:""; position:absolute; inset:calc(100% + 10px) calc(16.6667% - 4px) auto; border-block-start:1px solid var(--ms-ink-muted);
 }
 .sp-tree > div:not(:first-child) { position:relative; }
 .sp-tree > div:not(:first-child)::before {
   content:""; position:absolute; inset:-11px auto 100% 50%; border-inline-start:1px solid var(--ms-ink-muted);
 }
 .sp-tree [data-proof=strict] { border:1px solid var(--ms-accent); background:var(--ms-accent-subtle); }
 .sp-tree [data-active=true] strong { text-decoration:underline 2px; text-underline-offset:3px; }
 .sp-tree :is([data-proof=conflict],[data-proof=rejected]) { border:2px solid var(--ms-error); color:var(--ms-error); }
 .sp-verdict > div { display:grid; gap:4px; }
 .sp-verdict strong,.sp-card b { font-weight:650; color:var(--ms-accent); }
 .sp-instrument [data-failed=true] :is(strong,dd,b) { color:var(--ms-error); }
 .sp-reads > div { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.25fr); gap:4px 14px; padding-block:10px; border-block-start:var(--line); }
 .sp-reads dd { font-weight:560; }
 .sp-card { padding:16px; border-radius:var(--ms-key); background:var(--ms-well); }
 .sp-card strong { font-size:19px; }
 .sp-card > div { gap:3px 18px; }
 .sp-announcement { position:absolute; clip-path:inset(50%); width:1px; height:1px; overflow:hidden; }
 @container perspectives (width >= 760px) {
   .sp-bar,.sp-commands { padding-block:8px; }
   .sp-meter { padding-block:12px; gap:8px; }
   .sp-panel { padding-block:12px; gap:10px; }
 }
 @container perspectives (width < 760px) {
   .ms-lesson-prose figure .ms-code-scroll { overflow-x:auto; }
   .ms-lesson-prose figure .ms-code-scroll pre { inline-size:max-content; }
   .ms-lesson-prose figure .ms-code-scroll .ms-source { white-space:pre; overflow-wrap:normal; }
   .ms-table-scroll :is(table,tbody,tr,td) { display:block; }
   .ms-table-scroll thead { position:absolute; clip-path:inset(50%); width:1px; height:1px; overflow:hidden; }
   .ms-table-scroll tbody tr { padding-block:12px; border-block-start:1px solid var(--ms-hairline); }
   .ms-table-scroll td[data-column] { padding:3px 0; border:none; }
   .ms-table-scroll td:first-child { font-weight:600; }
   .ms-table-scroll td::before { display:none; }
   .sp-reads > div { grid-template-columns:1fr; }
   .sp-commands { align-items:stretch; flex-direction:column; }
   .sp-path { justify-content:space-between; }
   .sp-actions button { flex:auto; }
   .sp-choices { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:stretch; }
   .sp-choices button:last-child:nth-child(odd) { grid-column:1/-1; }
 }
 @container perspectives (width < 510px) {
   .sp-tree { gap:7px; grid-template-columns:1fr; }
   .sp-tree > div { justify-content:space-between; }
   .sp-tree > div:not(:first-child) { margin-inline-start:18px; }
   .sp-tree > div:first-child { position:static; }
   .sp-tree > div:first-child::before { display:none; }
   .sp-tree > div:first-child::after { inset:37px auto 20px 8px; border-inline-start:1px solid var(--ms-ink-muted); }
   .sp-tree > div:not(:first-child)::before { inset:50% 100% auto -11px; border-block-start:1px solid var(--ms-ink-muted); }
   .sp-instrument button { padding:8px 6px; min-block-size:42px; }
   .sp-instrument h3 { font-size:16px; }
   .sp-instrument :is(.sp-result span,.sp-path,.sp-path span,.sp-flat strong) { font-size:12px; }
   .sp-actions { gap:5px; }
   [data-explorable=delivery] .sp-actions { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
   .sp-levels > div { padding:8px; font-size:13px; }
   .sp-levels { gap:6px; }
   .sp-instrument .sp-meter { padding-block:12px; gap:9px; }
   .sp-panel { gap:10px; }
 }
 @media (forced-colors:active) {
   .sp-instrument { --ms-accent:CanvasText; --ms-ink-muted:CanvasText; --ms-error:CanvasText; }
   .sp-instrument button[aria-pressed=true] { text-decoration:underline; }
   .sp-instrument button:focus-visible { outline:3px solid Highlight; outline-offset:2px; }
   .sp-levels [data-some=true],.sp-tree [data-proof=strict] { border:3px double CanvasText; }
 }
}
`
