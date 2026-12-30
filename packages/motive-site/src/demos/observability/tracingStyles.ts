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
  .pt-lab, .pt-lab button, .ms-prose :is(summary, [tabindex], a, figure) { scroll-margin-top: calc(var(--ms-header) + 20px); }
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
  .pt-head span:empty { display: none; }
  .pt-line span,.pt-note { color: var(--ms-ink-muted); font-size: 13px; }
  .pt-note { padding: 6px var(--pad) 0; text-wrap: pretty; }
  .pt-tools,.pt-foot { padding: var(--pad); }
  .pt-lab button {
    background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted); color: var(--ms-ink);
    border-radius: var(--ms-inner); padding: 8px 11px; min-block-size: 40px; font: 560 13px/1.4 var(--ms-font);
    font-variant-numeric: tabular-nums; cursor: pointer;
  }
  .pt-lab button:disabled { cursor: default; color: var(--ms-ink-muted); }
  .pt-lab button:enabled:hover { border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .pt-lab button[aria-pressed=true] { border-color: currentColor; color: var(--ms-accent); background: var(--ms-accent-subtle); box-shadow: inset 0 -3px currentColor; }
  .pt-actions button:first-child:enabled { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
  .pt-tools { gap: 16px; }
  .pt-tools .pt-faults { border-inline-start: var(--rule); padding-inline-start: 16px; }
  .pt-tools .pt-segment { display: grid; grid-template-columns: auto auto; gap: 5px 0; }
  .pt-segment strong { grid-column: 1/-1; }
  .pt-segment button:first-of-type { border-start-end-radius: 0; border-end-end-radius: 0; }
  .pt-segment button:last-child { border-start-start-radius: 0; border-end-start-radius: 0; margin-inline-start: -1px; }
  .pt-segment button:is(:focus-visible,[aria-pressed=true]) { z-index: 1; }
  .pt-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .pt-grid,.pt-results { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); border-block-start: var(--rule); }
  .pt-steps,.pt-spans { padding: var(--pad); }
  .pt-steps { display: grid; gap: 8px; grid-template-rows: auto repeat(4,1fr); }
  .pt-steps button { position: relative; display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: center; text-align: start; min-block-size: 62px; }
  .pt-steps button:last-child { scroll-margin-top: min(52svh, 470px); }
  .pt-steps button strong { display: block; font-weight: 660; }
  .pt-steps button[aria-pressed=true] { color: var(--ms-ink); border-color: var(--ms-accent); box-shadow: inset 3px 0 var(--ms-accent); }
  :scope[data-polarity=dark] .pt-steps button[aria-pressed=true] > span:nth-child(2) strong { color: #f4f7fb; }
  .pt-steps button[aria-pressed=true] .pt-stamp { color: var(--ms-accent); }
  .pt-role { font-weight: 640; color: var(--ms-accent); }
  .pt-stamp { text-align: end; }
  .pt-steps button .pt-stamp[data-offset=true], .pt-head span, .pt-skew {
    color: var(--ms-warn); background: var(--ms-warn-soft); padding: 2px 5px; border-radius: 4px;
  }
  .pt-skew { display: inline-block; margin-block-start: 6px; }
  .pt-hops > span { display: inline-block; white-space: nowrap; }
  .pt-arrow { padding-inline: .14em; white-space: pre; font: 600 1.15em/1 var(--ms-font); vertical-align: .03em; }
  .pt-marker { display: grid; place-items: center; inline-size: 32px; aspect-ratio: 1; border: 1px solid currentColor; border-radius: 50%; }
  [data-linked=true] .pt-marker { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .pt-steps [data-linked=true] + [data-linked=true]::before,
  .pt-steps [data-linked=true]:has(+ [data-linked=true])::after {
    content: ""; position: absolute; inset-inline-start: 26px; inline-size: 2px;
    block-size: calc(50% - 10px); background: var(--ms-accent);
  }
  .pt-steps button::before { inset-block-start: -6px; }
  .pt-steps button::after { inset-block-end: -6px; }
  .pt-detail,.pt-output { border-inline-start: var(--rule); background: var(--ms-well); }
  .pt-detail > div,.pt-output,.pt-boundary,.pt-evidence { padding: var(--pad); }
  .pt-detail > div + div,.pt-boundary,.pt-foot { border-block-start: var(--rule); }
  .pt-detail code:first-of-type,.pt-results code { margin-block-start: 5px; }
  .pt-check { display: block; margin-block-start: 6px; font-weight: 580; color: var(--ms-ok); }
  .pt-check[data-warn=true] { color: var(--ms-warn); }
  .pt-spans > span,.pt-boundary span { display: block; margin-block-start: 5px; }
  .pt-spans > div { margin-block-start: 16px; }
  .pt-results { grid-template-areas: "spans evidence" "spans incident" "boundary boundary"; }
  .pt-spans { grid-area: spans; }
  .pt-evidence { grid-area: evidence; }
  .pt-output { grid-area: incident; }
  .pt-boundary { grid-area: boundary; }
  .pt-results[data-dropped=true] { grid-template-areas: "spans incident" "evidence incident" "boundary incident"; }
  .pt-output summary { cursor: pointer; padding-block: 6px; font-weight: 560; }
  .pt-output:has(details[open]) > code { display: none; }
  .pt-results[data-dropped=false] .pt-evidence { border-inline-start: var(--rule); }
  .pt-results[data-dropped=false] .pt-output { border-block-start: var(--rule); }
  .pt-results[data-dropped=true] .pt-evidence { border-block-start: var(--rule); }
  .pt-results[data-dropped=true] .pt-spans { background: var(--ms-ok-soft); }
  .pt-foot { align-items: baseline; }
  @container pt (width < 760px) {
    .pt-grid,.pt-results { grid-template-columns: minmax(0,1fr); grid-template-rows: auto; }
    .pt-lab .pt-results[data-dropped] { grid-template-areas: "spans" "boundary" "evidence" "incident"; }
    .pt-lab .pt-results[data-dropped] :is(.pt-boundary,.pt-evidence) { border-inline-start: 0; border-block-start: var(--rule); }
    .pt-detail,.pt-output { border-inline-start: 0; border-block-start: var(--rule); }
    .pt-tools > div { flex: 1 1 100%; }
    .pt-tools button { flex: 1 1 auto; }
    .pt-tools .pt-faults { border-inline-start: 0; padding-inline-start: 0; }
    .ms-prose .ms-table-scroll table {
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody, & tbody tr, & td[data-column]:nth-child(n) { display: block; }
      & tbody tr { padding-block: 10px; border-block-start: 1px solid var(--ms-border); }
      & td[data-column]:nth-child(n) { padding: 4px 0; border: 0; }
      & td:first-child { font-weight: 650; font-size: 16px; }
      & td:first-child::before { content: none; }
      & td[data-column]:not(:first-child)::before { display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 12px; font-weight: 600; }
    }
    #cause .ms-table-scroll tbody tr { grid-template-columns: 88px minmax(0,1fr); display: grid; }
    #cause .ms-table-scroll td[data-column]:nth-child(n) {
      position: relative; grid-column: 2; padding: 3px 0; color: var(--ms-ink);
      &::before { position: absolute; inset-inline-end: 100%; inline-size: 88px; content: attr(data-column) / ""; color: var(--ms-ink-muted); font: 600 12px/1.8 var(--ms-font); }
    }
  }
  @container pt (width < 410px) {
    .pt-steps button:last-child { scroll-margin-top: min(83svh, 700px); }
    .pt-steps button { padding: 8px 7px; gap: 6px; grid-template-columns: auto 1fr; }
    .pt-steps .pt-marker { grid-row: span 2; }
    .pt-steps .pt-stamp { grid-column: 2; display: flex; gap: 6px; align-items: baseline; justify-self: start; }
    .pt-steps [data-linked=true] + [data-linked=true]::before,
    .pt-steps [data-linked=true]:has(+ [data-linked=true])::after { inset-inline-start: 22px; }
  }
  @media (forced-colors: active) {
    .pt-lab button:enabled[aria-pressed=true],.pt-actions button:first-child:enabled {
      forced-color-adjust: none; color: HighlightText; background: Highlight; border-color: ButtonText; box-shadow: none;
    }
    .pt-lab button[aria-pressed=true] :is(.pt-role,.pt-stamp,.pt-stamp[data-offset=true]),
    :scope[data-polarity=dark] .pt-steps button[aria-pressed=true] > span:nth-child(2) strong { color: HighlightText; background: Highlight; }
    .pt-lab button:focus-visible { outline-color: Highlight; }
    [data-linked=true] .pt-marker { forced-color-adjust: none; background: CanvasText; color: Canvas; border: 2px solid Canvas; }
    .pt-steps button::before,.pt-steps button::after { forced-color-adjust: none; --ms-accent: CanvasText; }
  }
}
`
