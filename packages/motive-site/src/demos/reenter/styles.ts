import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/reenter"]) {
  .ms-lesson-article { --ms-measure: 68ch; }
  :scope .ms-lesson-article .ms-lesson-prose .ms-prose { max-inline-size: 900px; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; }
  #beat-2 { border: 0; padding: 0; margin: 0; }
  #beat-1, #beat-2 { scroll-margin-block-start: calc(var(--ms-header) + 16px); }
  .ms-prose li + li { margin-block-start: .75em; }
  .ms-prose h2 { max-inline-size: 42ch; }
  .ms-prose :is(p,li) { text-wrap: pretty; }
  .ms-prose figure { --ms-syn-comment: var(--ms-ink-muted); }
  .ms-prose figure .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose figure .ms-source { padding-inline-start: 2ch; text-indent: -2ch; }
  .ms-prose figure .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }
  .ms-prose figure:has(+ details) { margin-block-end: 4px; }
  .ms-prose figure + details { margin-block-start: 0; }
  ${hubSourceFold}
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll .ms-inline-code { background: transparent; padding: 0; }
  #reenter-rules th:first-child { width: 32%; }
  #reenter-rules th:nth-child(2) { width: 16%; }
  @media (width < 560px) {
    #reenter-rules td:first-child code { display: inline-block; white-space: nowrap; font-size: 12px; }
    #reenter-rules td:first-child wbr { display: none; }
  }

  .re-lab {
    --pad: clamp(12px, 1.3vw, 18px);
    container: reentry / inline-size; margin-block: 20px 26px;
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); color: var(--ms-ink); box-shadow: var(--ms-shadow);
    font: 490 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .re-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .re-lab code, .re-paths dd { font: 510 13px/1.5 var(--ms-mono); font-variant-ligatures: none; }
  .re-bar, .re-actions, .re-rule, .re-switch {
    display: flex; align-items: center; flex-wrap: wrap; gap: 10px; justify-content: space-between;
  }
  .re-bar, .re-actions { padding: 14px var(--pad); }
  .re-switch code { font-size: 15px; font-weight: 650; }
  .re-choices {
    display: flex; gap: 3px; padding: 3px; background: var(--ms-well);
    border: 1px solid var(--ms-ink-muted); border-radius: 10px;
  }
  .re-lab button {
    transition: none; min-block-size: 38px; padding: 6px 12px; border-radius: 6px;
    background: transparent; color: var(--ms-ink); font: 590 14px/1.35 var(--ms-font);
    scroll-margin-block: calc(var(--ms-header) + 24px); text-wrap: balance;
  }
  .re-choices button { flex: 1 0 auto; border: 1px solid transparent; min-inline-size: 58px; }
  .re-choices button:enabled[aria-pressed=true] { background: var(--ms-ink); color: var(--ms-canvas); }
  .re-switch button:enabled[aria-pressed=true] { background: var(--ms-accent); color: var(--ms-on-accent); }
  .re-switch:has(button:disabled) :is(code,button) { color: var(--ms-ink-muted); opacity: 1; }
  .re-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .re-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
  .re-rule {
    background: var(--ms-well); padding: 11px var(--pad); border-block: 1px solid var(--ms-hairline);
    font-weight: 620; gap: 6px 12px;
  }
  .re-rule code { font-size: 14px; }
  .re-rule strong { color: var(--ms-accent); font-weight: 720; text-decoration: underline; text-underline-offset: 3px; }
  .re-rule span { margin-inline-start: auto; color: var(--ms-ink-muted); font-size: 13px; }
  .ms-prose .re-lab table { margin: 0; table-layout: fixed; }
  .ms-prose .re-lab :is(td,th) {
    padding: 8px var(--pad); vertical-align: middle; text-align: start;
    font: 520 14px/1.45 var(--ms-font); border-block-end: 1px solid var(--ms-hairline);
  }
  .ms-prose .re-lab th:first-child { width: 29%; color: var(--ms-ink-muted); font-size: 13px; }
  .ms-prose .re-lab thead th { font-weight: 650; }
  .re-lab tr > :last-child { border-inline-start: 1px solid var(--ms-hairline); }
  .ms-prose .re-lab td[data-changed=true] {
    background: var(--ms-accent-subtle); color: var(--ms-accent); font-weight: 670; box-shadow: inset 3px 0 currentColor;
  }
  .re-result td code { font-size: 15px; font-weight: 640; }
  .re-timer { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; justify-content: space-between; }
  .re-timer > span { white-space: nowrap; }
  .re-timer small { font-size: 13px; }
  .re-track { flex-basis: 100%; block-size: 5px; border-radius: 3px; background: var(--ms-border); }
  .re-track span { display: block; block-size: 100%; background: currentColor; border-radius: inherit; }
  .re-paths {
    display: grid; grid-template-columns: auto 1fr; gap: 4px 18px; align-items: baseline;
    padding: 10px var(--pad); margin: 0;
  }
  .re-paths dt { color: var(--ms-ink-muted); font-weight: 570; }
  .re-paths dd { margin: 0; }
  .re-arrow { font: 550 15px/1 var(--ms-font); }
  .re-actions { justify-content: start; border-block-start: 1px solid var(--ms-hairline); }
  .re-actions button { border: 1px solid var(--ms-ink-muted); }
  .re-actions [data-command=send] { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
  .re-actions [data-command=reset] { margin-inline-start: auto; }
  .re-actions button:disabled { color: var(--ms-ink-muted); border-style: dashed; opacity: 1; }
  .re-probe strong { display: inline-block; }
  .re-probe { text-wrap: balance; padding: 10px var(--pad); color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .re-error { display: grid; padding: var(--pad); gap: 5px; }
  .re-diagnostic { display: grid; gap: 5px; margin-block-start: 12px; }
  .re-diagnostic strong code { color: var(--ms-warn); font-weight: 700; }
  .re-diagnostic :is(strong,span) { white-space: nowrap; }
  .re-diagnostic code + div { margin-block-start: 10px; }
  .re-saved code { margin-inline-start: .5em; }
  @container reentry (width < 650px) {
    .re-bar, .re-actions { padding: 10px; gap: 6px; }
    .re-lab button { min-block-size: 34px; }
    .ms-prose .re-result thead tr th:first-child { text-align: center; padding-block: 4px; background: var(--ms-well); }
    .re-rule, .re-probe { padding-block: 7px; }
    .ms-prose .re-result tr[data-field=Active] td { font-size: 12px; text-wrap: balance; }
    .re-bar > * { flex-basis: 100%; }
    .re-switch .re-choices { flex: 1; }
    .re-choices button { min-inline-size: 0; padding-inline: 6px; }
    .re-lab button { font-size: 13px; }
    .re-actions { gap: 8px; }
    .re-actions button { flex: 1 1 auto; padding-inline: 8px; }
    .re-actions [data-command=reset] { flex-basis: 100%; }
    .re-result :is(table,thead,tbody) { display: block; }
    .re-result tr { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ms-prose .re-result tr th:first-child { grid-column: 1/-1; width: auto; padding-block: 3px 0; border: 0; }
    .ms-prose .re-result :is(td,th) { font-size: 13px; padding: 3px var(--pad); }
    .re-timer { gap: 2px 8px; }
    .re-timer small { font-size: 12px; }
    .re-track { margin-block: 3px; }
    .re-rule code { font-size: 13px; }
    .re-paths { gap: 5px 10px; font-size: 13px; }
    .re-paths dd { font-size: 12px; }
  }
  @container reentry (width < 360px) {
    .re-bar .re-choices button { font-size: 12px; padding-inline: 4px; flex-shrink: 1; }
    .re-bar .re-choices { gap: 1px; }
    .ms-prose .re-result :is(th,td) { padding-inline: 8px; }
    .re-actions button { font-size: 12px; padding-inline: 5px; }
    .re-rule { padding-inline: 8px; }
    .re-timer { gap: 4px 6px; padding-block: 3px; }
    .re-error { padding-inline: 8px; }
    .re-diagnostic code { font-size: 12px; }
    .re-timer > span { font-size: 12px; }
    .re-paths { padding: 6px 8px; gap: 4px 6px; }
    .re-actions { gap: 5px; }
    .re-bar, .re-actions { padding: 8px; }
    .re-rule code { font-size: 12px; }
  }
  @media (forced-colors: active) {
    .re-lab { --ms-accent: CanvasText; --ms-accent-subtle: Canvas; }
    .ms-prose a, .ms-pagination a { color: LinkText; background: Canvas; text-decoration: underline; }
    .re-lab button { forced-color-adjust: none; color: ButtonText; background: ButtonFace; border-color: ButtonText; }
    .re-lab button:disabled { forced-color-adjust: none; color: CanvasText; background: Canvas; border-style: dashed; }
    .re-lab .re-switch button:disabled { color: CanvasText; background: Canvas; border-color: GrayText; }
    .re-error { border-inline-start: 3px solid CanvasText; }
    .re-actions [data-command=send], .re-lab button:enabled[aria-pressed=true] { forced-color-adjust: none; color: HighlightText; background: Highlight; text-decoration: underline; }
    .re-lab button:focus-visible { outline-color: CanvasText; }
    .ms-prose .re-lab td[data-changed=true] { border-inline-start: 3px solid CanvasText; }
    .re-track { forced-color-adjust: none; background: Canvas; outline: 1px solid CanvasText; }
    .re-track span { background: CanvasText; }
    .re-probe { border-block-start: 1px solid CanvasText; }
  }
 }
}`
