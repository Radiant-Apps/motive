export const styles = `
@scope ([data-lesson="capacity-and-settlement/expiration-and-acknowledgement"]) {
  .ms-lesson-article { max-inline-size: 70rem; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ul,ol) { max-inline-size: 73ch; line-height: 1.62; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose h2 { line-height: 1.25; margin-block: 1.2em .5em; text-wrap: balance; }
  .ms-prose > section > h3 { margin-block: 1.7em .5em; text-wrap: balance; line-height: 1.35; }
  .ms-prose h3 > span[id] { display: block; scroll-margin-block-start: calc(var(--ms-header) + 20px); }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-table-scroll) { max-inline-size: none; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll :is(th,td):nth-child(n) { min-width: 0; padding: 12px 10px; line-height: 1.52; }
  .ms-table-scroll th { background: var(--ms-well); }
  .ms-table-scroll th:first-child { width: 24%; }
  .ms-table-scroll th:last-child { width: 25%; }
  .ms-prose { container: prose / inline-size; }
  .ms-prose .ms-source-fold { max-inline-size: none; }
  .ms-prose .ms-source-fold summary { flex-wrap: wrap; gap: 4px 12px; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 20px; }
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
  :scope[data-polarity="dark"] .ms-lesson-article { --ms-ink-muted: oklch(.82 .02 256); }
  .ex-lab {
    container: retention / inline-size; --pad: clamp(12px,2.4cqi,20px);
    margin-block: 22px 30px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    font: 14px/1.5 var(--ms-font); background: var(--ms-surface); color: var(--ms-ink);
    text-wrap: wrap; overflow-wrap: anywhere; scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .ex-lab h3 { margin: 0; font-size: 18px; line-height: 1.3; }
  .ex-lab :is(button,code), .ex-body { font-variant-numeric: tabular-nums lining-nums; }
  .ex-lab code { white-space: pre-wrap; font-size: 13px; }
  .ex-lab button {
    min-block-size: 38px; line-height: 1.35; padding: 7px 10px; border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); font-size: 14px; font-weight: 550; background: var(--ms-surface-raised);
    color: var(--ms-ink); text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .ex-lab button:disabled { background: var(--ms-well); border-style: dashed; color: var(--ms-ink-muted); }
  .ex-lab button:enabled:hover { border-color: var(--ms-accent); text-decoration: underline; text-underline-offset: 3px; }
  .ex-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 2; }
  .ex-lab button:is([aria-pressed=true],[data-active=true]):enabled, .ex-packet[data-held=true] button {
    background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent);
  }
  .ex-head,.ex-row,.ex-actions,.ex-result,.ex-history,.ex-packet {
    display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
  }
  .ex-head,.ex-packet { justify-content: space-between; }
  .ex-head { padding: 10px var(--pad); flex-wrap: nowrap; }
  .ex-head button { border-color: transparent; color: var(--ms-accent); background: transparent; }
  .ex-row,.ex-result,.ex-history { gap: 6px 16px; }
  .ex-actions button { flex: 1 1 auto; }
  .ex-display,.ex-controls,.ex-presets,.ex-loading,.ex-lab [role=alert],.ex-wire { padding: 14px var(--pad); }
  .ex-display,.ex-stores { background: var(--ms-well); }
  .ex-clock { font-size: 21px; }
  .ex-alarm { margin-inline-start: auto; border: 1px solid currentColor; border-radius: 30px; padding: 2px 10px; color: var(--ms-accent); }
  .ex-alarm[data-detached=true] { border-style: dashed; color: var(--ms-warn); }
  .ex-axis {
    position: relative; margin: calc(1lh + 15px) 3px 6px; height: 22px; border-block: 1px solid var(--ms-ink-muted);
  }
  .ex-axis > span { position: absolute; }
  .ex-tick { inset-block: 0; border-inline-start: 1px solid var(--ms-ink-muted); }
  .ex-life { top: 4px; height: 6px; background: var(--ms-accent); }
  .ex-life[data-ended=true] { background: transparent; border-top: 3px dashed var(--ms-ink-muted); }
  .ex-reader { bottom: 2px; min-width: 4px; border-bottom: 5px double var(--ms-ok); }
  .ex-now { inset-block: -4px; border-inline-start: 3px solid var(--ms-ink); }
  .ex-now::before { position: absolute; content: ""; top: -2px; left: -6px; border: 5px solid transparent; border-block-start-color: var(--ms-ink); }
  .ex-pin {
    bottom: -3px; padding: 0 5px 34px 0; transform: translateX(-100%); white-space: nowrap;
    border-inline-end: 2px dashed; color: var(--ms-warn); font-weight: 650;
  }
  .ex-scale { position: relative; display: flex; justify-content: space-between; color: var(--ms-ink-muted); font-size: 13px; }
  .ex-scale span:not(:first-child,:last-child) { position: absolute; transform: translateX(-50%); }
  .ex-scale span:nth-child(2) { left: 20%; }
  .ex-scale span:nth-child(3) { left: 40%; }
  .ex-scale span:nth-child(4) { left: 60%; }
  .ex-scale span:nth-child(5) { left: 80%; }
  .ex-history { margin-top: 10px; }
  .ex-history strong { color: var(--ms-ok); }
  .ex-result {
    --tone: var(--ms-ink-muted);
    border-inline-start: 4px solid var(--tone); padding: 8px 12px; margin-top: 10px;
    background: color-mix(in oklab, var(--tone) 8%, var(--ms-surface));
  }
  .ex-result strong { color: var(--tone); }
  .ex-result[data-outcome=Granted] { --tone: var(--ms-ok); }
  .ex-result[data-outcome=Expired] { --tone: var(--ms-warn); }
  .ex-result[data-outcome=Closed] { --tone: var(--ms-error); }
  .ex-result[data-outcome=Granted] strong::before { content: "✓ " / ""; }
  .ex-result:is([data-outcome=Closed],[data-outcome=Expired]) { border-inline-start-style: double; }
  .ex-result:is([data-outcome=Closed],[data-outcome=Expired]) strong::before { content: "⚠︎ " / ""; }
  .ex-lab .ex-secondary button, .ex-lab .ex-packet[data-held=false] button {
    font-size: 13px; font-weight: 500; background: transparent;
  }
  .ex-lab .ex-secondary button { min-block-size: 34px; }
  .ex-lab .ex-secondary button:enabled { color: var(--ms-ink-muted); }
  .ex-notice:not(:empty) { margin-top: 10px; color: var(--ms-ink-muted); }
  .ex-controls { display: grid; gap: 10px; }
  .ex-controls .ex-secondary:empty { display: none; }
  .ex-policy { display: flex; justify-self: start; max-width: 100%; }
  .ex-policy button { font-size: 13px; }
  .ex-policy button:first-child { border-start-end-radius: 0; border-end-end-radius: 0; }
  .ex-policy button:last-child { border-start-start-radius: 0; border-end-start-radius: 0; margin-left: -1px; }
  .ex-lab .ex-policy button[aria-pressed=true]:enabled {
    background: var(--ms-ink); border-color: var(--ms-ink); color: var(--ms-surface);
  }
  .ex-presets { padding-top: 0; }
  .ex-packet { border-block-start: 1px solid var(--ms-border); }
  .ex-wire { padding-top: 0; }
  .ex-wire > .ex-actions { margin-bottom: 12px; }
  .ex-packet button { min-inline-size: 184px; }
  .ex-packet { padding-block: 10px; }
  .ex-packet[data-held=true] strong { color: var(--ms-warn); }
  .ex-id { color: var(--ms-ink-muted); font-size: 13px; }
  .ex-stores { display: grid; grid-template-columns: minmax(0,2fr) minmax(0,3fr); margin-top: 10px; border-radius: var(--ms-inner); }
  .ex-stores > div { padding: 12px; display: grid; gap: 6px; align-content: start; }
  .ex-stores > div:nth-child(2) { border-inline-start: 1px solid var(--ms-border); }
  .ex-stores > div:nth-child(2) strong { color: var(--ms-accent); }
  .ex-stores span span { display: inline-block; }
  .ex-stores [data-diverged=true] {
    border-inline-start: 4px double var(--ms-error);
    background: color-mix(in oklab, var(--ms-error) 9%, var(--ms-well));
  }
  .ex-stores [data-diverged=true] b { color: var(--ms-error); }
  .ex-stores [data-diverged=true] b::before { content: "⚠︎ " / ""; }
  .ex-decision { grid-column: 1/-1; border-top: 1px solid var(--ms-border); }
  @container retention (width < 550px) {
    .ex-actions { display: grid; align-items: stretch; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ex-actions button:last-child:nth-child(odd) { grid-column: 1/-1; }
    .ex-row { gap: 6px 10px; }
    .ex-alarm { margin: 0; }
    .ex-stores { grid-template-columns: minmax(0,1fr); }
    .ex-stores > div:nth-child(2) { border-inline-start: 0; border-top: 1px solid var(--ms-border); }
    .ex-scale span:not(:first-child,:last-child) { display: none; }
    .ex-lab button { padding-inline: 6px; }
    .ex-packet button { width: 100%; }
    .ex-packet { gap: 6px; padding-block: 8px; }
    .ex-id code { display: block; }
    .ex-policy { justify-self: stretch; }
    .ex-policy button { flex: 1 1 auto; }
    .ex-result { gap: 3px; }
    .ex-result span { width: 100%; font-size: 13px; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .ex-now { transition: left 170ms ease-out; }
    .ex-reader { transition: width 170ms ease-out; }
  }
  @media (forced-colors: active) {
    .ex-lab {
      --ms-ink: CanvasText; --ms-well: Canvas; --ms-surface: Canvas;
      --ms-border: CanvasText; --ms-ink-muted: CanvasText; --ms-accent: CanvasText;
      --ms-ok: CanvasText; --ms-warn: CanvasText; --ms-error: CanvasText;
      border-color: CanvasText;
    }
    .ex-lab button { forced-color-adjust: none; background: Canvas; color: CanvasText; border-color: ButtonBorder; }
    .ex-lab button:disabled {
      color: GrayText;
      color: color-mix(in srgb, CanvasText 62%, Canvas);
      border-color: currentColor; background: Canvas;
    }
    .ex-lab button:is([aria-pressed=true],[data-active=true]):enabled, .ex-packet[data-held=true] button {
      background: CanvasText; color: Canvas; border-color: CanvasText;
    }
    .ex-lab button[aria-pressed=true], .ex-packet[data-held=true] button { text-decoration: underline; }
    .ex-result, .ex-stores [data-diverged=true] { background: Canvas; }
    .ex-life { border-block-start: 5px solid CanvasText; }
    .ex-now::before { forced-color-adjust: none; border-block-start-color: CanvasText; }
    .ex-now,.ex-tick { border-color: CanvasText; }
    .ex-pin,.ex-reader { border-color: LinkText; }
    .ex-lab button:focus-visible { outline-color: LinkText; }
  }
}
`
