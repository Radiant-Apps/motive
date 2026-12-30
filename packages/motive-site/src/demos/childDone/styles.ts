export const styles = `
@scope ([data-lesson="child-charts/child-done"]) {
  .ms-lesson-article { --ms-measure: 66ch; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 880px; }
  .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,ul) {
    max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty;
  }
  .ms-prose h2 { text-wrap: balance; line-height: 1.23; letter-spacing: -.015em; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-prose p code[data-short-code] { display: inline-block; max-inline-size: 100%; padding-block: 0; }
  .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-prose figure .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-table-scroll { container: handoffTable / inline-size; }
  .ms-table-scroll :is(td,th):nth-child(n) { min-inline-size: 0; line-height: 1.55; overflow-wrap: anywhere; }
  .ms-table-scroll th { color: var(--ms-ink); background: var(--ms-well); }
  .ms-table-scroll td:first-child { font-weight: 650; }
  .ms-table-scroll td code { padding: 0; background: transparent; }
  @container handoffTable (width < 690px) {
    .ms-table-scroll table { display: block; }
    .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; clip-path: inset(50%); overflow: hidden; }
    .ms-table-scroll tbody { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,200px),1fr)); gap: 16px; }
    .ms-table-scroll tr { display: grid; align-content: start; border-block-start: 1px solid var(--ms-border); }
    .ms-table-scroll td[data-column] { display: block; padding: 6px 0; border: 0; font-size: 14px; }
    .ms-table-scroll td:first-child { font-size: 16px; }
    .ms-table-scroll td:first-child::before { display: none; }
    .ms-table-scroll td:not(:first-child)::before { display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font: 560 13px/1.5 var(--ms-font); }
  }
  .hd-lab {
    container: handoff / inline-size; --pad: clamp(12px,2.4cqi,20px);
    margin-block: 24px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); box-shadow: var(--ms-shadow); color: var(--ms-ink);
    font: 500 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .hd-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .hd-lab code { font: 500 13px/1.5 var(--ms-mono); }
  .hd-lab strong { font-weight: 680; }
  .hd-controls { display: grid; gap: 12px; padding: var(--pad); }
  .hd-options, .hd-presets, .hd-actions, .hd-label, .hd-replay { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .hd-lab button {
    transition: none; min-block-size: 40px; padding: 7px 12px; border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-key); background: var(--ms-surface-raised); color: var(--ms-ink);
    font: 570 14px/1.35 var(--ms-font); text-wrap: balance; cursor: pointer;
    scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .hd-options button { flex: 1 1 auto; }
  .hd-presets { margin-block: 6px 10px; }
  .hd-presets button { min-block-size: 32px; font-size: 13px; border-radius: 22px; }
  .hd-lab button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-style: dashed; cursor: default; }
  .hd-lab button[aria-pressed=true] {
    color: var(--ms-accent); background: var(--ms-accent-subtle); border: 1px solid currentColor; box-shadow: inset 0 0 0 1px currentColor;
  }
  .hd-actions button:is([data-command=render],[data-command=deliver]):enabled {
    color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
  }
  .hd-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .hd-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .hd-actions button:last-child { margin-inline-start: auto; }
  .hd-code { display: block; white-space: pre-wrap; font-variant-ligatures: none; }
  .hd-code > span { display: block; padding-inline-start: 2ch; text-indent: -2ch; }
  .hd-controls .hd-code { display: grid; align-content: center; min-block-size: 3em; padding-inline-start: 12px; border-inline-start: 3px solid var(--ms-accent); }
  .hd-stage > *, .hd-shapes .hd-code { border-block-start: 1px solid var(--ms-border); padding: var(--pad); }
  .hd-rail { display: grid; grid-template-columns: repeat(3,1fr); background: var(--ms-well); }
  .hd-rail > div { display: grid; position: relative; justify-items: center; text-align: center; gap: 4px; color: var(--ms-ink-muted); }
  .hd-rail > div::before { content: ""; inline-size: 14px; aspect-ratio: 1; border: 2px solid; border-radius: 50%; margin-block-end: 3px; }
  .hd-rail > div + div::after { content: ""; position: absolute; top: 6px; right: calc(50% + 12px); width: calc(100% - 24px); border-block-start: 2px dotted; }
  .hd-rail [data-lit=true] { color: var(--ms-accent); }
  .hd-rail [data-lit=true]::before { background: currentColor; outline: 1px solid; outline-offset: 2px; }
  .hd-rail [data-lit=true]::after { border-block-start-style: solid; }
  .hd-rail code { font-size: 12px; }
  .hd-replay { color: var(--ms-warn); background: var(--ms-warn-soft); gap: 4px 14px; }
  .hd-pair, .hd-output { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); padding: 0; }
  .hd-pair > div { padding: var(--pad); }
  .hd-pair > div + div { border-inline-start: 1px solid var(--ms-border); }
  .hd-label { justify-content: space-between; }
  .hd-label:first-child strong { font-size: 17px; }
  .hd-label:first-child code, .hd-sub, .hd-ledger { color: var(--ms-ink-muted); }
  .hd-route { display: flex; align-items: center; gap: 8px; margin-block: 14px 8px; }
  .hd-route [data-active] { border: 1px solid var(--ms-ink-muted); padding: 6px 10px; border-radius: var(--ms-key); font: 550 13px/1.4 var(--ms-mono); }
  .hd-route [data-active=true] { background: var(--ms-accent-subtle); color: var(--ms-accent); border: 2px solid; padding: 5px 9px; }
  .hd-route [data-active=true]::before { content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: currentColor; margin-inline-end: 6px; }
  [data-detached=true] .hd-route [data-active=true] { border-style: dashed; color: var(--ms-ink-muted); background: transparent; }
  .hd-arrow { font: 500 14px/1 var(--ms-font); }
  .hd-edge[data-fired=true], .hd-output strong, .hd-sub strong { color: var(--ms-accent); font-weight: 660; }
  .hd-sub { font-size: 13px; }
  .hd-output { background: var(--ms-well); padding: var(--pad); gap: 10px; align-items: center; }
  .hd-output > div { display: grid; gap: 3px; }
  .hd-previous { grid-column: 1/-1; }
  .hd-ledger { display: grid; gap: 5px; font-size: 13px; }
  .hd-ledger > div { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
  .hd-ledger > div:last-child { color: var(--ms-ink); }
  .hd-shapes h3 { margin: 0; padding: var(--pad) var(--pad) 12px; font-size: 19px; }
  .hd-shapes .hd-options { padding: 0 var(--pad) var(--pad); }
  .hd-shapes .hd-code { padding: var(--pad); }
  .hd-check { display: flex; gap: 10px 24px; flex-wrap: wrap; padding: var(--pad); background: var(--ms-well); }
  .hd-check > div { display: grid; flex: auto; gap: 4px; }
  .hd-check[data-present=true] strong { color: var(--ms-accent); }
  .hd-check[data-present=false] strong { color: var(--ms-ink-muted); font-weight: 500; }
  .hd-check[data-present=true] { border-inline-start: 3px solid var(--ms-accent); padding-inline-start: calc(var(--pad) - 3px); }
  @container handoff (width < 650px) {
    .hd-lab button { font-size: 13px; padding-inline: 8px; }
    .hd-actions button { flex: auto; }
    .hd-pair { grid-template-columns: 1fr; }
    .hd-pair > div + div { border-inline-start: none; border-block-start: 1px solid var(--ms-border); }
    .hd-rail { grid-template-columns: 1fr; gap: 12px; }
    .hd-rail > div { grid-template-columns: 14px 1fr auto; align-items: center; justify-items: start; text-align: start; gap: 2px 12px; }
    .hd-rail > div::before { grid-row: 1/-1; margin-block: 0; }
    .hd-rail > div + div::after { right: auto; top: auto; left: 6px; bottom: calc(50% + 10px); width: 0; height: calc(100% - 8px); border: none; border-inline-start: 2px dotted; }
    .hd-rail > div + div[data-lit=true]::after { border-inline-start-style: solid; }
    .hd-check > div { grid-template-columns: 14ch 1fr; flex-basis: 100%; }
  }
  @container handoff (width < 480px) {
    .hd-output { grid-template-columns: 1fr; }
    .hd-controls { gap: 10px; }
    .hd-sub code[title] { white-space: nowrap; }
    .hd-sub > code:first-child:not([title]) { display: block; }
    .hd-options, .hd-actions { align-items: stretch; }
    .hd-options, .hd-actions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 6px; }
    .hd-controls .hd-options { grid-template-columns: repeat(3,minmax(0,1fr)); }
    .hd-controls .hd-options button { padding-inline: 5px; font-size: 12px; }
    .hd-actions button:last-child { margin: 0; }
    .hd-presets button { flex-grow: 1; }
    .hd-lab code { font-size: 12px; }
    .hd-ledger { gap: 8px; }
    .hd-ledger > div { grid-template-columns: 1fr auto; gap: 2px 8px; align-items: baseline; }
    .hd-ledger > div + div { border-block-start: 1px solid var(--ms-border); padding-block-start: 8px; }
    .hd-ledger > div > code:first-child { grid-column: 1/-1; font-weight: 680; }
    .hd-route { gap: 5px; }
    .hd-route [data-active] { font-size: 12px; padding-inline: 6px; }
    .hd-shapes .hd-options button:last-child { grid-column: 1/-1; }
    .hd-check > div { grid-template-columns: 12ch 1fr; }
  }
  @media (forced-colors: active) {
    .hd-lab { --ms-accent: CanvasText; --ms-on-accent: ButtonText; }
    .hd-actions button:is([data-command=render],[data-command=deliver]):enabled { background: ButtonFace; border: 2px solid ButtonText; }
    .ms-lesson-article :is(code,[data-token],.hd-sub,.hd-edge,.hd-rail > div,.hd-check strong,.hd-replay) { color: CanvasText; text-decoration: none; }
    .hd-lab button:where(:enabled)[aria-pressed=true], .hd-route [data-active=true] { outline: 2px solid CanvasText; outline-offset: -4px; }
    .hd-rail [data-lit=true]::before, .hd-route [data-active=true]::before { border: 4px solid CanvasText; }
    .hd-lab button:focus-visible { outline: 3px solid CanvasText; outline-offset: 2px; }
    .hd-lab button:disabled { border-color: ButtonText; }
    .hd-lab button:disabled[aria-pressed=true] { border: 2px solid ButtonText; padding: 6px 11px; }
    @container handoff (width < 650px) {
      .hd-lab button:disabled[aria-pressed=true] { padding-inline: 7px; }
    }
  }
}
`
