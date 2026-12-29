export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/match"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-intro .ms-eyebrow {display:none;}
  .ms-lesson-prose,
  .ms-lesson-article .ms-lesson-prose .ms-prose > section :is(.match-lab,figure,.ms-source-fold,.ms-table-scroll) {max-inline-size:60rem;}
  .ms-lesson-article .ms-lesson-prose .ms-prose > section > :is(p,ul,ol) {max-inline-size:64ch;}
  .ms-lesson-prose .ms-prose > section + section {border-block-start:1px solid var(--ms-hairline);padding-block-start:20px;margin-block-start:24px;}
  .ms-lesson-prose figure .ms-code-scroll pre {inline-size:max-content;}
  .ms-lesson-prose figure .ms-source {white-space:pre;overflow-wrap:normal;text-indent:0;padding-inline-start:0;}
  .ms-prose {container:match-page / inline-size;}
  .ms-prose > section > ul li + li {margin-block-start:1em;}
  .ms-lesson-prose .ms-inline-code {box-decoration-break:slice;}
  .ms-prose p a {padding-block:4px;}
  .ms-table-scroll :is(td,th) {min-inline-size:0;overflow-wrap:anywhere;}
  .ms-table-scroll th {background:var(--ms-well);}
  .ms-table-scroll td:first-child {font-weight:600;}
  .ms-table-scroll table {table-layout:fixed;}
  #diagnostics-and-siblings th:nth-child(2) {width:24%;}
  #diagnostics-and-siblings th:last-child {width:48%;}
  @container match-page (width < 760px) {
    .ms-table-scroll :is(table,tbody,tr,td) {display:block;}
    .ms-table-scroll thead {position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);}
    .ms-table-scroll tr {padding-block:12px;border-block-start:1px solid var(--ms-border);}
    .ms-table-scroll td[data-column]:nth-child(n) {min-inline-size:0;padding:5px 0;border:0;font-size:14px;}
    .ms-prose .ms-table-scroll td[data-column]:first-child::before {display:none;}
    .ms-table-scroll td:not(:first-child)::before {content:attr(data-column) / "";display:block;color:var(--ms-ink-muted);font-weight:600;font-size:13px;}
  }
  .match-lab {
    container:match / inline-size;
    --pad:clamp(12px,2.5cqi,22px);
    margin-block:28px 8px;
    border:1px solid var(--ms-hairline);border-radius:var(--ms-radius);background:var(--ms-surface);
    box-shadow:var(--ms-shadow);font:450 14px/1.5 var(--ms-font);font-variant-numeric:tabular-nums;
    overflow-wrap:anywhere;
  }
  .match-lab h3 {font-size:clamp(17px,2.5cqi,21px);line-height:1.3;}
  .match-lab code {font:500 13px/1.55 var(--ms-mono);font-variant-ligatures:none;}
  .match-lab strong {font-weight:640;}
  .match-lab button {
    font:570 14px/1.35 var(--ms-font);min-block-size:38px;max-inline-size:100%;
    border:1px solid var(--ms-border);padding:7px 12px;box-shadow:var(--ms-key-shadow);
    color:var(--ms-ink);background:var(--ms-surface-raised);
    scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .match-lab button:enabled:is(:hover,:focus-visible){color:var(--ms-accent);background:var(--ms-accent-subtle);border-color:var(--ms-accent);}
  .match-lab button:disabled {background:var(--ms-well);border-style:dashed;box-shadow:none;color:var(--ms-ink-muted);}
  .match-lab button:enabled[aria-pressed=true] {background:var(--ms-accent);border-color:var(--ms-accent);color:var(--ms-on-accent);}
  .match-lab button[aria-pressed=true]::before {content:"✓" / "";flex:none;inline-size:12px;}
  .match-heading,.match-summary,.match-controls,.match-options,.match-barrier,.match-rest,.match-evidence {display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
  .match-heading,.match-options,.match-barrier,.match-summary,.match-evidence {justify-content:space-between;}
  .match-heading,.match-options,.match-input,.match-lane,.match-outcome,.match-barrier {padding:14px var(--pad);}
  .match-heading {flex-wrap:nowrap;gap:16px;}
  .match-heading button {flex:none;}
  .match-lab > * + *,.match-arm + .match-arm {border-block-start:1px solid var(--ms-hairline);}
  .match-options,.match-barrier {background:var(--ms-well);}
  .match-input,.match-lane,.match-outcome {display:grid;gap:12px;}
  .match-group {display:grid;gap:6px;}
  .match-label,.match-summary span,.match-barrier span,.match-verdict {color:var(--ms-ink-muted);font-size:13px;}
  .match-label {font-weight:600;}
  .match-arm {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 14px;padding:13px var(--pad);}
  .match-rule {display:flex;gap:4px 14px;flex-wrap:wrap;align-items:baseline;}
  .match-rule strong {font:600 13px/1.5 var(--ms-mono);}
  .match-rest {grid-column:1;gap:4px 8px;}
  .match-rest code {color:var(--ms-ink-muted);font-size:12px;}
  .match-rest strong {background:var(--ms-well);padding:0 6px;border-radius:4px;font:600 13px/1.55 var(--ms-mono);}
  .match-verdict {display:flex;align-items:end;flex-direction:column;grid-column:2;grid-row:1/3;min-inline-size:99px;}
  .match-arm[data-winner] {background:var(--ms-accent-subtle);box-shadow:inset 3px 0 var(--ms-accent);}
  .match-arm[data-winner] :is(.match-verdict,.match-rule strong),.match-outcome strong {color:var(--ms-accent);}
  .match-lanes,.match-inspector {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));}
  .match-lane + .match-lane {border-inline-start:1px solid var(--ms-hairline);}
  .match-lane strong,.match-outcome strong {font-size:16px;}
  .match-lane button {flex:1;}
  .match-lane [data-kind=Done],.match-evidence strong {color:var(--ms-ok);}
  .match-lane [data-kind=Error] {color:var(--ms-error);}
  .match-evidence strong {font-size:13px;}
  .match-inspector {gap:14px;grid-template-columns:1.2fr 1fr;}
  .match-inspector code {display:block;}
  @container match (width < 640px) {
    .match-inspector {grid-template-columns:1fr;}
    .match-arm {grid-template-columns:1fr;}
    .match-verdict {grid-area:1/1;flex-direction:row-reverse;justify-content:flex-end;gap:10px;}
    .match-options .match-controls {flex:auto;}
    .match-options button {flex:auto;}
  }
  @container match (width < 460px) {
    .match-lanes {grid-template-columns:1fr;}
    .match-lane + .match-lane {border-inline-start:0;border-block-start:1px solid var(--ms-hairline);}
    .match-group button {flex:auto;}
    .match-lab button {padding-inline:8px;font-size:13px;}
    .match-options .match-controls {display:grid;width:100%;}
  }
  @media (prefers-reduced-motion: reduce) {.match-lab button {transition:none;}}
  @media (forced-colors: active) {
    .match-lab {--ms-accent:CanvasText;}
    .match-lab button {box-shadow:none;transition:none;}
    .match-lab button:enabled[aria-pressed=true] {forced-color-adjust:none;background:ButtonFace;color:ButtonText;border-color:ButtonText;outline:2px solid Highlight;outline-offset:-4px;}
    .match-arm[data-winner] {outline:2px solid Highlight;outline-offset:-2px;}
    .match-lab button:enabled:focus-visible {outline:2px solid ButtonText;outline-offset:2px;}
  }
 }
}`
