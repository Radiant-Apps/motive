export const styles = `@layer site-components {
  @scope ([data-lesson="state-modeling/chart-and-instance"]) {
    .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-prose > section > :is(p,ul,ol) { max-inline-size: 64ch; }
    .ms-lesson-article .ms-lesson-prose .ms-prose :is(.di-panel,.ms-table-scroll,figure,.ms-source-fold) { max-inline-size: 60rem; }
    .ms-lesson-article .ms-prose .ms-callout { max-inline-size: 70ch; }
    .ms-lesson-article .ms-prose .ms-inline-code { box-decoration-break: slice; overflow-wrap: normal; padding-inline: .16em; font-variant-ligatures: none; }
    .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; }
    .ms-lesson-article .ms-prose h2 { line-height: 1.2; text-wrap: balance; }
    .ms-lesson-article .ms-prose > section + section { margin-block-start: 26px; }
    .ms-lesson-article .ms-prose #chart-definition > :is(p,.ms-source-fold) { margin-block: 12px; }
    #chart-definition > p .ms-inline-code { white-space: nowrap; }
    .ms-lesson-article .ms-prose #addressed-handles { margin-block-start: 18px; padding-block-start: 16px; }
    .ms-prose figure .ms-code-scroll { overflow-x: auto; }
    .ms-prose figure .ms-code-scroll :is(pre,pre code,.ms-source) {
      inline-size: max-content; white-space: pre; overflow-wrap: normal; padding: 0; text-indent: 0;
      font-variant-ligatures: none;
    }
    .ms-prose .di-panel { margin-block: 12px 18px; }
    .ms-prose .ms-table-scroll { container: door-table / inline-size; }
    .ms-prose .ms-table-scroll table { table-layout: fixed; }
    .ms-prose .ms-table-scroll :is(td,th) { vertical-align: top; padding-block: 14px; }
    @container door-table (width >= 696px) {
      /* Keep the longest start call together even at the table breakpoint. */
      .ms-table-scroll th:first-child { width: 330px; }
      .ms-table-scroll th:nth-child(2) { width: 23%; }
      .ms-table-scroll th:last-child { width: auto; text-wrap: balance; }
    }
    @container door-table (width < 696px) {
      .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
      .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      .ms-table-scroll tr { padding-block: 12px; border-block-start: 1px solid var(--ms-border); }
      .ms-table-scroll td[data-column] { padding: 5px 0; border: 0; }
      .ms-table-scroll td[data-column]:first-child::before { display: none; }
      .ms-table-scroll td:not(:first-child)::before {
        display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 13px; font-weight: 580;
      }
    }
    .di-panel {
      container: doors / inline-size; border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
      background: var(--ms-surface); box-shadow: var(--ms-shadow); font-size: 14px; line-height: 1.45;
      scroll-margin-block-start: calc(var(--ms-header) + 16px);
    }
    .di-panel > * { --pad: clamp(12px,2cqi,20px); }
    .di-panel :is(div,section,button) { min-inline-size: 0; }
    .di-panel :is(.di-path,.di-handles,.di-note,.di-state,.di-actions,.di-log,.di-feedback,.di-bar span) {
      font: 500 13px/1.5 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums;
    }
    .di-bar, .di-bar > div, .di-title, .di-handle {
      display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 6px 10px;
    }
    .di-bar { padding: 9px var(--pad); border-block-end: 1px solid var(--ms-hairline); }
    .di-bar > div { flex: 1; justify-content: start; row-gap: 2px; }
    .di-bar .di-topology { flex-basis: 100%; }
    .di-bar strong:last-of-type { color: var(--ms-accent); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .di-bar span, .di-note, .di-path, .di-log, .di-handle [data-state="Unborn"] { color: var(--ms-ink-muted); }
    .di-bar span:first-of-type::before, .di-bar span:first-of-type::after { content: "·" / ""; margin-inline: 0 10px; }
    .di-bar span:first-of-type::after { margin-inline: 10px 0; }
    .di-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); }
    .di-door { display: flex; flex-direction: column; padding: 12px var(--pad); }
    .di-door + .di-door { border-inline-start: 1px solid var(--ms-hairline); }
    .di-door h3 { font-size: 19px; line-height: 1.25; }
    .di-panel .di-state {
      padding: 3px 9px; border-radius: 2rem; font-size: 12px; font-weight: 600;
      border: 1px dashed var(--ms-border); color: var(--ms-ink-muted);
    }
    .di-state[data-state="Running"] { border-radius: var(--ms-inner); background: var(--ms-ok-soft); color: var(--ms-ok); border: 1px solid currentColor; }
    .di-panel .di-path, .di-panel .di-note { font-size: 12px; margin-block-start: 4px; }
    .di-handles { margin-block: 8px 0; background: var(--ms-well); border-radius: var(--ms-inner); }
    .di-handle { padding: 6px 10px; gap: 2px 8px; }
    .di-handle + .di-handle { border-block-start: 1px solid var(--ms-hairline); }
    .di-handle [data-state="Running"], .di-panel [data-tone="ok"] { color: var(--ms-ok); }
    .di-panel [data-tone="warn"] { color: var(--ms-warn); }
    .di-panel [data-tone="error"] { color: var(--ms-error); }
    .di-panel button {
      padding: 7px 9px; min-block-size: 40px; font-size: 13px; line-height: 1.35; font-weight: 560;
      color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-border);
      border-radius: var(--ms-inner); cursor: pointer; text-wrap: balance;
      scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
    }
    .di-door button { transition-property: border-color, transform; }
    .di-panel button:hover { color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle); }
    .di-panel button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
    .di-bar button { min-block-size: 34px; padding-inline: 12px; }
    .di-bar button::before { content: "↺ " / ""; }
    .di-start, .di-actions { display: grid; gap: 8px; grid-auto-columns: 1fr; grid-auto-flow: column; }
    .di-start button { padding-inline: 4px; font-weight: 600; }
    .di-panel button[data-primary] { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); font-weight: 600; }
    .di-panel button[data-primary]:hover { text-decoration: underline; text-underline-offset: .2em; }
    .di-start, .di-actions, .di-door > button { margin-block-start: 8px; }
    .di-via { margin-block-start: auto; color: var(--ms-ink-muted); text-align: center; font-size: 13px; }
    .di-options {
      display: flex; margin-block-start: 8px; padding: 3px; gap: 3px; border: 1px solid var(--ms-hairline);
      border-radius: var(--ms-inner); background: var(--ms-well);
    }
    .di-options button { flex: 1; border: 0; background: transparent; color: var(--ms-ink-muted); min-block-size: 32px; }
    .di-options button[aria-pressed="true"] { background: var(--ms-accent); color: var(--ms-on-accent); }
    .di-actions button { font-family: inherit; font-size: 12px; padding-inline: 4px; font-variant-ligatures: none; }
    .di-panel .di-log {
      background: var(--ms-well); border-block-start: 1px solid var(--ms-hairline);
      border-end-start-radius: inherit; border-end-end-radius: inherit; padding: 12px var(--pad);
      overflow-wrap: anywhere; display: grid; gap: 6px;
    }
    .di-log > div:first-child { color: var(--ms-ink); }
    .di-feedback { display: none; }
    @container doors (width < 752px) {
      .di-actions { grid-auto-flow: row; grid-template-columns: repeat(2,minmax(0,1fr)); }
      .di-panel .di-bar span { font-size: 12px; }
      .di-bar span:first-of-type::before, .di-bar span:first-of-type::after { margin-inline: 4px; }
    }
    @container doors (640px <= width < 700px) {
      .di-start button { font-size: 12px; }
      .di-door h3 { font-size: 17px; }
      .di-panel .di-state { padding-inline: 5px; }
    }
    @container doors (width < 640px) {
      .di-grid { grid-template-columns: minmax(0,1fr); }
      .di-door + .di-door { border: 0; border-block-start: 1px solid var(--ms-border); }
      .di-bar > div { display: grid; gap: 2px; }
      .di-bar span:first-of-type::before, .di-bar span:first-of-type::after { content: none; }
      .di-bar { align-items: flex-start; }
      .di-options button { min-block-size: 36px; }
      .di-via { margin-block-start: 8px; }
      .di-panel .di-feedback { display: block; margin-block-start: 8px; min-block-size: 2lh; font-size: 12px; }
      .di-feedback :is(span,strong) { display: inline-block; }
    }
    @container doors (width < 400px) {
      .di-bar { display: grid; grid-template-columns: minmax(0,1fr) auto; }
      .di-bar > div { display: contents; }
      .di-bar button { grid-column: 2; grid-row: 1 / 3; }
      .di-bar span { grid-column: 1 / -1; }
      .di-bar strong:last-of-type { grid-column: 1; grid-row: 2; }
      .di-door h3 { font-size: 17px; }
      .di-panel .di-state { padding-inline: 6px; }
      .di-bar strong:first-child { font-size: 13px; }
      .di-panel :is(.di-handles,.di-log) { font-size: 12px; }
      .di-handle { padding: 8px; }
    }
    @container doors (width < 335px) {
      .di-title { flex-direction: column; align-items: start; }
      .di-bar .di-topology { word-spacing: -.22em; }
    }
    @media (width < 460px) {
      .ms-lesson-article .ms-prose .ms-inline-code { font-size: .82em; }
      .ms-prose > section > ul { padding-inline-start: 1em; }
    }
    @media (forced-colors: active) {
      .di-panel button[data-primary], .di-options button[aria-pressed="true"] {
        forced-color-adjust: none; color: HighlightText; background: Highlight;
        text-decoration: underline; text-underline-offset: .2em;
      }
      .di-panel button:focus-visible { outline-color: Highlight; }
      .di-panel button:hover { text-decoration: underline; }
      .di-state { border-color: CanvasText; }
    }
  }
}`
