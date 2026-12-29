export const styles = `@layer site-components {
 @scope ([data-lesson="observability/inspect-an-instance"]) {
  .ms-lesson-article { max-inline-size: 1000px; }
  @media (width >= 1024px) {
    .ms-lesson-article { margin-inline-start:0; }
  }
  .ms-lesson-intro .ms-deck { text-wrap:balance; }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: clamp(40px,5vw,72px); padding-block-start: clamp(24px,3vw,40px); }
  .ms-lesson-prose .ms-prose > section > h2 { font-size:clamp(21px,2.1vw,28px); max-inline-size:43ch; text-wrap:balance; }
  .ms-lesson-prose .ms-prose :is(p,ol,ul) { line-height:1.62; max-inline-size:72ch; }
  #parked-and-cold-inspection :is(p,li) a { padding-block:2px; box-decoration-break:clone; }
  .ms-lesson-prose .ms-prose li + li { margin-block-start:.85em; }
  .ms-lesson-prose .ms-prose li::marker { color:var(--ms-accent); font-weight:600; }
  .ms-lesson-prose .ms-prose :is(ul,ol) { padding-inline-start:1.25em; }
  .ms-lesson-prose .ms-prose li li {font-size:.93em;}
  .ms-lesson-prose .ms-table-scroll { margin-block:1.8em; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-width:0; overflow-wrap:normal; }
  .ms-lesson-prose .ms-table-scroll td:first-child {font-weight:560;}
  .ms-lesson-prose .ms-table-scroll td:last-child {width:40%;}
  :scope .ms-lesson-prose .ms-prose .ms-inline-code { overflow-wrap:normal; word-break:normal; }
  .ms-lesson-prose figure .ms-code-scroll { white-space:pre; overflow-x:auto; font-variant-ligatures:none; }
  .ms-lesson-prose figure .ms-code-scroll pre { min-inline-size:100%; inline-size:max-content; white-space:pre; overflow-x:auto; font-variant-ligatures:none; }
  .ms-lesson-prose figure .ms-code-line .ms-source { white-space:pre; overflow-wrap:normal; }
  .ii-panel {
    --pad:clamp(14px,2vw,22px);
    container:ii / inline-size;
    background:var(--ms-surface); border:1px solid var(--ms-hairline);
    border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
    margin-block:1.75rem; font-size:15px; line-height:1.5;
    font-variant-numeric:tabular-nums lining-nums; overflow-wrap:normal;
  }
  .ii-bar { display:flex; align-items:center; gap:5px 18px; padding:10px var(--pad); flex-wrap:wrap; }
  .ii-bar h3 { font-size:19px; }
  .ii-bar code { font-size:13px; color:var(--ms-ink-muted); }
  .ii-panel button {
    border:1px solid var(--ms-border); border-radius:var(--ms-key); min-block-size:44px;
    padding:7px 8px; box-shadow:var(--ms-key-shadow); color:var(--ms-ink);
    font:560 14px/1.4 var(--ms-font); background:var(--ms-surface-raised); text-wrap:balance;
    scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .ii-panel button[data-command="Reset"] {margin-inline-start:auto; background:none; color:var(--ms-ink-muted); border-color:transparent; box-shadow:none;}
  .ii-panel button:disabled {color:var(--ms-ink-muted); background:var(--ms-well); box-shadow:none; border:1px dashed var(--ms-hairline);}
  .ii-panel button:enabled[data-primary] {color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent);}
  .ii-panel button:enabled:is(:hover,:focus-visible) {color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:var(--ms-accent);}
  .ii-actions { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:8px; padding:var(--pad); border-block:1px solid var(--ms-hairline); background:var(--ms-well); }
  .ii-grid { display:grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .ii-grid > div { min-width:0; padding:13px var(--pad); }
  .ii-grid > div:nth-child(even) {border-inline-start:1px solid var(--ms-hairline);}
  .ii-grid > div:nth-child(n+3) {border-block-start:1px solid var(--ms-hairline);}
  .ii-grid > div[data-probe] {background:var(--ms-accent-subtle); box-shadow:inset 3px 0 var(--ms-accent);}
  .ii-grid dt,.ii-grid pre {white-space:pre-wrap; overflow-wrap:anywhere;}
  .ii-grid dt {color:var(--ms-ink-muted); font:500 13px/1.6 var(--ms-mono); font-variant-ligatures:none;}
  .ii-grid pre {margin-block-start:4px; font:550 14px/1.55 var(--ms-mono); font-variant-ligatures:none;}
  @media (width < 900px) {
    [data-explorable="parked-fence"] .ii-grid {grid-template-columns:minmax(0,1fr);}
    [data-explorable="parked-fence"] .ii-grid > div:nth-child(even) {border-inline-start:0;}
    [data-explorable="parked-fence"] .ii-grid > div + div {border-block-start:1px solid var(--ms-hairline);}
  }
  .ii-grid [data-ink=warn] {color:var(--ms-warn);}
  .ii-grid [data-ink=ok] {color:var(--ms-ok);}
  .ii-grid [data-ink=error] {color:var(--ms-error);}
  .ii-grid [data-ink=muted] {color:var(--ms-ink-muted);}
  @container ii (width < 880px) {
    .ii-grid pre {font-size:13px;}
    .ii-grid dt {font-size:12px;}
  }
  @container ii (width < 760px) {
    .ii-actions:has(:nth-child(4)) {grid-template-columns:repeat(2,minmax(0,1fr)); grid-auto-flow:row;}
  }
  @container ii (width < 640px) {
    .ii-grid {grid-template-columns:minmax(0,1fr);}
    .ii-grid > div {padding-block:10px;}
    .ii-grid > div:nth-child(even) {border-inline-start:0;}
    .ii-grid > div + div {border-block-start:1px solid var(--ms-hairline);}
    .ii-actions {grid-auto-flow:row; grid-template-columns:repeat(2,minmax(0,1fr));}
    .ii-actions button[data-command="Resume"] {grid-column:1/-1;}
    .ii-actions button {font-size:13px;}
  }
  @container ii (width < 390px) {
    .ii-bar code {order:1; width:100%; margin-block-start:-6px;}
  }
  @media (width <= 520px) {
    :scope .ms-lesson-article { padding-block-start:20px; }
    :scope .ms-lesson-article .ms-lesson-prose { margin-block-start:24px; }
  }
  @media (width < 360px) {
    :scope .ms-lesson-prose .ms-prose .ms-inline-code { font-size:.84em; }
    :scope .ms-lesson-prose .ms-table-scroll .ms-inline-code { padding-inline:.18em; }
  }
  @media (width < 560px) {
    .ms-lesson-prose .ms-table-scroll td:last-child {width:auto;}
    .ms-lesson-prose .ms-prose :is(ul,ol) {padding-inline-start:1.1em;}
    .ms-lesson-prose .ms-prose li ul {padding-inline-start:.8em;}
  }
 }
}`
