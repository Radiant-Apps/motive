export const styles = `
@scope ([data-lesson="supervision/activity-defect"]) {
  .ms-lesson-prose, .ms-pagination { max-inline-size: 57rem; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ul) { max-inline-size: 66ch; text-wrap: pretty; }
  .ms-prose h2 { text-wrap: balance; line-height: 1.24; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-inline-code { overflow-wrap: anywhere; white-space: normal; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; }
  .ms-table-scroll td code { padding: 0; background: transparent; }
  @media (width >= 560px) {
    .ms-table-scroll :is(th,td):first-child { white-space: nowrap; }
    .ms-table-scroll td:first-child .ms-inline-code { display: inline-block; inline-size: max-content; white-space: nowrap; }
    .ms-table-scroll td:first-child wbr { display: none; }
  }
  .ad-lab {
    container: render / inline-size; --pad: clamp(12px, 2.3cqi, 20px);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); color: var(--ms-ink); box-shadow: var(--ms-shadow);
    margin-block: 18px 26px; font: 500 14px/1.45 var(--ms-font);
  }
  .ad-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .ad-lab :is(code,summary,.ad-snapshots strong) { font: 550 13px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums; }
  .ad-head h3 { margin: 0; font-size: 18px; line-height: 1.3; text-wrap: balance; }
  .ad-head, .ad-loading, .ad-lab [role=alert] { padding: 14px var(--pad); }
  .ad-lab button {
    padding: 8px 10px; min-block-size: 39px; border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); color: var(--ms-ink); background: var(--ms-surface-raised);
    font: 580 14px/1.35 var(--ms-font); text-wrap: balance; cursor: pointer;
    scroll-margin-block: calc(var(--ms-header) + 16px) 16px;
  }
  .ad-lab :is(button:enabled,summary):hover { text-decoration: underline; text-underline-offset: 3px; }
  .ad-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .ad-lab button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); border-style: dashed; cursor: default; }
  .ad-lab button:enabled[aria-pressed=true] {
    border-color: var(--ms-accent); color: var(--ms-accent); background: var(--ms-accent-subtle);
    box-shadow: inset 0 -2px currentColor;
  }
  .ad-options,.ad-actions { display: flex; gap: 8px; padding-inline: var(--pad); flex-wrap: wrap; }
  .ad-options > button { flex: 1 1 11em; }
  .ad-actions > button { flex: auto; }
  .ad-faults,.ad-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .ad-faults { margin-block: 14px; border-block: 1px solid var(--ms-border); background: var(--ms-well); }
  .ad-faults > div { display: grid; gap: 8px; padding: 12px var(--pad) 16px; grid-template-rows: auto 1fr 1fr; }
  .ad-faults > div + div { border-inline-start: 1px solid var(--ms-border); grid-template-columns: 1fr 1.3fr; }
  .ad-faults :is(strong, button:first-of-type) { grid-column: 1 / -1; }
  .ad-faults button:first-of-type:enabled { color: var(--ms-accent); border-color: currentColor; }
  .ad-readout[data-outcome=rollback] { --ad-tone: var(--ms-warn); }
  .ad-readout[data-outcome=handled] { --ad-tone: var(--ms-ok); }
  .ad-readout[data-outcome=parked] { --ad-tone: var(--ms-error); }
  .ad-attempt { color: var(--ms-ink-muted); font-size: 13px; margin-block-end: 2px; }
  .ad-readout { --ad-ink: color-mix(in oklab, var(--ad-tone, var(--ms-accent)) 86%, var(--ms-ink)); padding: 14px var(--pad); margin-block-start: 14px; border-block-start: 1px solid var(--ms-border); background: var(--ms-well); border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .ad-line,.ad-arming { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; justify-content: space-between; }
  .ad-line > strong { font-size: 16px; font-weight: 700; color: var(--ad-ink); }
  .ad-path { display: block; margin-block-start: 4px; }
  .ad-pair { margin-block: 12px; border-block: 1px solid var(--ms-border); }
  .ad-pair > div { padding: 10px var(--pad) 10px 0; }
  .ad-pair > div + div { padding-inline: var(--pad) 0; border-inline-start: 1px solid var(--ms-border); }
  .ad-snapshots > div { display: grid; grid-template-columns: 1fr auto; align-items: baseline; align-content: start; gap: 4px 8px; }
  .ad-snapshots > div:has(details:not([open])) b { grid-column: 1/-1; }
  .ad-snapshots > div:last-child strong { color: var(--ad-ink); }
  .ad-snapshots b { text-align: end; font-size: 13px; }
  .ad-lab summary { min-block-size: 28px; padding-block: 4px; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
  .ad-lab details[open] { grid-column: 1/-1; }
  .ad-snapshots span,.ad-retry,.ad-incident > code,.ad-incident .ad-pair code { color: var(--ms-ink-muted); font-size: 13px; }
  .ad-incident,.ad-note { border-block-start: 1px solid var(--ms-border); margin-block-start: 12px; padding-block-start: 12px; display: grid; gap: 6px; }
  .ad-incident .ad-pair { margin: 6px 0; }
  .ad-incident .ad-pair code { display: block; margin-block-end: 6px; }
  .ad-incident ol { padding-inline-start: 1.4em; margin: 0; }
  .ad-incident li { margin: 0; }
  @container render (width < 660px) {
    .ad-options > button { flex: 1 1 100%; }
    .ad-snapshots > div { grid-template-columns: 1fr; gap: 2px; align-content: start; }
    .ad-snapshots b { grid-column: 1/-1; text-align: start; }
    .ad-snapshots strong { margin-block-end: 6px; }
    .ad-incident .ad-pair { grid-template-columns: 1fr; }
    .ad-incident .ad-pair > div + div { border: 0; padding-inline: 0; }
    .ad-lab button { padding: 7px 5px; font-size: 13px; }
    .ad-actions { display: grid; grid-template-columns: 1fr 1.5fr; }
    .ad-actions button:nth-child(3) { grid-column: 2; grid-row: 2; }
    .ad-actions wbr { display: none; }
  }
  @container render (width < 480px) {
    .ad-faults { grid-template-columns: 1fr; }
    .ad-faults > div + div { border-inline-start: 0; border-block-start: 1px solid var(--ms-border); }
  }
  @media (forced-colors: active) {
    .ad-lab { --ms-accent: CanvasText; }
    .ad-lab button:enabled[aria-pressed=true] { outline: 2px solid ButtonText; outline-offset: -4px; text-decoration: underline; }
    .ad-lab :is(button,summary):focus-visible { outline: 3px solid CanvasText; outline-offset: 2px; }
    .ad-lab button:disabled { color: GrayText; border-color: GrayText; }
    .ad-readout { --ad-ink: CanvasText; }
  }
}
`
