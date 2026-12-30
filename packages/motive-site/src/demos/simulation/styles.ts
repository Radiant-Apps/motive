export const styles = `
@scope ([data-lesson="run-and-observe/simulation-and-trace"]) {
  .ms-lesson-article { --ms-measure: 64ch; font-variant-numeric: lining-nums tabular-nums; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 56rem; }
  .ms-prose > section > :is(p,ul), .ms-lesson-article .ms-deck {
    max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty;
  }
  .ms-prose li + li { margin-block-start: .7em; }
  .ms-prose p a { padding-block: 4px; }
  .ms-prose h2 { line-height: 1.25; letter-spacing: -.015em; }
  .ms-lesson-prose .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(.ms-table-scroll,figure,.ms-source-fold) { max-inline-size: 100%; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; line-height: 1.55; }
  .ms-table-scroll th { color: var(--ms-ink); background: var(--ms-well); }
  .ms-table-scroll td code { background: transparent; padding: 0; }
  .ms-applications .ms-eyebrow { display: none; }
  .ms-applications > div { grid-template-columns: repeat(auto-fit,minmax(min(100%,14rem),1fr)); }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout: fixed; }
    .ms-table-scroll th:first-child { width: 30%; }
  }
  .st-lab {
    --pad: clamp(12px,2.4cqi,22px);
    container: simulator / inline-size;
    margin-block: 26px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); color: var(--ms-ink);
    font: 480 14px/1.5 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
  }
  .st-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .st-lab :is(h3,h4) { margin: 0; line-height: 1.3; letter-spacing: normal; }
  .st-lab h3 { font-size: clamp(17px,2.6cqi,21px); }
  .st-lab h4 { font-size: 16px; margin-block-end: 8px; }
  .st-lab :is(code,.st-result,.st-trace details) {
    font: 500 13px/1.55 var(--ms-mono); font-variant-numeric: lining-nums tabular-nums;
  }
  .st-head,.st-loading,.st-saved,.st-lane,.st-verdict,.st-presets { padding: var(--pad); }
  .st-head { padding-block-end: 0; }
  .st-saved,.st-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .st-saved { column-gap: calc(2 * var(--pad)); }
  .st-saved .st-line strong { color: var(--ms-accent); }
  .st-lane + .st-lane { border-inline-start: 1px solid var(--ms-border); }
  .st-presets,.st-verdict { border-block-start: 1px solid var(--ms-border); background: var(--ms-well); }
  .st-presets { display: flex; gap: 8px; flex-wrap: wrap; border-block-end: 1px solid var(--ms-border); }
  .st-verdict { border-end-start-radius: var(--ms-radius); border-end-end-radius: var(--ms-radius); font-weight: 560; }
  .st-commands { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 7px; margin-block: 12px 18px; }
  .st-commands button:last-child { grid-column: 1/-1; }
  .st-lab button {
    border: 1px solid var(--ms-ink-muted); background: var(--ms-surface-raised);
    border-radius: var(--ms-inner); padding: 7px 9px; min-block-size: 38px; max-inline-size: 100%;
    color: var(--ms-ink); font: 580 13px/1.4 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
  }
  .st-lab button:hover { background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
  .st-lab :is(button,summary):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .st-facts { display: grid; gap: 3px; }
  .st-line,.st-time { display: flex; flex-wrap: wrap; gap: 3px 8px; align-items: baseline; justify-content: space-between; }
  .st-line strong { font-size: 20px; font-weight: 650; }
  .st-line span,.st-trace details > div { color: var(--ms-ink-muted); }
  .st-time { align-items: center; gap: 12px; margin-block-start: 6px; }
  .st-track { flex: 1; border: 1px solid var(--ms-ink-muted); border-radius: 4px; padding: 2px; }
  .st-track span { display: block; block-size: 6px; background: var(--ms-accent); border-radius: 2px; }
  .st-result {
    display: grid; gap: 3px; padding: 10px 12px; margin-block: 14px;
    border-inline-start: 3px solid var(--ms-accent); background: var(--ms-well);
  }
  .st-result strong:first-child { color: var(--ms-accent); }
  .st-result[data-failed=true] { border-inline-start: 4px double var(--ms-ink); }
  .st-result[data-failed=true] strong:first-child { color: var(--ms-ink); }
  .st-trace details { border-block-end: 1px solid var(--ms-hairline); }
  .st-trace summary { padding-block: 7px; min-block-size: 34px; }
  .st-trace summary:hover { text-decoration: underline; }
  .st-trace details > div { padding: 0 0 10px 1em; }
  @container simulator (width >= 620px) {
    .st-lane { display: grid; grid-row: span 5; grid-template-rows: subgrid; }
    .st-lane .st-facts { grid-row: 3; align-content: start; }
    .st-lane .st-facts > .st-line:first-child { grid-row: 1; }
    .st-lane .st-facts > code { grid-row: 2; }
    .st-lane .st-facts > .st-line:nth-of-type(2) { grid-row: 3; }
    .st-lane .st-facts > .st-line:nth-of-type(3) { grid-row: 4; }
    .st-lane .st-time { grid-row: 5; }
    .st-pair:has(.st-facts > code) .st-facts { grid-template-rows: auto 1.5em auto auto; }
    .st-result { grid-row: 4; align-content: start; }
    .st-lane .st-trace { grid-row: 5; }
  }
  @container simulator (width < 620px) {
    .st-saved,.st-pair { grid-template-columns: minmax(0,1fr); }
    .st-saved { gap: 12px; }
    .st-lane + .st-lane { border-inline-start: none; border-block-start: 1px solid var(--ms-border); }
    .st-presets button { flex: 1 1 12rem; }
  }
  @media (forced-colors: active) {
    .st-lab { --ms-accent: CanvasText; }
    .st-saved .st-line strong,.st-result strong:first-child { color: CanvasText; forced-color-adjust: none; }
    .st-track span { background: CanvasText; forced-color-adjust: none; }
    .st-lab button { color: ButtonText; border-color: ButtonText; background: ButtonFace; }
    .st-lab :focus-visible { outline-color: Highlight; }
    .st-result,.st-track,.st-lane + .st-lane { border-color: CanvasText; }
  }
}
`
