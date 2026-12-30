import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `
@scope ([data-lesson="versioning-and-migrations/overview"]) {
  .ms-lesson-article { max-inline-size: 78rem; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-intro h1 { margin-block: 10px; }
  .ms-prose { container: release-page / inline-size; }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.23; }
  .ms-prose h2 { max-inline-size: 44ch; }
  .ms-prose > section + section {
    padding-block-start: clamp(22px, 3vw, 38px); border-block-start: 1px solid var(--ms-hairline);
  }
  .ms-prose > section > :is(ol,ul) { padding-inline-start: 1.2em; }
  .ms-prose > section > :is(ol,ul) li + li { margin-block-start: 1em; }
  .ms-prose :is(p,li) a { padding-block: 4px; text-underline-offset: .18em; }
  .ms-inline-code { box-decoration-break: slice; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose figure { max-inline-size: none; }
  ${hubSourceFold}
  .ms-lesson-prose .ms-source-fold[open] summary :is(code,span) { inline-size: max-content; block-size: auto; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td) { min-inline-size: 0; padding: 14px 12px; overflow-wrap: anywhere; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink-muted); }
  .ms-table-scroll td:first-child { font-weight: 590; }
  #ship-or-migrate th:nth-child(2) { width: 20%; }
  #ship-or-migrate th:last-child { width: 30%; }
  #error-phases th:first-child { width: 16%; }
  #error-phases th:nth-child(2) { width: 21%; }
  #error-phases th:nth-child(4) { width: 34%; }
  @container release-page (width < 870px) {
    .ms-table-scroll { position: relative; }
    .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
    .ms-table-scroll thead { position: absolute; block-size: 1px; inline-size: 100%; overflow: hidden; clip-path: inset(50%); }
    .ms-table-scroll thead th { display: block; width: auto; padding: 0; }
    .ms-table-scroll tbody tr { display: grid; gap: 12px 22px; padding-block: 18px; border-block-start: 1px solid var(--ms-hairline); }
    .ms-table-scroll td[data-column] { padding: 0; border: 0; font-size: 14px; }
    .ms-table-scroll td:first-child { font-size: 16px; }
    .ms-table-scroll td:first-child::before { display: none; }
    .ms-table-scroll td:not(:first-child)::before {
      display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
      font-size: 13px; font-weight: 580; margin-block-end: 3px;
    }
  }
  @container release-page (550px <= width < 870px) {
    .ms-table-scroll tbody tr { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ms-table-scroll td:is(:first-child,:nth-child(4)) { grid-column: 1 / -1; }
  }
  .rel-lab {
    container: release / inline-size; --pad: clamp(12px,2.2cqi,22px);
    margin-block: 26px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
    background: var(--ms-surface); box-shadow: var(--ms-shadow); color: var(--ms-ink);
    font-size: 14px; line-height: 1.48; scroll-margin-block: calc(var(--ms-header) + 16px) 16px;
  }
  .rel-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .rel-lab :is(h3,h4,dl,dd,fieldset,legend,pre) { margin: 0; padding: 0; border: 0; }
  .rel-lab h3 { font-size: clamp(17px,2.3cqi,22px); }
  .rel-lab h4,.rel-lab legend { font-size: 14px; font-weight: 630; margin-block-end: 8px; }
  .rel-head,.rel-outcome,.rel-summary,.rel-actions,.rel-lab fieldset > div,.rel-views {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  }
  .rel-head,.rel-summary,.rel-outcome { justify-content: space-between; }
  .rel-head { padding: var(--pad); background: var(--ms-well); border-radius: var(--ms-radius) var(--ms-radius) 0 0; flex-wrap: nowrap; }
  .rel-head button { flex: none; }
  .rel-lab button {
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    font: inherit; font-weight: 540; line-height: 1.35; border-radius: var(--ms-inner); cursor: pointer;
    min-block-size: 40px; padding: 8px 12px; text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .rel-lab button:enabled:hover { color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle); }
  .rel-lab button[aria-pressed="true"] { color: var(--ms-accent); background: var(--ms-accent-soft); border-color: currentColor; box-shadow: inset 0 0 0 1px currentColor; }
  .rel-actions button:enabled { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .rel-lab button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); cursor: default; }
  .rel-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .rel-presets,.rel-views,.rel-route,.rel-controls,.rel-result { padding: var(--pad); }
  .rel-presets { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 8px; }
  .rel-diff { padding-inline: var(--pad); }
  .rel-diff dl > div,.rel-columns {
    display: grid; grid-template-columns: minmax(6rem, .55fr) repeat(2,minmax(0,1fr));
    gap: 6px 14px; align-items: baseline; border-block-end: 1px solid var(--ms-hairline); padding-block: 8px;
  }
  .rel-diff dt,.rel-outcome span,.rel-summary,.rel-facts dt { color: var(--ms-ink-muted); }
  .rel-diff dd,.rel-facts dd,.rel-lab pre,.rel-delays { font: 13px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums; }
  .rel-diff [data-changed="true"] dd:last-child { color: var(--ms-accent); font-weight: 650; }
  .rel-summary { padding-block: 12px; }
  .rel-summary strong { color: var(--ms-ink); margin-inline-start: 4px; }
  .rel-result,.rel-routing { border-block-start: 1px solid var(--ms-hairline); }
  .rel-outcome { margin-block-end: 12px; }
  .rel-outcome strong { font-size: 17px; color: var(--ms-warn); }
  .rel-outcome[data-good="true"] strong { color: var(--ms-ok); }
  .rel-facts { display: grid; grid-template-columns: minmax(0,12rem) minmax(0,1fr); gap: 7px 12px; align-items: baseline; }
  .rel-facts dd :is(strong,span) { display: inline-block; margin-inline-start: 1em; }
  .rel-lab summary { width: fit-content; cursor: pointer; padding-block: 8px; margin-block: 6px; color: var(--ms-accent); }
  .rel-lab pre { white-space: pre-wrap; background: var(--ms-well); padding: 12px; border-radius: var(--ms-inner); margin-block: 6px 18px; }
  .rel-routing { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .rel-controls fieldset + fieldset { margin-block-start: 18px; }
  .rel-route { border-inline-start: 1px solid var(--ms-hairline); }
  .rel-route .rel-summary { padding-block-start: 0; }
  .rel-route .rel-outcome { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 14px; margin-block-end: 6px; }
  .rel-route h4:not(:first-child) { margin-block-start: 16px; }
  .rel-route .rel-facts { grid-template-columns: minmax(0,1fr); gap: 2px; }
  .rel-route dd { margin-block-end: 10px; }
  .rel-delays { display: flex; flex-wrap: wrap; gap: 5px 16px; color: var(--ms-ink-muted); margin-block: 10px; }
  @container release (width < 720px) {
    .rel-routing { grid-template-columns: minmax(0,1fr); }
    .rel-route { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
    .rel-presets { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
  @container release (width < 520px) {
    .rel-lab button { padding-inline: 8px; font-size: 13px; flex: 1 1 auto; }
    .rel-head button { flex: none; }
    .rel-views button { flex: 1 1 0; }
    .rel-diff dl > div,.rel-columns { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .rel-columns strong:first-child { display: none; }
    .rel-diff dt { grid-column: 1 / -1; font-size: 13px; }
    .rel-facts { grid-template-columns: minmax(0,1fr); gap: 2px; }
    .rel-facts dd { margin-block-end: 8px; }
    .rel-facts dd :is(strong,span) { display: block; margin: 0; }
    .rel-actions button { flex-basis: 100%; }
    .rel-diff dd,.rel-facts dd,.rel-lab pre,.rel-delays { font-size: 12px; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .rel-lab button { transition: background-color 110ms ease, border-color 110ms ease; }
  }
  @media (forced-colors: active) { .rel-lab button[aria-pressed=true] { border: 2px solid Highlight; } }
}
`
