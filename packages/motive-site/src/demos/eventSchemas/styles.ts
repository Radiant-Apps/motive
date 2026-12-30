export const styles = `
@scope ([data-lesson="events-and-transitions/event-schemas"]) {
  .ms-lesson-article { --ms-measure: 66ch; }
  .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,ul,ol) {
    max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty;
  }
  .ms-lesson-prose .ms-prose, .ms-pagination { max-inline-size: 59rem; }
  .ms-prose :is(h2,h3) { line-height: 1.25; text-wrap: balance; }
  .ms-prose li + li { margin-block-start: .75em; }
  .ms-prose .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(.ms-table-scroll,figure,.ms-callout) { max-inline-size: 100%; }
  .ms-prose .ms-callout > strong { display: block; }
  .ms-prose .ms-callout > p { margin-block: 8px 0; }
  .ms-prose figure .ms-code-scroll pre { inline-size: max-content; }
  .ms-prose figure .ms-source { white-space: pre; overflow-wrap: normal; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; line-height: 1.5; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll th:first-child { width: 31%; }
  #decoded-values th:nth-child(2) { width: 18%; }
  #decoded-values th:nth-child(3) { width: 13%; }
  .ms-table-scroll .ms-inline-code { padding: 0; font-size: .93em; background: transparent; }

  @media (width < 560px) {
    #reserved-prefixes-and-namespaces table {
      & thead { position: static; inline-size: auto; block-size: auto; overflow: visible; clip-path: none; }
      & tbody { display: table-row-group; }
      & tr { display: table-row; }
      & th:first-child { width: 9.5rem; }
      & td[data-column] { display: table-cell; padding-block: 7px; }
      & :is(th,td[data-column]):last-child { padding-inline-start: 6px; }
      & td::before { content: none; }
    }
  }

  .ev-lab {
    container: events / inline-size; --pad: clamp(14px, 2.5cqi, 22px); margin-block: 28px;
    background: var(--ms-surface); border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow); color: var(--ms-ink);
    font: 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .ev-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .ev-lab :is(h3,dl,dd) { margin: 0; }
  .ev-lab h3 { font-size: clamp(18px, 2.5cqi, 21px); }
  .ev-lab :is(code,textarea,dd) {
    font: 500 13px/1.55 var(--ms-mono); font-variant-ligatures: none; white-space: pre-wrap;
  }
  .ev-lab :is(button,textarea) {
    color: var(--ms-ink); border: 1px solid var(--ms-border); border-radius: var(--ms-inner);
    scroll-margin-block: calc(var(--ms-header) + 16px) 16px;
  }
  .ev-lab button {
    background: var(--ms-surface-raised); font: 560 14px/1.3 var(--ms-font); min-block-size: 42px;
    padding: 8px 12px; cursor: pointer; text-wrap: balance;
  }
  .ev-lab button:hover, .ev-lab button[aria-pressed=true] {
    background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: currentColor;
  }
  .ev-lab button[aria-pressed=true] { font-weight: 680; box-shadow: inset 0 0 0 1px currentColor; }
  .ev-lab button[data-command=send] {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); font-weight: 670;
  }
  .ev-lab button[data-command=send]:hover { background: var(--ms-ink); border-color: var(--ms-ink); }
  .ev-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .ev-lab textarea:focus-visible { outline-offset: -2px; }
  .ev-head, .ev-line, .ev-summary, .ev-mode, .ev-actions { display: flex; align-items: center; gap: 10px; }
  .ev-head, .ev-line { justify-content: space-between; }
  .ev-head { padding: 12px var(--pad); }
  .ev-head button { flex: none; color: var(--ms-ink-muted); background: transparent; border-color: transparent; }
  .ev-compose, .ev-presets, .ev-regions { display: grid; grid-template-columns: 1fr 1fr; }
  .ev-compose { grid-template-columns: 4fr 5fr; padding: 0 var(--pad) var(--pad); gap: var(--pad); }
  .ev-presets { gap: 9px; grid-auto-rows: 1fr; }
  .ev-presets button { min-block-size: 48px; padding-inline: 6px; }
  .ev-options, .ev-editor label { display: grid; align-content: start; gap: 6px; font-weight: 620; }
  .ev-lab textarea { width: 100%; padding: 10px; background: var(--ms-well); resize: none; }
  .ev-editor .ev-line { margin-block-start: 10px; }
  .ev-valid, .ev-stage:is([data-result=Pass],[data-result=Handled]) .ev-line span { color: var(--ms-ok); }
  .ev-error, .ev-stage[data-result=Fail] .ev-line span { color: var(--ms-error); }
  .ev-summary {
    flex-wrap: wrap; gap: 5px 18px; padding: 12px var(--pad);
    background: var(--ms-well); border-block: 1px solid var(--ms-hairline);
  }
  .ev-outcome { margin-inline-start: auto; border-radius: var(--ms-key); padding: 2px 8px; }
  .ev-outcome[data-tone=ok] { color: var(--ms-ok); background: var(--ms-ok-soft); }
  .ev-outcome[data-tone=warn] { color: var(--ms-warn); background: var(--ms-warn-soft); }
  .ev-outcome[data-tone=error] { color: var(--ms-error); background: var(--ms-error-soft); }
  .ev-tags, .ev-changes { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; }
  .ev-tags > :first-child { color: var(--ms-ink-muted); }
  .ev-changes { column-gap: 24px; }
  .ev-stages { display: grid; grid-template-columns: 1fr 1fr; }
  .ev-stage { padding: 12px var(--pad); display: grid; align-content: start; gap: 6px; }
  .ev-stage:nth-child(2) { border-inline-start: 1px solid var(--ms-hairline); }
  .ev-stage:nth-child(n+3) { grid-column: 1/-1; border-block-start: 1px solid var(--ms-hairline); }
  .ev-stage .ev-line span { flex: none; color: var(--ms-ink-muted); font-weight: 650; }
  .ev-stage[data-result=Refused] .ev-line span { color: var(--ms-warn); }
  .ev-values, .ev-fields { display: grid; gap: 6px; }
  .ev-pair, .ev-fields > div { display: grid; gap: 4px 14px; align-items: baseline; }
  .ev-pair { grid-template-columns: 1fr 1.6fr 2fr; }
  .ev-arrow { font: 600 17px/1 var(--ms-font); vertical-align: -1px; }
  .ev-pair .ev-arrow { display: none; }
  .ev-fields > div { grid-template-columns: minmax(12em, 29%) 1fr; }
  .ev-pair strong, .ev-lab dt { color: var(--ms-ink-muted); font-size: 13px; }
  .ev-mode {
    margin: 0 var(--pad) 14px; padding: 3px; gap: 2px; inline-size: fit-content;
    border-radius: var(--ms-radius); background: var(--ms-well);
  }
  .ev-mode button { flex: 1 0 auto; border-color: transparent; background: transparent; }
  .ev-mode button:focus-visible { outline-offset: -4px; }
  .ev-mode button[aria-pressed=true] { background: var(--ms-surface-raised); box-shadow: var(--ms-shadow); }
  .ev-actions { flex-wrap: wrap; padding: 0 var(--pad) 14px; }
  .ev-actions button { flex: 1 auto; }
  .ev-lab .ev-accepts {
    display: grid; grid-template-columns: max-content max-content; gap: 4px 24px;
    padding: 0 var(--pad) 16px;
  }
  .ev-accepts strong { grid-column: 1/-1; }
  .ev-call, .ev-trace, .ev-regions > div { display: grid; gap: 8px; padding: 14px var(--pad); }
  .ev-call, .ev-trace { border-block-end: 1px solid var(--ms-hairline); }
  .ev-regions > div + div { border-inline-start: 1px solid var(--ms-hairline); }
  .ev-regions dd { font-size: 15px; color: var(--ms-ink-muted); }
  .ev-regions .ev-cleared { color: var(--ms-ok); font-weight: 650; }
  @container events (width < 660px) {
    .ev-compose, .ev-stages { grid-template-columns: 1fr; }
    .ev-fields > div { grid-template-columns: 1fr auto; }
    .ev-call, .ev-trace, .ev-regions > div { padding-block: 10px; }
    .ev-lab .ev-accepts { grid-template-columns: 1fr; gap: 4px; padding-block-end: 12px; }
    .ev-stage:nth-child(2) { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
    .ev-lab button { padding-inline: 8px; font-size: 13px; min-block-size: 44px; }
    .ev-mode { inline-size: auto; }
    .ev-mode button { flex: 1; }
    .ev-actions { display: grid; }
    .ev-outcome { margin-inline-start: 0; }
    .ev-tags { display: grid; gap: 6px; }
    .ev-stage .ev-line { align-items: baseline; }
    .ev-pair { grid-template-columns: minmax(0, 1fr); }
    .ev-pair > :first-child { font-weight: 600; }
    .ev-pair:first-child { display: flex; gap: 8px; }
    .ev-pair .ev-arrow { display: inline-block; margin-inline-end: 5px; color: var(--ms-ink-muted); }
    .ev-decoded { display: flex; align-items: baseline; }
    .ev-pair:first-child > :first-child { display: none; }
    .ev-pair + .ev-pair { border-block-start: 1px solid var(--ms-hairline); padding-block: 4px; }
    .ev-regions dd { font-size: 13px; }
  }
  @media (forced-colors: active) {
    .ms-prose .ms-callout { background: Canvas; border: 1px solid CanvasText; }
    .ms-prose .ms-callout > strong { color: CanvasText; }
    .ev-outcome { border: 1px solid CanvasText; }
    .ev-lab { --ms-accent: CanvasText; --ms-ok: CanvasText; --ms-error: CanvasText; --ms-warn: CanvasText; --ms-accent-subtle: Canvas; }
    .ev-lab button, .ev-lab button:hover, .ev-lab button[data-command=send]:hover, .ev-lab button[data-command=send] { background: ButtonFace; color: ButtonText; border-color: ButtonText; }
    .ev-lab button[aria-pressed=true] { forced-color-adjust: none; background: Highlight; color: HighlightText; }
    .ev-lab :focus-visible { outline-color: CanvasText; }
    .ev-lab textarea { background: Field; color: FieldText; border-color: FieldText; }
    .ev-lab textarea:focus {
      outline: 2px solid Highlight; outline-offset: 2px;
      border-width: 3px; padding: 8px;
    }
  }
}
`
