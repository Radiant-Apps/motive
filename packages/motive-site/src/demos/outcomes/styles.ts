export const styles = `
@scope ([data-lesson="run-and-observe/activity-and-child-outcomes"]) {
  .ms-lesson-article { --ms-measure: 64ch; font-variant-numeric: lining-nums tabular-nums; }
  .ms-lesson-article :is(.ms-deck,.ms-prose p) { max-inline-size: var(--ms-measure); line-height: 1.58; text-wrap: pretty; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 56rem; }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.25; }
  .ms-prose [id] { scroll-margin-block-start: calc(var(--ms-header) + 20px); }
  .ms-prose :is(p,li,figcaption) a { padding-block: 4px; }
  .ms-prose .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-source-fold summary { min-block-size: 40px; overflow-wrap: anywhere; }
  .ms-source-fold summary span { display: inline-block; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; line-height: 1.55; overflow-wrap: anywhere; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll td code { background: transparent; padding: 0; }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout: fixed; }
    .ms-table-scroll th:first-child { width: 26%; }
  }
  .ao-lab {
    container: outcomes / inline-size;
    --ao-success: #14634f; --ao-stale: #834b0c; --ao-error: #a5323d;
    --pad: clamp(14px, 2.5cqi, 22px);
    margin-block: 24px;
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    color: var(--ms-ink); background: var(--ms-surface); box-shadow: var(--ms-shadow);
    font: 500 14px/1.5 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
  }
  :scope[data-polarity="dark"] .ao-lab {
    --ao-success: #74d7b4; --ao-stale: #efbd76; --ao-error: #ff969d;
  }
  .ao-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .ao-lab h3 { margin: 0; font-size: clamp(17px, 2.5cqi, 21px); }
  .ao-lab :is(code,summary,.ao-trace) { font: 500 13px/1.5 var(--ms-mono); font-variant-numeric: lining-nums tabular-nums; }
  .ao-head,.ao-state,.ao-result,.ao-counts { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; }
  .ao-head { padding: 12px var(--pad); align-items: center; border-block-end: 1px solid var(--ms-hairline); }
  .ao-pair,.ao-trace { display: grid; grid-template-columns: minmax(0, 1fr); }
  .ao-lane { padding: var(--pad); display: flex; flex-direction: column; gap: 5px; }
  .ao-lane + .ao-lane { border-block-start: 1px solid var(--ms-hairline); }
  .ao-lane strong { font-size: 16px; font-weight: 660; }
  .ao-state code { color: var(--ms-ink-muted); }
  .ao-lane .ao-phase { color: var(--ms-accent); font-weight: 650; font-size: 15px; }
  .ao-ref summary,.ao-empty { display: list-item; min-block-size: 28px; padding-block: 4px; cursor: pointer; }
  .ao-ref summary:hover { text-decoration: underline; text-underline-offset: 3px; }
  .ao-ref code { display: block; white-space: pre-wrap; padding: 8px; background: var(--ms-well); }
  .ao-publication { display: block; padding-block-start: 4px; color: var(--ms-accent); font-weight: 650; }
  .ao-fields { margin: 4px 0 0; padding: 10px; background: var(--ms-well); font: 500 13px/1.5 var(--ms-mono); }
  .ao-fields div { display: grid; grid-template-columns: 8ch minmax(0,1fr); gap: 10px; }
  .ao-fields div + div { margin-block-start: 8px; }
  .ao-fields dt { color: var(--ms-ink-muted); }
  .ao-fields dd { margin: 0; }
  .ao-empty { display: block; color: var(--ms-ink-muted); cursor: auto; font: 13px/1.5 var(--ms-mono); }
  .ao-actions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; padding-block-start: 10px; }
  .ao-probes { padding: var(--pad); border-block-end: 1px solid var(--ms-hairline);  }
  .ao-lane:last-child .ao-actions { grid-template-columns: minmax(0,1fr); }
  .ao-lane [data-command=late] { grid-column: 1 / -1; }
  .ao-lane > code:not(.ao-phase) { padding-block: 4px; }
  .ao-lab button {
    min-block-size: 40px; min-inline-size: 32px; max-inline-size: 100%; padding: 7px 10px;
    border-radius: var(--ms-inner); border: 1px solid var(--ms-ink-muted); cursor: pointer;
    background: var(--ms-surface-raised); color: var(--ms-ink);
    font: 570 14px/1.4 var(--ms-font); font-variant-numeric: lining-nums tabular-nums; text-wrap: balance;
  }
  .ao-head button { min-block-size: 34px; }
  .ao-lab button:disabled { border-style: dashed; background: var(--ms-well); color: var(--ms-ink-muted); cursor: default; }
  .ao-lab button:enabled:hover { border-color: var(--ms-accent); color: var(--ms-accent); }
  .ao-lab :is(button,summary) { scroll-margin-block: calc(var(--ms-header) + 12px) 12px; }
  .ao-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .ao-trace {
    gap: 6px 12px; padding: 14px var(--pad); border-block-start: 1px solid var(--ms-border);
    background: var(--ms-well); border-end-start-radius: inherit; border-end-end-radius: inherit;
  }
  .ao-trace > code { grid-column: 1 / -1; color: var(--ms-ink-muted); }
  .ao-result,.ao-counts { justify-content: start; }
  .ao-result strong { color: var(--ms-accent); }
  .ao-result [data-verdict=Step],.ao-lane [data-tone=success] { color: var(--ao-success); }
  .ao-result [data-verdict=Stale] { color: var(--ao-stale); }
  .ao-result [data-verdict=Failure],.ao-lane [data-tone=error] { color: var(--ao-error); text-decoration: underline dotted; text-underline-offset: 4px; }
  @container outcomes (width >= 600px) {
    .ao-probes { grid-template-columns: repeat(4,minmax(0,1fr)); }
    [data-explorable="outcome-workers"] .ao-probes { grid-template-columns: repeat(6,minmax(0,1fr)); }
    [data-explorable="outcome-workers"] .ao-probes button { grid-column: span 2; }
    [data-explorable="outcome-workers"] .ao-probes button:nth-last-child(-n+2) { grid-column: span 3; }
    .ao-pair { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ao-lane + .ao-lane { border-block-start: 0; border-inline-start: 1px solid var(--ms-hairline); }
    .ao-trace { grid-template-columns: minmax(0,1fr) auto; }
  }
  @container outcomes (width < 600px) {
    .ao-actions button:last-child:nth-child(odd) { grid-column: 1 / -1; }
  }
  @container outcomes (width < 700px) {
    [data-explorable="outcome-publication"] .ao-probes { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
  @container outcomes (width < 354px) {
    [data-explorable="outcome-publication"] .ao-probes { grid-template-columns: minmax(0,1fr); }
    .ao-fields div { grid-template-columns: minmax(0,1fr); gap: 2px; }
    .ao-fields dd { padding-inline-start: 2ch; }
  }
  @media (forced-colors: active) {
    .ao-lab button { border-color: ButtonText; color: ButtonText; background: ButtonFace; }
    .ao-lab button:disabled { forced-color-adjust: none; border-color: CanvasText; color: CanvasText; background: Canvas; }
    .ao-lab :focus-visible { outline-color: Highlight; }
    .ao-result [data-verdict],.ao-lane .ao-phase,.ao-publication { color: CanvasText; }
  }
}
`
