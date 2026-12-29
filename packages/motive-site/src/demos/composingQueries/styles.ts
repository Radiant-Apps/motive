export const styles = `@layer site-components {
 @scope ([data-lesson="data-and-queries/composing-queries"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article:not(.ms-curriculum) { padding-block-start: clamp(16px, 3vw, 40px); }
  .ms-lesson-article .ms-lesson-intro .ms-deck {
    max-inline-size: 75ch; margin-block-start: 6px; font-size: clamp(16px, 1.35vw, 19px); line-height: 1.5;
  }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: clamp(26px, 3vw, 42px); max-inline-size: 1120px; }
  .ms-lesson-prose .ms-prose > section > :is(p,ul) { max-inline-size: 70ch; line-height: 1.65; font-size: clamp(16px, 1.2vw, 17px); }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: 40px; padding-block-start: 32px; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px, 2vw, 26px); letter-spacing: -.02em; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-prose :is(.ms-inline-code,a) { overflow-wrap: normal; }
  .ms-lesson-prose .ms-prose .ms-inline-code {
    padding: .06em .2em; font-size: .86em; font-variant-ligatures: none; box-decoration-break: slice;
  }
  .ms-lesson-prose .ms-prose figure .ms-code-scroll pre { inline-size: max-content; min-inline-size: 100%; }
  .ms-lesson-prose .ms-prose figure .ms-source { white-space: pre; overflow-wrap: normal; font-variant-ligatures: none; }
  .ms-prose .ms-table-scroll { container: cq-table / inline-size; margin-block-start: 1.6rem; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; font-size: 15px; margin: 0; }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) {
    min-inline-size: 0; vertical-align: top; overflow-wrap: normal; padding-block: 15px; line-height: 1.56;
  }
  .ms-prose .ms-table-scroll th:first-child { width: 156px; }
  .ms-prose .ms-table-scroll th:nth-child(2) { width: 42%; }
  .ms-prose .ms-table-scroll table th { font-size: 14px; }
  .ms-prose .ms-table-scroll td:first-child { font: 560 14px/1.6 var(--ms-mono); }
  .ms-prose .ms-table-scroll td a { display: block; width: fit-content; text-underline-offset: .22em; }
  .ms-prose .ms-table-scroll td:first-child .ms-inline-code { padding: 3px 0; background: transparent; font: inherit; }
  .ms-prose .ms-table-scroll td:nth-child(2) { text-wrap: wrap; }
  .ms-prose .ms-table-scroll td:nth-child(2) .ms-inline-code {
    display: block; padding: 0; background: transparent; font-size: 14px; color: var(--ms-syn-type);
  }
  .ms-prose .ms-table-scroll td:nth-child(2) .ms-inline-code:nth-of-type(3):not(:last-child) { margin-block-start: 8px; }
  @container cq-table (width < 780px) {
    .ms-prose .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
    .ms-prose .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .ms-prose .ms-table-scroll table tr { padding-block: 12px; border-block-start: 1px solid var(--ms-hairline); }
    .ms-prose .ms-table-scroll table td[data-column]:nth-child(n) { padding: 4px 0; border: 0; }
    .ms-prose .ms-table-scroll table td:first-child { font-size: 16px; }
    .ms-prose .ms-table-scroll table tbody td[data-column]::before { content: none; }
  }
  .cq {
    container: cq / inline-size; --pad: clamp(14px,1.6vw,22px); margin-block: 16px 2rem;
    background: var(--ms-surface); border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
    font: 450 15px/1.5 var(--ms-font); font-variant-numeric: tabular-nums; text-wrap: pretty;
  }
  .cq :is(.cq-path,.cq-tree,.cq-expression,.cq-proof,.cq-requirements > div,.cq-results,.cq-diagnostic) {
    font: 500 14px/1.6 var(--ms-mono); font-variant-ligatures: none; text-wrap: wrap;
  }
  .cq strong { font-weight: 635; }
  .cq small { display: block; font-size: 13px; }
  .cq-bar, .cq-actions, .cq-options { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .cq-bar { justify-content: space-between; padding: 14px var(--pad); gap: 14px; }
  .cq-snapshot { display: flex; align-items: center; gap: 12px; margin-inline-start: auto; }
  .cq-path { color: var(--ms-ink-muted); text-align: end; }
  .cq-actions > .cq-options { border-inline-end: 1px solid var(--ms-hairline); padding-inline-end: 16px; margin-inline-end: 8px; }
  .cq-path strong { color: var(--ms-ink); }
  .cq button {
    display: inline-flex; gap: 5px; justify-content: center; align-items: center; padding: 8px 11px;
    min-block-size: 40px; border: 1px solid var(--ms-border); border-radius: var(--ms-key);
    color: var(--ms-ink); background: var(--ms-surface-raised); font: 550 14px/1.4 var(--ms-font);
    scroll-margin-block: calc(var(--ms-header) + 16px) 24px; text-wrap: balance; overflow-wrap: normal;
  }
  .cq button > span { flex: 0 1 auto; }
  .cq button[data-command="Reset"] { flex: 0 0 auto; background: transparent; border-color: transparent; text-decoration: underline; text-underline-offset: .2em; }
  .cq button:disabled { border-style: dashed; color: var(--ms-ink-muted); background: var(--ms-well); }
  .cq button:enabled:is(:hover,:focus-visible) { background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: var(--ms-accent); }
  .cq button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .cq-options button { flex: auto; }
  .cq-state .cq-options { display: grid; }
  .cq-options button[aria-pressed=false] { padding-inline: 20px; }
  .cq-options button[aria-pressed=true]:enabled { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .cq-options button[aria-pressed=true]::before { content: "✓" / ""; flex: none; inline-size: 13px; }
  .cq-workspace { display: grid; grid-template-columns: minmax(0, 35fr) minmax(0, 65fr); border-block-start: 1px solid var(--ms-hairline); }
  .cq-state, .cq-query { display: grid; grid-template-columns: minmax(0,1fr); gap: 12px; align-content: start; padding: var(--pad); }
  .cq-state { background: var(--ms-well); border-end-start-radius: var(--ms-radius); }
  .cq-tree { display: grid; gap: 14px; margin-block: 2px 16px; }
  .cq-tree > div { position: relative; padding-inline-start: 20px; }
  .cq-tree > div::before { content: ""; position: absolute; left: 0; top: 6px; width: 10px; height: 10px; border: 2px solid var(--ms-accent); border-radius: 50%; }
  .cq-tree > div:not(:last-child)::after {
    content: ""; position: absolute; top: 20px; bottom: -26px; left: 4px; width: 10px;
    border: solid var(--ms-border); border-width: 0 0 1px 1px; border-end-start-radius: 6px;
  }
  .cq-tree > div:nth-child(2) { margin-inline-start: 18px; }
  .cq-tree > div:nth-child(3) { margin-inline-start: 36px; }
  .cq-tree > div:last-child::before { background: var(--ms-accent); }
  .cq-tree strong, .cq-proof div { color: var(--ms-accent); }
  .cq-proof, .cq-requirements > div > span:first-child, .cq [data-ink=muted] { color: var(--ms-ink-muted); }
  .cq-query .cq-options { display: grid; align-items: stretch; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .cq .cq-expression {
    background: var(--ms-well); border-radius: var(--ms-inner); padding: 14px; white-space: pre-wrap;
    color: var(--ms-syn-type); overflow-x: auto; overflow-wrap: normal;
  }
  .cq-requirements strong, .cq-verdict strong { display: block; margin-block-end: 6px; }
  .cq-requirements > div { display: grid; align-items: baseline; grid-template-columns: 14ch minmax(0,1fr); gap: 4px 8px; }
  .cq-requirements > div + div { margin-block-start: 6px; }
  .cq-requirements > div > span:last-child { line-height: 1.8; }
  .cq-verdict { padding: 14px; background: var(--ms-ok-soft); border-inline-start: 3px solid var(--ms-ok); }
  .cq-results { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 254px),1fr)); gap: 8px; }
  .cq [data-ink=ok] { color: var(--ms-ok); }
  .cq [data-ink=error] { color: var(--ms-error); }
  .cq-requirements [data-ink=error] { text-decoration: underline wavy; text-underline-offset: .24em; }
  .cq-verdict[data-ink=error] { background: var(--ms-error-soft); border-color: var(--ms-error); }
  .cq .cq-diagnostic { margin-block-end: 4px; overflow-wrap: normal; }
  .cq .cq-branch { margin-block-start: 6px; font-weight: 550; }
  @container cq (width < 1060px) {
    .cq-actions { width: 100%; }
    .cq-actions > * { flex: auto; }
  }
  @container cq (width < 840px) {
    .cq-query .cq-options { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
  @container cq (width < 680px) {
    .cq-workspace { grid-template-columns: minmax(0,1fr); reading-flow: grid-rows; }
    .cq-query { grid-row: 1; }
    .cq-state { border-end-end-radius: var(--ms-radius); }
    .cq-snapshot { width: 100%; justify-content: space-between; }
    .cq-path { text-align: start; }
    .cq-actions > .cq-options {
      width: 100%; border-inline-end: 0; border-block-end: 1px solid var(--ms-hairline);
      padding: 0 0 12px; margin: 0 0 4px;
    }
    .cq .cq-expression { font-size: 13px; }
  }
  @container cq (width < 420px) {
    .cq .cq-path, .cq .cq-requirements > div { font-size: 13px; }
    .cq-actions button, .cq-query .cq-options button { font-size: 13px; padding-inline: 4px; }
    .cq-actions .cq-options button[aria-pressed=false], .cq-query .cq-options button[aria-pressed=false] { padding-inline: 13px; }
    .cq .cq-results, .cq .cq-tree, .cq .cq-diagnostic { font-size: 13px; }
  }
  @container cq (width < 340px) {
    .cq button[data-command="zipWith-mixed"] > span { max-inline-size: 9ch; }
  }
  @media (forced-colors: active) {
    .cq { --ms-accent: CanvasText; --ms-on-accent: Canvas; }
    /* Keep the system palette without a second text backdrop over the inverted button. */
    .cq button[aria-pressed=true]:enabled {
      forced-color-adjust: none; text-decoration: underline 2px; text-underline-offset: .24em;
    }
    .cq button:disabled { color: GrayText; border-color: GrayText; }
    .cq .cq-expression { border: 1px solid CanvasText; }
    .cq button:focus-visible { outline-color: CanvasText; }
  }
 }
}`
