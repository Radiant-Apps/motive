export const styles = `
@layer site-components {
  @scope ([data-lesson="child-charts/child-error"]) {
    .ms-lesson-article { --ms-measure: 72ch; }
    .ms-lesson-article > :is(.ms-lesson-intro,div:has(> .ms-lesson-prose),.ms-pagination) {
      max-inline-size: 56rem; margin-inline: auto;
    }
    .ms-lesson-intro .ms-lesson-context:empty { display: none; }
    .ms-lesson-prose .ms-prose h2 {
      max-inline-size: 42ch; font-size: clamp(22px,2vw,28px); line-height: 1.23; letter-spacing: -.015em;
    }
    .ms-lesson-prose .ms-prose > section + section { margin-block-start: 44px; padding-block-start: 28px; }
    .ms-prose :is(p,li) a { padding-block: 3px; }
    .ms-lesson-prose .ms-prose :is(p,li) { line-height: 1.62; text-wrap: pretty; }
    .ms-lesson-prose .ms-prose li + li { margin-block-start: 1em; }
    .ms-lesson-prose li > strong:first-child { display: block; margin-block-end: .24em; }
    #boundary-failure ul:first-of-type li > strong:first-child { display: inline; }
    .ms-lesson-article .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
    .ms-lesson-prose :is(.ms-source-fold,figure) { max-inline-size: 100%; }
    .ms-prose .ms-table-scroll :is(td,th) { min-width: 0; overflow-wrap: anywhere; }
    .ms-table-scroll td:first-child code { padding: 0; background: none; font-weight: 650; }
    @media (width >= 560px) {
      .ms-table-scroll th:first-child { width: 27%; }
      .ms-table-scroll th:nth-child(2) { width: 17%; }
      .ms-table-scroll th:nth-child(3) { width: 27%; }
    }
    @media (width < 560px) {
      .ms-lesson-prose .ms-table-scroll table { display: block; }
      .ms-lesson-article .ms-inline-code { padding-inline: .14em; }
    }
    .ce-lab {
      --pad: clamp(12px,2vw,20px);
      container: boundary / inline-size;
      margin-block: 24px 32px; border: 1px solid var(--ms-border);
      background: var(--ms-surface); color: var(--ms-ink);
      border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
      font: 480 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }
    .ce-lab * { min-inline-size: 0; }
    .ce-heading,.ce-row,.ce-rule,.ce-input,.ce-actions,.ce-options > div {
      display: flex; gap: 6px 12px; align-items: center; flex-wrap: wrap;
    }
    .ce-heading,.ce-row,.ce-rule { justify-content: space-between; }
    .ce-heading { padding: 14px var(--pad); flex-wrap: nowrap; }
    .ms-prose .ce-heading h3 { margin: 0; font-size: clamp(17px,2.4cqi,20px); line-height: 1.25; text-wrap: balance; }
    .ce-lab code { font: 500 13px/1.55 var(--ms-mono); white-space: normal; }
    .ce-lab button {
      cursor: pointer; min-block-size: 40px; padding: 8px 12px; touch-action: manipulation;
      border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-key);
      background: var(--ms-surface); color: var(--ms-ink); text-wrap: balance;
      font: 580 14px/1.35 var(--ms-font); scroll-margin-block: calc(var(--ms-header) + 12px) 20px;
    }
    .ce-heading button { flex: none; min-block-size: 34px; padding-block: 5px; }
    .ce-lab button:not([aria-disabled]):hover { text-decoration: underline; text-underline-offset: 3px; }
    .ce-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
    .ce-lab button[aria-pressed=true] {
      border-color: var(--ms-accent); color: var(--ms-accent); background: var(--ms-accent-subtle);
      box-shadow: inset 3px 0 var(--ms-accent);
    }
    .ce-actions button:not([aria-disabled]) {
      color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
    }
    .ce-actions button[aria-disabled] {
      background: var(--ms-well); cursor: default; color: var(--ms-ink-muted); border-style: dashed;
    }
    .ce-input,.ce-actions,.ce-endings,.ce-options { padding: 0 var(--pad) 14px; }
    .ce-input .ce-reasons { display: flex; flex-wrap: wrap; }
    .ce-options,.ce-endings { display: grid; gap: 8px; }
    .ce-endings { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ce-options > div { display: grid; grid-template-columns: 8em 1fr 1fr; gap: 8px; }
    .ce-options button { font-size: 13px; padding-inline: 7px; }
    .ce-rule { background: var(--ms-well); padding: 10px var(--pad); border-block-start: 1px solid var(--ms-border); }
    .ce-rule strong { font-size: 16px; }
    .ce-pair { display: grid; grid-template-columns: 1fr 1fr; }
    .ce-child,.ce-parent { padding: 14px var(--pad); display: grid; align-content: start; gap: 6px; }
    .ce-parent { border-inline-start: 1px dashed var(--ms-ink-muted); }
    .ce-parent > code { margin-block-start: 4px; color: var(--ms-ink-muted); }
    .ce-parent > code + strong { font: 580 13px/1.5 var(--ms-mono); }
    .ce-row b { font-weight: 620; color: var(--ms-ink-muted); }
    .ce-results:is([data-phase=held],[data-phase=delivered]) .ce-child b,
    .ce-results[data-phase=delivered] .ce-parent b,
    .ce-results[data-ending]:not([data-ending=ready]) :is(b,.ce-rule strong) { color: var(--ms-accent); }
    .ce-reasons,.ce-loss { display: grid; justify-items: start; gap: 5px; }
    .ce-lab .ce-token {
      display: inline-block; padding: 3px 7px; border-radius: var(--ms-key);
      border-inline-start: 3px solid var(--ms-accent); color: var(--ms-ink); background: var(--ms-accent-subtle);
    }
    .ce-loss .ce-token,.ce-lab [data-reason=Die] {
      color: var(--ms-error); background: var(--ms-error-soft); border-color: currentColor;
    }
    .ce-lab [data-reason=Die] { border-inline-start: 4px double; }
    .ce-loss { color: var(--ms-error); font-size: 13px; }
    .ce-loss s { text-decoration: none; }
    .ce-loss .ce-token { text-decoration: line-through; }
    @container boundary (width < 670px) {
      .ce-pair { grid-template-columns: minmax(0,1fr); }
      .ce-parent { border-inline-start: none; border-block-start: 1px dashed var(--ms-ink-muted); }
      .ce-child,.ce-parent { padding-block: 10px; }
      .ce-options > div { grid-template-columns: 1fr 1fr; align-items: stretch; }
      .ce-options strong { grid-column: 1/-1; }
      .ce-actions { gap: 8px; align-items: stretch; }
      .ce-actions button { flex: 1; }
    }
    @container boundary (width < 400px) {
      .ce-lab code { font-size: 12px; }
      .ce-options > div,.ce-endings { grid-template-columns: 1fr; gap: 5px; }
      .ce-options button,.ce-endings button { min-block-size: 36px; font-size: 13px; }
      .ce-actions button { padding-inline: 6px; font-size: 13px; }
    }
    @media (forced-colors: active) {
      .ce-lab { --ms-accent: CanvasText; }
      .ce-lab button[aria-pressed=true] { box-shadow: none; }
      .ce-lab button:focus-visible { outline-color: CanvasText; }
      .ce-lab button[aria-pressed=true],.ce-actions button:not([aria-disabled]) {
        forced-color-adjust: none; background: ButtonText; color: ButtonFace; border: 1px solid ButtonText;
      }
      .ce-lab button[aria-disabled] { border-style: dashed; }
      .ce-lab .ce-token { border: 1px solid CanvasText; border-inline-start-width: 4px; }
      .ce-lab [data-reason=Die] { border: 3px double CanvasText; }
      .ce-loss .ce-token { border-style: dashed; }
      .ms-lesson-article :is(code,.ms-source span,.ce-row b,.ce-rule strong) {
        color: CanvasText; text-decoration: none;
      }
      .ms-lesson-article .ce-loss .ce-token { text-decoration: line-through; }
    }
  }
}`
