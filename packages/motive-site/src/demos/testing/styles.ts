export const styles = `@layer site-components {
 @scope ([data-lesson="understand/testing-simulation-and-conformance"]) {
  .ms-lesson-article {container: testing / inline-size; --ms-measure:64ch; overflow-wrap:anywhere}
  .ms-lesson-article .ms-lesson-prose {margin-block-start:28px; max-inline-size:1100px}
  .ms-lesson-intro .ms-deck {max-inline-size:76ch}
  .ms-lesson-prose .ms-prose, .ms-lesson-prose .ms-table-scroll {max-inline-size:none}
  .ms-lesson-prose .ms-prose h2 {font-size:clamp(22px,2.4cqi,27px); letter-spacing:-.025em; text-wrap:balance}
  .ms-prose > section > :is(p,ul) {line-height:1.62}
  .ms-prose > section > ul {padding-inline-start:1.15em}
  .ms-prose > section > ul > li + li {margin-block-start:1em}
  .ms-prose > section > ul > li::marker {color:var(--ms-accent)}
  .ms-prose :is(p,li) a {padding-block:3px; text-underline-offset:3px}
  .ms-prose > section + section {padding-block-start:26px; border-block-start:1px solid var(--ms-hairline)}
  #timeout-race :is(.ms-source-fold,figure) {max-inline-size:none}
  .ms-prose .ms-inline-code {box-decoration-break:slice; overflow-wrap:anywhere}
  #test-layers table {table-layout:fixed; font-size:15px}
  #test-layers :is(td,th) {min-inline-size:0; overflow-wrap:anywhere; padding-block:16px}
  #test-layers th:first-child {width:max(15rem,23%)}
  #test-layers td {padding-inline-end:10px}
  #test-layers td:first-child {font-weight:600}
  #test-layers td:first-child code {background:none; padding:0}
  #test-layers td:first-child code:first-child {color:var(--ms-accent); font-weight:600}
  @container testing (width < 880px) {
    #test-layers :is(table,tbody,tr,td) {display:block}
    #test-layers thead {position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%)}
    #test-layers thead tr {inline-size:max-content}
    #test-layers tr {border-block-start:1px solid var(--ms-border); padding-block:10px}
    #test-layers td[data-column] {border:0; padding:6px 6px 6px 0}
    #test-layers td:first-child::before {content:none}
    #test-layers td:first-child {font-size:16px}
    #test-layers td + td::before {display:block; content:attr(data-column) / ""; color:var(--ms-ink-muted); font-weight:600; font-size:13px; margin-block-end:3px}
  }
  .ts-lab {
    container: lab / inline-size; --pad:clamp(12px,2cqi,20px);
    background:var(--ms-surface); border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    box-shadow:var(--ms-shadow); margin-block:24px; font-size:14px; line-height:1.5;
    font-variant-numeric:tabular-nums; text-wrap:wrap;
  }
  .ts-bar,.ts-actions,.ts-saved,.ts-now {display:flex; flex-wrap:wrap; align-items:center; gap:8px}
  .ts-bar,.ts-verdict {padding:14px var(--pad)}
  .ts-bar {justify-content:space-between; gap:12px; border-block-end:1px solid var(--ms-hairline)}
  .ts-saved {gap:4px 10px; color:var(--ms-ink-muted); font-size:13px}
  .ts-saved span {text-wrap:balance}
  .ts-saved strong {color:var(--ms-ink); background:var(--ms-well); padding:3px 9px; border-radius:20px; border:1px solid var(--ms-hairline)}
  .ts-lab button {
    min-block-size:42px; padding:8px 12px; border-radius:var(--ms-key); font:570 14px/1.32 var(--ms-font);
    border:1px solid var(--ms-border); box-shadow:var(--ms-key-shadow); background:var(--ms-surface-raised); color:var(--ms-ink);
    text-wrap:balance; scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .ts-lab button:where([data-command="preset:both"],[data-command="advance:400"]) {color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent)}
  .ts-lab button:where([data-command=reset]) {box-shadow:none; background:none; color:var(--ms-ink)}
  .ts-lab button:is(:hover,:focus-visible,:active) {color:var(--ms-accent); border-color:currentColor; background:var(--ms-accent-subtle)}
  .ts-lab button:active {box-shadow:none; transform:translateY(1px)}
  .ts-pair {display:grid; grid-template-columns:repeat(2,minmax(0,1fr))}
  .ts-lane {display:grid; align-content:start; gap:12px; padding:var(--pad)}
  .ts-lane + .ts-lane {border-inline-start:1px solid var(--ms-hairline)}
  .ts-title {font-size:16px; letter-spacing:-.01em}
  #fork-vs-crash .ts-title {font:600 14px/1.5 var(--ms-mono)}
  .ts-lane .ts-actions {display:grid; grid-template-columns:repeat(2,minmax(0,1fr))}
  .ts-readout {--tone:var(--ms-accent); background:var(--ms-well); padding:12px; border-radius:var(--ms-inner)}
  .ts-readout[data-tone=ok] {--tone:var(--ms-ok)}
  .ts-readout[data-tone=warn] {--tone:var(--ms-warn)}
  .ts-now {justify-content:space-between; font:500 14px/1.5 var(--ms-mono)}
  .ts-now strong {font-size:16px; color:var(--tone)}
  .ts-timer {margin-block-start:4px; color:var(--ms-ink-muted)}
  .ts-track {margin-block-start:10px; block-size:5px; background:var(--ms-border); border-radius:3px}
  .ts-track span {display:block; inline-size:var(--remaining); block-size:100%; background:var(--tone); border-radius:inherit}
  .ts-count {color:var(--ms-ink-muted); font-weight:550; font-size:13px}
  .ts-lab .ts-trace ol {padding:0; margin:6px 0 0; list-style:none; max-inline-size:none}
  .ts-trace ol li {
    display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:baseline; gap:9px;
    padding-block:6px; margin:0; border-block-start:1px solid var(--ms-hairline); font:500 13px/1.55 var(--ms-mono);
  }
  .ts-trace li span:is(:first-child,:last-child) {color:var(--ms-ink-muted)}
  .ts-trace li:last-child strong {color:var(--ms-accent)}
  .ts-trace li[data-outcome=Stale] strong {color:var(--ms-warn); background:var(--ms-warn-soft); border-radius:4px; padding:2px 4px; box-decoration-break:clone}
  .ts-verdict {background:var(--ms-accent-subtle); border-block-start:1px solid var(--ms-hairline); border-radius:0 0 var(--ms-radius) var(--ms-radius); font-weight:510}
  @container lab (width < 900px) {
    .ts-lane button {padding-inline:6px}
    #fork-vs-crash .ts-title {min-block-size:3em}
  }
  @container lab (width < 700px) {
    .ts-pair {grid-template-columns:minmax(0,1fr)}
    .ts-lane + .ts-lane {border-inline-start:0; border-block-start:1px solid var(--ms-border)}
    .ts-lane {gap:9px}
    .ts-lab button {min-block-size:44px; padding-inline:6px}
    .ts-bar .ts-actions {width:100%; flex-wrap:nowrap}
    .ts-bar button:first-child {flex:1}
    #fork-vs-crash .ts-title {min-block-size:0}
  }
  @container lab (width < 570px) {
    #fork-vs-crash .ts-bar .ts-actions {display:grid; grid-template-columns:repeat(2,minmax(0,1fr))}
    #fork-vs-crash button[data-command=reset] {grid-column:1/-1}
    .ts-now strong {font-size:14px}
    .ts-trace ol li {font-size:12px; gap:6px}
    .ts-timer {font-size:13px}
  }
 }
}`
