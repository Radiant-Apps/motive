export const styles = `
@scope ([data-lesson="child-charts/child-emissions"]) {
  .ms-lesson-article { --ms-measure: 64ch; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,ul,ol) {
    max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty;
  }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 59rem; }
  .ms-prose h2 { text-wrap: balance; line-height: 1.25; letter-spacing: -.015em; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-lesson-prose figure .ms-code-scroll { overflow-x: auto; }
  .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
  .ms-lesson-prose figure .ms-code-scroll .ms-source { white-space: pre; overflow-wrap: normal; }
  .ms-prose li + li { margin-block-start: .85em; }
  .ms-lesson-article .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; line-height: 1.5; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll td code { background: transparent; padding: 0; }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout: fixed; }
    #cursor th:first-child { width: 34%; }
    #cursor th:nth-child(2) { width: 19%; }
    #checks th:first-child { width: 42%; }
    #checks th:nth-child(2) { width: 22%; }
  }
  .ce-lab {
    container: emissions / inline-size; --pad: clamp(14px, 2.5cqi, 24px);
    margin-block: 28px; border-radius: var(--ms-radius); border: 1px solid var(--ms-border);
    background: var(--ms-surface); box-shadow: var(--ms-shadow); color: var(--ms-ink);
    font: 500 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .ce-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .ce-lab :is(h3,dl,dd) { margin: 0; }
  .ce-lab h3 { font-size: clamp(17px, 2.5cqi, 21px); line-height: 1.3; text-wrap: balance; }
  .ce-lab :is(code,dd,.ce-fields dt,summary) {
    font: 500 13px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums;
  }
  .ce-lab strong { font-weight: 670; }
  .ce-head,.ce-line,.ce-foot,.ce-verdict { display: flex; align-items: baseline; gap: 6px 12px; justify-content: space-between; }
  .ce-line,.ce-foot { flex-wrap: wrap; }
  .ce-head,.ce-loading,.ce-lab [role=alert] { padding: 14px var(--pad); }
  .ce-head,.ce-controls .ce-line { align-items: center; }
  .ce-controls,.ce-queue { display: grid; gap: 10px; padding: 0 var(--pad) var(--pad); }
  .ce-controls .ce-line { padding-block-start: 12px; border-block-start: 1px solid var(--ms-hairline); }
  .ce-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .ce-lab button {
    min-block-size: 40px; min-inline-size: 36px; padding: 7px 12px; max-inline-size: 100%;
    border-radius: var(--ms-inner); border: 1px solid var(--ms-ink-muted);
    background: var(--ms-surface-raised); color: var(--ms-ink); cursor: pointer;
    font: 570 14px/1.4 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
    text-wrap: balance; scroll-margin-block: calc(var(--ms-header) + 16px) 16px;
  }
  .ce-lab button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-color: var(--ms-border); cursor: default; }
  .ce-lab button:disabled[data-active=true] { background: transparent; border-color: transparent; color: var(--ms-ok); }
  .ce-steps { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); }
  .ce-head button { flex: none; border-color: transparent; background: transparent; color: var(--ms-ink-muted); }
  .ce-actions button { flex: auto; }
  .ce-lab button[role=switch] { display: inline-flex; align-items: center; gap: 10px; justify-content: start; min-inline-size: 9em; }
  .ce-lab [role=switch]::before {
    content: ""; inline-size: 32px; block-size: 18px; border-radius: 18px;
    background: radial-gradient(circle at 9px, var(--ms-surface) 6px, transparent 7px),var(--ms-ink-muted);
  }
  .ce-lab [aria-checked=true]::before {
    background: radial-gradient(circle at 23px, var(--ms-on-accent) 6px, transparent 7px),var(--ms-accent);
  }
  .ce-lab :is([aria-checked=true],.ce-row[data-current=true],[data-command=first]:enabled,[data-command=second]:enabled,[data-command=retry]:enabled) {
    color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: var(--ms-accent);
  }
  .ce-lab :is(button:enabled,summary):hover { text-decoration: underline; text-underline-offset: 3px; border-color: var(--ms-accent); }
  .ce-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .ce-tracks,.ce-readout { background: var(--ms-well); border-block: 1px solid var(--ms-hairline); }
  .ce-tracks { display: grid; grid-template-columns: 1fr 1fr; }
  .ce-tracks > div { padding: var(--pad); }
  .ce-tracks > div + div { border-inline-start: 1px solid var(--ms-hairline); }
  .ce-fields { display: grid; gap: 12px; padding-block-start: 16px; }
  .ce-fields > div { display: grid; grid-template-columns: 13ch 1fr; gap: 10px; align-items: baseline; }
  .ce-fields dd { text-align: end; }
  .ce-fields > div:last-child dd,.ce-summary dl:first-child > div:last-child dd { color: var(--ms-accent); font-weight: 720; }
  .ce-meter dt span { display: block; color: var(--ms-ink-muted); font: 500 12px/1.4 var(--ms-font); }
  .ce-meter [data-channel=fromExternal] { --meter: var(--ms-ink-muted); }
  .ce-meter dd { display: grid; grid-template-columns: 1fr 4ch; align-items: center; gap: 10px; }
  .ce-meter dd span {
    block-size: 7px; border-radius: 4px; outline: 1px solid var(--ms-ink-muted);
    background: linear-gradient(to right,var(--meter,var(--ms-accent)) var(--percent),var(--ms-surface) var(--percent));
  }
  .ce-receipt { margin-block-start: 10px; padding-block-start: 10px; border-block-start: 1px solid var(--ms-hairline); }
  .ce-history { margin-block-start: 12px; font-weight: 650; }
  .ce-history,.ce-receipt[data-prior=true],.ce-note { color: var(--ms-ink-muted); font-size: 13px; }
  .ce-receipt summary { cursor: pointer; min-block-size: 28px; padding-block: 4px; color: var(--ms-ink-muted); font-size: 12px; }
  .ce-receipt details > code { display: block; }
  .ce-foot,.ce-empty,.ce-queue .ce-line span,.ce-row span,.ce-summary dt { font-size: 13px; color: var(--ms-ink-muted); }
  .ce-foot { padding: 12px var(--pad); }
  .ce-empty { padding-block: 12px; }
  .ce-summary { display: grid; grid-template-columns: 4fr 3fr; }
  .ce-summary dl { display: grid; grid-template-columns: 1.2fr .5fr 1fr 1.25fr; gap: 12px; padding: 16px var(--pad); }
  .ce-summary dl + dl { grid-template-columns: 1.1fr .8fr 1.1fr; border-inline-start: 1px solid var(--ms-border); }
  .ce-summary dd { margin-block-start: 3px; font-size: 14px; }
  .ce-decision { display: flex; align-items: baseline; gap: 5px 18px; flex-wrap: wrap; padding: 14px var(--pad); border-block-start: 1px solid var(--ms-hairline); }
  .ce-decision > span { flex: 1 1 26ch; }
  .ce-verdict { flex-wrap: wrap; }
  .ce-queue { padding-block-start: 18px; }
  .ce-lab .ce-row {
    display: grid; grid-template-columns: minmax(0,1fr) minmax(0,.8fr) 9em;
    align-items: baseline; gap: 4px 12px; text-align: start; padding: 10px 14px;
  }
  .ce-badge { justify-self: end; font-size: 13px; font-weight: 630; border-radius: 1em; padding: 2px 10px; color: var(--ms-ink-muted); background: var(--ms-well); }
  .ce-lab [data-verdict=Active],.ce-lab [data-verdict=Handled] { color: var(--ms-ok); background: var(--ms-ok-soft); }
  .ce-lab [data-verdict=Duplicate] { color: var(--ms-ink); background: color-mix(in srgb, slategray 26%, var(--ms-surface)); }
  .ce-lab [data-verdict=Gap] { color: var(--ms-warn); background: var(--ms-warn-soft); }
  .ce-lab [data-verdict=Stale] { color: var(--ms-error); background: var(--ms-error-soft); }
  @container emissions (width < 760px) {
    .ce-summary { grid-template-columns: 1fr; }
    .ce-summary dl + dl { border-inline-start: none; border-block-start: 1px solid var(--ms-border); }
  }
  @container emissions (width < 660px) {
    .ce-tracks { grid-template-columns: 1fr; }
    .ce-tracks > div + div { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
    .ce-lab button { font-size: 13px; padding-inline: 8px; }
    .ce-steps { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ce-summary dl,.ce-summary dl + dl { grid-template-columns: 1fr 1fr; padding-block: 12px; gap: 8px 12px; }
    .ce-summary dl + dl > div:first-child { grid-column: 1/-1; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; align-items: baseline; }
    .ce-summary dd { font-size: 13px; }
    .ce-lab .ce-row { grid-template-columns: 1fr auto; padding: 9px; gap: 3px 8px; text-wrap: wrap; }
    .ce-row span { grid-column: 1/-1; grid-row: 2; }
    .ce-badge { padding-inline: 6px; }
    .ce-decision { display: grid; }
    .ce-verdict { justify-content: start; }
  }
  @container emissions (width < 330px) {
    .ce-steps button { text-wrap: wrap; }
    .ce-lab .ce-row { grid-template-columns: 1fr; }
    .ce-row .ce-badge { justify-self: start; }
  }
  @media (forced-colors:active) {
    .ms-lesson-article { --ms-accent: LinkText; }
    .ce-lab { --ms-accent: CanvasText; }
    .ce-lab [data-verdict=Duplicate] { background: Canvas; }
    .ce-lab button,.ce-lab .ce-row,.ce-lab [role=switch] { border: 1px solid ButtonText; }
    .ce-lab button:disabled { border-color: GrayText; }
    .ce-lab .ce-badge { border: 1px solid currentColor; }
    .ce-lab [role=switch]::before {
      forced-color-adjust: none; box-sizing: border-box; border: 1px solid CanvasText;
      background: radial-gradient(circle at var(--thumb,8px), CanvasText 6px, transparent 7px),Canvas;
    }
    .ce-lab [aria-checked=true]::before { --thumb: 22px; }
    .ce-lab [aria-checked=true],.ce-lab [data-current=true] { outline: 2px solid ButtonText; outline-offset: -4px; }
    .ce-lab :focus-visible { outline-color: CanvasText; }
  }
  @media (prefers-reduced-motion:reduce) {
    .ce-lab * { transition: none; animation: none; }
  }
}
`
