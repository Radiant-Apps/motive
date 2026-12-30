export const styles = `
@scope ([data-lesson="events-and-transitions/always"]) {
  .ms-lesson-article { --ms-measure: 66ch; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 20px; }
  .ms-lesson-body .ms-lesson-prose, .ms-pagination { max-inline-size: 58rem; }
  .ms-lesson-prose .ms-prose { max-inline-size: none; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose p { max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty; }
  .ms-prose p[id], .aw button { scroll-margin-block: calc(var(--ms-header) + 18px); }
  .ms-prose h2 { text-wrap: balance; line-height: 1.23; font-size: clamp(23px,2.1vw,30px); }
  .ms-prose .ms-inline-code { box-decoration-break: slice; }
  .ms-lesson-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-source-fold summary { min-block-size: 42px; }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; text-wrap: pretty; }
  .ms-prose .ms-code-line [data-token=punct] { display: inline-block; text-indent: 0; }
  .ms-prose .ms-table-scroll :is(td,th) { min-inline-size: 0; overflow-wrap: anywhere; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll th:first-child { width: 38%; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; }

  .aw {
    container: checkout / inline-size; --pad: clamp(12px,1.45vw,21px);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); color: var(--ms-ink); margin-block: 22px 14px;
    font: 480 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums;
    box-shadow: var(--ms-shadow); text-wrap: wrap;
  }
  .aw * { min-inline-size: 0; overflow-wrap: anywhere; }
  .aw :is(code,dl,.aw-index) { font: 500 13px/1.5 var(--ms-mono); }
  .aw :is(dl,dd) { margin: 0; }
  .ms-prose .aw h3 { font: 630 18px/1.3 var(--ms-font); margin: 0 0 16px; }
  .aw-settings { display: grid; grid-template-columns: 1.4fr 1fr 1.35fr; padding: var(--pad); gap: 16px; }
  .aw-choice { display: grid; gap: 6px; }
  .aw-choice > span { font-weight: 590; font-size: 13px; }
  .aw-choice > div, .aw-actions { display: flex; }
  .aw button {
    padding: 8px 10px; min-block-size: 38px; border: 1px solid var(--ms-ink-muted);
    background: var(--ms-surface-raised); color: var(--ms-ink); border-radius: var(--ms-inner);
    font: 560 13px/1.35 var(--ms-font); text-wrap: balance;
  }
  .aw-choice button { flex: 1 1 auto; padding-inline: 6px; }
  .aw-choice button:first-child { border-start-end-radius: 0; border-end-end-radius: 0; }
  .aw-choice button + button { border-start-start-radius: 0; border-end-start-radius: 0; margin-inline-start: -1px; }
  .aw button[aria-pressed=true] {
    position: relative; color: var(--ms-accent); border-color: currentColor;
    background: var(--ms-accent-subtle); box-shadow: inset 0 -3px currentColor;
  }
  .aw-choice button:hover, .aw-actions button[data-command=Reset]:hover { text-decoration: underline; text-underline-offset: 3px; }
  .aw button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; position: relative; z-index: 1; }
  .aw-actions { align-items: center; padding: 0 var(--pad) var(--pad); gap: 8px; flex-wrap: wrap; }
  .aw-actions button:enabled:not([data-command=Reset]) { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .aw-actions button:disabled { color: var(--ms-ink-muted); border-color: var(--ms-border); opacity: 1; cursor: default; }
  .aw-actions button[data-command=Reset] { margin-inline-start: auto; }
  .aw-summary { background: var(--ms-well); padding: 11px var(--pad); border-block: 1px solid var(--ms-border); }
  .aw-split { display: grid; grid-template-columns: 1.35fr 1fr; }
  .aw-split > div { padding: var(--pad); }
  .aw-stream { border-inline-start: 1px solid var(--ms-border); }
  .aw-count { display: block; margin-block: -12px 15px; color: var(--ms-ink-muted); font-size: 13px; }
  .aw-step { position: relative; padding-inline-start: 36px; }
  .aw-step:not(:last-child) { padding-block-end: 18px; }
  .aw-step:not(:last-child)::before {
    content: ""; position: absolute; inset: 24px auto 0 12px; border-inline-start: 1px solid var(--ms-ink-muted);
  }
  .aw-index {
    position: absolute; inset: 0 auto auto 0; display: grid; place-items: center; inline-size: 25px;
    block-size: 25px; border-radius: 50%; border: 1px solid currentColor; color: var(--ms-accent);
  }
  .aw-event, .aw-head, .aw-guards > div { display: flex; align-items: baseline; gap: 3px 8px; flex-wrap: wrap; }
  .aw-event { align-items: center; min-block-size: 25px; }
  .aw-event code { color: var(--ms-accent); font-weight: 650; }
  .aw-transient { color: var(--ms-ink-muted); font-size: 12px; border: 1px dashed currentColor; border-radius: 5px; padding-inline: 6px; }
  .aw-path { margin-block: 3px; }
  .aw-queue { display: block; color: var(--ms-ink-muted); font-size: 13px; }
  .aw-guards { display: grid; gap: 5px; margin-block-start: 8px; padding-inline-start: 10px; border-inline-start: 2px solid var(--ms-ink-muted); }
  .aw-guards > div { justify-content: space-between; font-size: 13px; }
  .aw-guards code { font-size: 12px; }
  .aw :is([data-verdict=passed],[data-delivered]) { color: var(--ms-ok); }
  .aw [data-verdict=declined], .aw-error { color: var(--ms-warn); }
  .aw [data-verdict=skipped], .aw dt { color: var(--ms-ink-muted); }
  .aw-commit { border: 1px solid var(--ms-border); border-radius: var(--ms-inner); padding: 12px; }
  .aw-commit:last-child { border-color: var(--ms-accent); border-inline-start-width: 4px; }
  .aw-head { margin-block-end: 7px; justify-content: space-between; }
  .aw-head code { font-size: 15px; font-weight: 650; }
  .aw dl { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 2px 8px; }
  .aw dd { text-align: end; }
  .aw-commit + .aw-commit { margin-block-start: 12px; }
  .aw-error { display: grid; gap: 6px; padding: 12px; border-inline-start: 3px solid; background: var(--ms-warn-soft); }

  @container checkout (width < 720px) {
    .aw-settings { grid-template-columns: 1fr; gap: 10px; }
    .aw-choice { grid-template-columns: 7em 1fr; align-items: center; }
  }
  @container checkout (width < 680px) {
    .aw-split { grid-template-columns: 1fr; }
    .aw-stream { border-inline-start: 0; border-block-start: 1px solid var(--ms-border); }
  }
  @container checkout (width < 405px) {
    .aw-choice { grid-template-columns: 1fr; gap: 3px; }
    .aw-actions { gap: 6px; }
    .aw-actions button { padding-inline: 7px; }
    .aw :is(dl, .aw-guards code) { font-size: 12px; }
    .aw-commit { padding: 9px; }
    .aw-step { padding-inline-start: 32px; }
    .aw-guards { gap: 8px; }
    .aw-guards > div { display: grid; gap: 2px; }
  }
  @media (forced-colors: active) {
    .aw button, .aw-actions button:enabled:not([data-command=Reset]) {
      color: ButtonText; background: ButtonFace; border-color: ButtonText; box-shadow: none;
    }
    .aw button[aria-pressed=true] {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: ButtonText;
    }
    .aw button:disabled { forced-color-adjust: none; color: GrayText; border-color: GrayText; background: Canvas; }
    .aw button:focus-visible { outline-color: ButtonText; }
    .aw-step::before, .aw :is(.aw-index,.aw-commit,.aw-guards,.aw-error,.aw-summary) { border-color: CanvasText; }
    .aw-commit:last-child { border-inline-start: 5px double CanvasText; }
    .aw :is(code,strong,span), .ms-source [data-token], .ms-inline-code { color: CanvasText; text-decoration: none; }
  }
}
`
