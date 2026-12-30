export const styles = `
@scope ([data-lesson="side-effects/emit"]) {
  .ms-lesson-article { --ms-measure: 64ch; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 24px; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 56rem; }
  .ms-prose p { text-wrap: pretty; line-height: 1.5; }
  .ms-prose > p + section { margin-block-start: 32px; }
  #beat-2 > p:first-of-type .ms-inline-code:last-of-type { display: inline-block; max-inline-size: 100%; vertical-align: top; text-wrap: balance; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose td a { padding-block: 5px; }
  .ms-prose .ms-inline-code { white-space: normal; box-decoration-break: slice; }
  .ms-source-fold { position: relative; }
  .ms-source-fold summary { min-block-size: 44px; }
  .ms-source-fold[open] summary { position: absolute; inset: 0 5rem auto 0; z-index: 1; background: transparent; border-color: transparent; }
  .ms-source-fold[open] summary span, .ms-source-fold .ms-file { display: none; }
  .ms-source-fold .ms-code-head { justify-content: flex-end; min-block-size: 44px; }
  .ms-prose .ms-source-fold figure { margin-block-start: 0; }
  .ms-table-scroll :is(td,th):nth-child(n) { min-inline-size: 0; line-height: 1.5; }
  .ms-table-scroll th { color: var(--ms-ink); background: var(--ms-well); }
  .ms-table-scroll td .ms-inline-code { padding: 0; background: transparent; }
  .ms-table-scroll td a .ms-inline-code { color: inherit; }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout: fixed; }
    .ms-table-scroll th:first-child { width: 24%; }
    #emit-raise-invoke th:nth-child(2) { width: 32%; }
  }
  @media (width < 560px) {
    .ms-table-scroll table tbody { display: grid; gap: 12px; }
    .ms-table-scroll table tbody tr { padding: 8px 14px; border: 1px solid var(--ms-border); border-radius: var(--ms-inner); background: var(--ms-surface); }
    .ms-table-scroll tr td:first-child::before, #delivery .ms-table-scroll td::before { content: none; }
    .ms-table-scroll table td:first-child { font-weight: 620; font-size: 16px; }
  }
  .em-lab {
    container: receipt / inline-size; --pad: clamp(12px,1.5vw,20px);
    background: var(--ms-surface); color: var(--ms-ink); margin-block: 24px;
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    font: 460 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere; text-wrap: wrap;
  }
  .em-lab * { min-inline-size: 0; }
  .em-header, .em-bar, .em-row, .em-lab label, .em-lab dl {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  }
  .em-lab :is(h3,h4,dl,dd) { margin: 0; }
  .em-header, .em-bar { justify-content: space-between; }
  .em-header { padding: var(--pad); }
  .em-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; }
  .em-actions .em-row { gap: 0; flex-wrap: nowrap; }
  .em-actions button:first-child[aria-pressed] { border-start-end-radius: 0; border-end-end-radius: 0; }
  .em-actions button:last-child[aria-pressed] { border-start-start-radius: 0; border-end-start-radius: 0; margin-inline-start: -1px; }
  .em-actions button:is(:focus-visible,[aria-pressed=true]) { z-index: 1; }
  .em-header h3 { font: 630 18px/1.3 var(--ms-font); text-wrap: balance; flex: 1 1 12em; }
  .em-lab h4 { font: 620 16px/1.4 var(--ms-font); }
  .em-lab :is(code,dd,input) { font: 510 13px/1.5 var(--ms-mono); white-space: pre-wrap; }
  .em-lab :is(label,dt,h4 span,h4 code,.em-key) { color: var(--ms-ink-muted); }
  .em-lab :is(label,dt) { font: 540 13px/1.5 var(--ms-font); }
  .em-lab dd { margin-block-start: 2px; }
  .em-lab dl { gap: 10px 28px; }
  .em-lab :is(button,input) {
    border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-inner); min-block-size: 40px;
    padding: 8px 12px; color: var(--ms-ink); background: var(--ms-surface-raised);
    scroll-margin-block: calc(var(--ms-header) + 14px);
  }
  .em-lab input { inline-size: 19ch; font-size: 16px; background: var(--ms-well); }
  .em-lab button { font: 560 14px/1.35 var(--ms-font); text-wrap: balance; }
  .em-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .em-lab button[aria-pressed=true] {
    background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: currentColor;
    box-shadow: inset 0 -2px currentColor;
  }
  .em-lab button:enabled[data-command=approve] {
    color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
  }
  .em-lab button:disabled { color: var(--ms-ink-muted); border-style: dashed; opacity: 1; cursor: default; }
  .em-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .em-section, .em-live, .em-log, .em-result, .em-trace, .em-intent { display: grid; gap: 10px; align-content: start; }
  .em-section { padding: var(--pad); border-block-start: 1px solid var(--ms-border); }
  .em-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
  .em-result, .em-live, .em-log, .em-invalid {
    background: var(--ms-well); padding: 14px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner);
  }
  .em-lab :is(.em-state,[data-flag]) {
    justify-self: start; color: var(--ms-ok); background: var(--ms-ok-soft);
    border: 1px solid currentColor; padding: 2px 7px; border-radius: 5px; font-weight: 620;
  }
  .em-lab [data-state=Pending] { color: var(--ms-ink-muted); background: transparent; border-style: dashed; }
  .em-lab :is([data-state=ReceiptLogged],[data-flag=redriven]) {
    color: var(--ms-accent); background: var(--ms-accent-subtle); border-style: double; border-width: 3px; padding: 0 5px;
  }
  .em-lab [data-flag=reclaimed] { color: var(--ms-warn); background: var(--ms-warn-soft); border-style: dashed; }
  .em-intent { gap: 4px; }
  .em-trace .em-intent { border-block-start: 1px solid var(--ms-border); padding-block-start: 12px; margin-block-start: 4px; }
  .em-intent div { color: var(--ms-ink-muted); font-size: 13px; }
  .em-intent strong { color: var(--ms-accent); }
  .em-live dl > div:last-child { flex-basis: 100%; }
  .em-live dd { word-break: break-all; }
  .em-replay > div:first-of-type { max-inline-size: 64ch; }
  .em-log dd { font-size: 18px; }
  .em-call {
    display: grid; grid-template-columns: 1fr auto auto; gap: 4px 16px; align-items: baseline;
    border-block-start: 1px solid var(--ms-border); padding-block-start: 10px;
  }
  .em-key { grid-column: 1/-1; }
  .em-lab [data-receipt=issued] { color: var(--ms-ok); }
  .em-lab [data-receipt=skipped] { color: var(--ms-ink-muted); font-weight: 500; }
  .em-invalid, .em-lab [data-receipt=duplicate] { color: var(--ms-error); }
  .em-invalid { border-color: currentColor; }
  .em-result h4 code { color: var(--ms-ink); font-weight: 610; }
  @container receipt (width < 630px) {
    .em-pair { grid-template-columns: 1fr; }
    .em-header h3 { flex-basis: 9em; }
    .em-actions > *, .em-header .em-row { flex: 1 1 100%; }
    .em-row button { flex: auto; font-size: 13px; padding-inline: 7px; }
    .em-result, .em-live, .em-log { padding: 12px; }
    .em-call { grid-template-columns: 1fr auto; }
    .em-call strong { grid-column: 1/-1; }
    .em-engine h4 code { display: block; margin-block-start: 4px; }
    .em-lab label { flex-basis: 100%; }
    .em-lab input { flex: 1; }
    .em-lab dl { column-gap: 14px; }
    .em-key, .em-live dd { font-size: 12px; }
  }
  @media (forced-colors: active) {
    .em-lab { --ms-accent: CanvasText; --ms-ink: CanvasText; --ms-ink-muted: CanvasText; --ms-ok: CanvasText; --ms-error: CanvasText; }
    .em-lab, .em-lab :is(.em-section,.em-state,.em-live,.em-log,.em-call,.em-result,.em-invalid),
    .ms-table-scroll table tbody tr, .ms-source-fold summary { border-color: CanvasText; }
    .em-lab :is(button,input), .ms-copy { border: 1px solid ButtonText; }
    .em-lab button:enabled[data-command], .em-lab input {
      forced-color-adjust: none; color: ButtonText; background: ButtonFace; border-color: ButtonText;
    }
    .em-lab button:enabled[aria-pressed=true] { color: ButtonFace; background: ButtonText; border-color: ButtonText; text-decoration: underline; }
    .em-lab button:disabled { forced-color-adjust: none; border: 1px dashed ButtonText; color: ButtonText; background: ButtonFace; }
    .em-lab :focus-visible { outline-color: CanvasText; }
    .em-lab button:enabled[data-command=approve] { border: 3px double ButtonText; font-weight: 750; padding-block: 6px; }
    .em-lab .em-invalid { border: 3px double CanvasText; }
    .em-lab [data-receipt=duplicate] { text-decoration: double underline; }
  }
}
`
