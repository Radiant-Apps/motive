export const scxmlStyles = `@layer site-components {
 @scope ([data-lesson="understand/scxml-conformance"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article {container: scxml / inline-size}
  .ms-lesson-article .ms-lesson-intro .ms-deck {max-inline-size:70ch}
  .ms-lesson-prose {max-inline-size:1160px}
  .ms-prose :is(p,li) a {display:inline; padding-block:3px; text-underline-offset:3px; box-decoration-break:clone}
  .ms-lesson-prose .ms-prose h2 {font-size:clamp(22px,2vw,27px); letter-spacing:-.022em}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:32px; padding-block-start:24px}
  .ms-lesson-prose .ms-prose > section > p {max-inline-size:72ch; line-height:1.58}
  #overview {margin-block-start:28px}
  #divergences ul {max-inline-size:74ch; padding-inline-start:1.1em}
  #divergences li + li {margin-block-start:1.6em}
  #divergences li > strong {display:block; margin-block-end:.35em; font-size:1.06em}
  #divergences > p {border-block-start:1px solid var(--ms-hairline); padding-block-start:1em; margin-block-start:2em}
  #crosswalk table {table-layout:fixed; font-size:15px}
  #crosswalk :is(th,td) {min-width:0; overflow-wrap:anywhere; padding-block:16px}
  #crosswalk th:first-child {width:23%}
  #crosswalk td:first-child a {font:550 13px/1.55 var(--ms-mono)}
  #crosswalk td:last-child {color:var(--ms-ink-muted); font-size:14px; padding-inline-end:8px}
  @container scxml (width < 980px) {
    #crosswalk table, #crosswalk tbody, #crosswalk tr, #crosswalk td {display:block}
    #crosswalk thead {position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%)}
    #crosswalk tr {padding-block:12px; border-block-start:1px solid var(--ms-border)}
    #crosswalk td[data-column] {padding:5px 8px 5px 0; border:0}
    #crosswalk td::before {display:block; content:attr(data-column) / ""; font-size:12px; font-weight:555; color:var(--ms-ink-muted)}
    #crosswalk code {padding-inline:2px}
  }
  @container scxml (width >= 880px) {
    .ms-lesson-article:not(.ms-curriculum) .ms-lesson-intro, #overview, #conflict-lab {
      display:grid; grid-template-columns:minmax(0,3fr) minmax(0,7fr); column-gap:32px; max-inline-size:1160px;
    }
    .ms-lesson-article .ms-lesson-intro .ms-deck {grid-column:2}
    .ms-lesson-intro h1 {margin-block:0; font-size:clamp(32px,3.4cqi,42px)}
    #overview {margin-block-start:0}
    #conflict-lab {margin-block-start:16px; padding-block-start:16px}
    :is(#overview,#conflict-lab) > p:first-of-type {margin:0; max-inline-size:none}
    #conflict-lab > :is(.cc-instrument,p:last-child) {grid-column:1/-1}
    #conflict-lab > p:last-child {margin-block-start:20px}
  }
  .cc-instrument {
    --pad:clamp(12px,1.5cqi,18px);
    container: cc / inline-size;
    margin-block-start:16px; border:1px solid var(--ms-hairline); border-radius:var(--ms-radius);
    box-shadow:var(--ms-shadow); background:var(--ms-surface);
    font-size:15px; line-height:1.5; font-variant-numeric:tabular-nums;
  }
  .cc-bar,.cc-actions,.cc-metrics,.cc-legend {display:flex; align-items:center; flex-wrap:wrap; gap:8px}
  .cc-bar {border-start-start-radius:inherit; border-start-end-radius:inherit; padding:12px var(--pad); justify-content:space-between; gap:14px; border-block-end:1px solid var(--ms-hairline)}
  .cc-instrument button {
    min-block-size:40px; padding:7px 14px; border:1px solid var(--ms-border);
    border-radius:var(--ms-key); box-shadow:var(--ms-key-shadow);
    background:var(--ms-surface-raised); color:var(--ms-ink); font:560 14px/1.4 var(--ms-font);
    scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .cc-instrument button[data-command=Reset] {border-color:var(--ms-ink-muted); box-shadow:none; background:none; color:var(--ms-ink-muted)}
  .cc-instrument[data-settled=true] button[data-command=Reset] {background:var(--ms-accent); border-color:var(--ms-accent); color:var(--ms-on-accent)}
  .cc-instrument button:enabled:is(:hover,:focus-visible,:active) {background:var(--ms-accent-subtle); color:var(--ms-accent); border-color:var(--ms-accent)}
  .cc-instrument button:disabled {border-style:dashed; color:var(--ms-ink-muted); background:var(--ms-well); box-shadow:none}
  .cc-metrics {font:500 13px/1.5 var(--ms-mono); gap:12px; color:var(--ms-ink-muted)}
  .cc-metrics strong {color:var(--ms-accent)}
  .cc-pair {display:grid; grid-template-columns:minmax(0,31fr) minmax(0,25fr) minmax(0,44fr)}
  .cc-map,.cc-rules,.cc-readout {display:grid; gap:14px; align-content:center; padding:var(--pad)}
  .cc-map {background:var(--ms-well); border-end-start-radius:var(--ms-radius)}
  .cc-tree,.cc-parallel,.cc-region,.cc-outside,.cc-regions {display:grid; gap:6px}
  .cc-tree,.cc-parallel {border:1px solid var(--ms-border); padding:8px; border-radius:var(--ms-inner); background:var(--ms-surface)}
  .cc-parallel {background:var(--ms-well)}
  .cc-outside,.cc-regions {grid-template-columns:repeat(2,minmax(0,1fr))}
  .cc-regions {gap:0}
  .cc-region:first-child {padding-inline-end:12px}
  .cc-region + .cc-region {border-inline-start:1px dashed var(--ms-border); padding-inline-start:12px}
  .cc-node {display:flex; align-items:center; gap:6px; color:var(--ms-ink-muted); font:520 14px/1.5 var(--ms-mono)}
  .cc-node span[aria-hidden] {inline-size:1em; text-align:center; font-weight:700}
  .cc-region .cc-node:not(:first-child),.cc-outside .cc-node {
    justify-content:center; padding:5px 2px; border:1px solid var(--ms-border); border-radius:var(--ms-key);
  }
  .cc-tree .cc-node[data-active=true] {color:var(--ms-accent); font-weight:650}
  :is(.cc-region .cc-node:not(:first-child),.cc-outside .cc-node)[data-active=true] {
    border-color:var(--ms-accent); background:var(--ms-accent-subtle)
  }
  .cc-tree .cc-node[data-exited=true] {color:var(--ms-warn); border-color:currentColor}
  .cc-legend {justify-content:center; gap:6px 18px; font-size:13px; color:var(--ms-ink-muted)}
  .cc-rules {align-content:start; gap:6px}
  .cc-rules dl {display:grid; margin:0; gap:6px}
  .cc-rules dt {font-weight:600}
  .cc-rules dd {margin:0; font-size:14px; line-height:1.35; color:var(--ms-ink-muted)}
  .cc-readout {border-end-end-radius:var(--ms-radius); align-content:start; gap:5px; border-inline-start:1px solid var(--ms-hairline)}
  .cc-readout strong {color:var(--ms-accent); font-size:18px}
  .cc-readout dl {display:grid; margin:6px 0 0; gap:6px}
  .cc-readout dl > div {border-block-start:1px solid var(--ms-hairline); padding-block-start:6px}
  .cc-readout dt {font-size:13px; color:var(--ms-ink-muted)}
  .cc-readout dd {margin:3px 0 0; font:500 14px/1.55 var(--ms-mono)}
  @container cc (width >= 640px) {
    .cc-rules {align-content:center; gap:12px}
    .cc-rules dl {gap:12px}
    .cc-rules dl > div {display:grid; grid-template-columns:5.3em minmax(0,1fr); align-items:baseline}
    .cc-rules dt {grid-row:span 2}
    .cc-readout dl > div {display:grid; grid-template-columns:32% minmax(0,1fr); column-gap:12px; align-items:baseline}
    .cc-readout dd {margin:0; line-height:1.45}
  }
  @container cc (width < 980px) {
    .cc-pair {grid-template-columns:repeat(2,minmax(0,1fr))}
    .cc-map {border-radius:0}
    .cc-readout {grid-column:1/-1; border-inline-start:none; border-block-start:1px solid var(--ms-hairline)}
  }
  @container cc (width < 640px) {
    .cc-pair {grid-template-columns:minmax(0,1fr)}
    .cc-rules {order:1; border-block-start:1px solid var(--ms-hairline)}
    .cc-rules dl {grid-template-columns:repeat(2,minmax(0,1fr))}
    .cc-instrument button {padding-inline:10px}
  }
  @container cc (width < 480px) {
    .cc-actions {display:grid; width:100%; grid-template-columns:repeat(2,minmax(0,1fr))}
    .cc-actions button:last-child {grid-column:1/-1}
    .cc-instrument button {padding-inline:6px}
    .cc-metrics {width:100%; justify-content:space-between; font-size:12px; gap:4px}
    .cc-region:first-child {padding-inline-end:6px}
    .cc-region + .cc-region {padding-inline-start:6px}
    .cc-node {font-size:13px; gap:3px}
    .cc-legend {gap:8px}
  }
  @media(forced-colors:active) {
    .ms-lesson-article a {forced-color-adjust:none; color:CanvasText; background:Canvas; text-decoration:underline}
    :scope .ms-doc-section a.ms-sidebar-link[aria-current] {
      forced-color-adjust:none; color:SelectedItemText; background:SelectedItem; border-inline-start-color:currentColor;
    }
    .cc-instrument {
      forced-color-adjust:none; color:CanvasText; box-shadow:none; overflow:clip;
      --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-warn:CanvasText;
      --ms-well:Canvas; --ms-surface:Canvas; --ms-surface-raised:Canvas;
      --ms-accent:CanvasText; --ms-accent-subtle:Canvas; --ms-border:CanvasText; --ms-hairline:CanvasText;
      --ms-key-shadow:none;
    }
    .cc-tree .cc-node[data-exited=true] {border:1px dashed CanvasText}
    .cc-instrument[data-settled=true] button[data-command=Reset],
    .cc-instrument button:enabled:is(:hover,:focus-visible,:active), .cc-instrument .cc-tree .cc-node[data-active=true] {
      color:SelectedItemText; background:SelectedItem; border-color:SelectedItem;
    }
    .cc-instrument button:focus-visible {outline:2px solid Highlight; outline-offset:3px}
  }
 }
}`
