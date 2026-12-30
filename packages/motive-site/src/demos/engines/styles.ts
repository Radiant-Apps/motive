export const styles = `
/* A lab can be taller than the phone viewport. Let the header scroll away with the article. */
@media (width < 760px) {
 [data-motive-site] > .ms-header:has(+ [data-lesson="run-and-observe/engines"]) { position:relative; }
}
@scope ([data-lesson="run-and-observe/engines"]) {
 .ms-lesson-article { max-inline-size: 78rem; font-variant-numeric: tabular-nums lining-nums; }
 .ms-lesson-intro .ms-deck { max-inline-size: 74ch; }
 .ms-prose { container: engine-page / inline-size; }
 .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.22; }
 .ms-prose h2 { max-inline-size: 42ch; }
 .ms-prose > section > h3 { margin-block:1.6em .7em; }
 .ms-prose > section > h3 + .ms-table-scroll { margin-block-start:0; }
 .ms-prose > section + section { padding-block-start: 32px; border-block-start: 1px solid var(--ms-hairline); }
 .ms-prose > section > :is(ol,ul) { padding-inline-start: 1.2em; }
 .ms-prose > section > :is(ol,ul) li + li { margin-block-start: 1em; }
 .ms-prose > section > :is(ol,ul) ul { padding-inline-start: 1.1em; }
 .ms-prose :is(p,li,figcaption) a { display: inline-block; min-block-size: 24px; max-inline-size: 100%; overflow-wrap:anywhere; }
 .ms-prose :is(p,li) a { padding-block:3px; }
 .ms-prose .ms-inline-code { overflow-wrap: anywhere; box-decoration-break: slice; }
 .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: none; }
 .ms-table-scroll table { table-layout:fixed; }
 .ms-table-scroll :is(th,td) { padding:12px; min-inline-size:0; overflow-wrap:normal; text-wrap:pretty; }
 .ms-table-scroll th { background:var(--ms-well); color:var(--ms-ink-muted); }
 .ms-table-scroll td:first-child { font-weight:600; }
 .ms-table-scroll th:first-child { width:20%; }
 .ms-table-scroll th:last-child { width:29%; }
 .ms-table-scroll th:first-child:nth-last-child(2) { width:auto; }

 .ms-table-scroll:has(th:nth-child(2):last-child) {
  max-inline-size:var(--ms-measure);
  & :is(td,th) { padding-block:9px; }
  & :is(td,th):last-child { text-align:end; white-space:nowrap; }
  /* Keep short numeric values alongside their labels even on phones. */
  & table thead { position:static; clip-path:none; inline-size:auto; block-size:auto; overflow:visible; }
  & tbody { display:table-row-group; }
  & tr { display:table-row; }
  & :is(th,td[data-column]) { display:table-cell; min-width:0; padding:9px 8px; }
  & th:last-child { width:7.4rem; }
  & td::before { display:none; }
 }
 .ms-prose :is(figure,details,.eng-actions) { scroll-margin-block-start:calc(var(--ms-header) + 16px); }
 .ms-source-fold summary { font-weight:600; }
 @container engine-page (width < 850px) {
  .ms-table-scroll:has(th:nth-child(3)) {
   position: relative;
   & :is(table,tbody,tr,td) { display:block; }
   & table thead { position:absolute; block-size:1px; inline-size:100%; clip-path:inset(50%); overflow:hidden; }
   & thead :is(tr,th) { display:block; width:auto; padding:0; }
   & tbody tr { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; padding-block:18px; border-block-start:1px solid var(--ms-hairline); }
   & td[data-column] { border:0; padding:0; font-size:14px; }
   & td[data-column]:first-child { font-size:16px; font-weight:640; }
   & td:first-child::before { display:none; }
   & td:not(:first-child)::before { display:block; content:attr(data-column) / ""; color:var(--ms-ink-muted); font-size:13px; font-weight:570; }
  }
 }
 @container engine-page (width < 850px) {
  #limits .ms-table-scroll:has(th:nth-child(3)):not(:last-child) {
   & tbody tr { gap:4px; padding-block:12px; }
   & td[data-column]:not(:first-child) { display:grid; grid-template-columns:7.2rem minmax(0,1fr); gap:8px; }
  }
 }
 @container engine-page (490px <= width < 850px) {
  .ms-table-scroll:has(th:nth-child(3)) td[data-column]:not(:first-child) {
   display:grid; grid-template-columns: 10rem minmax(0,1fr); gap:12px;
  }
 }
 .eng-instrument {
  container: bench / inline-size; --pad:clamp(14px,2.4cqi,24px); --rule:1px solid var(--ms-hairline);
  border:1px solid var(--ms-border); border-radius:var(--ms-radius); background:var(--ms-surface);
  margin-block:28px 8px; box-shadow:var(--ms-shadow); font:14px/1.5 var(--ms-font);
  font-variant-numeric:tabular-nums lining-nums; scroll-margin-block-start:calc(var(--ms-header) + 12px);
 }
 .eng-instrument :is(div,button,ol,li,dt,dd,dl,summary,small) { min-inline-size:0; overflow-wrap:anywhere; }
 .eng-instrument :is(h3,h4,dl,dt,dd) { margin:0; }
 .eng-instrument h3 { font-size:clamp(17px,2.5cqi,22px); }
 .eng-instrument h4 { font-size:16px; font-weight:650; }
 .eng-instrument :is(dt,small) { color:var(--ms-ink-muted); font-size:13px; }
 .eng-instrument small { display:block; }
 .eng-instrument button {
  padding:9px 12px; min-block-size:40px; background:var(--ms-surface-raised); color:var(--ms-ink);
  font:580 13px/1.4 var(--ms-font); border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key);
  text-wrap:balance; cursor:pointer;
 }
 .eng-instrument button:disabled { color:var(--ms-ink-muted); border-color:var(--ms-border); background:var(--ms-well); cursor:default; }
 .eng-instrument button:enabled:is(:hover,:focus-visible) { color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:var(--ms-accent); }
 .eng-instrument button:enabled:is([aria-pressed=true],[data-command=birth],[data-command=publish],[data-command=connect],[data-command=keyed],[data-command=rebuild]) {
  background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent);
 }
 .eng-instrument :is(button,summary) { scroll-margin-block:calc(var(--ms-header) + 12px) 12px; }
 .eng-instrument :focus-visible { outline:2px solid var(--ms-accent); outline-offset:2px; }
 .eng-heading,.eng-toggle,.eng-actions { display:flex; gap:8px; align-items:center; padding:14px var(--pad); }
 .eng-heading { justify-content:space-between; border-block-end:var(--rule); padding-block:10px; }
 .eng-heading button { border-color:transparent; color:var(--ms-accent); background:transparent; flex:none; }
 .eng-intro,.eng-instrument [role=alert] { padding:14px var(--pad) 0; }
 .eng-actions,.eng-toggle { flex-wrap:wrap; }
 .eng-toggle { padding-block-start:0; gap:12px; }
 .eng-toggle button[role=switch] {
  display:inline-flex; gap:9px; align-items:center; padding-inline:0 6px;
  background:transparent; border-color:transparent;
 }
 .eng-toggle button::before {
  content:""; inline-size:32px; block-size:18px; border-radius:1rem;
  background:radial-gradient(circle 6px at 9px, var(--ms-surface) 98%, transparent) var(--ms-ink-muted);
 }
 .eng-toggle button[aria-checked=true]::before {
  background:radial-gradient(circle 6px at 23px, var(--ms-on-accent) 98%, transparent) var(--ms-accent);
 }
 .eng-toggle button:disabled::before { filter:grayscale(1); }
 .eng-bridge { padding:14px var(--pad); border-block-start:var(--rule); font-weight:560; }
 .eng-clear-note { padding:0 var(--pad) 14px; text-align:end; }
 .eng-actions:has([data-command=clear]) { padding-block-end:5px; }
 @container bench (width >= 820px) {
  .eng-actions [data-command=clear] { margin-inline-start:auto; }
 }
 .eng-recover { display:flex; align-items:center; gap:10px 18px; flex-wrap:wrap; color:var(--ms-ink); font-weight:450; margin-block-start:8px; }
 .eng-recover button { flex:none; max-inline-size:100%; }
 .eng-changed,.eng-instrument li[data-mismatch=true] { color:var(--ms-error); font-weight:650; }
 .eng-instrument li[data-mismatch=true] {
  background:color-mix(in srgb,var(--ms-error) 7%,var(--ms-surface)); border-inline-start:3px solid; padding-inline:8px;
 }
 [data-explorable=worker-succession] .eng-columns dl > div { grid-template-columns:minmax(0,.7fr) minmax(0,1.3fr); }
 .eng-instrument .eng-columns > div:first-child { padding-inline-end:calc(var(--pad) + 6px); }
 .eng-outcome { padding:12px var(--pad); background:var(--ms-well); font-weight:620; color:var(--ms-accent); }
 .eng-outcome[data-error=true],.eng-grid[data-closed=true] dd,.eng-instrument [data-drop=true] { color:var(--ms-error); }
 .eng-grid,.eng-columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
 .eng-grid > div,.eng-columns > div { padding:14px var(--pad); border-block-start:var(--rule); }
 :is(.eng-grid,.eng-columns) > div:nth-child(even) { border-inline-start:var(--rule); }
 .eng-instrument :is(dd,li) { font:500 13px/1.55 var(--ms-mono); font-variant-numeric:tabular-nums lining-nums; }
 .eng-grid dd { font-size:15px; margin-block-start:4px; }
 .eng-instrument details { border-block-start:var(--rule); }
 .eng-instrument summary { color:var(--ms-accent); cursor:pointer; padding:12px var(--pad); font-weight:600; }
 .eng-compare .eng-columns > div:last-child dl > div:last-child {
  grid-template-columns:minmax(0,1fr);
  & dd { font-size:12px; }
 }
 .eng-compare > small,.eng-evidence > dl { padding-inline:var(--pad); }
 .eng-columns dl,.eng-instrument ol { margin-block:10px; }
 .eng-columns summary { padding-inline:0; }
 .eng-columns dl > div,.eng-evidence dl > div {
  display:grid; grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr); gap:3px 12px; padding-block:8px; border-block-start:var(--rule);
 }
 .eng-instrument ol { list-style:none; padding:0; }
 .eng-instrument ol li { padding-block:5px; border-block-start:var(--rule); margin:0; }
 .eng-instrument [aria-busy=true] { cursor:progress; }
 @container bench (width >= 840px) {
  .eng-compare .eng-columns > div:first-child dl > div { grid-template-columns: minmax(0,1fr) minmax(0,1fr); }
 }
 @container bench (width < 710px) {
  .eng-columns { grid-template-columns:minmax(0,1fr); }
  .eng-columns > div:nth-child(even) { border-inline-start:0; }
 }
 @container bench (width < 820px) {
  .eng-actions { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .eng-actions button { padding-inline:6px; min-block-size:44px; }
  .eng-actions button:last-child:nth-child(odd) { grid-column:1/-1; }
  .eng-clear-note { text-align:center; }
 }
 @container bench (width < 490px) {
  .eng-grid { grid-template-columns:minmax(0,1fr); }
  .eng-grid > div:nth-child(even) { border-inline-start:0; }
  .eng-instrument .eng-columns dl > div,.eng-evidence dl > div,.eng-grid > div { grid-template-columns:minmax(0,1fr); padding-block:8px; }
  .eng-grid dd { margin:0; }
  .eng-toggle { gap:0 10px; }
  .eng-toggle small { font-size:12px; }
  .eng-recover button { width:100%; }
  .eng-instrument .eng-columns > div:first-child { padding-inline-end:var(--pad); }
  .eng-instrument button { text-wrap:pretty; }
 }
 @media (prefers-reduced-motion:reduce) { .eng-instrument * { transition:none; } }
 @media (forced-colors:active) {
  .eng-instrument button:is([aria-pressed=true],[aria-checked=true]) { outline:2px solid Highlight; }
  .eng-toggle button::before { content:"Off"; }
  .eng-toggle button[aria-checked=true]::before { content:"On"; }
 }
}
`
