export const styles = `
@scope ([data-lesson="run-and-observe/persistence-and-recovery"]) {
 .ms-lesson-article { font-variant-numeric: tabular-nums; }
 .ms-prose { container: recovery / inline-size; }
 .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.24; }
 .ms-prose > section + section { padding-block-start: 28px; border-block-start:1px solid var(--ms-hairline); }
 .ms-prose > section > h3 { margin-block: 1.6em .65em; }
 .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-lesson-article .ms-lesson-prose .ms-prose > section > :is(p,ul,ol) { max-inline-size:66ch; line-height:1.62; text-wrap:pretty; }
 .ms-prose :is(p,li) a { padding-block: 3px; }
 .ms-prose .ms-inline-code { overflow-wrap:anywhere; box-decoration-break:slice; }
 .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size:none; }
 .ms-table-scroll table { table-layout:fixed; }
 .ms-table-scroll :is(td,th) { padding:12px; min-inline-size:0; overflow-wrap:anywhere; }
 .ms-table-scroll :is(th,td):first-child { font-weight:620; width:21%; }
 .ms-table-scroll th:last-child { width:46%; }
 #diagnostics .ms-table-scroll th:first-child { width:35%; }
 #diagnostics .ms-table-scroll th:last-child { width:65%; }
 #diagnostics .ms-table-scroll td:first-child .ms-inline-code {
   display:inline-block; max-inline-size:100%; padding:3px 7px; margin-block:2px;
   border:1px solid var(--ms-border); border-radius:var(--ms-key); background:var(--ms-well);
   font:570 13px/1.45 var(--ms-mono); overflow-wrap:anywhere;
 }
 #sql-transaction td:nth-child(2) .ms-inline-code { white-space:nowrap; }
 #sql-transaction td:nth-child(2) wbr { display:none; }
 .ms-table-scroll th { background:var(--ms-well); }
 .ms-prose .ms-code-frame :is(pre,code,.ms-code-line) { white-space:pre-wrap; overflow-wrap:anywhere; }
 @container recovery (width < 810px) {
   #diagnostics .ms-table-scroll td::before { display:none; }
   .ms-table-scroll {
    & :is(table,tbody,tr,td) { display:block; }
    & table thead { position:absolute; block-size:1px; inline-size:1px; clip-path:inset(50%); overflow:hidden; }
    & tbody tr { display:grid; grid-template-columns:minmax(0,1fr); gap:8px; padding:14px 12px; border-block-start:1px solid var(--ms-border); }
    & tbody tr:nth-child(odd) { background:var(--ms-surface-raised); }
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
 .pr-lab .pr-note { padding:12px var(--pad) 0; color:var(--ms-ink); font-size:14px; }
 .pr-disclosure { padding:10px var(--pad); border-block-start:var(--rule); text-wrap:pretty; }
 .pr-lab dt { color:color-mix(in srgb,var(--ms-ink-muted) 70%,var(--ms-ink)); }
 .pr-actions { display:grid; grid-template-columns:3fr 2fr; padding:16px var(--pad); gap:14px; }
 .pr-group + .pr-group { border-inline-start:var(--rule); padding-inline-start:14px; }
 .pr-group small { margin-block-end:6px; font-weight:590; }
 .pr-group .pr-controls, .pr-policy .pr-controls { padding:0; }
 .pr-policy { display:flex; align-items:center; flex-wrap:wrap; gap:10px; padding:12px var(--pad); }
 .pr-policy strong { font:560 13px var(--ms-mono); }
 .pr-policy .pr-controls { gap:2px; background:var(--ms-well); border-radius:99px; }
 .pr-controls.pr-options { display:flex; flex-wrap:wrap; }
 .pr-controls { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:8px; padding:16px var(--pad); }
 .pr-lab button { transition:none; padding:8px; min-block-size:42px; border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key); background:var(--ms-surface-raised); font:590 14px/1.35 var(--ms-font); color:var(--ms-ink); text-wrap:balance; cursor:pointer; }
 .pr-head button { flex:none; min-block-size:34px; padding:5px 10px; border-color:var(--ms-border); border-radius:99px; color:var(--ms-accent); background:transparent; }
 .pr-lab :is(.pr-options,.pr-policy) button { min-block-size:34px; padding:6px 12px; font-size:13px; border-radius:99px; }
 .pr-lab .pr-policy button { background:transparent; border-color:transparent; }
 .pr-lab button[aria-pressed=true] { border-color:var(--ms-accent); color:var(--ms-accent); background:var(--ms-accent-subtle); box-shadow:inset 0 0 0 1px currentColor; }
 .pr-lab button:disabled { border-style:dashed; box-shadow:none; color:var(--ms-ink-muted); background:var(--ms-well); border-color:var(--ms-border); cursor:default; }
 :scope[data-polarity=dark] .pr-lab button:disabled { color:oklch(.68 .015 260); background:var(--ms-canvas); border-color:oklch(.47 .02 260); }
 .pr-lab button:enabled:hover { color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:var(--ms-accent); }
 .pr-lab :is(.pr-race,.pr-recovery,.pr-cuts[data-start=true]) button:enabled { color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent); }
 .pr-lab button:focus-visible { outline:3px solid var(--ms-accent); outline-offset:3px; }
 .pr-lane { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); margin-inline:var(--pad); background:var(--ms-well); border-radius:var(--ms-key); }
 .pr-lane > div { display:grid; align-content:start; gap:3px; padding:14px; position:relative; text-align:center; }
 .pr-lane [data-active=true] strong { color:var(--ms-accent); }
 .pr-lane > div + div:before { position:absolute; content:""; inset-inline-start:0; inset-block:18%; border-inline-start:var(--rule); }
 .pr-lane small:before { display:inline-block; content:""; width:8px; height:8px; margin-inline-end:6px; border:1px solid currentColor; border-radius:50%; }
 .pr-lane [data-active=true] small:before { background:var(--ms-accent); border-color:var(--ms-accent); }
 .pr-lane strong { font-size:16px; font-weight:640; }
 .pr-result {
   --tone:var(--ms-accent); --wash:var(--ms-accent-subtle);
   display:grid; grid-template-columns:auto 1fr; align-items:center; gap:14px;
   padding:12px var(--pad); background:var(--wash); min-block-size:calc(2lh + 24px);
 }
 .pr-result[data-tone=error] { --tone:var(--ms-error); --wash:var(--ms-error-soft); }
 .pr-result[data-tone=warn] { --tone:var(--ms-warn); --wash:var(--ms-warn-soft); }
 .pr-result[data-tone=ok] { --tone:var(--ms-ok); --wash:var(--ms-ok-soft); }
 .pr-result strong { display:inline-flex; align-items:center; justify-self:start; gap:6px; color:var(--tone); font-size:14px; padding:3px 10px; border:1px solid currentColor; background:var(--ms-surface); border-radius:99px; }
 .pr-result strong span { font:700 16px/1 var(--ms-font); }
 .pr-records { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
 .pr-table { padding:16px var(--pad); border-block-start:var(--rule); }
 .pr-table:nth-child(even) { border-inline-start:var(--rule); }
 .pr-table:last-child:nth-child(odd) { grid-column:1/-1; }
 .pr-table h4 { font:620 14px/1.6 var(--ms-mono); margin-block-end:6px; }
 .pr-table dl > div { display:flex; justify-content:space-between; align-items:baseline; gap:6px; padding-block:2px; }
 .pr-cuts ~ .pr-records dl { margin-inline:-8px; }
 .pr-cuts ~ .pr-records dl > div { padding-inline:8px; }
 .pr-table dl > div[data-changed] {
   padding-inline-start:6px; border-inline-start:2px solid var(--ms-accent);
   background:var(--ms-accent-subtle);
 }
 .pr-table [data-changed] dd { color:var(--ms-accent); }
 .pr-table dd { font:520 13px/1.5 var(--ms-mono); text-align:end; }
 .pr-table:last-child:nth-child(odd) dl { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
 .pr-table:last-child:nth-child(odd) dl > div { display:block; }
 .pr-table:last-child:nth-child(odd) dd { text-align:start; }
 @container receipt (width < 700px) {
   .pr-actions { grid-template-columns:1fr; gap:10px; }
   .pr-group + .pr-group { border-inline-start:0; border-block-start:var(--rule); padding:10px 0 0; }
   .pr-table:last-child:nth-child(odd) dl { grid-template-columns:repeat(2,minmax(0,1fr)); }
   .pr-race { grid-auto-flow:row; grid-template-columns:repeat(2,minmax(0,1fr)); }
   .pr-race button:last-child:nth-child(odd) { grid-column:1/-1; }
   .pr-result { grid-template-columns:1fr; gap:4px; min-block-size:calc(3lh + 58px); align-content:start; }
   .pr-records { grid-template-columns:1fr; }
   .pr-table:nth-child(even) { border-inline-start:0; }
   .pr-table { padding-block:12px; }
   .pr-lane > div { padding:12px 4px; }
   .pr-lane strong { font-size:14px; }
   .pr-lane small:before { display:none; }
 }
 @container receipt (width < 460px) {
   .pr-cuts + .pr-lane > div { grid-template-rows:auto minmax(42px,auto); }
   .pr-lane small { font-size:12px; }
   .pr-controls { gap:6px; }
   .pr-cuts { grid-auto-flow:row; }
   .pr-lab button { font-size:13px; }
   .pr-table dd { font-size:12px; }
   .pr-lab .pr-options button { flex:1 1 auto; padding-inline:8px; }
   .pr-policy { display:grid; grid-template-columns:1fr auto; gap:6px; }
   .pr-policy .pr-controls { grid-area:2/1/3/3; }
   .pr-group:first-child .pr-controls { grid-auto-flow:row; grid-template-columns:repeat(2,minmax(0,1fr)); }
   .pr-group:first-child button:last-child { grid-column:1/-1; }
 }
 @media (forced-colors: active) {
   .pr-lab { --ms-accent:CanvasText; border-color:CanvasText; }
   .pr-lab .pr-controls button { color:ButtonText; background:ButtonFace; border-color:ButtonText; }
   .pr-lab :is(.pr-race,.pr-recovery,.pr-cuts[data-start=true]) button:enabled {
     color:ButtonText; background:ButtonFace; border-color:ButtonText;
     outline:2px solid ButtonText; outline-offset:-3px;
   }
   .pr-lab .pr-controls button[aria-pressed=true] { border-color:ButtonText; text-decoration:underline; }
   :scope[data-polarity] .pr-lab button:disabled { forced-color-adjust:none; color:GrayText; background:Canvas; border-color:GrayText; }
   @media (prefers-color-scheme: light) {
     /* GrayText can be mid-gray on white (3.95:1). Keep the system hue and lift contrast. */
     :scope[data-polarity] .pr-lab button:disabled { color:color-mix(in srgb,GrayText 90%,CanvasText); }
   }
   :scope[data-polarity] .pr-lab .pr-controls button:focus-visible { outline:3px solid Highlight; outline-offset:3px; }
   .pr-result { border-block:1px solid CanvasText; }
 }
}
`
