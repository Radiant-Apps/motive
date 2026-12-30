import { hubSourceFold } from "../hubSourceFold.js"
export const styles = `
@scope ([data-lesson="resource-boundaries/durable-publication-with-resource-output"]) {
  .ms-prose {container:publication / inline-size;}
  .ms-lesson-article .ms-deck,.ms-prose > p,.ms-prose > section > p {max-inline-size:68ch; text-wrap:pretty;}
  .ms-prose h2 {text-wrap:balance; line-height:1.22;}
  .ms-prose p a {padding-block:3px;}
  .ms-prose .ms-inline-code {box-decoration-break:slice;overflow-wrap:anywhere;}
  ${hubSourceFold}
  .ms-lesson-prose .ms-prose figure {max-inline-size:none;}
  .ms-prose .ms-code-scroll pre {inline-size:100%;}
  .ms-prose .ms-code-line {block-size:auto;min-block-size:20px;grid-template-columns:auto minmax(0,1fr);}
  .ms-prose .ms-source {white-space:pre-wrap;overflow-wrap:anywhere;}
  .ms-prose .ms-table-scroll table {table-layout:fixed;}
  .ms-prose .ms-table-scroll :is(th,td) {padding:12px;min-inline-size:0;vertical-align:top;text-wrap:pretty;overflow-wrap:anywhere;}
  .ms-table-scroll th {background:var(--ms-well);}
  #material-and-keys th:first-child {width:35%;}
  @container publication (width >= 1040px) {
    #material-and-keys:not(:has(details[open])) {
      display:grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); column-gap:26px;
      grid-template-rows:auto auto auto 1fr; align-items:start;
      & > h2, & > p:first-of-type { grid-column:1/-1; margin-block:0 14px; }
      & > div:first-of-type { grid-column:1;grid-row:3/5;min-width:0; }
      & > .ms-table-scroll { grid-column:2;grid-row:3;margin:0 0 18px; }
      & > p:last-of-type { grid-column:2;grid-row:4;margin:0; }
      & figure { margin-block-start:0; }
      & .ms-table-scroll td:first-child code { display:block; width:fit-content; }
    }
  }
  .pub-sr { position:absolute;clip-path:inset(50%);inline-size:1px;block-size:1px;overflow:hidden; }
  .pub-lab {
    --pad:clamp(12px,2cqi,20px);
    margin-block:22px; border:1px solid var(--ms-border);border-radius:var(--ms-radius);
    background:var(--ms-surface);color:var(--ms-ink);box-shadow:var(--ms-shadow);
    font:500 14px/1.5 var(--ms-font);font-variant-numeric:tabular-nums;
    scroll-margin-block-start:calc(var(--ms-header) + 24px);
  }
  .pub-lab :is(h4,dl,dt,dd,ol,li,button) {margin:0;}
  .pub-lab :is(h4,strong) {color:var(--ms-ink);font-weight:650;}
  .pub-lab h4 {font-size:15px;line-height:1.4;margin-block-end:8px;}
  .pub-lab :is(div,code,button) {overflow-wrap:anywhere;min-inline-size:0;}
  .pub-lab code,.pub-log li {font:500 13px/1.5 var(--ms-mono);color:var(--ms-ink);font-variant-ligatures:none;}
  .pub-lab button,.pub-lab summary {cursor:pointer;min-block-size:40px;scroll-margin-block:calc(var(--ms-header) + 18px) 16px;}
  .pub-lab button {color:var(--ms-ink);font:600 14px/1.3 var(--ms-font);padding:8px 12px;background:var(--ms-surface-raised);border:1px solid var(--ms-ink-muted);border-radius:var(--ms-inner);}
  .pub-tabs {display:flex;flex-wrap:wrap;gap:6px;padding:var(--pad);border-block-end:1px solid var(--ms-hairline);}
  .pub-tabs button {flex:auto;padding-inline:8px;color:var(--ms-ink-muted);border:1px solid transparent;background:none;}
  .pub-tabs button[aria-pressed=true] {background:var(--ms-accent-subtle);color:var(--ms-accent);border-color:currentColor;}
  .pub-lab button:hover {box-shadow:inset 0 0 0 1px currentColor;}
  .pub-lab :focus-visible {outline:2px solid var(--ms-accent);outline-offset:2px;}
  .pub-actions {display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:var(--pad);}
  .pub-actions button:first-child {background:var(--ms-accent);border-color:var(--ms-accent);color:var(--ms-on-accent);}
  .pub-actions button:last-child:not(:first-child) {margin-inline-start:auto;}
  .pub-actions [data-command=keys]::before {content:"⇄ " / "";}
  .pub-rule {padding:10px var(--pad);background:var(--ms-accent-subtle);color:var(--ms-accent);font-weight:600;text-wrap:pretty;}
  .pub-zones {display:grid;grid-template-columns:1fr 1.1fr 1fr;color:var(--ms-ink-muted);}
  .pub-store>div,.pub-manifest,.pub-machine,.pub-log {padding:var(--pad);}
  .pub-store>div+div,.pub-log {border-block-start:1px solid var(--ms-hairline);}
  .pub-manifest {border-inline:1px solid var(--ms-hairline);border-inline-start:2px solid var(--ms-accent);background:var(--ms-well);}
  .pub-row {display:grid;gap:2px;margin-block-start:8px;font-size:13px;}
  .pub-row+.pub-row {border-block-start:1px solid var(--ms-hairline);padding-block-start:8px;}
  .pub-row strong {color:var(--ms-warn);}
  .pub-row [data-reply=Confirmed],.pub-scan[data-clean=true] {color:var(--ms-ok);}
  .pub-scan,.pub-replay {margin-block-start:12px;font-size:13px;font-weight:600;}
  .pub-scan code {color:inherit;}
  .pub-machine dl>div {display:flex;flex-wrap:wrap;justify-content:space-between;column-gap:8px;padding-block:5px;}
  .pub-machine dd {font-weight:650;color:var(--ms-ink);}
  .pub-log {color:var(--ms-ink-muted);}
  .pub-log ol {padding:0;list-style:none;}
  .pub-log li {padding-block:3px;overflow-wrap:anywhere;}
  .pub-log details {margin-block-start:6px;}
  .pub-log summary {padding-block:9px;color:var(--ms-accent);}
  .pub-log code {display:block;overflow-wrap:anywhere;}
  @container publication (width < 680px) {
    .ms-table-scroll :is(table,tbody,tr,td) {display:block;}
    .ms-prose .ms-table-scroll thead {position:absolute;clip-path:inset(50%);inline-size:1px;block-size:1px;overflow:hidden;}
    .ms-prose .ms-table-scroll tr {padding-block:8px;border-block-start:1px solid var(--ms-border);}
    .ms-prose .ms-table-scroll td[data-column]:nth-child(n) {padding:4px 0;border:0;font-size:14px;}
    .ms-prose .ms-table-scroll td[data-column]::before {display:none;}
    #output-boundary .ms-table-scroll td[data-column]::before {display:block;content:attr(data-column);font-weight:650;}
    .pub-tabs {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;}
    .pub-tabs button:first-child {grid-column:1/-1;}
    .pub-lab button {font-size:13px;padding-inline:6px;}
    .pub-actions button:first-child {flex:1 0 100%;}
    .pub-actions button {flex:auto;}
    .pub-zones {grid-template-columns:1fr;}
    .pub-store {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));}
    .pub-store>div+div {border-block-start:0;border-inline-start:1px solid var(--ms-hairline);}
    .pub-manifest {border:0;border-block-start:2px solid var(--ms-accent);border-block-end:1px solid var(--ms-hairline);}
    .pub-machine dl>div {padding-block:2px;}
    .pub-lab code,.pub-log li {font-size:12px;}
    .pub-manifest .pub-row {grid-template-columns:minmax(0,1fr) auto;}
    .pub-manifest .pub-row strong {grid-column:2;grid-row:1/3;align-self:center;}
    .pub-manifest .pub-row code {grid-column:1;}
    .pub-manifest .pub-row span {grid-column:1;}
    .pub-rule {font-size:13px;}
    .ms-lesson-prose .ms-prose .ms-source-fold summary::before {font-size:15px;}
    .pub-row {font-size:12px;}
  }
  @container publication (width < 360px) {
    .pub-store {grid-template-columns:1fr;}
    .pub-store>div+div {border-inline:0;border-block-start:1px solid var(--ms-hairline);}
  }
  @media (forced-colors: active) {
    .pub-lab button {border-color:ButtonText;}
    .pub-tabs button[aria-pressed=true],.pub-actions button:first-child {
      forced-color-adjust:none;background:Highlight;color:HighlightText;border-color:Highlight;
    }
    .pub-lab :focus-visible {outline-color:CanvasText;}
    .pub-lab .pub-rule,.pub-lab summary,.ms-source-fold summary::before {
      forced-color-adjust:none;color:CanvasText;background:Canvas;
    }
    .pub-lab .pub-rule {border-block:1px solid CanvasText;}
    .pub-tabs button[aria-pressed=true],.pub-actions button:first-child {border-color:ButtonText;outline:1px solid ButtonText;outline-offset:-4px;}
    .pub-manifest {border-color:CanvasText;}
  }
}`
