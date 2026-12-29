export const styles = `
@scope ([data-lesson="recursive-systems/recursive-resource-propagation"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-intro .ms-eyebrow { display: none; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 24px; }
  .ms-lesson-article .ms-prose > section > :is(p,ul,ol) { max-inline-size: 64ch; line-height: 1.55; }
  .ms-prose > section > h2 { max-inline-size: 54ch; line-height: 1.2; }
  .ms-prose > section > p a { padding-block: 3px; }
  .ms-lesson-prose .ms-prose :is(.rr-instrument,.ms-table-scroll,figure,.ms-source-fold) { max-inline-size: 60rem; }
  .ms-prose figure .ms-code-scroll { overflow-x: auto; }
  .ms-prose figure .ms-code-scroll :is(pre,code,.ms-source) {
    white-space: pre; overflow-wrap: normal; inline-size: max-content; text-indent: 0; padding-inline-start: 0;
  }
  .ms-prose .ms-inline-code { padding-inline: .15em; font-variant-ligatures: none; box-decoration-break: slice; }
  .ms-prose p .ms-inline-code { overflow-wrap: break-word; }
  @media (width < 560px) {
    .ms-prose p .ms-inline-code { font-size: .85em; }
  }
  .ms-prose .ms-table-scroll { container: rr-table / inline-size; }
  .ms-prose .ms-table-scroll table { font-size: 14px; }
  .ms-prose .ms-table-scroll td:nth-child(3) code { color: var(--ms-error); background: transparent; }
  @container rr-table (width >= 740px) {
    .ms-prose .ms-table-scroll table { table-layout: fixed; }
    .ms-table-scroll th:nth-child(2) { width: 17%; }
    .ms-table-scroll th:nth-child(3) { width: 36%; }
    .ms-table-scroll td:nth-child(3) code { font-size: 12px; }
  }
  @container rr-table (width < 740px) {
    .ms-prose .ms-table-scroll table {
      display: block;
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,max(46%,310px)),1fr)); gap: 14px; }
      & tr { display: block; border-block-start: 1px solid var(--ms-border); padding-block: 8px; }
      & td[data-column] { display: block; min-inline-size: 0; padding: 4px 0; border: 0; }
      & td::before { display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 12px; font-weight: 570; }
    }
  }
  .rr-instrument {
    container: rr / inline-size; margin-block: 18px 30px; border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); background: var(--ms-surface); box-shadow: var(--ms-shadow);
    font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; font-variant-ligatures: none;
  }
  .rr-instrument > * { --pad: clamp(12px,2.25cqi,22px); }
  .rr-instrument code { font: 500 12px/1.5 var(--ms-mono); }
  .rr-instrument [data-ink="active"] { color: var(--ms-accent); }
  .rr-instrument [data-ink="error"] { color: var(--ms-error); }
  .rr-instrument [data-ink="warn"] { color: var(--ms-warn); }
  .rr-instrument [data-ink="ok"] { color: var(--ms-ok); }
  .rr-instrument [data-ink="muted"] { color: var(--ms-ink-muted); }
  .rr-bar, .rr-tray, .rr-lanes { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .rr-bar { grid-template-columns: repeat(3,minmax(0,1fr)) auto; gap: 8px; padding: 14px var(--pad); }
  .rr-instrument button {
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-border);
    border-radius: var(--ms-inner); padding: 7px 12px; font-weight: 580; font-size: 14px;
    min-block-size: 40px; text-wrap: balance; line-height: 1.3; scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .rr-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
  .rr-instrument button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); border-color: var(--ms-hairline); }
  .rr-bar button:enabled:not([data-command="reset"]) { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
  .rr-bar button:enabled:hover { box-shadow: inset 0 0 0 2px currentColor; }
  .rr-route, .rr-line, .rr-leaf, .rr-need { display: flex; align-items: baseline; justify-content: space-between; gap: 4px 12px; flex-wrap: wrap; }
  .rr-route { align-items: center; background: var(--ms-well); border-block: 1px solid var(--ms-hairline); padding: 12px var(--pad); }
  .rr-route > div { display: grid; font-size: 13px; }
  .rr-route > div:not(.rr-status) { position: relative; padding-inline-start: 26px; }
  .rr-route > div:not(.rr-status)::before { content: "→" / ""; position: absolute; inset-inline-start: 0; top: 4px; font-size: 18px; color: var(--ms-ink-muted); }
  .rr-route code, .rr-status strong { color: var(--ms-accent); }
  .rr-status { text-align: end; }
  .rr-lane { padding: var(--pad); }
  .rr-lane + .rr-lane { border-inline-start: 1px solid var(--ms-hairline); }
  .rr-line h3 { font-size: 18px; line-height: 1.25; }
  .rr-line code, .rr-policy, .rr-log, .rr-status span { color: var(--ms-ink-muted); }
  .rr-policy { font-size: 13px; margin-block: 4px 12px; }
  .rr-leaf, .rr-log { border-block-start: 1px solid var(--ms-hairline); padding-block: 10px; }
  .rr-leaf strong:first-child { min-inline-size: 5ch; }
  .rr-leaf strong:last-child { margin-inline-start: auto; font-size: 13px; }
  .rr-log { display: grid; gap: 2px; padding-block-end: 0; font-size: 13px; }
  .rr-witness { border-block-start: 1px solid var(--ms-hairline); padding: 14px var(--pad); }
  .rr-tray { background: var(--ms-well); border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); padding: 3px; gap: 4px; }
  .rr-tray button { background: transparent; border-color: transparent; box-shadow: none; }
  .rr-tray button:enabled:hover, .rr-tray button[aria-pressed="true"] { color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .rr-tray button[aria-pressed="true"] { border-color: var(--ms-accent); }
  .rr-result { margin-block-start: 12px; font-size: 13px; }
  .rr-result > div { border-inline-start: 2px solid var(--ms-error); padding-inline-start: 12px; }
  .rr-result code[data-ink] { display: block; margin-block: 3px 6px; font-size: 14px; }
  .rr-need { padding-block-start: 6px; }
  @container rr (width < 690px) {
    .rr-bar { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .rr-instrument button { padding-inline: 6px; font-size: 13px; }
    .rr-lanes { grid-template-columns: minmax(0,1fr); }
    .rr-lane + .rr-lane { border: 0; border-block-start: 1px solid var(--ms-hairline); }
    .rr-route { display: grid; grid-template-columns: 1fr 1fr; }
    .rr-route > div:not(.rr-status) { grid-column: 1 / -1; display: flex; justify-content: space-between; }
    .rr-route > div:not(.rr-status)::before { top: -4px; }
    .rr-status { grid-row: 1; grid-column: 2; }
  }
  @container rr (width < 345px) {
    .rr-leaf code { order: 1; flex-basis: 100%; }
    .rr-result code[data-ink] { font-size: 12px; }
    .rr-tray { grid-template-columns: minmax(0,1fr); }
  }
  @media (forced-colors: active) {
    :scope { --ms-accent: CanvasText; }
    .rr-instrument, .rr-instrument button:enabled, .rr-tray { border-color: ButtonText; }
    .rr-route code, .rr-status strong, .rr-instrument [data-ink] { color: CanvasText; }

    .rr-instrument button:disabled { border-color: GrayText; color: ButtonText; border-style: dashed; }
    .rr-instrument button:focus-visible { outline-color: CanvasText; }
    .rr-tray button[aria-pressed="false"]:enabled { color: ButtonText; border-color: transparent; }
    .rr-tray button[aria-pressed="true"]:enabled, .rr-bar button:enabled:not([data-command="reset"]) {
      forced-color-adjust: none; background: ButtonText; border-color: ButtonText; color: ButtonFace;
    }
  }
}
`
