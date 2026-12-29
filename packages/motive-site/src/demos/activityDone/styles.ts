export const styles = `@layer site-components {
 @scope ([data-lesson="side-effects/activity-done"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-intro .ms-eyebrow { display: none; }
  /* The site root is 13px, so 60rem alone would switch the desktop table to cards. */
  .ms-lesson-prose, .ms-lesson-prose .ms-prose > section,
  .ms-lesson-article .ms-lesson-prose .ms-prose :is(.ms-table-scroll,.ad-panel,.ms-source-fold,figure) {
    max-inline-size: max(60rem, 960px);
  }
  .ms-lesson-prose .ms-prose > section > :is(p,ul,ol) { max-inline-size: var(--ms-measure); }
  .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; min-inline-size: 100%; }
  .ms-lesson-prose figure pre :is(code,.ms-source), .ad-rule pre code {
    white-space: pre; overflow-wrap: normal; inline-size: max-content; text-indent: 0; padding: 0;
  }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px,2vw,28px); line-height: 1.2; }
  .ms-prose > section > p a { display: inline-block; min-block-size: 24px; }
  .ms-lesson-prose :is(pre,code,.ms-source) { font-variant-ligatures: none; }
  .ms-lesson-prose .ms-prose .ms-inline-code { padding-inline: .17em; box-decoration-break: slice; }
  .ms-lesson-prose .ms-table-scroll { container: ad-table / inline-size; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll :is(td,th) { min-width: 0; text-wrap: pretty; padding: 14px 9px; }
  .ms-table-scroll th { background: var(--ms-well); }
  .ms-table-scroll th:nth-child(1) { width: 15%; }
  .ms-table-scroll th:nth-child(2) { width: 17%; }
  .ms-table-scroll th:nth-child(3) { width: 25%; }
  .ms-table-scroll th:nth-child(4) { width: 24%; }
  .ms-table-scroll td:first-child { font-weight: 600; }
  @container ad-table (width < 860px) {
    .ms-prose .ms-table-scroll table {
      display: block;
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,265px),1fr)); column-gap: 24px; }
      & tr { display: grid; grid-row: span 5; grid-template-rows: subgrid; padding-block: 12px; border-block-start: 1px solid var(--ms-border); }
      & td[data-column] { display: block; min-width: 0; padding: 6px 0; border: 0; font-size: 14px; }
      & td[data-column]:first-child { font-size: 17px; }
      & td:first-child::before { display: none; }
      & td:not(:first-child)::before {
        display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
        font-size: 13px; font-weight: 600; margin-block-end: 3px;
      }
    }
  }
  .ad-panel {
    container: ad / inline-size; margin-block: 28px; background: var(--ms-surface);
    border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 500 14px/1.5 var(--ms-font); text-wrap: wrap; font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .ad-panel > * { --pad: clamp(12px,2.4cqi,22px); }
  .ad-heading, .ad-options, .ad-actions, .ad-snapshot dl > div {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  }
  .ad-bar { padding: var(--pad) var(--pad) 14px; }
  .ad-options { inline-size: fit-content; border: 1px solid var(--ms-hairline); background: var(--ms-well); padding: 4px; gap: 4px; border-radius: var(--ms-inner); }
  .ad-seq, .ad-ref {
    display: inline-block; background: var(--ms-well); border: 1px solid var(--ms-hairline);
    padding: 3px 9px; border-radius: 99px; color: var(--ms-ink-muted); font: 550 13px/1.4 var(--ms-mono);
  }
  .ad-heading { justify-content: space-between; }
  .ad-seq { white-space: nowrap; }
  .ad-actions { padding: 0 var(--pad) var(--pad); }
  .ad-panel button, .ms-lesson-prose .ms-copy {
    border: 1px solid var(--ms-border); border-radius: var(--ms-key);
    color: var(--ms-ink); background: var(--ms-surface-raised);
  }
  .ad-panel button {
    min-block-size: 40px; padding: 7px 13px; font: 570 14px/1.35 var(--ms-font); text-wrap: balance;
    scroll-margin-block: calc(var(--ms-header) + 16px) 24px;
  }
  .ad-panel .ad-options button[aria-pressed="false"] { border-color: transparent; background: transparent; }
  .ad-panel .ad-options button:focus-visible, .ad-rule pre:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .ad-panel button:disabled { border-style: dashed; background: var(--ms-well); color: var(--ms-ink-muted); box-shadow: none; }
  .ad-actions button:last-child { margin-inline-start: auto; }
  @container ad (width >= 600px) {
    .ad-actions button[data-command="resolve"] { min-inline-size: 14em; }
  }
  .ad-panel button[data-command="resolve"]:enabled, .ad-panel button:enabled:is(:hover,:focus-visible) {
    color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle);
  }
  .ad-panel .ad-options button[aria-pressed="true"] { background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent); }
  .ad-pair { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.12fr); border-block-start: 1px solid var(--ms-hairline); }
  .ad-snapshot, .ad-rule { display: flex; flex-direction: column; padding: var(--pad); }
  .ad-label { color: var(--ms-ink-muted); font-weight: 580; font-size: 13px; }
  .ad-strip { display: grid; justify-items: start; gap: 6px; margin-block: 5px 14px; }
  .ad-mount {
    font: 550 13px/1.45 var(--ms-mono); color: var(--tone); border: 1px solid currentColor;
    border-radius: 99px; padding: 3px 9px; background: color-mix(in srgb, currentColor 6%, transparent);
  }
  @media (prefers-reduced-motion: no-preference) {
    @keyframes ad-highlight { from { background-color: var(--ms-accent-subtle); } to { background-color: transparent; } }
    .ad-strip { animation: ad-highlight 420ms ease-out; }
  }
  .ad-path { color: var(--tone); font: 620 clamp(16px,2.2cqi,20px)/1.5 var(--ms-mono); }
  .ad-snapshot dl { margin: 0; }
  .ad-snapshot dl > div { justify-content: space-between; gap: 4px 10px; border-block-start: 1px solid var(--ms-hairline); padding-block: 9px; }
  .ad-snapshot dd { margin: 0; margin-inline-start: auto; text-align: end; font: 550 13px/1.55 var(--ms-mono); }
  .ad-ref { border-radius: 5px; padding: 2px 6px; }
  .ad-snapshot dl > div:nth-child(3) .ad-ref { color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .ad-rule { border-inline-start: 1px solid var(--ms-hairline); background: var(--ms-well); border-end-end-radius: var(--ms-radius); }
  .ad-rule pre { overflow-x: auto; overscroll-behavior-inline: contain; margin: 10px 0 18px; font: 500 13px/1.65 var(--ms-mono); }
  .ad-rule :is(code,.ad-line,.ad-shared) { display: block; }
  .ad-shared { margin-block-start: .8em; color: var(--ms-ink-muted); }
  .ad-decision {
    display: grid; gap: 3px; margin-block-start: auto; padding: 8px 12px;
    border-inline-start: 3px solid var(--tone); background: var(--ms-surface);
  }
  .ad-panel [data-tone="active"] { --tone: var(--ms-accent); }
  .ad-panel [data-tone="ok"] { --tone: var(--ms-ok); }
  .ad-panel [data-tone="warn"] { --tone: var(--ms-warn); }
  .ad-panel [data-tone="muted"] { --tone: var(--ms-ink-muted); }
  .ad-decision strong { color: var(--tone); }
  @container ad (width < 842px) {
    .ad-pair { grid-template-columns: minmax(0,1fr); }
    .ad-rule { display: contents; }
    .ad-rule .ad-label { padding: var(--pad) var(--pad) 0; border-block-start: 1px solid var(--ms-hairline); }
    .ad-rule pre { margin-inline: var(--pad); }
    .ad-decision { grid-row: 1; margin: var(--pad) var(--pad) 0; background: var(--ms-well); }
  }
  @container ad (width < 600px) {
    .ad-actions { display: grid; align-items: stretch; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ad-actions button:last-child { margin: 0; }
    .ad-actions button[data-command="resolve"] { min-block-size: calc(2lh + 16px); }
  }
  @container ad (width < 495px) {
    .ad-options { display: grid; grid-template-columns: 1fr 1.2fr 1fr; inline-size: 100%; align-items: stretch; }
    .ad-panel button { font-size: 13px; padding: 6px 4px; }
    .ad-bar { padding-block-end: 8px; }
    .ad-seq, .ad-mount { font-size: 12px; }
    .ad-rule pre { font-size: 12px; }
  }
  @container ad (width < 300px) {
    .ad-panel .ad-options button { padding-inline: 2px; font-size: 12px; }
  }
  @media (forced-colors: active) {
    .ms-lesson-article { --ms-accent: CanvasText; --ms-ink-muted: CanvasText; }
    .ad-panel button { --ms-accent: ButtonText; border-color: ButtonText; }
    .ad-panel .ad-options button[aria-pressed="true"] {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: ButtonText;
      text-decoration: underline 2px; text-underline-offset: 3px;
    }
    .ad-panel .ad-options button:focus-visible, .ad-panel button:focus-visible, .ad-rule pre:focus-visible {
      outline: 2px solid CanvasText; outline-offset: 2px;
    }
    .ad-panel button:disabled { color: ButtonText; border-color: ButtonText; }
    .ad-mount { border-color: CanvasText; }
  }
 }
}`
