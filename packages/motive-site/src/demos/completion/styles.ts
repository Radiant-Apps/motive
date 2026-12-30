export const styles = `
@scope ([data-lesson="understand/completion-and-terminal-lifecycle"]) {
  .ms-lesson-article { --ms-measure: 64ch; font-variant-numeric: lining-nums tabular-nums; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 56rem; }
  .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,ul,ol) {
    max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty;
  }
  .ms-prose h2 { line-height: 1.23; text-wrap: balance; letter-spacing: -.016em; }
  .ms-prose :is(p,li) a { padding-block: 4px; }
  .ms-lesson-article .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-prose li + li { margin-block-start: .7em; }
  .ms-lesson-prose .ms-prose :is(.ms-source-fold,figure,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-source-fold summary { border-color: var(--ms-ink-muted); }
  .ms-table-scroll :is(td,th):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; line-height: 1.5; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll td code { background: transparent; padding: 0; }
  @media (width >= 560px) {
    .ms-table-scroll table { table-layout: fixed; }
    #status th:first-child { width: 24%; }
    #checks th:first-child, #post-end-sends th:first-child { width: 38%; }
  }
  .cl-lab {
    container: lifecycle / inline-size; --pad: clamp(14px, 2.6cqi, 22px);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius); margin-block: 24px;
    color: var(--ms-ink); background: var(--ms-surface); box-shadow: var(--ms-shadow);
    font: 500 14px/1.5 var(--ms-font); font-variant-numeric: lining-nums tabular-nums;
  }
  .cl-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .cl-lab :is(h3,dl,dd) { margin: 0; }
  .cl-lab h3 { font-size: clamp(17px, 2.6cqi, 21px); line-height: 1.25; text-wrap: balance; }
  .cl-lab :is(code,dd) { font: 530 13px/1.55 var(--ms-mono); font-variant-numeric: lining-nums tabular-nums; }
  .cl-lab strong { font-weight: 660; font-size: 15px; }
  .cl-lab dt { color: var(--ms-ink-muted); font-size: 13px; margin-block-end: 2px; }
  .cl-head,.cl-actions,.cl-row,.cl-stamp { display: flex; align-items: center; gap: 8px; }
  .cl-head,.cl-row { justify-content: space-between; }
  .cl-actions,.cl-row,.cl-stamp { flex-wrap: wrap; }
  .cl-head,.cl-loading,.cl-lab [role=alert] { padding: 14px var(--pad); }
  .cl-tools,.cl-snapshot,.cl-scenario { display: grid; gap: 14px; }
  .cl-tools,.cl-snapshot { padding: var(--pad); border-block-start: 1px solid var(--ms-hairline); }
  .cl-head + div > div > .cl-tools:first-child { border: none; padding-block-start: 0; }
  .cl-tools > :empty { display: none; }
  .cl-snapshot { background: var(--ms-well); }
  .cl-lab button {
    min-block-size: 40px; min-inline-size: 38px; max-inline-size: 100%; padding: 7px 12px;
    transition: none; font: 590 14px/1.35 var(--ms-font); text-wrap: balance; cursor: pointer;
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); scroll-margin-block: calc(var(--ms-header) + 14px) 14px;
  }
  .cl-actions button { flex: 1 1 auto; }
  .cl-head button { flex: none; background: transparent; }
  .cl-lab button:disabled { color: var(--ms-ink-muted); border-style: dashed; background: transparent; cursor: default; }
  .cl-lab button[aria-pressed=true] { background: var(--ms-ink); color: var(--ms-surface); border-color: var(--ms-ink); }
  .cl-lab button[aria-pressed=true]::before { content: "✓ "; }
  .cl-lab :is(button:enabled,summary):hover { text-decoration: underline; text-underline-offset: 3px; }
  .cl-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .cl-lab summary { padding-block: 5px; min-block-size: 30px; }
  .cl-stamp { gap: 10px; }
  .cl-stamp code:last-child { margin-inline-start: auto; }
  .cl-stamp [data-status] { display: inline-flex; gap: 7px; align-items: center; color: var(--ms-accent); font-weight: 700; }
  .cl-stamp [data-status]::before { content: ""; border: 4px double; inline-size: 14px; block-size: 14px; border-radius: 50%; }
  .cl-stamp [data-status=Running]::before { border: 2px dashed; }
  .cl-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 14px; }
  .cl-pair > div { border-block-start: 1px solid var(--ms-border); padding-block-start: 10px; }
  .cl-pair dl { display: grid; gap: 10px; margin-block-start: 10px; }
  .cl-snapshot .cl-pair dl > div:first-child dd,.cl-verdict > code:first-child { color: var(--ms-accent); font-weight: 650; }
  .cl-lab [data-settled] { border: 1px dashed var(--ms-ink-muted); padding: 12px; border-radius: var(--ms-inner); }
  .cl-lab [data-settled=true] { border-style: solid; border-inline-start: 5px double; padding-inline-start: 8px; background: var(--ms-well); }
  .cl-verdict { display: grid; gap: 5px; padding-inline-start: 14px; border-inline-start: 3px solid var(--ms-accent); }
  .cl-verdict details { font-size: 13px; }
  .cl-verdict details code { display: block; }
  .cl-tools [role=status] > .cl-pair + .cl-verdict { margin-block-start: 14px; }
  .cl-modes { margin-block-end: 6px; }
  @container lifecycle (width < 540px) {
    .cl-pair { grid-template-columns: minmax(0,1fr); gap: 10px; }
    .cl-lab button { padding-inline: 8px; font-size: 13px; }
    .cl-actions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .cl-actions button:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .cl-lab :is(code,dd) { font-size: 12.5px; }
    .cl-stamp { gap: 6px; }
    .cl-stamp strong { flex-basis: 100%; }
    .cl-tools,.cl-snapshot { gap: 10px; }
  }
  @media (forced-colors: active) {
    .cl-lab {
      --ms-accent: CanvasText; --ms-ink: CanvasText; --ms-ink-muted: CanvasText;
      --ms-surface: Canvas; --ms-well: Canvas; --ms-surface-raised: ButtonFace; border-color: CanvasText;
    }
    .cl-lab button { border-color: ButtonText; }
    .cl-lab button[aria-pressed=true] { forced-color-adjust: none; color: Canvas; background: CanvasText; border-color: CanvasText; }
    .cl-lab button:disabled { forced-color-adjust: none; color: CanvasText; background: Canvas; border-color: CanvasText; }
    .cl-lab :focus-visible { outline-color: Highlight; }
  }
}
`
