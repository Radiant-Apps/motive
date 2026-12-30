export const styles = `
@scope ([data-lesson="child-charts/child-inputs-and-lifecycle"]) {
  .ms-lesson-article { --ms-measure: 68ch; }
  .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,ul) { max-inline-size: var(--ms-measure); line-height: 1.6; text-wrap: pretty; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 58rem; }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.26; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-inline-code { display: inline-block; max-inline-size: 100%; line-height: 1.3; white-space: normal; overflow-wrap: anywhere; }
  .ms-prose :is(#occurrence-ref,#child-id) code {
    display: block; padding: 12px 14px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner);
    background: var(--ms-code-bg); font: 500 14px/1.6 var(--ms-mono); text-wrap: wrap;
  }
  /* Let the tuple wrap between arguments before splitting a field name. */
  .ms-prose :is(#occurrence-ref,#child-id) wbr { display: none; }
  .ms-prose li + li { margin-block-start: .8em; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-source-fold summary { min-block-size: 44px; flex-wrap: wrap; }
  .ms-lesson-prose figure .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-lesson-prose figure .ms-source [data-token] { overflow-wrap: normal; }
  .ms-lesson-prose figure .ms-source :is([data-token=type],[data-token=string],[data-token=fn]) { display: inline-block; text-indent: 0; max-inline-size: 100%; overflow-wrap: anywhere; }
  @media (width < 560px) {
    .ms-source-fold summary span { display: block; margin-inline-start: 1.3em; }
    .ms-lesson-prose figure .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; line-height: 1.5; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll td code { background: transparent; padding: 0; }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout: fixed; }
    .ms-table-scroll th:first-child { width: 19%; }
    .ms-table-scroll th:nth-child(2) { width: 30%; }
    .ms-table-scroll th:nth-child(3) { width: 28%; }
  }

  #occurrence-ref, .xl-lab, .ms-source-fold, .ms-prose figure { scroll-margin-block: calc(var(--ms-header) + 12px) 14px; }
  .xl-lab {
    container: lifecycle / inline-size; margin-block: 24px; overflow-wrap: anywhere;
    background: var(--ms-surface); border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    color: var(--ms-ink); box-shadow: var(--ms-shadow); font: 500 14px/1.45 var(--ms-font);
    font-variant-numeric: tabular-nums lining-nums;
  }
  .xl-lab > * { --pad: clamp(12px, 2.25cqi, 20px); }
  .xl-lab * { min-inline-size: 0; }
  .xl-lab strong { font-weight: 650; }
  .xl-lab code, .xl-id summary { font: 500 13px/1.46 var(--ms-mono); }
  .xl-head, .xl-line, .xl-slot, .xl-revision, .xl-actions {
    display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px;
  }
  .xl-head, .xl-loading, .xl-lab [role=alert] { padding: 10px var(--pad); }
  .xl-head h3 { font-size: 19px; margin: 0; }
  .xl-grid { display: grid; padding-inline: var(--pad); grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
  .xl-card {
    display: flex; flex-direction: column; gap: 9px; padding: var(--pad);
    border: 1px solid var(--ms-border); border-radius: var(--ms-inner); background: var(--ms-well);
  }
  .xl-card > .xl-line:first-child, .xl-slot, .xl-row, .xl-empty, .xl-verdict > code { color: var(--ms-ink-muted); font-size: 13px; }
  .xl-card > .xl-line:first-child strong, .xl-vacant > strong { color: var(--ms-ink); font-size: 15px; }
  .xl-state { font: 600 19px/1.3 var(--ms-mono); }
  .xl-vacant { justify-content: center; align-items: center; border-style: dashed; background: transparent; color: var(--ms-ink-muted); }
  .xl-vacant .xl-reason { max-inline-size: 28ch; text-align: center; }
  .xl-revision strong { font: 600 30px/1.1 var(--ms-mono); }
  .xl-parent > .xl-revision { padding-block: 27px 8px; }
  .xl-parent .xl-revision strong { color: var(--ms-accent); }
  .xl-birth { background: var(--ms-surface); border-inline-start: 3px solid var(--ms-ok); padding: 8px 12px; }
  .xl-birth > div:first-child, .xl-live { color: var(--ms-ok); font-size: 13px; font-weight: 610; }
  .xl-activity { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; font-size: 13px; }
  .xl-activity span { color: var(--ms-ink-muted); }
  .xl-id code, .xl-slot code { display: block; }
  .xl-slot { margin-block-start: auto; padding-block-start: 8px; border-block-start: 1px solid var(--ms-border); }
  .xl-lab summary { cursor: pointer; padding-block: 6px; min-block-size: 32px; }
  .xl-lab :is(button,summary) { scroll-margin-block: calc(var(--ms-header) + 14px) 12px; }
  .xl-lab button {
    min-block-size: 38px; min-inline-size: 38px; padding: 6px 12px; max-inline-size: 100%;
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    border-radius: 6px; font: 570 14px/1.4 var(--ms-font); text-wrap: balance;
  }
  .xl-actions { gap: 8px; }
  .xl-actions button { flex: auto; }
  .xl-lab :is([data-command="edit"],[data-command="begin"]) {
    color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); text-decoration: none;
  }
  .xl-head button { background: transparent; border-color: transparent; }
  .xl-lab :is(button:enabled:not([data-command="edit"],[data-command="begin"]),summary):hover {
    text-decoration: underline; text-underline-offset: 3px;
  }
  .xl-lab :is([data-command="edit"],[data-command="begin"]):hover:not(:focus-visible) { outline: 1px solid var(--ms-accent); outline-offset: 1px; }
  .xl-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .xl-history { padding: var(--pad); display: grid; gap: 8px; }
  .xl-row {
    display: grid; grid-template-columns: minmax(0,1fr) auto auto; align-items: baseline;
    gap: 8px 20px; padding: 6px 12px; border-inline-start: 3px solid var(--ms-ink-muted);
  }
  .xl-row .xl-line { justify-content: start; font: 500 13px/1.46 var(--ms-mono); }
  .xl-row .xl-actions { grid-column: 1 / -1; justify-content: start; }
  .xl-row .xl-actions button { flex: initial; }
  .xl-row:has(details[open]) { grid-template-columns: minmax(0,1fr); }
  .xl-row[data-status=Running] { border-color: var(--ms-ok); background: var(--ms-well); color: var(--ms-ink); }
  .xl-row[data-status=Running] strong { color: var(--ms-ok); }
  .xl-row[data-status=Cancelled] { border-inline-start-style: dashed; }
  .xl-verdict { display: grid; gap: 5px; padding: var(--pad); border-block-start: 1px solid var(--ms-border); }
  .xl-verdict strong {
    font: 600 15px/1.45 var(--ms-mono); color: var(--ms-warn);
    padding-inline-start: 9px; border-inline-start: 4px dashed;
  }
  .xl-verdict:is([data-outcome="Handled"],[data-outcome="Done"]) strong {
    color: var(--ms-ok); border-inline-start-style: solid;
  }
  .xl-verdict:is([data-outcome="MalformedEvent"],[data-outcome="ChildArmingDefect"]) strong {
    color: var(--ms-error); border-inline-start: 6px double;
  }
  @container lifecycle (width < 740px) {
    .xl-row { grid-template-columns: minmax(0,1fr); gap: 3px; }
    .xl-row .xl-actions button { flex: auto; }
  }
  @container lifecycle (width < 655px) {
    .xl-grid { grid-template-columns: minmax(0,1fr); gap: 8px; }
    .xl-card { gap: 6px; }
    .xl-parent > .xl-revision { padding-block: 2px; }
    .xl-head h3 { font-size: 17px; }
    .xl-lab button { padding-inline: 9px; }
    .xl-row { padding-inline: 9px 0; }
  }
  @media (forced-colors: active) {
    .xl-lab, .xl-card, .xl-birth, .xl-row, .xl-verdict, .xl-slot { border-color: CanvasText; }
    .xl-row[data-status=Running], .xl-birth { border-inline-start: 5px double CanvasText; }
    .xl-lab { --ms-accent: CanvasText; --ms-on-accent: Canvas; --ms-ok: CanvasText; --ms-warn: CanvasText; --ms-error: CanvasText; }
    .xl-lab button:is([data-command]) { border: 1px solid ButtonText; color: ButtonText; background: ButtonFace; }
    .xl-lab button:is([data-command="edit"],[data-command="begin"]) { border: 3px double ButtonText; font-weight: 750; }
    .xl-lab :focus-visible { outline: 3px solid Highlight; outline-offset: 3px; }
    .ms-lesson-article :is(code,code *, .xl-state, .xl-live, .xl-row strong, .xl-verdict strong) {
      color: CanvasText; text-decoration: none;
    }
  }
}
`
