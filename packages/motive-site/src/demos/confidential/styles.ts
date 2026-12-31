export const styles = `
@scope ([data-lesson="resource-boundaries/confidential-and-external-data"]) {
  .ms-lesson-article { overflow-wrap: anywhere; }
  .ms-lesson-prose { max-inline-size: 60rem; }
  .ms-lesson-intro .ms-deck, .ms-prose > section > :is(p,ol,ul) { max-inline-size: 64ch; line-height: 1.6; text-wrap: pretty; }
  .ms-prose :is(h2,h3) { line-height: 1.25; text-wrap: balance; }
  .ms-prose .ms-inline-code { white-space: normal; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-table-scroll,.ms-source-fold) { max-inline-size: 100%; }
  .ms-source-fold summary { min-block-size: 36px; }
  .ms-source-fold summary span { color: var(--ms-ink); }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; line-height: 1.55; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll th:first-child { width: 31%; }
  .ms-table-scroll td:first-child { font-weight: 620; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: none; font-size: .94em; }
  @media (width < 560px) {
    .ms-lesson-intro h1 { font-size: clamp(25px,8vw,34px); }
    .ms-lesson-prose .ms-table-scroll table { table-layout: auto; }
  }

  .cf-lab {
    --pad: clamp(14px,2.5cqi,22px); container: draft / inline-size;
    margin-block: 26px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); box-shadow: var(--ms-shadow); color: var(--ms-ink);
    font: 14px/1.5 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
  }
  .cf-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .cf-lab :is(h3,dl,dd,p) { margin: 0; }
  .cf-lab h3 { font-size: clamp(18px,2.6cqi,21px); }
  .cf-lab :is(code,dt,dd,b) { font: 500 13px/1.55 var(--ms-mono); font-variant-numeric: lining-nums tabular-nums; white-space: pre-wrap; }
  .cf-head,.cf-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px 18px; padding: 14px var(--pad); }
  .cf-head button { flex: none; }
  .cf-options,.cf-columns,.cf-choices { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
  .cf-options,.cf-body > .cf-choices { padding-inline: var(--pad); }
  .cf-body > .cf-choices { grid-template-columns: repeat(4,minmax(0,1fr)); padding-block-end: var(--pad); }
  .cf-options { gap: 20px; }
  .cf-options .cf-choices { grid-template-columns: minmax(0,1fr); gap: 6px; }
  .cf-options button { text-align: start; justify-content: flex-start; gap: 10px; }
  .cf-options button::before {
    content: ""; display: inline-block; box-sizing: border-box; inline-size: 12px; block-size: 12px; flex: none;
    border-radius: 50%; border: 1px solid currentColor;
  }
  .cf-options button[aria-pressed=true]::before { border-width: 4px; }
  .cf-lab button,.cf-lab summary {
    scroll-margin-block: calc(var(--ms-header) + 14px) 16px; cursor: pointer;
    min-block-size: 40px; min-inline-size: 32px; font: 560 14px/1.4 var(--ms-font);
  }
  .cf-lab button {
    padding: 8px 12px; border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-key);
    background: var(--ms-surface); color: var(--ms-ink); text-wrap: balance;
  }
  .cf-lab button[aria-pressed=true] {
    color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor;
    box-shadow: inset 0 0 0 1px currentColor;
  }
  .cf-body > .cf-choices button { position: relative; padding-inline: 20px; }
  .cf-body > .cf-choices button[aria-pressed=true]::before { content: "✓"; position: absolute; inset-inline-start: 6px; }
  .cf-lab button:hover,.cf-lab summary:hover span { text-decoration: underline; text-underline-offset: 3px; }
  .cf-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .cf-start { display: block; padding: 14px var(--pad); }
  .cf-summary { flex-wrap: wrap; background: var(--ms-well); border-block: 1px solid var(--ms-hairline); }
  .cf-body > .cf-summary { border-end-start-radius: var(--ms-radius); border-end-end-radius: var(--ms-radius); border-block-end: none; }
  .cf-summary strong { font-size: 17px; }
  .cf-summary span { flex: 1 1 20ch; }
  .cf-columns { grid-template-columns: minmax(0,2fr) minmax(0,3fr); gap: 0; }
  .cf-columns > div,.cf-loading,.cf-lab [role=alert] { padding: var(--pad); }
  .cf-memory { border-inline-end: 1px solid var(--ms-hairline); }
  .cf-memory dl > div { margin-block-start: 12px; padding-inline-start: 12px; border-inline-start: 2px solid var(--ms-accent); }
  .cf-memory dt { font-weight: 650; }
  .cf-memory dd,.cf-memory p { color: var(--ms-ink-muted); }
  .cf-memory p { margin-block-start: 16px; font-size: 14px; }
  .cf-scan strong { display: block; margin-block-end: 6px; }
  .cf-scan details { border-block-start: 1px solid var(--ms-hairline); }
  .cf-scan summary { list-style: none; display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: 8px; padding-block: 6px; }
  .cf-scan summary span { text-wrap: balance; }
  .cf-scan summary::before { content: "+"; font: 600 16px var(--ms-mono); }
  .cf-scan [open] summary::before { content: "−"; }
  .cf-scan b { color: var(--ms-ok); padding: 2px 6px; border-radius: var(--ms-key); }
  .cf-scan details:not([data-matches="0"]) b { color: var(--ms-error); background: var(--ms-error-soft); font-weight: 680; }
  .cf-scan code {
    display: block; padding: 10px; margin-block-end: 10px; background: var(--ms-well);
    overflow-x: auto; overflow-wrap: normal; word-break: normal; white-space: pre-wrap;
  }
  [data-explorable="draft-probe"] .cf-scan code {
    overflow-wrap: anywhere; max-height: 24rem; overflow-y: auto;
  }
  .cf-scan mark {
    color: var(--ms-error); background: var(--ms-error-soft); font-weight: 700;
    white-space: nowrap; text-decoration: underline; text-underline-offset: 2px;
  }
  @container draft (width < 680px) {
    .cf-columns { grid-template-columns: minmax(0,1fr); }
    .cf-memory { border-inline-end: none; border-block-end: 1px solid var(--ms-hairline); }
    .cf-body > .cf-choices { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
  @container draft (width < 480px) {
    .cf-options { grid-template-columns: minmax(0,1fr); gap: 18px; }
    .cf-lab button { padding-inline: 8px; }
    .cf-lab .cf-start,.cf-scan code { font-size: 12px; }
    .cf-summary { display: grid; grid-template-columns: minmax(0,1fr); }
  }
  @media (forced-colors: active) {
    .cf-lab { --ms-accent: CanvasText; --ms-ok: CanvasText; --ms-error: CanvasText; }
    .cf-lab :focus-visible { outline-color: CanvasText; }
    .cf-lab button,.cf-lab button[aria-pressed=true] {
      color: ButtonText; border-color: ButtonText; background: ButtonFace;
    }
    .cf-lab button[aria-pressed=true] { outline: 2px solid ButtonText; outline-offset: -4px; }
    .cf-lab button[aria-pressed=true]:focus-visible { outline: 2px solid CanvasText; outline-offset: 3px; }
    .cf-scan details:not([data-matches="0"]) b,.cf-scan mark { outline: 1px solid CanvasText; }
  }
}
`
