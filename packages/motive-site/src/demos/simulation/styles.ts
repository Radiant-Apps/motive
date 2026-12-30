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
  .st-head,.st-loading,.st-lane,.st-verdict,.st-presets,.st-traces > div { padding: var(--pad); }
  .st-head { padding-block-end: 0; }
  .st-pair,.st-traces { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .st-pair > div + div,.st-traces > div + div { border-inline-start: 1px solid var(--ms-hairline); }
  .st-presets,.st-commands { display: flex; flex-wrap: wrap; gap: 6px; }
  .st-saved,.st-verdict { border-block-start: 1px solid var(--ms-hairline); background: var(--ms-well); }
  .st-saved { display: grid; align-items: start; grid-template-columns: 1fr auto; gap: 6px;
    padding: 7px var(--pad); border-block-end: 1px solid var(--ms-hairline); }
  .st-saved code,.st-saved strong { color: var(--ms-ink-muted); }
  .st-saved summary code { display: inline-block; margin-inline-start: 12px; }
  .st-saved .st-facts { margin-block: 6px 12px; }
  .st-verdict { border-end-start-radius: var(--ms-radius); border-end-end-radius: var(--ms-radius); font-weight: 560; }
  .st-probes { padding: 0 var(--pad); border-block-start: 1px solid var(--ms-hairline); }
  .st-probes summary { font-weight: 600; }
  .st-probes > div { display: grid; align-items: center; grid-template-columns: 1fr 40px 40px;
    gap: 8px; margin-block-end: 8px; }
  .st-traces { border-block-start: 1px solid var(--ms-hairline); }
  .st-traces h4 { margin-block-end: 2px; }
  .st-lab button {
    border: 1px solid var(--ms-ink-muted); background: var(--ms-surface-raised);
    border-radius: var(--ms-inner); padding: 7px 9px; min-block-size: 38px; max-inline-size: 100%;
    color: var(--ms-ink); font: 580 13px/1.4 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
  }
  .st-presets button { flex: 1 0 auto; white-space: nowrap; }
  .st-commands button { flex: 1 1 auto; padding-inline: 6px; }
  .st-lab button:hover { background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
  .st-lab :is(button,summary):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .st-facts { display: grid; gap: 3px; }
  .st-line,.st-time { display: flex; flex-wrap: wrap; gap: 3px 8px; align-items: baseline; justify-content: space-between; }
  .st-line strong { font-size: 20px; font-weight: 650; }
  .st-line span,.st-trace details > div { color: var(--ms-ink-muted); }
  .st-time { align-items: center; gap: 12px; margin-block-start: 6px; }
  .st-track { flex: 1; border: 1px solid var(--ms-ink-muted); border-radius: 4px; padding: 2px; }
  .st-track span { display: block; block-size: 6px; background: var(--ms-accent); border-radius: 2px; }
  [data-outcome="Step"] { --tone: var(--ms-ok); }
  [data-outcome="Noop"] { --tone: var(--ms-ink-muted); }
  [data-outcome="Failure"] { --tone: var(--ms-error); }
  :is([data-outcome="Unhandled"],[data-outcome="AlreadyTerminal"],[data-outcome="Stale"]) {
    --tone: var(--ms-warn);
  }
  .st-result {
    display: grid; align-content: start; gap: 3px; padding: 10px 12px; margin-block-start: 12px;
    border-inline-start: 3px solid var(--tone, var(--ms-ink-muted)); background: var(--ms-well);
  }
  .st-result strong,.st-trace summary span { color: var(--tone, var(--ms-ink)); font-weight: 650; }
  .st-result[data-outcome="Failure"] { background: var(--ms-error-soft); }
  .st-prior { display: grid; gap: 2px; margin-block-start: 6px; padding-block-start: 7px;
    border-block-start: 1px solid var(--ms-hairline); color: var(--ms-ink-muted); }
  .st-prior span { font: 560 14px/1.5 var(--ms-font); }
  .st-commands { margin-block-start: 12px; }
  .st-result strong { text-wrap: balance; }
  .st-result[data-outcome="Failure"] > div:first-of-type { text-wrap: pretty; }
  .st-trace details { border-block-end: 1px solid var(--ms-hairline); }
  .st-lab summary { padding-block: 8px; min-block-size: 36px; cursor: pointer; }
  .st-lab summary:hover { text-decoration: underline; }
  .st-trace details > div { padding: 0 0 10px 1em; }
  @container simulator (width >= 620px) {
    .st-lane { display: grid; grid-row: span 4; grid-template-rows: subgrid; }
    .st-lane .st-facts { align-content: start; }
    .st-lane .st-facts > .st-line:first-child { grid-row: 1; }
    .st-lane .st-facts > code { grid-row: 2; }
    .st-lane .st-facts > .st-line:nth-of-type(2) { grid-row: 3; }
    .st-lane .st-facts > .st-line:nth-of-type(3) { grid-row: 4; }
    .st-lane .st-time { grid-row: 5; }
    .st-pair:has(.st-facts > code) .st-facts { grid-template-rows: auto 1.5em auto auto; }
    .st-probes[open] { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); column-gap: 32px; }
    .st-probes summary { grid-column: 1/-1; }
  }
  @container simulator (width < 620px) {
    .st-pair,.st-traces { grid-template-columns: minmax(0,1fr); }
    .st-pair > div + div,.st-traces > div + div { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
    .st-saved summary code { display: block; margin-inline-start: 0; }
    .st-saved button { align-self: center; }
    .st-lane h4 { margin-block-end: 2px; }
    .st-result,.st-commands { margin-block-start: 8px; }
    .st-result { padding: 7px 9px; }
    .st-commands { display: grid; grid-template-columns: 1fr 1.2fr 1.2fr; }
    .st-commands button { padding-inline: 3px; }
  }
  @container simulator (width < 320px) {
    .st-commands { grid-template-columns: 1fr 1.15fr 1.45fr; }
    .st-presets button:first-child { flex-basis: 100%; }
  }
  @media (forced-colors: active) {
    .st-lab { --ms-accent: CanvasText; --ms-hairline: CanvasText; }
    .st-track span { background: CanvasText; forced-color-adjust: none; }
    .st-lab button { color: ButtonText; border-color: ButtonText; background: ButtonFace; }
    .st-lab :focus-visible { outline-color: Highlight; }
    .st-result,.st-track { border-color: CanvasText; }
    [data-outcome="Noop"] { border-inline-start: 2px dotted CanvasText; }
    [data-outcome="Step"] { border-inline-start: 3px solid CanvasText; }
    :is([data-outcome="Unhandled"],[data-outcome="AlreadyTerminal"],[data-outcome="Stale"]) {
      border-inline-start: 3px dashed CanvasText;
    }
    [data-outcome="Failure"] { border-inline-start: 5px double CanvasText; }
    .st-trace details { padding-inline-start: 7px; }
  }
}
`
