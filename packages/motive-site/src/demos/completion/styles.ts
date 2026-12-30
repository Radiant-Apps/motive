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
  .cl-head,.cl-actions,.cl-row,.cl-stamp,.cl-meta { display: flex; align-items: center; gap: 8px; }
  .cl-head,.cl-row { justify-content: space-between; }
  .cl-actions,.cl-row,.cl-stamp,.cl-meta { flex-wrap: wrap; }
  .cl-head,.cl-loading,.cl-lab [role=alert] { padding: 14px var(--pad); }
  .cl-tools,.cl-snapshot,.cl-readout { display: grid; gap: 14px; }
  .cl-tools { padding: 0 var(--pad) var(--pad); }
  .cl-snapshot,.cl-readout { padding-block-start: 14px; border-block-start: 1px solid var(--ms-border); }
  .cl-lab button {
    min-block-size: 40px; min-inline-size: 38px; max-inline-size: 100%; padding: 7px 12px;
    transition: none; font: 590 14px/1.35 var(--ms-font); text-wrap: balance; cursor: pointer;
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); scroll-margin-block: calc(var(--ms-header) + 14px) 14px;
  }
  .cl-actions { align-items: stretch; }
  .cl-actions button { flex: 1 1 auto; }
  .cl-head button,.cl-row > button { flex: none; background: transparent; }
  .cl-lab button:disabled { color: var(--ms-ink-muted); border-style: dashed; background: transparent; cursor: default; }
  .cl-lab button[aria-pressed=true] {
    background: var(--ms-ink); color: var(--ms-surface); border: 1px solid var(--ms-ink);
  }
  .cl-lab :is(button:enabled,summary):hover { text-decoration: underline; text-underline-offset: 3px; }
  .cl-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; z-index: 1; }
  .cl-lab summary { padding-block: 5px; min-block-size: 30px; }
  [data-explorable=fixed-batch] { position: relative; }
  [data-explorable=fixed-batch] .cl-head { min-block-size: 68px; padding-inline-end: calc(var(--pad) + 6em); }
  .cl-lab [data-command=restart] { position: absolute; inset-block-start: 14px; inset-inline-end: var(--pad); }
  .cl-modes { display: grid; grid-template-columns: 1fr 1.25fr 1.05fr; width: 100%; }
  .cl-modes button { max-inline-size: none; }
  .cl-modes button:not(:first-child) { border-start-start-radius: 0; border-end-start-radius: 0; margin-inline-start: -1px; }
  .cl-modes button:not(:last-child) { border-start-end-radius: 0; border-end-end-radius: 0; }
  .cl-modes button[aria-pressed=true] { z-index: 1; }
  .cl-stamp { gap: 10px; }
  .cl-seq,.cl-count { white-space: nowrap; }
  .cl-stamp .cl-seq { margin-inline-start: auto; }
  .cl-stamp [data-status] { display: inline-flex; gap: 7px; align-items: center; color: var(--ms-accent); font-weight: 700; }
  .cl-stamp [data-status]::before {
    content: ""; box-sizing: border-box; border: 2px dashed; inline-size: 13px; block-size: 13px; border-radius: 50%;
  }
  .cl-stamp [data-status=Done] { color: light-dark(#086348,#71dcb0); }
  .cl-stamp [data-status=Done]::before { border: 4px double; }
  .cl-stamp [data-status=Error] { color: light-dark(#aa2840,#ff93a3); }
  .cl-stamp [data-status=Error]::before { border-style: solid; border-radius: 2px; }
  .cl-stamp [data-status=Escalated] { color: light-dark(#8a4500,#ffbc74); }
  .cl-stamp [data-status=Escalated]::before { border-style: solid; border-radius: 1px; transform: rotate(45deg) scale(.83); }
  .cl-stamp [data-status=Interrupted] { color: light-dark(#5841a0,#c1abff); }
  .cl-stamp [data-status=Interrupted]::before { border: none; border-inline: 4px solid; border-radius: 0; }
  .cl-stamp [data-status=Cancelled] { color: light-dark(#3f576d,#aac5dc); }
  .cl-stamp [data-status=Cancelled]::before { border: none; border-block: 3px solid; border-radius: 0; transform: rotate(-45deg); }
  .cl-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
  .cl-outcome,.cl-telemetry,.cl-replies { padding: 12px; background: var(--ms-well); border-radius: var(--ms-inner); }
  .cl-outcome dd,.cl-verdict > code:first-child { color: var(--ms-accent); font-weight: 650; }
  .cl-outcome .cl-muted { color: var(--ms-ink-muted); font-weight: 500; }
  .cl-meta { align-items: baseline; gap: 12px 32px; }
  .cl-plan { flex-basis: 100%; }
  .cl-replies dd { display: grid; gap: 4px; }
  .cl-plan dd,.cl-telemetry dd { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
  .cl-plan span,.cl-telemetry span { padding: 1px 6px; border: 1px solid var(--ms-border); border-radius: 4px; }
  .cl-telemetry > div { display: grid; grid-template-columns: minmax(12rem, 34%) minmax(0, 1fr); align-items: baseline; gap: 10px; }
  .cl-telemetry > div + div { border-block-start: 1px solid var(--ms-border); margin-block-start: 8px; padding-block-start: 8px; }
  .cl-lab [data-settled] { position: relative; border: 1px dashed var(--ms-ink-muted); padding: 12px 16px; border-radius: var(--ms-inner); }
  .cl-lab [data-settled=true] { border-style: solid; background: var(--ms-well); }
  .cl-lab [data-settled=true]::before { content: ""; position: absolute; inset: 12px auto 12px 6px; border-inline-start: 3px solid var(--ms-accent); }
  .cl-verdict { display: grid; gap: 5px; padding-inline-start: 14px; border-inline-start: 3px solid var(--ms-accent); }
  .cl-verdict details { font-size: 13px; }
  .cl-verdict details code { display: block; }
  @container lifecycle (width < 540px) {
    .cl-pair { grid-template-columns: minmax(0,1fr); gap: 10px; }
    .cl-lab button { padding-inline: 8px; font-size: 13px; }
    .cl-actions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .cl-actions button:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .cl-modes button { padding-inline: 4px; }
    .cl-lab :is(code,dd) { font-size: 12.5px; }
    .cl-stamp { gap: 6px; }
    .cl-telemetry > div { grid-template-columns: minmax(0,1fr); gap: 2px; }
    .cl-tools,.cl-snapshot,.cl-readout { gap: 10px; }
    .cl-verdict .cl-row { row-gap: 3px; }
  }
  @container lifecycle (width < 300px) {
    .cl-actions [data-command=unborn] { padding-inline: 4px; }
  }
  @media (forced-colors: active) {
    .cl-lab {
      --ms-accent: CanvasText; --ms-ink: CanvasText; --ms-ink-muted: CanvasText;
      --ms-surface: Canvas; --ms-well: Canvas; --ms-surface-raised: ButtonFace; border-color: CanvasText;
    }
    .cl-lab button { border-color: ButtonText; }
    .cl-lab button[aria-pressed=true] { forced-color-adjust: none; color: Canvas; background: CanvasText; border-color: CanvasText; }
    .cl-lab button:disabled { forced-color-adjust: none; color: GrayText; background: Canvas; border-color: GrayText; }
    .cl-lab button:disabled[aria-pressed=true] { outline: 2px solid CanvasText; outline-offset: -4px; }
    .cl-lab :focus-visible { outline-color: Highlight; }
  }
}
`
