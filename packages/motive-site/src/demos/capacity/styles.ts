export const styles = `
@scope ([data-lesson="capacity-and-settlement/contention-and-weighted-capacity"]) {
  .ms-lesson-article { max-inline-size: 70rem; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ul,ol) { max-inline-size: 73ch; line-height: 1.62; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose h2 { line-height: 1.25; text-wrap: balance; margin-block: 1em .5em; }
  .ms-prose > section > h3 { margin-block: 1.7em .5em; text-wrap: balance; line-height: 1.35; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-table-scroll,.ms-callout,.ms-callout p) { max-inline-size: none; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll :is(th,td):nth-child(n) { min-width: 0; padding: 12px 10px; line-height: 1.52; }
  .ms-table-scroll th { background: var(--ms-well); }
  .ms-prose .ms-table-scroll th:first-child { width: 23%; }
  #fail-fast-and-waiting .ms-table-scroll { scroll-margin-block-start: calc(var(--ms-header) + 12px); }
  #fail-fast-and-waiting .ms-table-scroll th:first-child { width: 46%; }
  #fail-fast-and-waiting td:first-child .ms-inline-code { display: inline-block; max-inline-size: 100%; }
  .ms-prose .ms-table-scroll .ms-inline-code { background: transparent; padding: 0; }
  .ms-prose { container: prose / inline-size; }
  @container prose (width >= 34rem) {
    #capacity-boundary > p:first-of-type .ms-inline-code { white-space: nowrap; }
  }
  @media (max-width: 540px) {
    .ms-lesson-article :is(h1,h2,h3) { word-spacing: .055em; }
  }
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
    container: capacity / inline-size; overflow: clip; --pad: clamp(12px,2cqi,20px);
    margin-block: 28px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    font: 14px/1.5 var(--ms-font); background: var(--ms-surface); color: var(--ms-ink);
    text-wrap: wrap; scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .cp-lab :is(code,button,h4), .cp-lab { font-variant-numeric: tabular-nums lining-nums; }
  .cp-lab :is(h3,h4) { margin: 0; }
  .cp-lab h3 { font-size: 18px; line-height: 1.3; text-wrap: balance; }
  .cp-lab h4 { font-size: 15px; }
  .cp-lab button {
    min-block-size: 36px; line-height: 1.35; padding: 7px 10px; border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); font-size: 14px; font-weight: 550; background: var(--ms-surface-raised);
    transition: border-color 90ms ease;
    color: var(--ms-ink); text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .cp-lab button:enabled:hover { border-color: var(--ms-accent); color: var(--ms-accent); }
  .cp-lab button:disabled { background: var(--ms-well); border-style: dashed; color: var(--ms-ink-muted); }
  .cp-segments { display: flex; flex: 1; }
  .cp-segments button:not(:first-child) { border-start-start-radius: 0; border-end-start-radius: 0; margin-inline-start: -1px; }
  .cp-segments button:not(:last-child) { border-start-end-radius: 0; border-end-end-radius: 0; }
  .cp-lab button[aria-pressed=true]:enabled {
    color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); z-index: 1;
  }
  .cp-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 2; }
  .cp-segments button[aria-pressed=true]:focus-visible { outline-color: light-dark(var(--ms-ink), #fff); }
  .cp-head,.cp-toolbar,.cp-actions,.cp-outcome { display: flex; align-items: center; gap: 8px; }
  .cp-head { justify-content: space-between; padding: 12px var(--pad) 4px; }
  .cp-head button { background: transparent; border-color: transparent; color: var(--ms-accent); }
  .cp-prompt { text-wrap: pretty; }
  .cp-prompt,.cp-loading,.cp-lab [role=alert] { padding-inline: var(--pad); max-inline-size: 84ch; }
  .cp-toolbar,.cp-controls { padding: 14px var(--pad); gap: 10px 20px; flex-wrap: wrap; }
  .cp-controls { display: grid; }
  .cp-controls strong { flex: 0 0 8rem; }
  .cp-controls button { flex: 1; }
  .cp-notice,.cp-outcome { padding: 10px var(--pad); font-weight: 600; }
  .cp-console { background: var(--ms-surface); }
  .cp-notice,.cp-pool { background: var(--ms-well); }
  .cp-pool { display: grid; grid-template-columns: 1fr 1.2fr 1.2fr; padding: 14px var(--pad); gap: 12px; }
  .cp-pool > div { display: grid; align-content: start; gap: 4px; }
  .cp-meter { display: flex; gap: 4px; margin-block: 6px; width: 85%; }
  .cp-meter span { flex: 1; border: 1px solid var(--ms-ink-muted); border-radius: 2px; height: 8px; }
  .cp-meter [data-held] { background: var(--ms-ok); border-color: var(--ms-ok); }
  .cp-meter[data-draining] [data-held] {
    color: var(--ms-warn); border-color: currentColor;
    background: repeating-linear-gradient(120deg, currentColor 0 2px, transparent 2px 5px);
  }
  .cp-grant strong { color: var(--ms-ok); }
  .cp-queue:has(code) strong { color: var(--ms-warn); }
  .cp-outcome { min-block-size: calc(1lh + 20px); gap: 0 16px; color: var(--ms-ink-muted); }
  .cp-outcome code { font-size: 13px; color: var(--ms-ink); white-space: nowrap; }
  .cp-outcome[data-decision] strong { display: flex; gap: 8px; }
  .cp-outcome[data-decision=Granted] strong { color: var(--ms-ok); }
  .cp-outcome[data-decision=Busy] strong { color: var(--ms-warn); }
  .cp-outcome[data-decision=ExceedsCapacity] strong { color: var(--ms-error); }
  .cp-outcome[data-decision=Granted] strong::before { content: "✓" / ""; }
  .cp-outcome[data-decision=Busy] strong::before { content: "Ⅱ" / ""; }
  .cp-outcome[data-decision=ExceedsCapacity] strong::before { content: "×" / ""; }
  .cp-state,.cp-counts,.cp-held { color: var(--ms-ink-muted); font-size: 13px; }
  .cp-held,.cp-counts { color: light-dark(var(--ms-ink-muted), color-mix(in srgb, var(--ms-ink-muted) 70%, var(--ms-ink))); }
  .cp-books { display: grid; border-top: 1px solid var(--ms-border); grid-template-columns: repeat(4,minmax(0,1fr)); }
  .cp-book { display: flex; flex-direction: column; padding-top: 14px; border-inline-start: 1px solid var(--ms-border); }
  .cp-book:first-child { border: 0; }
  .cp-book > :is(h4,.cp-held),.cp-row,.cp-history { padding-inline: clamp(9px,1.4cqi,16px); }
  .cp-held { padding-bottom: 10px; }
  .cp-row,.cp-history { padding-block: 9px; border-top: 1px solid var(--ms-hairline); }
  .cp-job,.cp-state,.cp-counts { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 2px 5px; }
  .cp-job code,.cp-history li { white-space: nowrap; }
  .cp-job code { font-size: 13px; font-weight: 600; flex: 1; }
  .cp-job span,.cp-counts { font-size: 12px; }
  .cp-state span { background: var(--ms-well); border-radius: 4px; padding-inline: 4px; font-size: 12px; }
  .cp-row[data-state=Granted] { background: var(--ms-ok-soft); }
  .cp-row[data-state=Granted] strong { color: var(--ms-ok); }
  .cp-row[data-fence] { background: var(--ms-warn-soft); }
  .cp-overtaken { color: var(--ms-warn); font-weight: 650; }
  .cp-counts { min-block-size: 1.5em; }
  .cp-counts b { color: var(--ms-ink); }
  .cp-history { margin-top: auto; font-size: 13px; }
  .cp-lab .cp-history ol { margin: 4px 0 0; padding-inline-start: 1.5em; }
  .cp-lab .cp-history li { margin: 0; }
  .cp-lab .cp-history li:last-child { font-weight: 650; }
  @container capacity (width < 770px) {
    .cp-console { position: sticky; inset-block-start: var(--ms-header); z-index: 3; border-bottom: 1px solid var(--ms-border); }
    .cp-books { grid-template-columns: repeat(2,minmax(0,1fr)); row-gap: 14px; border-top: 0; }
    /* Keep the lower pair in place as released jobs leave the upper ledgers. */
    .cp-book:nth-child(-n+2) { min-block-size: 31em; border-bottom: 1px solid var(--ms-border); }
    .cp-book:nth-child(-n+2) .cp-requests { display: grid; grid-auto-rows: 1fr; flex: 1; }
    .cp-book:nth-child(-n+2) .cp-counts:empty { min-block-size: 0; }
    .cp-book:nth-child(odd) { border-inline-start: 0; }
    .cp-book:nth-child(n+3) { border-top: 1px solid var(--ms-border); }
    .cp-actions { flex: 1 1 100%; }
    .cp-actions button { flex: 1; }
  }
  @container capacity (width < 640px) {
    .cp-controls .cp-actions { flex-wrap: wrap; gap: 4px 8px; }
    .cp-controls strong { flex-basis: 100%; }
    .cp-pool { grid-template-columns: 1fr; gap: 8px; }
    .cp-pool > div { grid-template-columns: 6.5rem 1fr; align-items: center; }
    .cp-pool .cp-budget { grid-template-columns: max-content 1fr; gap: 16px; }
    .cp-meter { width: 100%; }
    .cp-outcome { min-block-size: calc(3lh + 20px); flex-direction: column; align-items: start; justify-content: center; }
    .cp-notice { font-size: 13px; }
  }
  @container capacity (width < 540px) {
    .cp-lab button { padding-inline: 6px; font-size: 13px; min-block-size: 42px; }
    .cp-job code { font-size: 12px; }
    .cp-book h4 { font-size: 14px; }
  }
  @container capacity (width < 345px) {
    .cp-books { grid-template-columns: minmax(0,1fr); }
    .cp-book + .cp-book { border-inline-start: 0; border-top: 1px solid var(--ms-border); }
  }
  @media (forced-colors: active) {
    .ms-lesson-article { --ms-accent: CanvasText; --ms-on-accent: Canvas; }
    .cp-lab button:enabled, .cp-lab button:enabled:hover {
      color: ButtonText; background: ButtonFace; border-color: ButtonText;
    }
    .cp-lab button[aria-pressed=true]:enabled {
      forced-color-adjust: none; color: Canvas; background: CanvasText; border-color: CanvasText;
    }
    .cp-lab button:disabled {
      forced-color-adjust: none; color: CanvasText; background: Canvas; border: 1px dashed CanvasText;
    }
    .cp-segments button[aria-pressed=true]:focus-visible { outline-color: Highlight; }
    .cp-meter [data-held] { forced-color-adjust: none; background: CanvasText; border-color: CanvasText; }
    .cp-meter[data-draining] [data-held] { color: CanvasText; }
    .cp-row[data-state=Granted] strong,.cp-overtaken,.cp-grant strong,.cp-queue:has(code) strong {
      border-inline-start: 3px solid CanvasText; padding-inline-start: 4px;
    }
  }
}
`
