export const styles = `
@scope ([data-lesson="resource-boundaries/providers-and-requirement-closure"]) {
  .ms-lesson-article { --ms-measure: 47.5rem; max-inline-size: 62rem; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 26px; }
  .ms-prose > section > :is(p,ol,ul) { line-height: 1.6; max-inline-size: 69ch; }
  .ms-prose h2 { text-wrap: balance; line-height: 1.23; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; padding-inline: .13em; box-decoration-break: slice; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; font-variant-numeric: tabular-nums lining-nums; }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) { min-width: 0; overflow-wrap: anywhere; }
  .ms-table-scroll th:first-child { width: 21%; }
  .ms-table-scroll th:nth-child(2) { width: 19%; }
  .ms-table-scroll td .ms-inline-code { background: transparent; padding: 0; }
  .ms-table-scroll th { text-wrap: balance; }
  .pc-lab {
    container: closure / inline-size; margin-block: 24px 32px; border: 1px solid var(--ms-border);
    background: var(--ms-surface); color: var(--ms-ink); border-radius: var(--ms-radius);
    font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums lining-nums;
    overflow-wrap: anywhere; box-shadow: var(--ms-shadow);
  }
  .pc-lab > * { --pad: clamp(12px, 3cqi, 22px); padding-inline: var(--pad); }
  .pc-lab h3 { font-size: clamp(17px, 3.2cqi, 21px); line-height: 1.27; margin: 0; padding-block-start: var(--pad); text-wrap: balance; }
  .pc-lab code { font: 500 13px/1.45 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums; white-space: pre-wrap; }
  .pc-controls { display: grid; gap: 12px; padding-block: 16px var(--pad); }
  .pc-select { display:grid; grid-template-columns: 108px minmax(0,1fr); align-items: first baseline; gap: 6px; }
  .pc-select > div { display:flex; gap:6px; flex-wrap:wrap; }
  .pc-select > strong, .pc-action span, .pc-field dt { color: var(--ms-ink-muted); font-size: 13px; font-weight: 530; }
  .pc-lab button {
    padding: 8px 10px; min-block-size: 40px; min-inline-size: 32px; cursor:pointer; flex:1 0 auto;
    border-radius: var(--ms-inner); border: 1px solid var(--ms-ink-muted); font-weight: 550;
    line-height: 1.25; background: var(--ms-surface-raised); color: var(--ms-ink);
    scroll-margin-block: calc(var(--ms-header) + 16px); text-wrap: balance;
  }
  .pc-select[aria-label="Placement"] > div { display:grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .pc-lab button[aria-pressed="true"] {
    background: var(--ms-accent-subtle); color: var(--ms-accent);
    border-color: currentColor; box-shadow: inset 0 0 0 1px currentColor; font-weight: 660;
  }
  .pc-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .pc-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .pc-read { background:var(--ms-well); border-block:1px solid var(--ms-hairline); padding-block: var(--pad); }
  .pc-tree { display: grid; justify-items:center; margin-block-end:16px; }
  .pc-branches { display:grid; grid-template-columns: repeat(2,minmax(0,1fr)); width:100%; }
  .pc-node { display:grid; position:relative; justify-items:center; text-align:center; padding-inline: 4px; }
  .pc-node code { color:var(--ms-accent); }
  .pc-branches .pc-node { padding-block-start: 24px; align-content: start; }
  .pc-branches .pc-node::before, .pc-branches .pc-node::after {
    content: ""; position:absolute; inset-block-start: 0; inset-inline-start: 50%;
    width: 50%; height: 10px; border-block-end:1px solid var(--ms-ink-muted); border-inline-end:1px solid var(--ms-ink-muted);
  }
  .pc-branches .pc-node + .pc-node::before { inset-inline-start:0; border-inline-end:0; }
  .pc-branches .pc-node::after { inset-block-start:11px; width:0; border-block-end:0; }
  .pc-read dl { margin:0; display:grid; gap:6px; }
  .pc-field { display:grid; grid-template-columns: minmax(0,1fr) minmax(0,1.4fr); align-items:baseline; gap: 2px 12px; }
  .pc-field dd { margin:0; }
  .pc-field[data-field="register"] code { color:var(--ms-ok); }
  .pc-action { display:flex; align-items:center; gap:12px 20px; flex-wrap:wrap; padding-block:var(--pad); }
  .pc-action button { transition: none; background:var(--ms-accent); color:var(--ms-on-accent); border-color:transparent; flex:0 1 auto; padding: 12px 16px; }
  .pc-action button:disabled { background:var(--ms-well); color:var(--ms-ink); border:1px dashed; cursor:default; }
  .pc-action div { display:grid; flex:1 1 16rem; }
  .pc-action [data-tone=ok] strong { color:var(--ms-ok); }
  .pc-action [data-tone=error] strong { color:var(--ms-error); }
  .pc-lab details { padding-block-end: 12px; }
  .pc-lab summary { padding-block: 7px; cursor:pointer; }
  @container closure (width < 600px) {
    .pc-select { grid-template-columns: minmax(0,1fr); }
    .pc-select[aria-label="Placement"] > div { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .pc-select button { flex: 1 1 auto; max-inline-size:100%; }
    .pc-field { grid-template-columns: minmax(0,1fr) minmax(0,1fr); }
    [data-explorable="provider-placement"] .pc-field { display:flex; flex-wrap:wrap; justify-content:space-between; }
    .pc-field[data-field="chart.resourceRequirements"] code { white-space:normal; }
    .pc-read dl { gap: 4px; }
    .pc-tree { margin-block-end: 10px; }
    .pc-select[aria-label="Placement"] button { min-block-size: 36px; padding: 6px; }
    .pc-controls { gap: 8px; padding-block: 10px; }
    .pc-lab details { padding-block-end: 6px; }
    .pc-lab summary { padding-block: 4px; }
    .pc-node code { font-size:12px; }
    .pc-action button { width:100%; }
  }
  @media (forced-colors:active) {
    .pc-lab button { border-color:ButtonText; }
    .pc-lab button[aria-pressed="true"] { outline:1px solid ButtonText; text-decoration:underline; }
    .pc-lab button:focus-visible { outline: 3px solid Highlight; }
  }
  @media (prefers-reduced-motion:reduce) { .pc-lab button { transition:none; } }
}
`
