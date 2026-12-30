export const styles = `
@scope ([data-lesson="capacity-and-settlement/contention-and-weighted-capacity"]) {
  .ms-lesson-article { max-inline-size: 70rem; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ul,ol,.ms-callout) { max-inline-size: 73ch; line-height: 1.62; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose h2 { line-height: 1.25; text-wrap: balance; margin-block: 1em .5em; }
  .ms-prose > section > h3 { margin-block: 1.7em .5em; text-wrap: balance; line-height: 1.35; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-table-scroll) { max-inline-size: none; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll :is(th,td):nth-child(n) { min-width: 0; padding: 12px 10px; line-height: 1.52; }
  .ms-table-scroll th { background: var(--ms-well); }
  .ms-prose .ms-table-scroll th:first-child { width: 23%; }
  .ms-prose .ms-table-scroll .ms-inline-code { background: transparent; padding: 0; }
  .ms-prose { container: prose / inline-size; }
  @container prose (width < 670px) {
    .ms-prose .ms-table-scroll table {
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody { display: block; }
      & tbody tr { display: grid; padding-block: 12px; gap: 8px; border-block-start: 1px solid var(--ms-border); }
      & td[data-column]:nth-child(n) { padding: 0; border: 0; font-size: 14px; }
      & td[data-column]:first-child { font-weight: 650; font-size: 16px; }
      & td[data-column]:first-child::before { content: none; }
      & td[data-column]:nth-child(n+2)::before {
        display: block; content: attr(data-column) / ""; font-size: 13px; color: var(--ms-ink-muted); font-weight: 600;
      }
    }
  }
  .cp-lab {
    container: capacity / inline-size; --pad: clamp(12px,2cqi,20px);
    margin-block: 28px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    font: 14px/1.5 var(--ms-font); background: var(--ms-surface); color: var(--ms-ink);
    text-wrap: wrap; scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .cp-lab :is(code,button,h4,dd), .cp-lab { font-variant-numeric: tabular-nums lining-nums; }
  .cp-lab :is(h3,h4,dd,dl) { margin: 0; }
  .cp-lab h3 { font-size: 18px; line-height: 1.3; text-wrap: balance; }
  .cp-lab h4 { font-size: 15px; }
  .cp-lab button {
    min-block-size: 36px; line-height: 1.35; padding: 7px 10px; border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); font-size: 14px; font-weight: 550; background: var(--ms-surface-raised);
    color: var(--ms-ink); text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .cp-lab button:enabled:hover { border-color: var(--ms-accent); color: var(--ms-accent); }
  .cp-lab button:disabled { background: var(--ms-well); border-style: dashed; color: var(--ms-ink-muted); }
  .cp-lab button[aria-pressed=true] { color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle); box-shadow: inset 0 0 0 1px; }
  .cp-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .cp-head,.cp-toolbar,.cp-actions,.cp-summary,.cp-verdict { display: flex; align-items: center; gap: 8px; }
  .cp-head { justify-content: space-between; padding: 12px var(--pad) 4px; }
  .cp-head button { background: transparent; border-color: transparent; color: var(--ms-accent); }
  .cp-prompt { text-wrap: pretty; }
  .cp-prompt,.cp-loading,.cp-lab [role=alert] { padding-inline: var(--pad); max-inline-size: 84ch; }
  .cp-toolbar,.cp-summary,.cp-verdict { padding: 14px var(--pad); flex-wrap: wrap; gap: 10px 20px; }
  .cp-summary,.cp-verdict { padding-block: 10px; background: var(--ms-well); }
  .cp-verdict code { display: block; }
  .cp-verdict > div { flex: 1 1 17rem; }
  .cp-done { color: var(--ms-ok); }
  .cp-facts,.cp-books { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .cp-facts,.cp-input { padding: 16px var(--pad); gap: 12px; }
  .cp-facts dt,.cp-state,.cp-counts,.cp-held { color: var(--ms-ink-muted); font-size: 13px; }
  .cp-facts dd { font-size: 16px; font-weight: 580; }
  .cp-input { border-top: 1px solid var(--ms-border); display: grid; }
  .cp-input .cp-actions { flex-wrap: wrap; }
  .cp-books { grid-template-columns: repeat(4,minmax(0,1fr)); }
  .cp-book { display: flex; flex-direction: column; padding-top: 14px; border-inline-start: 1px solid var(--ms-border); }
  .cp-book:first-child { border: 0; }
  .cp-book > :is(h4,.cp-held),.cp-row,.cp-history { padding-inline: clamp(9px,1.4cqi,16px); }
  .cp-held { padding-bottom: 10px; }
  .cp-row,.cp-history { padding-block: 9px; border-top: 1px solid var(--ms-hairline); }
  .cp-job,.cp-state,.cp-counts { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 2px 5px; }
  .cp-job code { font-size: 13px; font-weight: 600; flex: 1; }
  .cp-job span,.cp-counts { font-size: 12px; }
  .cp-state span { background: var(--ms-well); border-radius: 4px; padding-inline: 4px; font-size: 12px; }
  .cp-row[data-state=Granted] { background: var(--ms-ok-soft); }
  .cp-row[data-state=Granted] strong { color: var(--ms-ok); }
  .cp-row[data-fence] { background: var(--ms-warn-soft); }
  .cp-row[data-fence] .cp-counts { color: var(--ms-warn); font-weight: 650; }
  .cp-counts b { color: var(--ms-ink); }
  .cp-history { margin-top: auto; font-size: 13px; }
  .cp-lab .cp-history ol { margin: 4px 0 0; padding-inline-start: 1.5em; }
  .cp-lab .cp-history li { margin: 0; }
  .cp-lab .cp-history li:last-child { font-weight: 650; }
  @container capacity (width < 770px) {
    .cp-books { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .cp-book:nth-child(odd) { border-inline-start: 0; }
    .cp-book:nth-child(n+3) { border-top: 1px solid var(--ms-border); }
    .cp-actions { flex: 1 1 100%; }
    .cp-actions button { flex: 1; }
  }
  @container capacity (width < 540px) {
    .cp-facts { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .cp-facts dd { font-size: 14px; }
    .cp-lab button { padding-inline: 6px; font-size: 13px; min-block-size: 42px; }
    .cp-input .cp-actions button { flex-basis: 100%; }
    .cp-job code { font-size: 12px; }
    .cp-summary { gap: 4px 12px; }
    .cp-book h4 { font-size: 14px; }
  }
  @container capacity (width < 345px) {
    .cp-books { grid-template-columns: minmax(0,1fr); }
    .cp-book + .cp-book { border-inline-start: 0; border-top: 1px solid var(--ms-border); }
  }
  @media (forced-colors: active) {
    .cp-lab button:enabled, .cp-lab button:enabled:hover {
      color: ButtonText; background: ButtonFace; border-color: ButtonText;
    }
    .cp-lab button[aria-pressed=true] { outline: 2px solid ButtonText; outline-offset: -4px; text-decoration: underline; }
    .cp-lab button:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
    .cp-row[data-state=Granted] strong,.cp-row[data-fence] .cp-counts { text-decoration: underline; }
  }
}
`
