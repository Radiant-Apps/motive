export const styles = `
@layer site-components {
 @scope ([data-lesson="multiplicity/membership-epochs"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article { --ms-measure: 64ch; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose figcaption a { display: inline-block; padding-block: 5px; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose > section > div:has(.ms-source-fold),
  .ms-lesson-prose .ms-prose > section > .ep-lab { max-inline-size: 60rem; }
  .ms-lesson-prose .ms-prose .ms-source-fold summary { flex-wrap: wrap; gap: 6px 12px; }
  .ep-lab {
    container: epochs / inline-size; margin-block: 20px; border-radius: var(--ms-radius);
    border: 1px solid var(--ms-hairline); background: var(--ms-surface); color: var(--ms-ink);
    font: 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums; box-shadow: var(--ms-shadow);
    overflow-wrap: anywhere;
  }
  .ep-lab > * { --pad: clamp(10px,2.4cqi,20px); padding: 12px var(--pad); }
  .ep-modes { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 5px; padding-block: var(--pad) 0; }
  .ep-controls, .ep-line, .ep-head, .ep-query, .ep-queue, .ep-meta, .ep-window, .ep-ribbon {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
  }
  .ep-lab button {
    min-block-size: 38px; min-inline-size: 0; padding: 6px 12px; border-radius: 6px;
    border: 1px solid var(--ms-border); background: var(--ms-surface-raised); color: var(--ms-ink);
    font: 560 13px/1.35 var(--ms-font); scroll-margin-block-start: calc(var(--ms-header) + 12px);
  }
  .ep-modes button { padding-inline: 5px; text-wrap: balance; }
  .ep-lab button:is([aria-pressed=true], [data-command^="Index:"]:enabled) {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .ep-lab button:hover:enabled { text-decoration: underline; text-underline-offset: 3px; }
  .ep-lab button:disabled { border-style: dashed; color: var(--ms-ink-muted); background: var(--ms-well); }
  .ep-lab :is(button,summary):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .ep-controls [data-command=Reset] { margin-inline-start: auto; }
  .ep-status, .ep-history { border-block-start: 1px solid var(--ms-hairline); }
  .ep-status { background: var(--ms-well); border-block-end: 1px solid var(--ms-hairline); }
  .ep-line, .ep-query { justify-content: space-between; }
  .ep-line span, .ep-query, .ep-meta, .ep-status, .ep-history details, .ep-note {
    color: var(--ms-ink-muted); font-size: 13px;
  }
  .ep-status .ep-line { justify-content: start; column-gap: 18px; }
  .ep-status strong { color: var(--ms-ink); font-size: 15px; margin-inline-end: auto; }
  .ep-trace, .ep-status .ep-alert, .ep-queue, .ep-meta, .ep-query, .ep-line span, .ep-history details > div {
    font-family: var(--ms-mono); font-variant-ligatures: none;
  }
  .ep-trace { color: var(--ms-ink); margin-block-start: 4px; }
  .ep-queue, .ep-window { gap: 6px; }
  .ep-queue { padding-block: 8px 16px; }
  .ep-queue span {
    display: grid; place-items: center; min-inline-size: 34px; min-block-size: 30px;
    padding-inline: 5px; border-radius: 8px; background: var(--ms-well); border: 1px dashed var(--ms-border);
  }
  .ep-window { padding: 0 4px 4px; border: 2px solid var(--ms-accent); border-block-start: 0; border-radius: 0 0 8px 8px; }
  .ep-window span, .ep-ribbon [data-open] { background: var(--ms-accent-subtle); color: var(--ms-accent); border: 1px solid currentColor; font-weight: 600; }
  .ep-alert, .ep-queue [data-stranded] { color: var(--ms-error); background: var(--ms-error-soft); border-color: currentColor; }
  .ep-alert { border-inline-start: 3px solid; padding: 8px 10px; margin-block: 5px 10px; font-weight: 560; }
  .ep-cards { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; margin-block: 8px 12px; }
  .ep-member { border: 1px solid var(--ms-hairline); border-inline-start: 3px solid currentColor; border-radius: 8px; padding: 10px 12px; color: var(--ms-accent); }
  .ep-member[data-state=Settled] { color: var(--ms-ok); border-inline-start-style: double; }
  .ep-head strong { font: 600 21px/1 var(--ms-mono); color: var(--ms-ink); }
  .ep-head span { font-weight: 560; }
  .ep-head button { margin-inline-start: auto; }
  .ep-meta { margin-block-start: 8px; gap: 3px 14px; }
  .ep-meta, .ep-query { font-size: 12px; }
  .ep-note { margin-block-start: 6px; }
  .ep-ribbon { margin-block-start: 7px; gap: 6px; }
  .ep-ribbon > div { padding: 4px 9px; background: var(--ms-well); border-radius: 6px; font-size: 13px; }
  .ep-history summary { padding-block: 7px; cursor: pointer; }
  .ep-history details > div { padding-block: 6px; border-block-start: 1px solid var(--ms-hairline); }
  @container epochs (width < 675px) {
    .ep-modes, .ep-controls { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 6px; }
    .ep-controls button { padding-inline: 3px; }
    .ep-controls [data-command=Reset] { margin: 0; }
    .ep-controls :is([data-command=Guard],[data-command^="Stale:"]) { grid-column: 1 / -1; }
    .ep-status .ep-line { column-gap: 10px; }
    .ep-line span, .ep-trace { font-size: 12px; }
  }
  @container epochs (width < 490px) {
    .ep-cards { grid-template-columns: minmax(0,1fr); gap: 6px; }
    .ep-member { padding: 8px; }
    .ep-meta { gap: 2px 10px; }
    .ep-window, .ep-queue { gap: 4px; }
    .ep-queue span { min-inline-size: 29px; }
    .ep-query { gap: 4px; }
  }
  @media (forced-colors: active) {
    .ep-lab { --ms-accent: CanvasText; --ms-on-accent: Canvas; }
    .ep-lab button { forced-color-adjust: none; border-color: CanvasText; color: CanvasText; background: Canvas; }
    .ep-lab button[aria-pressed=true] { text-decoration: underline; text-underline-offset: 3px; }
    .ep-lab button:disabled { border-color: CanvasText; }
    .ep-lab :is(button,summary):focus-visible { outline: 2px solid CanvasText; outline-offset: 1px; }
    .ep-window, .ep-window span, .ep-ribbon [data-open] { border-color: CanvasText; }
    .ep-queue [data-stranded], .ep-alert { border: 3px double CanvasText; }
  }
 }
}
`
