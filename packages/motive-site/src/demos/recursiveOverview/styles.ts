export const styles = `
@scope ([data-lesson="recursive-systems/overview"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article { max-inline-size: 70rem; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 26px; }
  .ms-prose > section > :is(p,ul,ol), .ms-lesson-intro .ms-deck { max-inline-size: 72ch; line-height: 1.55; }
  .ms-prose > section + section {
    border-block-start: 1px solid var(--ms-hairline);
    margin-block-start: clamp(32px,4vw,52px); padding-block-start: clamp(24px,3vw,36px);
  }
  .ms-prose > section > h2 { max-inline-size: 46ch; font-size: clamp(22px,2vw,28px); line-height: 1.2; }
  .ms-prose :is(p,li) a { display: inline; padding-block: 3px; text-underline-offset: 3px; box-decoration-break: clone; }
  #definition-to-tree > p:first-of-type .ms-inline-code,
  #choose-the-boundary > p .ms-inline-code { white-space: nowrap; }
  @media (width < 520px) {
    .ms-pagination { flex-direction: column; align-items: stretch; }
    .ms-pagination a { inline-size: 100%; word-break: normal; overflow-wrap: normal; text-align: start; }
  }
  .ms-prose .ms-inline-code { padding-inline: .18em; font-variant-ligatures: none; }
  .ms-prose figure { max-inline-size: none; }
  .ms-prose figure .ms-code-scroll { overflow-x: auto; }
  .ms-prose figure .ms-code-scroll :is(pre,code,.ms-source) {
    white-space: pre; overflow-wrap: normal; inline-size: max-content; text-indent: 0; padding-inline-start: 0;
  }
  .ms-table-scroll { container: ro-table / inline-size; }
  .ms-table-scroll table { font-size: 14px; table-layout: fixed; }
  .ms-table-scroll :is(th,td) { min-inline-size: 0; }
  .ms-table-scroll thead .ms-inline-code { color: inherit; background: transparent; }
  .ms-table-scroll td:first-child { font-weight: 600; }
  .ms-table-scroll td a { display: inline-block; min-block-size: 24px; }
  #choose-the-boundary th:first-child { width: 18%; }
  #choose-the-boundary th:last-child { width: 30%; }
  #where-to-go-next th:first-child { width: 21%; }
  #where-to-go-next th:last-child { width: 35%; }
  #where-to-go-next td:last-child { line-height: 1.85; }
  #where-to-go-next td:last-child code {
    display: inline-block; max-inline-size: calc(100% - .5em); padding: .08em .35em; line-height: 1.4;
    background: var(--ms-well); border: 1px solid var(--ms-hairline); vertical-align: middle;
  }
  @container ro-table (width < 760px) {
    .ms-table-scroll table {
      display: block;
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,max(46%,300px)),1fr)); gap: 12px 24px; }
      & tr { display: block; border-block-start: 1px solid var(--ms-border); padding-block: 8px; }
      & td[data-column] { display: block; min-width: 0; padding: 4px 0; border: 0; }
      & td:first-child { font-size: 17px; }
      & td:first-child::before { display: none; }
      & td:not(:first-child)::before { display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 13px; font-weight: 570; }
    }
  }

  .ro-instrument {
    container: ro / inline-size;
    border: 1px solid var(--ms-hairline); background: var(--ms-surface); border-radius: var(--ms-radius);
    margin-block-start: 22px; font-size: 14px; line-height: 1.5; font-variant-numeric: tabular-nums;
    box-shadow: var(--ms-shadow);
  }
  .ro-instrument > * { --pad: clamp(12px, 2.4cqi, 22px); }
  .ro-instrument :is(small,code) { font-size: 13px; color: var(--ms-ink-muted); }
  .ro-instrument code { font: 500 12px/1.5 var(--ms-mono); font-variant-ligatures: none; }
  .ro-instrument [data-ink="active"] { color: var(--ms-accent); }
  .ro-instrument [data-ink="ok"] { color: var(--ms-ok); }
  .ro-instrument [data-ink="warn"] { color: var(--ms-warn); }
  .ro-instrument [data-ink="error"] { color: var(--ms-error); }
  .ro-bar, .ro-scenarios { display: grid; gap: 8px; }
  .ro-bar { padding: var(--pad); }
  .ro-scenarios { grid-template-columns: repeat(3,minmax(0,1fr)); }
  .ro-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .ro-progress { margin-inline-start: auto; }
  .ro-instrument button {
    min-block-size: 38px; padding: 7px 12px; color: var(--ms-ink); font: 560 14px/1.35 var(--ms-font);
    background: var(--ms-surface-raised); border: 1px solid var(--ms-border); border-radius: var(--ms-key);
    text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 16px);
  }
  .ro-instrument button:enabled:hover:not([aria-pressed="true"]) { border-color: var(--ms-accent); color: var(--ms-accent); }
  .ro-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .ro-instrument button[aria-pressed="true"] { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .ro-scenarios button[aria-pressed="true"]::before { content: "✓ " / ""; }
  .ro-split { display: grid; grid-template-columns: minmax(0, 45fr) minmax(0, 55fr); border-block: 1px solid var(--ms-hairline); }
  .ro-split > div { padding: var(--pad); }
  .ro-split h3 { font: 620 18px/1.3 var(--ms-font); margin: 0 0 14px; }
  .ro-definition { background: var(--ms-well); border-inline-end: 1px solid var(--ms-hairline); }
  .ro-graph { --state-pad: 9px; position: relative; display: grid; grid-template-columns: minmax(0,1fr); gap: 18px; margin-block-end: 12px; }
  .ro-state, .ro-root { margin-inline-end: 52px; }
  .ro-graph .ro-root { color: var(--ms-ink); font-size: 14px; text-align: center; }
  .ro-state, .ro-node {
    position: relative; display: grid; gap: 2px; padding: 9px 12px; border: 1px solid var(--ms-border);
    border-radius: var(--ms-inner); background: var(--ms-surface-raised);
  }
  .ro-state { text-align: center; text-wrap: balance; padding-block: var(--state-pad); }
  .ro-state::before { content: "↓" / ""; position: absolute; inset: -20px 0 auto; color: var(--ms-ink-muted); line-height: 18px; }
  .ro-state[aria-current] { background: var(--ms-accent-subtle); border-color: var(--ms-accent); color: var(--ms-accent); }
  .ro-state[aria-current] strong::before { content: "▸ " / ""; }
  /* From just past the 8-character root label to the midpoint of Delegating. */
  .ro-loop {
    position: absolute; grid-area: 1 / 1 / 4 / 2; font: 500 14px/1.5 var(--ms-mono);
    inset: .75em 0 calc(.75em + 11px + var(--state-pad)) calc(50% - 26px + 4ch + 8px);
    color: var(--ms-accent); pointer-events: none;
  }
  .ro-loop svg { position: absolute; inline-size: calc(100% - 12px); overflow: visible; stroke-width: 1.5; stroke-linecap: square; }
  .ro-outgoing { transform: translate(100%,100%); }
  .ro-loop code {
    position: absolute; writing-mode: vertical-rl; inset: 50% 12px auto auto; transform: translate(50%,-50%);
    white-space: nowrap; background: var(--ms-well); padding-inline: 5px; color: inherit;
  }
  .ro-tree { --indent: clamp(10px,3cqi,28px); }
  .ro-node { margin-block-end: 12px; }
  .ro-node[data-depth="1"] { margin-inline-start: var(--indent); }
  .ro-node[data-depth="2"] { margin-inline-start: calc(2 * var(--indent)); }
  .ro-node + :is([data-depth],.ro-refusal)::before {
    content:""; position: absolute; inset: -13px 100% auto auto; inline-size: calc(var(--indent) / 2);
    block-size: 32px; border-inline-start: 1px solid var(--ms-ink-muted); border-block-end: 1px solid var(--ms-ink-muted);
    border-end-start-radius: 6px;
  }
  .ro-line, .ro-fields, .ro-counts, .ro-result { display: flex; gap: 4px 16px; flex-wrap: wrap; align-items: baseline; }
  .ro-line { justify-content: space-between; font-weight: 600; }
  .ro-refusal {
    position: relative; margin-inline-start: calc(3 * var(--indent)); border: 1px dashed currentColor; border-radius: var(--ms-inner); padding: 10px;
  }
  .ro-node + .ro-refusal::before { border-style: none none dashed dashed; border-color: currentColor; }
  .ro-refusal .ro-fields { margin-block: 6px; }
  .ro-refusal > code { display: block; white-space: pre-wrap; color: inherit; }
  .ro-status { padding: 14px var(--pad); }
  .ro-counts { color: var(--ms-ink-muted); }
  .ro-counts b { color: var(--ms-ink); margin-inline-start: 4px; }
  .ro-result { margin-block-start: 8px; gap: 4px 10px; }
  .ro-result code { font-size: 13px; }
  @container ro (width < 710px) {
    .ro-split { grid-template-columns: minmax(0,1fr); }
    .ro-definition { border: 0; border-block-end: 1px solid var(--ms-hairline); }
    .ro-instrument button { padding-inline: 6px; font-size: 13px; }
  }
  @container ro (width < 520px) {
    .ro-scenarios { grid-template-columns: minmax(0,1fr); }
    .ro-controls button { flex: 1 0 auto; }
    .ro-progress { flex-basis: 100%; }
    .ro-graph { --state-pad: 8px; }
    .ro-state, .ro-node { padding-inline: 8px; }
    .ro-counts { display: grid; }
    .ro-counts span { display: flex; justify-content: space-between; }
  }
  @container ro (width < 360px) {
    .ro-refusal { padding-inline: 6px; }
    .ro-refusal > code { font-size: 11px; white-space: pre-line; }
  }
  @media (forced-colors: active) {
    .ro-instrument, .ro-instrument :is([data-ink],code,small,button,.ro-node,.ro-state,.ro-definition) {
      color: CanvasText; background: Canvas; border-color: CanvasText;
    }
    .ro-loop { color: CanvasText; }
    .ro-instrument button:focus-visible { outline-color: CanvasText; }
    .ro-instrument button[aria-pressed="true"], .ro-instrument .ro-state[aria-current], .ro-instrument .ro-state[aria-current] code {
      forced-color-adjust: none; background: SelectedItem; color: SelectedItemText; border-color: SelectedItem;
    }
  }
}
`
