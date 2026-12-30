export const styles = `
@scope ([data-lesson="observability/provenance-causation-and-tracing"]) {
  .ms-lesson-article { max-inline-size: 68rem; font-variant-numeric: tabular-nums; }
  .ms-prose { container: pt / inline-size; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ol,ul) { max-inline-size: 73ch; line-height: 1.6; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose h2 { max-inline-size: 44ch; text-wrap: balance; line-height: 1.22; }
  .ms-prose > section > h3 { line-height: 1.35; margin-block: 1.8em .6em; text-wrap: balance; scroll-margin-top: calc(var(--ms-header) + 16px); }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: none; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-source-fold summary { padding-block: 10px; }
  .ms-source-fold summary code { overflow-wrap: anywhere; }
  .ms-prose .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; padding: 10px 8px; vertical-align: top; }
  .ms-prose .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; font-size: .92em; }
  #cause th:first-child { width: 8%; }
  #cause th:nth-child(3) { width: 17%; }
  #cause th:last-child { width: 29%; }
  #telemetry th:first-child { width: 25%; }
  #telemetry th:last-child { width: 49%; }
  .pt-lab {
    margin-block: 24px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    box-shadow: var(--ms-shadow); background: var(--ms-surface); color: var(--ms-ink);
    font: 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums; text-wrap: wrap;
    --pad: clamp(14px,2cqi,22px); --rule: 1px solid var(--ms-border);
  }
  .pt-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .pt-lab code { display: block; white-space: pre-wrap; font: 500 13px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums; }
  .pt-head,.pt-line,.pt-tools,.pt-tools > div,.pt-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .pt-head,.pt-line { justify-content: space-between; }
  .pt-head { padding: var(--pad) var(--pad) 0; }
  .pt-head h3 { margin: 0; font: 625 18px/1.35 var(--ms-font); text-wrap: balance; }
  .pt-head span { min-inline-size: 15ch; }
  .pt-head span,.pt-line span,.pt-note { color: var(--ms-ink-muted); font-size: 13px; }
  .pt-note { padding: 6px var(--pad) 0; max-inline-size: 84ch; }
  .pt-tools,.pt-foot { padding: var(--pad); }
  .pt-lab button {
    background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted); color: var(--ms-ink);
    border-radius: var(--ms-inner); padding: 8px 11px; min-block-size: 40px; font: 560 13px/1.4 var(--ms-font);
    font-variant-numeric: tabular-nums; cursor: pointer; scroll-margin-block: calc(var(--ms-header) + 10px);
  }
  .pt-lab button:disabled { cursor: default; color: var(--ms-ink-muted); }
  .pt-lab button:enabled:hover { border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .pt-lab button[aria-pressed=true] { border-color: currentColor; color: var(--ms-accent); background: var(--ms-accent-subtle); box-shadow: inset 0 -3px currentColor; }
  .pt-tools > button:first-child:enabled { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
  .pt-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .pt-grid,.pt-results { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); border-block-start: var(--rule); }
  .pt-steps,.pt-spans { padding: var(--pad); }
  .pt-steps { display: grid; gap: 8px; grid-template-rows: auto repeat(4,1fr); }
  .pt-steps button { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: center; text-align: start; min-block-size: 62px; }
  .pt-steps button strong { display: block; font-weight: 660; }
  .pt-marker { display: grid; place-items: center; inline-size: 32px; aspect-ratio: 1; border: 1px solid currentColor; border-radius: 50%; }
  [data-linked=true] .pt-marker { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .pt-detail,.pt-output { border-inline-start: var(--rule); background: var(--ms-well); border-end-end-radius: inherit; }
  .pt-detail > div,.pt-output > div { padding: var(--pad); }
  .pt-detail > div + div,.pt-output > div + div,.pt-foot { border-block-start: var(--rule); }
  .pt-detail code:first-of-type,.pt-results code { margin-block-start: 5px; }
  .pt-detail > div:first-child { min-block-size: calc(2 * var(--pad) + 86px); }
  .pt-detail > div:nth-child(2) { min-block-size: calc(2 * var(--pad) + 86px); }
  .pt-detail > div:last-child { min-block-size: calc(2 * var(--pad) + 113px); }
  .pt-check { display: block; margin-block-start: 6px; font-weight: 580; color: var(--ms-ok); }
  .pt-check[data-warn=true] { color: var(--ms-warn); }
  .pt-spans > span { display: block; margin-block-start: 5px; min-block-size: 1lh; }
  .pt-output .pt-check { min-block-size: 1lh; }
  .pt-spans > div,.pt-output code + strong { display: block; margin-block-start: 16px; }
  .pt-spans > div code { min-block-size: 6lh; }
  .pt-spans > div + div code { min-block-size: 7lh; }
  .pt-output > div:first-child code + strong + code { min-block-size: 11lh; }
  .pt-output > div:last-child code { min-block-size: 3lh; }
  .pt-foot code { min-block-size: 2lh; }
  @container pt (width < 760px) {
    .pt-grid,.pt-results { grid-template-columns: minmax(0,1fr); }
    .pt-detail,.pt-output { border-inline-start: 0; border-block-start: var(--rule); }
    .pt-tools > div { flex: 1 1 100%; }
    .pt-tools button { flex: 1 1 auto; }
    .pt-tools > div button { flex: 1; }
    .ms-prose .ms-table-scroll table {
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody { display: block; }
      & tbody tr { display: grid; grid-template-columns: minmax(0,1fr); padding-block: 10px; border-block-start: 1px solid var(--ms-border); }
      & td[data-column]:nth-child(n) { padding: 4px 0; border: 0; }
      & td:first-child { font-weight: 650; font-size: 16px; }
      & td:first-child::before { content: none; }
      & td[data-column]:not(:first-child)::before { display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 12px; font-weight: 600; }
    }
  }
  @container pt (width < 410px) {
    .pt-head { display: grid; }
    .pt-spans > span { min-block-size: 2lh; }
    .pt-spans > div + div code { min-block-size: 8lh; }
    .pt-steps button { padding: 7px; gap: 6px; }
    .pt-steps code { font-size: 12px; }
    .pt-output > div:first-child code + strong + code { min-block-size: 13lh; }
  }
  @media (forced-colors: active) {
    .pt-lab button:enabled[aria-pressed=true],.pt-tools > button:first-child:enabled {
      forced-color-adjust: none; color: ButtonText; background: ButtonFace; border-color: ButtonText;
      box-shadow: inset 0 -3px ButtonText; text-decoration: underline 2px; text-underline-offset: .2em;
    }
    .pt-lab button:focus-visible { outline-color: Highlight; }
    [data-linked=true] .pt-marker { forced-color-adjust: none; background: CanvasText; color: Canvas; border: 3px double CanvasText; }
  }
}
`
