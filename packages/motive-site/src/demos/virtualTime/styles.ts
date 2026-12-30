export const styles = `
@scope ([data-lesson="run-and-observe/virtual-time"]) {
  .ms-lesson-article { --ms-measure: 68ch; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,li,ul,ol) {
    max-inline-size: var(--ms-measure); text-wrap: pretty; line-height: 1.58;
  }
  .ms-lesson-article .ms-lesson-prose:first-child { margin-block-start: 16px; }
  .ms-lesson-article .ms-lesson-prose .ms-prose,.ms-lesson-article .ms-lesson-prose,.ms-pagination { max-inline-size: 60rem; }
  .ms-prose figcaption a { display: inline-block; min-block-size: 24px; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose h2 { line-height: 1.2; text-wrap: balance; letter-spacing: -.02em; }
  .ms-prose li + li { margin-block-start: .75em; }
  .ms-lesson-article .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; }
  .ms-table-scroll td code { padding: 0; background: transparent; }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout: fixed; }
    .ms-table-scroll th:first-child { width: 40%; }
  }
  .vt-lab {
    container: clock / inline-size; --pad: clamp(12px, 2cqi, 20px);
    margin-block: 20px; background: var(--ms-surface); color: var(--ms-ink);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 500 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .vt-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .vt-head h3 { position: absolute; clip-path: inset(50%); inline-size: 1px; block-size: 1px; margin: 0; overflow: hidden; }
  .vt-loading,.vt-lab [role=alert],.vt-panel { padding: var(--pad); }
  .vt-line,.vt-actions,.vt-failure,.vt-trace { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .vt-line,.vt-failure { justify-content: space-between; }
  .vt-lab button {
    max-inline-size: 100%; min-inline-size: 38px; min-block-size: 36px; padding: 6px 12px;
    border-radius: var(--ms-inner); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    cursor: pointer; color: var(--ms-ink); font: 590 14px/1.4 var(--ms-font);
    font-variant-numeric: tabular-nums; scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .vt-lab button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); cursor: default; border: 1px dashed currentColor; }
  :where(:scope[data-polarity=dark]) .vt-lab button:disabled { color: var(--ms-border); }
  .vt-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; border-color: var(--ms-accent); }
  .vt-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; z-index: 2; }
  .vt-group { display: flex; }
  .vt-group button { border-radius: 0; }
  .vt-group button:first-child { border-radius: 20px 0 0 20px; }
  .vt-group button:last-child { border-radius: 0 20px 20px 0; }
  .vt-lab button[aria-pressed=true],.vt-lab button[data-active=true]:enabled {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); font-weight: 680;
  }
  .vt-clock,.vt-chart,.vt-trace,.vt-failure { font: 500 13px/1.5 var(--ms-mono); color: var(--ms-ink-muted); }
  .vt-clock { margin-block: 14px; }
  .vt-clock > div { display: grid; }
  .vt-clock > div:last-child { text-align: end; }
  .vt-clock strong { font-size: 21px; color: var(--ms-ink); }
  .vt-clock > div:first-child strong { color: var(--ms-warn); }
  .vt-lab .vt-failure { margin-block-start: 12px; padding: 8px 12px; border-inline-start: 3px solid var(--ms-error); background: var(--ms-well); }
  .vt-failure strong { color: var(--ms-error); }
  .vt-chart { --label: 180px; --due: 120px; margin-block: 18px 12px; }
  .vt-axis,.vt-track { position: relative; }
  .vt-axis { margin-inline: var(--label) var(--due); block-size: 2.25em; border-block-end: 1px solid var(--ms-ink-muted); }
  .vt-axis > span { position: absolute; white-space: nowrap; transform: translateX(-50%); }
  .vt-axis > span::after { content: ""; position: absolute; top: 100%; left: 50%; height: 8px; border-left: 1px solid; }
  .vt-axis::after {
    content: ""; position: absolute; inset-block-end: -6px; left: var(--now); transform: translateX(-50%);
    border: 6px solid transparent; border-block-start: 9px solid var(--ms-warn); border-block-end: 0;
  }
  .vt-lane { display: grid; grid-template-columns: var(--label) minmax(0,1fr) var(--due); }
  .vt-label,.vt-due { display: grid; align-content: center; padding-block: 10px; font-size: 12px; }
  .vt-label strong,.vt-due strong,.vt-branch strong { color: var(--ms-ink); font-size: 14px; }
  .vt-due { text-align: end; }
  .vt-tick,.vt-track::after { position: absolute; inset-block: 0; }
  .vt-tick { border-left: 1px solid var(--ms-border); }
  .vt-track::after { content: ""; left: var(--now); border-left: 2px solid var(--ms-warn); outline: 1px solid var(--ms-surface); }
  .vt-bar,.vt-remainder {
    position: absolute; top: calc(50% - 9px); height: 18px; min-width: 3px;
    background: var(--ms-accent); border-radius: 3px; border: 2px solid var(--ms-accent);
  }
  .vt-bar::after { content: ""; position: absolute; inset-block: -5px; right: -2px; border-right: 3px solid var(--ms-accent); }
  [data-phase=past] .vt-bar { background: var(--ms-accent-subtle); }
  .vt-remainder { background: var(--ms-surface); border: 1px dashed var(--ms-ink-muted); }
  .vt-fired {
    position: absolute; top: 50%; transform: translate(-50%,-50%) rotate(45deg); z-index: 1;
    width: 14px; height: 14px; background: var(--ms-accent); outline: 2px solid var(--ms-surface);
  }
  [data-phase=old] .vt-bar { border: 1px dashed var(--ms-ink-muted); background: transparent; }
  [data-phase=old] .vt-bar::after { inset: 50% 0 auto; border: 0; border-top: 1px solid var(--ms-ink-muted); }
  [data-phase=old] .vt-label { text-align: start; }
  [data-phase=old] .vt-label strong { text-decoration: line-through; }
  .vt-chart > .vt-actions,.vt-retired { margin-block-start: 10px; }
  @container clock (width >= 650px) {
    .vt-chart > .vt-actions:not(.vt-compare),.vt-retired { text-align: end; justify-content: end; }
  }
  .vt-compare,.vt-branch,.vt-trace { border-block-start: 1px solid var(--ms-border); padding-block-start: 12px; }
  .vt-compare button:first-child:enabled:not([data-active]) { color: var(--ms-accent); border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .vt-compare button:first-child::before { content: "+ "; }
  .vt-compare button[aria-expanded=true]::before { content: "− "; }
  .vt-branch { margin-block-start: 12px; }
  .vt-branch .vt-line { margin-bottom: 4px; }
  .vt-branch .vt-axis { display: none; }
  .vt-branch:last-child :is(.vt-bar,.vt-fired) { --ms-accent: var(--ms-ok); }
  .vt-trace { font-size: 12px; }
  .vt-trace > div { display: flex; gap: 2px 8px; align-items: baseline; flex-wrap: wrap; padding: 5px 9px; background: var(--ms-well); border: 1px solid transparent; border-radius: var(--ms-inner); }
  .vt-trace b { font: 650 15px/1 var(--ms-font); color: var(--ms-ink); }
  .vt-trace strong { color: var(--ms-ink); }
  .vt-trace > div:last-child strong { color: var(--ms-accent); }
  @media (prefers-reduced-motion: no-preference) {
    .vt-axis::after,.vt-track::after { transition: left 190ms ease-out; }
  }
  @container clock (width < 750px) {
    .vt-axis:has(> :nth-child(11)) > :nth-child(even):not(:nth-child(6)) { display: none; }
  }
  @container clock (width < 650px) {
    .vt-chart { --label: 0px; --due: 0px; }
    .vt-axis,.vt-track { margin-inline: 18px; }
    .vt-lane { grid-template-columns: 1fr auto; }
    .vt-track { grid-column: 1/-1; grid-row: 2; height: 32px; }
    .vt-label,.vt-due { padding-block: 8px 2px; }
    .vt-clock > div:last-child { text-align: start; }
    .vt-clock > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; }
    .vt-clock strong { font-size: 15px; }
    .vt-lab button { padding-inline: 9px; }
    .vt-actions { gap: 6px; }
    .vt-actions > button { flex: auto; }
    .vt-retired button { inline-size: 100%; margin-block-start: 6px; }
    .vt-branch .vt-line { row-gap: 2px; margin-bottom: 10px; }
    .vt-branch .vt-axis { display: block; }
    .vt-branch .vt-axis > :not(:first-child,:last-child,:nth-child(6)) { display: none; }
  }
  @container clock (width < 410px) {
    .vt-group button,.vt-presets button { font-size: 13px; padding-inline: 8px; }
    .vt-compare button:first-child { font-size: 13px; padding-inline: 6px; }
    .vt-lab .vt-failure { padding-inline: 8px; font-size: 12px; text-wrap: balance; }
    .vt-axis:has(> :nth-child(11)) > :not(:first-child,:last-child,:nth-child(6)),
    .vt-axis:has(> :last-child:nth-child(5)) > :nth-child(even) { display: none; }
    .vt-clock { gap: 6px; }
    .vt-axis,.vt-track { margin-inline: 22px; }
    .vt-chart,.vt-clock { font-size: 12px; }
    .vt-label strong,.vt-due strong { font-size: 13px; }
    .vt-chart .vt-due { max-inline-size: 12ch; }
    .vt-branch .vt-line { flex-direction: column; align-items: start; }
  }
  @media (forced-colors: active) {
    .ms-lesson-article { --ms-accent: CanvasText; }
    .vt-lab { --ms-warn: CanvasText; --ms-accent: CanvasText; --ms-error: CanvasText; --ms-ok: CanvasText; --ms-ink-muted: CanvasText; --ms-border: CanvasText; --ms-surface: Canvas; }
    .vt-lab button[data-active=true]:enabled {
      forced-color-adjust: none; background: Canvas; color: CanvasText; border-color: CanvasText; box-shadow: inset 0 0 0 2px Canvas, inset 0 0 0 3px CanvasText;
    }
    :scope .vt-lab button:disabled { forced-color-adjust: none; background: Canvas; color: GrayText; border-color: GrayText; }
    .vt-trace > div { border-color: CanvasText; }
    .vt-lab button[aria-pressed=true] { forced-color-adjust: none; background: ButtonText; color: ButtonFace; border-color: ButtonText; }
    .vt-bar,.vt-fired,.vt-axis::after,.vt-track::after { forced-color-adjust: none; }
    [data-phase=past] .vt-bar { background: Canvas; }
    .vt-track::after { outline-color: Canvas; }
  }
}
`
