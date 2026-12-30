export const styles = `
@layer site-components {
  @scope ([data-lesson="child-charts/child-error"]) {
    .ms-lesson-article { --ms-measure: 72ch; }
    .ms-lesson-article > :is(.ms-lesson-intro,div:has(> .ms-lesson-prose),.ms-pagination) {
      max-inline-size: 66rem; margin-inline: auto;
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
      .ms-table-scroll th:first-child { width: 34%; }
      .ms-table-scroll th:nth-child(2) { width: 15%; }
      .ms-table-scroll th:nth-child(3) { width: 25%; }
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
    .ce-row,.ce-rule,.ce-input {
      display: flex; gap: 6px 12px; align-items: center; flex-wrap: wrap;
    }
    .ce-row,.ce-rule { justify-content: space-between; }
    .ce-heading { padding: 14px var(--pad); }
    .ms-prose .ce-heading h3 { margin: 0; font-size: clamp(17px,2.4cqi,20px); line-height: 1.25; text-wrap: balance; }
    .ce-lab code { font: 500 13px/1.55 var(--ms-mono); white-space: normal; }
    .ce-lab button {
      cursor: pointer; min-block-size: 40px; padding: 8px 12px; touch-action: manipulation;
      border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-key);
      background: var(--ms-surface); color: var(--ms-ink); text-wrap: balance;
      font: 580 14px/1.35 var(--ms-font); scroll-margin-block: calc(var(--ms-header) + 12px) 20px;
    }
    .ce-lab button:hover { text-decoration: underline; text-underline-offset: 3px; }
    .ce-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
    .ce-lab button[aria-pressed=true] {
      border-color: var(--ms-accent); color: var(--ms-accent); background: var(--ms-accent-subtle);
      box-shadow: inset 3px 0 var(--ms-accent);
    }
    .ce-input,.ce-endings,.ce-options { padding: 0 var(--pad) 14px; }
    .ce-input .ce-reasons { display: flex; flex-wrap: wrap; }
    .ce-options,.ce-endings { display: grid; gap: 8px; }
    .ce-endings { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ce-options { grid-template-columns: max-content repeat(3,max-content); align-items: center; }
    .ce-options strong { margin-inline-end: 8px; }
    .ce-rule { background: var(--ms-well); padding: 10px var(--pad); border-block-start: 1px solid var(--ms-border); }
    .ce-rule strong { font-size: 16px; }
    .ce-pair { display: grid; grid-template-columns: 1fr 1fr; }
    .ce-child,.ce-parent { padding: 14px var(--pad); display: grid; align-content: start; gap: 6px; }
    .ce-parent { border-inline-start: 1px dashed var(--ms-ink-muted); }
    .ce-parent > code { margin-block-start: 4px; color: var(--ms-ink-muted); }
    .ce-parent > code + strong { font: 580 13px/1.5 var(--ms-mono); }
    .ce-row b { font-weight: 620; color: var(--channel,var(--ms-accent)); }
    [data-delivery=held] .ce-parent b { color: var(--ms-ink-muted); }
    [data-channel=error] { --channel: var(--ms-accent); --tint: var(--ms-accent-subtle); }
    [data-channel=defect] { --channel: var(--ms-error); --tint: var(--ms-error-soft); }
    [data-channel=none] { --channel: var(--ms-ink-muted); --tint: var(--ms-well); }
    [data-channel] .ce-rule {
      color: var(--channel); background: var(--tint); border-inline-start: 4px solid;
    }
    [data-channel=defect] .ce-rule { border-inline-start-style: double; }
    [data-channel=none] .ce-rule { border-inline-start-style: dashed; }
    .ce-retry {
      padding: 3px 8px; border: 1px dashed; border-radius: var(--ms-key);
      font-size: 13px; font-weight: 650;
    }
    [data-channel=error] .ce-retry {
      background: var(--ms-accent); color: var(--ms-on-accent); border: 1px solid var(--ms-accent);
    }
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
    @container boundary (width >= 670px) {
      [data-delivery] { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
      .ce-lane {
        --pad: 12px; display: grid; grid-row: span 3; grid-template-rows: subgrid;
      }
      .ce-lane + .ce-lane { border-inline-start: 1px solid var(--ms-border); }
      .ce-lane .ce-rule { display: grid; align-content: start; gap: 2px; }
      .ce-lane .ce-pair { grid-row: span 2; grid-template-columns: 1fr; grid-template-rows: subgrid; }
      .ce-lane :is(code,.ce-parent > code + strong) { font-size: 12px; }
      .ce-lane .ce-parent { border-inline-start: none; border-block-start: 1px dashed var(--ms-ink-muted); }
    }
    @container boundary (width < 670px) {
      .ce-pair { grid-template-columns: minmax(0,1fr); }
      .ce-parent { border-inline-start: none; border-block-start: 1px dashed var(--ms-ink-muted); }
      .ce-child,.ce-parent { padding-block: 10px; }
      .ce-options { grid-template-columns: repeat(3,minmax(0,1fr)); align-items: stretch; }
      .ce-options strong { display: none; }
      .ce-options button { padding-inline: 5px; font-size: 13px; }
    }
    @container boundary (width < 440px) {
      .ce-lab code { font-size: 12px; }
      .ce-endings { grid-template-columns: 1fr; gap: 6px; }
      .ce-options { grid-template-columns: 1fr 1fr; gap: 6px; }
      .ce-options button:first-of-type { grid-column: 1/-1; }
      .ce-options button,.ce-endings button { min-block-size: 38px; font-size: 13px; }
    }
    @media (forced-colors: active) {
      .ce-lab { --ms-accent: CanvasText; }
      .ce-lab button[aria-pressed=true] { box-shadow: none; }
      .ce-lab button:focus-visible { outline-color: CanvasText; }
      .ce-lab button[aria-pressed=true],[data-channel=error] .ce-retry {
        forced-color-adjust: none; background: ButtonText; color: ButtonFace; border: 1px solid ButtonText;
      }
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
