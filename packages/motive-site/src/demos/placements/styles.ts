export const styles = `
@scope ([data-lesson="components/component-definitions-and-placements"]) {
  .ms-lesson-article, .ms-lesson-prose .ms-prose { max-inline-size: 62rem; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 24px; }
  .ms-lesson-intro .ms-deck, .ms-prose > p, .ms-prose > section > :is(p,ul,ol) {
    max-inline-size: 66ch; line-height: 1.6; text-wrap: pretty;
  }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose h2 { text-wrap: balance; }
  .ms-prose li + li { margin-block-start: .8em; }
  .ms-lesson-article .ms-inline-code { box-decoration-break: slice; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-source-fold summary { gap: 6px 14px; flex-wrap: wrap; }
  @media (width < 600px) {
    .ms-source :is([data-token=fn],[data-token=type]) { display: inline-block; max-inline-size: 100%; text-indent: 0; }
  }
  .ms-table-scroll { container: comparison / inline-size; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll th:first-child { width: 24%; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; }
  .ms-table-scroll td:first-child { font-weight: 600; }
  @container comparison (width < 620px) {
    .ms-table-scroll table { display: block; }
    .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; clip-path: inset(50%); overflow: hidden; }
    .ms-table-scroll tbody { display: grid; }
    .ms-table-scroll tr { display: grid; border-block-start: 1px solid var(--ms-hairline); padding-block: 10px; }
    .ms-table-scroll td[data-column] { padding: 5px 0; border: 0; }
    .ms-table-scroll td:first-child::before { content: none; }
    .ms-table-scroll td:not(:first-child)::before { content: attr(data-column) / ""; display: block; font-size: 13px; color: var(--ms-ink-muted); }
  }
  .plc-lab {
    container: placement / inline-size; margin-block: 24px;
    color: var(--ms-ink); background: var(--ms-surface); border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius); overflow: hidden; font: 500 14px/1.5 var(--ms-font);
    scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .plc-lab > * { --pad: clamp(12px, 2.6cqi, 22px); }
  .plc-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .plc-lab code { font: 500 13px/1.55 var(--ms-mono); font-variant-numeric: lining-nums tabular-nums; }
  .plc-lab button {
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    min-block-size: 40px; padding: 7px 12px; text-wrap: balance;
    font: 580 14px/1.35 var(--ms-font); border-radius: var(--ms-inner);
    scroll-margin-block: calc(var(--ms-header) + 16px) 16px;
  }
  .plc-lab button:disabled { color: var(--ms-ink-muted); border-color: var(--ms-border); background: var(--ms-well); }
  .plc-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .plc-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; z-index: 1; }
  .plc-lab [aria-pressed=true] { color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: var(--ms-accent); box-shadow: inset 0 -2px currentColor; }
  .plc-actions :is([data-command=send],[data-command=deliver],[data-command=toggle]):enabled {
    background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent);
  }
  .plc-actions,.plc-reading,.plc-verdict { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 14px var(--pad); }
  .plc-actions [data-command=restart] { margin-inline-start: auto; }
  .plc-modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; padding: var(--pad) var(--pad) 0; }
  .plc-split,.plc-stack { background: var(--ms-well); border-block: 1px solid var(--ms-hairline); }
  .plc-split { border-block-end: 0; display: grid; grid-template-columns: 1fr 1fr; }
  .plc-lane { display: grid; grid-row: span 2; grid-template-rows: subgrid; padding: var(--pad); gap: 10px; }
  .plc-run { display: grid; align-content: start; gap: inherit; }
  .plc-id { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
  .plc-id code { color: var(--ms-ink); white-space: nowrap; }
  .plc-lane + .plc-lane { border-inline-start: 1px solid var(--ms-border); }
  .plc-lane h3 { margin: 0 0 4px; font: 640 18px/1.35 var(--ms-font); }
  .plc-instance { display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: baseline; padding: 10px 14px; border: 1px solid var(--ms-border); background: var(--ms-surface); border-radius: var(--ms-inner); }
  .plc-instance strong,.plc-instance code { font: 600 15px/1.4 var(--ms-mono); }
  .plc-instance .plc-path { grid-column: 1/-1; color: var(--ms-accent); }
  .plc-wire { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 6px; min-block-size: 36px; font-size: 13px; color: var(--ms-ink-muted); }
  .plc-wire::before,.plc-wire::after { content: ""; flex: 1; border-block-start: 1px dashed var(--ms-ink-muted); }
  .plc-wire[data-pending] { background: var(--ms-accent-subtle); color: var(--ms-accent); border-radius: var(--ms-inner); }
  .plc-wire[data-pending] code { font-weight: 700; }
  .plc-envelope { width: 18px; height: 13px; border: 1.5px solid; border-radius: 2px; position: relative; overflow: hidden; }
  .plc-envelope::after { content: ""; position: absolute; width: 12px; height: 12px; left: 50%; bottom: 5px; border: 1.5px solid; transform: translateX(-50%) rotate(45deg); }
  .plc-inventory { display: grid; gap: 8px; align-content: start; padding-block-start: 10px; border-block-start: 1px solid var(--ms-hairline); }
  .plc-inventory span,.plc-id,.plc-row span { color: var(--ms-ink-muted); font-size: 13px; }
  .plc-inventory code,.plc-row code { display: block; }
  .plc-verdict,.plc-reading { gap: 8px 18px; }
  .plc-verdict { border-block-start: 1px solid var(--ms-hairline); }
  .plc-verdict strong { color: var(--ms-ok); }
  .plc-verdict[data-failed] { background: var(--ms-error-soft); }
  .plc-verdict[data-failed] :is(strong,code),.plc-row[data-result=collision] span { color: var(--ms-error); }
  .plc-stack { counter-reset: dispatch; }
  .plc-row strong::before { counter-increment: dispatch; content: counter(dispatch) / ""; margin-inline-end: 8px; color: var(--ms-ink-muted); font: 500 13px var(--ms-mono); }
  .plc-row { display: grid; align-items: center; gap: 8px 16px; grid-template-columns: 1fr 1.65fr 1fr; padding: 16px var(--pad); }
  .plc-row[data-tier=host] div { min-block-size: 2lh; font: 500 13px/1.55 var(--ms-mono); }
  .plc-row + .plc-row { border-block-start: 1px solid var(--ms-hairline); }
  .plc-row[data-result=winner] { background: var(--ms-accent-subtle); box-shadow: inset 4px 0 var(--ms-accent); }
  .plc-row[data-result=winner] span { color: var(--ms-accent); font-weight: 700; }
  .plc-row[data-result=winner] span::before { content: "✓ " / ""; }
  .plc-row[data-result=collision] { background: var(--ms-error-soft); box-shadow: inset 4px 0 var(--ms-error); }
  .plc-reading { align-content: center; min-block-size: calc(2lh + 40px); }
  .plc-selection { flex-basis: 100%; text-wrap: balance; }
  .plc-reading strong code { font-weight: 700; color: var(--ms-accent); }
  @media (prefers-reduced-motion: no-preference) {
    @keyframes plc-commit { from { transform: scale(1.18); color: var(--ms-accent); } }
    .plc-instance strong,.plc-envelope { animation: plc-commit .32s ease-out; }
  }
  @container placement (width < 690px) {
    .plc-row { grid-template-columns: 1fr auto; gap: 4px 10px; padding-block: 12px; }
    .plc-row div { grid-row: 2; grid-column: 1/-1; }
    .plc-row span { text-align: end; }
    .plc-lab button { padding-inline: 6px; font-size: 13px; }
    .plc-reading { display: grid; gap: 4px; min-block-size: calc(4lh + 40px); }
  }
  @container placement (width < 530px) {
    .plc-split { grid-template-columns: 1fr; }
    .plc-lane + .plc-lane { border-inline-start: 0; border-block-start: 1px solid var(--ms-border); }
    .plc-lane { gap: 6px; }
    .plc-lane h3 { font-size: 16px; }
    .plc-instance { display: flex; flex-wrap: wrap; padding: 8px; gap: 4px 10px; }
    .plc-instance strong,.plc-instance code { font-size: 13px; }
    .plc-instance .plc-path { margin-inline-start: auto; }
    .plc-inventory { padding-block-start: 4px; }
    .plc-actions { display: grid; grid-template-columns: repeat(2,1fr); }
    .plc-actions [data-command=restart] { margin: 0; }
    .plc-actions [data-command=reset-player] + [data-command=restart] { grid-column: 1/-1; }
    .plc-row { grid-template-columns: 1fr; }
    .plc-row span { text-align: start; }
    .plc-stack code,.plc-row[data-tier=host] div { font-size: 12px; }
  }
  @container placement (width < 354px) {
    /* The selection needs a second line even when the other readings fit. */
    .plc-reading { min-block-size: calc(5lh + 40px); }
  }
  @media (forced-colors: active) {
    .ms-lesson-article { --ms-accent: CanvasText; --ms-on-accent: Canvas; }
    .plc-actions button:enabled { forced-color-adjust: none; }
    .plc-lab button:disabled { forced-color-adjust: none; color: ButtonText; background: ButtonFace; border: 1px dashed ButtonText; }
    .plc-lab button[aria-pressed=true],.plc-row[data-result],.plc-wire[data-pending] { outline: 2px solid CanvasText; outline-offset: -3px; }
    .plc-lab button:focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
    .ms-lesson-sidebar .ms-doc-section a { border-inline-start: none; }
    .ms-lesson-sidebar .ms-doc-section a[aria-current] { text-decoration: underline; }
  }
}
`
