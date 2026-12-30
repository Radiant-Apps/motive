export const styles = `
@scope ([data-lesson="resource-boundaries/providers-and-requirement-closure"]) {
  .ms-lesson-article { --ms-measure: 47.5rem; max-inline-size: 62rem; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 26px; }
  .ms-prose > section > :is(p,ol,ul) { line-height: 1.6; max-inline-size: 69ch; }
  .ms-prose h2 { text-wrap: balance; line-height: 1.23; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; padding-inline: .13em; box-decoration-break: slice; }
  .ms-lesson-prose .ms-inline-code[data-long-identifier] wbr { display:none; }
  :scope[data-polarity="dark"] :is(.pc-inactive,.ms-source-fold summary span) {
    color: color-mix(in srgb, var(--ms-ink-muted) 75%, var(--ms-ink));
  }
  .ms-prose .ms-table-scroll table { table-layout: fixed; font-variant-numeric: tabular-nums lining-nums; }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) { min-width: 0; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold) { max-inline-size:none; }
  #provider-boundary th:first-child { width: 21%; }
  #cross-root-access-and-slots th:first-child { width: 28%; }
  #provider-boundary th:nth-child(2) { width: 19%; }
  .ms-table-scroll :is(th,td) .ms-inline-code { background: transparent; padding: 0; }
  .ms-table-scroll th { text-wrap: balance; }
  .pc-lab {
    container: closure / inline-size; scroll-margin-block-start:var(--ms-header); margin-block: 24px 32px; border: 1px solid var(--ms-border);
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
  .pc-select > strong, .pc-outcome span, .pc-field dt { color: var(--ms-ink-muted); font-size: 13px; font-weight: 530; }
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
  :scope[data-polarity="dark"] .pc-lab button[aria-pressed="true"] {
    background: oklch(38% .108 255); color: oklch(98% .015 255); border-color: var(--ms-accent); box-shadow:inset 0 0 0 1px var(--ms-accent);
  }
  @media (forced-colors: none) {
    .pc-lab button[aria-pressed="false"]:enabled:hover {
      border-color:var(--ms-ink); background:color-mix(in srgb, var(--ms-surface-raised) 94%, var(--ms-ink));
    }
  }
  .pc-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .pc-read { background:var(--ms-well); border-block:1px solid var(--ms-hairline); padding-block: var(--pad); }
  .pc-placement { display:grid; grid-template-rows:auto 1fr; min-block-size: 29em; padding-inline:0; }
  .pc-placement .pc-controls { padding-inline:var(--pad); }
  .pc-diagram {
    display:grid; align-content:center; gap:10px; background:var(--ms-well);
    padding:12px var(--pad); border-block-start:1px solid var(--ms-hairline);
  }
  .pc-tree { display:grid; justify-items:center; }
  .pc-detail { text-align:center; }
  .pc-lab .pc-arrow { font: 550 1.25em/1 var(--ms-font); }
  .pc-node code > span:has(.pc-arrow) { font:inherit; }
  .pc-branches { display:grid; position:relative; grid-template-columns: repeat(2,minmax(0,1fr)); width:100%; padding-block-start:24px; }
  .pc-node { display:grid; position:relative; justify-items:center; text-align:center; padding-inline: 4px; gap:4px; }
  .pc-tree > .pc-node { display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap: 5px 8px; padding-block-end:4px; }
  .pc-tree > .pc-node strong { flex-basis:100%; }
  .pc-node code {
    display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap: 2px 8px;
    border:1px solid var(--ms-border); border-radius: 16px; padding:3px 9px; background:var(--ms-surface);
  }
  .pc-node span { font: 560 12px/1.4 var(--ms-font); }
  .pc-node .pc-winner { background:var(--ms-ok-soft); color:var(--ms-ok); border-color:currentColor; font-weight:650; }
  .pc-inactive { color:var(--ms-ink-muted); }
  .pc-inactive code { border-style:dashed; background:transparent; }
  .pc-node .pc-consumer { color:var(--ms-accent); background:var(--ms-accent-subtle); border-radius:var(--ms-inner); }
  .pc-node [data-issue] { color:var(--ms-error); background:var(--ms-error-soft); border-color:currentColor; }
  .pc-node [data-issue="Ambiguous"] { color:var(--ms-warn); background:var(--ms-warn-soft); }
  .pc-node [data-issue] span { font-weight:650; }
  .pc-branches .pc-node { align-content: start; }
  .pc-branches::before, .pc-branches::after {
    content: ""; position:absolute; inset-block-start:0; inset-inline-start:50%;
    height:10px; border-inline-start:1px solid var(--ms-ink-muted);
  }
  .pc-branches::after {
    inset-block-start:10px; inset-inline:25%; border-block-start:1px solid var(--ms-ink-muted); border-inline-end:1px solid var(--ms-ink-muted);
  }
  .pc-branches:has(> :only-child) { grid-template-columns:1fr; }
  .pc-branches:has(> :only-child)::before { height:20px; }
  .pc-branches:has(> :only-child)::after { content:none; }
  .pc-gates { display:grid; grid-template-columns: minmax(0,1.25fr) minmax(0,1fr); gap:var(--pad); }
  .pc-gate h4 { display:flex; align-items:baseline; gap:10px; margin:0 0 10px; font-size:14px; letter-spacing:normal; word-spacing:.08em; }
  .pc-gate h4 code { font-weight:650; }
  .pc-gate h4 span { font-size:12px; letter-spacing:.025em; color:var(--ms-ink-muted); }
  .pc-gate + .pc-gate { border-inline-start:1px solid var(--ms-border); padding-inline-start:var(--pad); }
  .pc-gate[data-skipped], .pc-gate[data-skipped] h4 { color:var(--ms-ink-muted); }
  .pc-gate .pc-field { grid-template-columns: 106px minmax(0,1fr); }
  .pc-gate :is([data-field="Policy returned"],[data-field="Result"]) code { color:var(--ms-ok); font-weight:650; }
  .pc-gates:has([data-skipped]) [data-field="Policy returned"] code,
  .pc-gate [data-open="false"] [data-field="Result"] code { color:var(--ms-error); }
  dl.pc-read, .pc-read dl { margin:0; display:grid; gap:6px; }
  .pc-field { display:grid; grid-template-columns: minmax(0,1fr) minmax(0,1.4fr); align-items:baseline; gap: 2px 12px; }
  .pc-field dd { margin:0; }
  .pc-field:is([data-result="OK"],[data-result="[] · Closed"],[data-result="Succeeded"],[data-result="Started"]) code { color:var(--ms-ok); }
  .pc-field[data-result="Failed"] code { color:var(--ms-error); }
  .pc-field:is([data-result="Not run"],[data-result="Unavailable"]) code { color:var(--ms-ink-muted); }
  .pc-outcome { display:grid; padding-block:var(--pad); }
  .pc-outcome[data-tone=ok] strong { color:var(--ms-ok); }
  .pc-outcome[data-tone=error] strong { color:var(--ms-error); }

  @container closure (width >= 600px) {
    .pc-select:is([aria-label="Pool root state"],[aria-label="Access policy"]) > div {
      display:grid; grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  @container closure (width < 600px) {
    .pc-select { grid-template-columns: minmax(0,1fr); }
    .pc-select[aria-label="Placement"] > div { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .pc-select button { flex: 1 1 auto; max-inline-size:100%; }
    .pc-select[aria-label="Access policy"] > div { display:grid; grid-auto-rows:1fr; }
    .pc-placement { min-block-size: 31em; }
    .pc-diagram { padding-block: 8px; gap:6px; }
    .pc-tree:has(.pc-branches > :only-child) .pc-node { gap: 10px; }
    .pc-branches:has(> :only-child) { padding-block-start: 44px; }
    .pc-branches:has(> :only-child)::before { height: 38px; }
    .pc-branches .pc-consumer { padding-inline: 7px; }
    .pc-branches [data-issue] { flex-direction:column; }
    .pc-field { grid-template-columns: minmax(0,1.55fr) minmax(0,1fr); }
    .pc-field code, .pc-lab .pc-detail { font-size:12px; }
    .pc-gate dl { gap:4px; }
    .pc-select[aria-label="Placement"] button { min-block-size: 36px; padding: 6px; }
    .pc-controls { gap: 8px; padding-block: 10px; }
    .pc-gates { grid-template-columns:minmax(0,1fr); gap:10px; }
    .pc-gate + .pc-gate { border-inline-start:0; padding-inline-start:0; border-block-start:1px solid var(--ms-border); padding-block-start:10px; }
    .pc-gate h4 { margin-block-end:6px; }
    .pc-branches .pc-node { padding-inline:0; }
    .pc-node code { font-size:12px; }
    .pc-node code:has(.pc-arrow) { padding-inline:4px; }
  }
  @container closure (340px <= width < 600px) {
    .pc-select[aria-label="Bind target"] { grid-template-columns: auto minmax(0,1fr); }
    .pc-select[aria-label="Bind target"] button { padding-inline: 5px; }
  }
  @media (forced-colors:active) {
    .ms-lesson-article { --ms-accent:CanvasText; }
    :scope :is(.ms-lesson-article,.ms-doc-section) a[href] { forced-color-adjust:none; color:LinkText; background:Canvas; text-decoration:underline; text-underline-offset:.18em; }
    :scope .ms-doc-section a[aria-current] { color:HighlightText; background:Highlight; border-color:Highlight; font-weight:700; }
    :scope :is(.pc-lab,.ms-code-frame) button { forced-color-adjust:none; color:ButtonText; background:ButtonFace; border-color:ButtonText; box-shadow:none; }
    :scope:is([data-polarity]) .pc-lab button[aria-pressed="true"] {
      color:HighlightText; background:Highlight; border-color:HighlightText; text-decoration:underline; box-shadow:none;
    }
    :scope :is(button,a):focus-visible { outline:3px solid CanvasText; outline-offset:2px; }
    .pc-node :is(.pc-winner,[data-issue]) { border:2px solid CanvasText; }
  }
  @media (prefers-reduced-motion:reduce) { .pc-lab button { transition:none; } }
}
`
