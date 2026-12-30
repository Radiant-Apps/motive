export const styles = `
@scope ([data-lesson="actions/update"]) {
  .ms-lesson-article { --ms-measure: 64ch; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 24px; }
  .ms-prose, .ms-pagination { max-inline-size: 920px; }
  .ms-prose > section + section { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 28px; }
  .ms-prose :is(p,ol,ul) { max-inline-size: var(--ms-measure); text-wrap: pretty; line-height: 1.62; }
  .ms-prose li + li { margin-block-start: .85em; }
  .ms-prose li::marker { color: var(--ms-accent); font-weight: 600; }
  .ms-prose h2 { font-size: clamp(23px,2.1vw,29px); }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.26; overflow-wrap: anywhere; }
  .ms-prose h3 { margin-block: 32px 12px; }
  .ms-prose .ms-inline-code { white-space: normal; box-decoration-break: slice; overflow-wrap: anywhere; }
  .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-prose figure .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }
  .ms-prose figure:has(+ .ms-source-fold) { margin-block-end: 0; }
  .ms-prose figure + .ms-source-fold { margin-block-start: 4px; }
  .ms-source-fold summary { min-block-size: 40px; overflow-wrap: anywhere; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; line-height: 1.5; overflow-wrap: anywhere; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  #explicit-patching th:first-child { width: 23%; }
  #explicit-patching th:nth-child(2) { width: 36%; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; font-size: .92em; }

  .up-lab {
    container: update / inline-size; --pad: clamp(12px, 1.6vw, 20px);
    color: var(--ms-ink); background: var(--ms-surface); margin-block: 24px;
    border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
    font: 500 14px/1.48 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .up-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .up-lab :is(h4,dl,dt,dd) { margin: 0; }
  .ms-prose .up-lab h3 { margin: 0; padding: var(--pad) var(--pad) 0; font-size: 17px; color: var(--ms-ink); }
  .up-lab h4 { font: 635 16px/1.4 var(--ms-font); text-wrap: balance; }
  .up-lab :is(code,dd,input) { font: 500 13px/1.52 var(--ms-mono); font-variant-ligatures: none; white-space: pre-wrap; }
  .up-lab :is(small,dt,label) { color: var(--ms-ink-muted); font: 540 13px/1.45 var(--ms-font); }
  .up-lab button, .up-lab input {
    border: 1px solid var(--ms-border); border-radius: var(--ms-inner); color: var(--ms-ink);
    background: var(--ms-surface-raised); min-block-size: 40px; scroll-margin-block: calc(var(--ms-header) + 16px);
    padding: 8px 11px;
  }
  .up-lab button { font: 590 14px/1.35 var(--ms-font); text-wrap: balance; }
  .up-lab input { inline-size: 100%; background: var(--ms-well); }
  .up-lab label { display: grid; gap: 5px; flex: 1 1 145px; }
  .up-lab button:enabled:hover { color: var(--ms-accent); border-color: currentColor; text-decoration: underline; text-underline-offset: 3px; }
  .up-lab button[aria-pressed=true] {
    color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle); box-shadow: inset 0 -2px currentColor;
  }
  .up-lab button:enabled:where([data-command]:not([aria-pressed],[data-command=reset])) {
    color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
  }
  .up-lab button:disabled { color: var(--ms-ink-muted); border-style: dashed; opacity: 1; }
  .up-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .up-bar,.up-chips,.up-start { display: flex; gap: 8px; flex-wrap: wrap; align-items: end; }
  [data-explorable=update-timer] .up-bar { align-items: stretch; }
  .up-bar,.up-card,.up-tree,.up-code,.up-timer,.up-pipeline,.up-verdict { padding: var(--pad); }
  .up-lab > .up-chips { padding: 0 var(--pad) var(--pad); }
  .up-chips button { border-radius: 18px; padding-inline: 12px; font: 530 13px/1.4 var(--ms-mono); }
  .up-lab dl { display: flex; flex-wrap: wrap; gap: 10px 16px; }
  .up-lab dl > div { flex: 1 1 6em; }
  .up-lab dd { font-size: 14px; font-weight: 580; }
  .up-lab :is(.up-lost,.up-reset) { color: var(--ms-warn); background: var(--ms-warn-soft); box-shadow: 0 0 0 5px var(--ms-warn-soft); border-radius: 2px; }
  .up-lab :is(.up-lost,.up-reset) :is(dt,small) { color: inherit; }
  :is(.up-lost,.up-reset) dd { display: inline; }
  :is(.up-lost,.up-reset) small { display: inline-block; margin-inline-start: 6px; }
  .up-changed dd { color: var(--ms-ok); font-weight: 670; }
  .up-changed dt::after { content: " Δ"; color: var(--ms-ok); }
  .up-lab .up-code { display: block; background: var(--ms-well); align-content: center; }
  [data-explorable=update-handler] dl { padding: var(--pad); }
  .up-start { background: var(--ms-well); align-items: baseline; padding: 12px var(--pad); }
  .up-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); border-block: 1px solid var(--ms-hairline); }
  .up-pair:last-child { border-block-end: none; }
  .up-pair > * + * { border-inline-start: 1px solid var(--ms-hairline); }
  .up-card,.up-timer,.up-verdict,.up-pipeline,.up-pipeline > div { display: grid; gap: 12px; }
  .up-card { align-content: start; }
  .up-card[data-order] { grid-template-rows: subgrid; grid-row: span 4; }
  .up-card:has(.up-before) { grid-row: span 5; }
  .up-lab .up-before { white-space: pre-wrap; font-family: var(--ms-mono); }
  .up-action { display: grid; grid-template-columns: 24px 1fr; gap: 8px; align-content: start; }
  .up-action span { color: var(--ms-accent); background: var(--ms-accent-subtle); text-align: center; border-radius: 50%; block-size: 24px; line-height: 24px; }
  .up-action small { grid-column: 2; font-family: var(--ms-mono); }
  .up-result { border-top: 1px solid var(--ms-hairline); padding-block-start: 12px; }
  .up-result dl { margin-block-start: 10px; }
  .up-card dl { display: grid; grid-template-columns: 1fr 1fr; }
  .up-card dd { font-size: 16px; }
  .up-timer strong, .up-verdict > strong { color: var(--ms-ink); font-weight: 640; }
  .up-timer dl > div { flex-basis: 9em; }
  .up-probe { grid-template-columns: 2fr 3fr; }
  .up-tree { align-self: center; }
  .up-children { margin-inline-start: 12px; padding-inline-start: 14px; border-inline-start: 1px solid var(--ms-ink-muted); }
  .up-tree [data-state] { display: flex; align-items: baseline; gap: 4px 8px; flex-wrap: wrap; justify-content: space-between; padding: 7px 0; }
  .up-tree [data-state] code { color: var(--ms-ink); font-weight: 620; }
  .up-tree [data-state$="xit set"] :is(small,code), .up-lab .up-error { color: var(--ms-error); }
  .up-verdict,.up-pipeline { border-block-start: 1px solid var(--ms-hairline); background: var(--ms-well); }
  .up-verdict, .up-start:last-child { border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .up-verdict:empty { display: none; }
  .up-verdict dl > div { flex-basis: 9em; }
  .up-abort { align-items: center; }
  .up-lab [id^=beat-] { scroll-margin-block-start: calc(var(--ms-header) + 24px); }
  .up-comment { color: var(--ms-ink-muted); font-weight: 400; font-style: italic; }
  .up-group,.up-snapshot { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 10px; }
  .up-snapshot { display: grid; grid-template-columns: 5em 1fr; align-items: center; gap: 8px; }
  .up-snapshot dl { display: grid; grid-template-columns: 4em 1fr 8em; }
  .up-pipeline > div { gap: 4px; }
  .up-invalid { color: var(--ms-error); text-decoration: underline; text-underline-offset: 3px; white-space: nowrap; }
  .up-lab .up-ok { color: var(--ms-ok); }
  @container update (width < 720px) {
    .up-pair { grid-template-columns: 1fr; }
    .up-pair > * + * { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
    .up-bar label { flex-basis: 100%; }
    .up-bar button { flex: 1 1 auto; }
    .up-bar .up-chips { flex-basis: 100%; }
    [data-explorable=update-timer] button { padding-inline: 4px; font-size: 13px; }
    [data-explorable=update-probes] > .up-bar:first-of-type { display: grid; grid-template-columns: 1fr 1fr; }
    [data-explorable=update-probes] > .up-bar:first-of-type button { font-size: 13px; padding-inline: 4px; }
    .up-lab dl { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .up-lab dd { font-size: 13px; }
    .up-lab > .up-chips button { flex-basis: 100%; }
    .up-snapshot { grid-template-columns: 1fr; }
    .up-snapshot dl > div:nth-child(2) { grid-column: 1 / -1; grid-row: 2; }
    .up-group + dl:has(> :nth-child(3):last-child) { grid-template-columns: 1fr; gap: 4px; }
    .up-group + dl:has(> :nth-child(3):last-child) div { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .up-verdict dl:has(> :only-child),.up-verdict dl:has(> :nth-child(2):last-child) { grid-template-columns: 1fr; }
  }
  @container update (320px <= width < 720px) {
    .up-diff { grid-template-columns: 1fr 1fr; }
    .up-diff > * + * { border-block: none; border-inline-start: 1px solid var(--ms-hairline); }
    .up-diff .up-card dl { grid-template-columns: 1fr; gap: 6px; }
    .up-diff h4 { font-size: 14px; }
  }
  @container ms-code (max-width: 410px) {
    figure:has(+ .ms-source-fold) .ms-code-line { padding-inline: 4px; column-gap: 6px; }
    figure:has(+ .ms-source-fold) .ms-line-number { inline-size: calc(var(--ms-digits) * 1ch); }
  }
  @media (forced-colors: active) {
    .up-lab { --ms-accent: CanvasText; --ms-error: CanvasText; --ms-warn: CanvasText; --ms-ok: CanvasText; }
    .up-lab :is(button,input), .up-lab button:enabled {
      color: ButtonText; background: ButtonFace; border-color: ButtonText; transition: none;
    }
    .up-lab button[aria-pressed=true] { border: 3px double ButtonText; text-decoration: underline; }
    .up-lab :focus-visible { outline-color: ButtonText; }
    .up-lab :is(.up-lost,.up-reset) { outline: 1px dashed CanvasText; outline-offset: 3px; }
  }
}
`
