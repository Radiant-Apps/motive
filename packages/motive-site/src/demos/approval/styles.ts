export const styles = `
@scope ([data-lesson="components/parameterized-component-factories"]) {
  .ms-lesson-article, .ms-lesson-prose .ms-prose { max-inline-size: 72rem; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 24px; }
  .ms-prose > p, .ms-prose > section > :is(p,ul,ol), .ms-lesson-intro .ms-deck {
    max-inline-size: 66ch; line-height: 1.58;
  }
  .ms-lesson-prose .ms-callout, .ms-lesson-prose .ms-callout p { max-inline-size: none; }
  .ms-callout[data-tone="note"] .ms-inline-code {
    background: color-mix(in srgb, light-dark(var(--ms-accent), var(--ms-ink)) 8%, transparent);
  }
  .ms-callout[data-tone="warning"] .ms-inline-code { display: inline-block; max-inline-size: 100%; }
  @media (width < 560px) {
    .ms-lesson-intro h1 { margin-block-start: 16px; }
  }
  .ms-prose figure .ms-source { white-space: pre; overflow-wrap: normal; }
  .ms-prose figure .ms-code-scroll pre { inline-size: max-content; }
  .ms-prose figure { max-inline-size: none; scroll-margin-block-start: calc(var(--ms-header) + 14px); }
  .ms-prose .ms-inline-code { padding-inline: .17em; box-decoration-break: slice; }
  .ms-prose .ms-table-scroll { scroll-margin-block-start: calc(var(--ms-header) + 14px); container: approval-table / inline-size; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll th:first-child { width: 22%; }
  .ms-table-scroll tbody td:first-child { font-weight: 580; }
  @container approval-table (width < 660px) {
    .ms-table-scroll table { display: block; font-size: 14px; }
    .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; clip-path: inset(50%); overflow: hidden; }
    .ms-table-scroll tbody { display: grid; }
    .ms-table-scroll tr { display: grid; border-block-start: 1px solid var(--ms-hairline); padding-block: 10px; }
    .ms-table-scroll td[data-column] { padding: 5px 0; border: 0; }
    .ms-table-scroll td:first-child::before { content: none; }
    .ms-table-scroll td:not(:first-child)::before {
      display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 13px;
    }
  }
  .ap-lab {
    scroll-margin-block-start: calc(var(--ms-header) + 14px); container: approval / inline-size; margin-block: 24px; background: var(--ms-surface);
    border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
    font-size: 14px; line-height: 1.5; font-variant-numeric: tabular-nums lining-nums;
  }
  .ap-lab > * { --pad: clamp(12px, 2.4cqi, 22px); }
  .ap-lab code, .ap-lab dt {
    font: 500 13px/1.55 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums;
  }
  .ap-header { border-start-start-radius: inherit; border-start-end-radius: inherit; padding: var(--pad); border-block-end: 1px solid var(--ms-hairline); }
  .ap-header > strong code, .ap-title code { font-size: 15px; font-weight: 610; }
  .ap-actions { display: grid; gap: 8px; grid-template-columns: repeat(2, minmax(0,1fr)); }
  .ap-gate { display: flex; align-items: center; gap: 8px 16px; padding-block: 12px; }
  .ap-lab button {
    min-block-size: 40px; line-height: 1.3; text-wrap: balance; background: var(--ms-surface-raised);
    border: 1px solid var(--ms-border); padding: 7px 10px; scroll-margin-block: calc(var(--ms-header) + 16px);
  }
  .ap-lab button[data-command="urgent"] { flex: none; color: var(--ms-error); }
  .ap-lab button[data-command$="-reset"] { padding: 5px 9px; min-block-size: 32px; }
  .ap-lab button:disabled {
    color: light-dark(var(--ms-ink-muted), color-mix(in srgb, var(--ms-ink-muted) 80%, var(--ms-well)));
    background: var(--ms-well); border-style: dashed;
  }
  .ap-lab button:enabled:is([data-command$="-approve"],[data-command$="-confirm"]) {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .ap-actions button[aria-current] {
    background: var(--ms-accent-subtle); border-color: var(--ms-accent); color: var(--ms-accent); font-weight: 650;
  }
  .ap-actions button[aria-current]::before { content: "✓ " / ""; }
  .ap-lab button:enabled:hover { box-shadow: inset 0 0 0 1px currentColor; }
  .ap-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .ap-probe, .ap-digest, .ap-tree span, .ap-step span, .ap-lab dt { color: var(--ms-ink-muted); font-size: 13px; }
  .ap-probe[data-error] {
    border: 1px solid var(--ms-error); border-radius: var(--ms-radius); padding: 6px 10px;
    background: var(--ms-error-soft); color: var(--ms-ink);
  }
  .ap-probe, .ap-title, .ap-status, .ap-digest, .ap-path {
    display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px;
  }
  .ap-probe { min-block-size: 58px; align-content: center; column-gap: 5px; }
  .ap-probe strong { color: var(--ms-error); }
  .ap-digest strong, .ap-status code:last-child { margin-inline-start: auto; }
  .ap-columns { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .ap-order { padding: var(--pad); }
  .ap-order + .ap-order { border-inline-start: 1px solid var(--ms-hairline); }
  .ap-title { justify-content: space-between; margin-block-end: 14px; }
  .ap-title h3 { letter-spacing: normal; }
  .ap-tree { display: grid; }
  .ap-tree > div { display: flex; align-items: baseline; justify-content: space-between; gap: 4px;
    padding: 3px 6px; }
  .ap-tree :is([data-child],.ap-absent) { margin-inline-start: 14px; border-inline-start: 2px solid var(--ms-border); }
  .ap-tree .ap-absent { grid-row: 3; color: var(--ms-ink-muted); border-inline-start-style: dashed; font-size: 13px; }
  .ap-tree [data-extra] { color: var(--ms-warn); font-weight: 600; }
  .ap-tree [aria-current] { background: var(--ms-accent-subtle); border-color: var(--ms-accent); color: var(--ms-accent); }
  .ap-tree [aria-current] code { font-weight: 650; }
  .ap-tree [aria-current] code::before { content: "▶ " / ""; font-size: .85em; }
  .ap-tree .ap-accepts { margin-block: 10px; padding-inline: 0; }
  .ap-actions > :only-child { grid-column: 1 / -1; }
  .ap-readout { margin-block-start: 16px; padding-block-start: 14px; border-block-start: 1px solid var(--ms-hairline); }
  .ap-status strong { color: var(--ms-accent); }
  .ap-lab [data-done] { color: var(--ms-ok); }
  .ap-step { display: grid; gap: 3px; margin-block-start: 12px; }
  .ap-step [data-rejected] { color: var(--ms-warn); font-weight: 600; }
  .ap-step [data-rejected]::before { content: "✕ " / ""; }
  .ap-path { gap: 4px 8px; margin-block: 8px 14px; }
  .ap-path code + code::before { content: "→" / ""; color: var(--ms-ink-muted); margin-inline-end: 8px; }
  .ap-digest code { color: var(--ms-ink); }
  .ap-readout dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 8px; margin-block: 12px; }
  .ap-readout dd { text-align: end; }
  @container approval (width >= 680px) {
    .ap-order:has(.ap-tree) { display: grid; grid-row: span 4; grid-template-rows: subgrid; }
    .ap-tree { grid-template-rows: repeat(5,1fr) auto; }
  }
  @container approval (width < 780px) {
    .ap-lab code, .ap-lab dt { font-size: 12px; }
    .ap-title code, .ap-header > strong code { font-size: 13px; }
    .ap-lab button { padding-inline: 6px; }
    .ap-readout dl { grid-template-columns: minmax(0,1fr); gap: 0; }
    .ap-readout dd { text-align: start; }
    .ap-readout dd + dt { margin-block-start: 12px; }
  }
  @container approval (width < 680px) {
    .ap-columns { grid-template-columns: minmax(0,1fr); }
    .ap-order + .ap-order { border: 0; border-block-start: 1px solid var(--ms-border); }
    .ap-gate { display: grid; }
    .ap-probe { min-block-size: 75px; }
    .ap-probe:not([data-error]) { display: grid; gap: 0; }
    .ap-digest strong { margin-inline-start: 0; }
    .ap-header { background: var(--ms-well); }
  }
  @media (forced-colors: active) {
    .ms-lesson-sidebar .ms-doc-section a { border-inline-start: 0; padding-inline-start: 10px; }
    .ms-lesson-sidebar .ms-doc-section a[aria-current] { text-decoration: underline 2px; }
    .ms-code-line:not([data-highlight]) { border-inline-start: 0; }
    .ap-lab button:enabled { color: ButtonText; background: ButtonFace; border-color: ButtonText; }
    .ap-lab button:enabled:is([data-command$="-approve"],[data-command$="-confirm"]) {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: ButtonText;
    }
    .ap-probe[data-error] { border-color: CanvasText; }
    .ap-lab button:disabled {
      forced-color-adjust: none; color: ButtonText; background: ButtonFace; border: 1px dashed ButtonText;
    }
    .ap-lab button:focus-visible { outline-color: Highlight; }
    .ap-tree [aria-current] { outline: 2px solid CanvasText; }
  }
}
`
