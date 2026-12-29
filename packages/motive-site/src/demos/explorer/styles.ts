export const styles = `@layer site-components {
 @scope ([data-lesson="observability/explorer"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article .ms-lesson-prose { max-inline-size: 960px; margin-block-start: 24px; }
  .ms-lesson-article :is(.ms-lesson-intro,.ms-pagination) { max-inline-size: 960px; }
  .ms-pagination a[rel=next] { min-inline-size: min-content; overflow-wrap: normal; }
  .ms-lesson-article .ms-lesson-intro h1 { grid-column: 1; grid-row: 1; }
  .ms-lesson-intro .ms-lesson-context { grid-row: 1; }
  @media (width <= 560px) {
    .ms-lesson-article .ms-lesson-prose:first-child { margin-block-start: 12px; }
    .ms-lesson-prose .ms-prose #pin-inspect-fork > p { margin-block-start: 8px; }
    #pin-inspect-fork .ex-workbench { margin-block-start: 14px; }
    .ms-lesson-intro .ms-lesson-context { grid-column: 1 / -1; grid-row: 3; justify-self: start; }
    .ms-lesson-article .ms-lesson-intro h1 { grid-column: 1 / -1; }
  }
  .ms-lesson-prose .ms-prose > section > p { max-inline-size: 66ch; line-height: 1.56; }
  .ms-lesson-prose .ms-prose #pin-inspect-fork > p { max-inline-size: 64ch; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px,2vw,28px); text-wrap: balance; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose :is(.ms-source-fold,figure) { max-inline-size: none; }
  .ms-source-fold .ms-source :is([data-token=fn],[data-token=type],[data-token=plain]) {
    display: inline-block; max-inline-size: 100%; text-indent: 0;
  }
  .ms-table-scroll table :is(th,td):nth-child(n) { min-width: 0; text-wrap: pretty; }
  @media (width >= 560px) {
    .ms-table-scroll td:first-child { width: 14%; font-weight: 625; }
    #workbench-architecture-and-shortcuts :is(td,th):first-child { white-space: nowrap; }
    #inspector-and-boundaries td:nth-child(2) { width: 22%; }
  }
  .ex-workbench {
    --ex-pad: clamp(12px,1.4vw,18px);
    container: explorer / inline-size;
    margin-block-start: 20px; background: var(--ms-surface); color: var(--ms-ink);
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 480 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
    overflow-wrap: anywhere; text-wrap: pretty;
  }
  .ex-workbench :is(button,[tabindex]) { scroll-margin-block: calc(var(--ms-header) + 10px) 16px; }
  .ex-workbench button {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    font: 565 14px/1.4 var(--ms-font); font-variant-numeric: tabular-nums;
    border: 1px solid var(--ms-border); border-radius: var(--ms-key); box-shadow: var(--ms-key-shadow);
    background: var(--ms-surface-raised); color: var(--ms-ink);
    padding: 7px 11px; min-block-size: 36px; min-inline-size: 32px;
  }
  .ex-workbench button > span, .ex-mono, .ex-workbench pre code {
    font: 510 13px/1.55 var(--ms-mono); font-variant-numeric: tabular-nums; font-variant-ligatures: none;
  }
  .ex-workbench button:disabled { border-style: dashed; background: var(--ms-well); color: var(--ms-ink-muted); box-shadow: none; }
  .ex-workbench button:enabled:is(:hover,:focus-visible) { border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .ex-workbench button[data-command=reset] { border-color: transparent; box-shadow: none; background: transparent; }
  .ex-workbench button[data-command=fork] { color: var(--ms-accent); }
  .ex-workbench button:is([aria-current=step],[aria-selected=true],[aria-pressed=true]):enabled {
    background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent); box-shadow: none;
  }
  .ex-workbench button[aria-pressed]::before {
    content: ""; flex: none; inline-size: 12px; block-size: 12px; border-radius: 3px; border: 1px solid currentColor;
  }
  .ex-workbench button[aria-pressed=true]::before { content: "✓" / ""; font-size: 12px; line-height: 11px; }
  .ex-workbench [data-ink=ok] { color: var(--ms-ok); }
  .ex-workbench [data-ink=warn] { color: var(--ms-warn); }
  .ex-line, .ex-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
  .ex-line { justify-content: space-between; gap: 8px 16px; }
  .ex-line strong { font-size: 15px; }
  .ex-controls, .ex-inset, .ex-facts { display: grid; align-content: start; gap: 12px; grid-template-columns: minmax(0,1fr); }
  .ex-controls, .ex-inset { padding: var(--ex-pad); }
  .ex-controls { padding-block-start: 10px; }
  .ex-body, .ex-comparison { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .ex-body, .ex-send, .ex-fork { border-block-start: 1px solid var(--ms-hairline); }
  .ex-inset { gap: 10px; }
  .ex-badge {
    display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px;
    border: 1px solid currentColor; border-radius: 100px; white-space: nowrap;
  }
  .ex-status .ex-badge { font-size: 13px; }
  .ex-badge::before, .ex-node[data-active] > span::before {
    content: ""; inline-size: 8px; block-size: 8px; flex: none;
    border-radius: 50%; border: 2px solid currentColor;
  }
  .ex-badge[data-ink=ok]::before, .ex-node[data-entered] > span::before { background: currentColor; }
  .ex-timeline, .ex-steps { display: flex; gap: 6px; }
  .ex-timeline { align-items: center; justify-content: space-between; gap: 12px; }
  .ex-steps { flex: 1; }
  .ex-steps button { flex: 1; align-items: baseline; padding-inline: 4px; white-space: nowrap; }
  .ex-drawing {
    container: diagram / inline-size;
    background: radial-gradient(var(--ms-hairline) .8px,transparent .9px) center / 16px 16px var(--ms-well);
  }
  .ex-key { color: var(--ms-ink-muted); font-size: 13px; white-space: pre; }
  .ex-node {
    display: grid; gap: 7px; padding: 5px 8px; border: 1px solid var(--ms-border);
    background: var(--ms-surface); border-radius: var(--ms-key);
    color: var(--ms-ink-muted); font-size: 13px; font-weight: 535;
  }
  .ex-node > span { display: flex; align-items: center; justify-content: center; gap: 5px; }
  .ex-node[data-kind=Compound] { grid-template-columns: repeat(2,minmax(0,1fr)); padding: 7px 9px 9px; }
  .ex-node[data-kind=Compound] > span { grid-column: 1 / -1; justify-content: start; }
  .ex-node .ex-node[data-kind=Compound] { grid-column: 1 / -1; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .ex-node[data-kind=History] { border-style: dashed; }
  .ex-node[data-kind=Done] { border: 3px double var(--ms-border); }
  .ex-node[data-active] { border-color: var(--ms-accent); font-weight: 660; color: var(--ms-accent); }
  .ex-node[data-active]:not([data-kind=Compound]) { background: var(--ms-accent-subtle); }
  .ex-rule { text-align: center; }
  .ex-comparison { gap: 16px; }
  .ex-comparison > :first-child strong { color: var(--ms-ok); }
  .ex-comparison > :last-child strong { color: var(--ms-accent); }
  .ex-diff { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 8px; }
  .ex-diff .ex-field { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 8px; }
  .ex-send { display: flex; }
  .ex-warning { padding-inline-start: 10px; border-inline-start: 3px solid currentColor; }
  .ex-inspector { border-inline-start: 1px solid var(--ms-hairline); gap: 18px; }
  .ex-inspector [role=tablist] { display: flex; gap: 4px; padding: 3px; border-radius: calc(var(--ms-key) + 4px); background: var(--ms-well); border: 1px solid var(--ms-hairline); }
  .ex-inspector [role=tab] { flex: 1; background: transparent; border-color: transparent; box-shadow: none; padding-inline: 4px; }
  .ex-field { display: flex; flex-wrap: wrap; gap: 3px 16px; justify-content: space-between; align-items: baseline; }
  .ex-field > :first-child { color: var(--ms-ink-muted); }
  .ex-phases { display: grid; gap: 6px; padding-block: 10px; border-block: 1px solid var(--ms-hairline); }
  .ex-inspector pre { margin: 0; padding: 12px; max-block-size: 310px; overflow: auto; background: var(--ms-well); border-radius: var(--ms-key); white-space: pre-wrap; }
  .ex-facts > .ex-field + .ex-field { padding-block-start: 10px; border-block-start: 1px solid var(--ms-hairline); }
  @container explorer (width < 920px) {
    .ex-timeline { display: grid; grid-template-columns: auto 1fr; gap: 7px; }
    .ex-steps { grid-column: 1 / -1; }
    .ex-timeline > button { justify-self: end; }
  }
  @container explorer (width < 760px) {
    .ex-body { grid-template-columns: minmax(0,1fr); }
    .ex-send { gap: 8px; }
    .ex-inspector { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); gap: 12px; }
    .ex-controls { gap: 8px; }
  }
  @container explorer (570px <= width < 665px) {
    .ex-send { display: grid; grid-template-columns: 1fr auto; }
    .ex-send .ex-actions { grid-row: 2; grid-column: 1 / -1; }
  }
  @container explorer (width < 570px) {
    .ex-workbench button { padding: 6px 8px; }
    .ex-header, .ex-status { gap: 6px; }
    .ex-status { width: 100%; }
    .ex-header > .ex-actions { width: 100%; justify-content: space-between; }
    .ex-steps { gap: 4px; }
    .ex-steps button { flex-direction: column; gap: 0; align-items: center; padding: 3px 1px; font-size: 13px; }
    .ex-comparison { gap: 9px; }
    .ex-send .ex-actions, .ex-fork .ex-actions { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); width: 100%; }
    .ex-send > button { width: 100%; }
  }
  @container explorer (width < 410px) {
    .ex-timeline > button { padding: 2px 4px; font-size: 13px; line-height: 1.25; }
  }
  @container diagram (width < 414px) {
    .ex-node .ex-node[data-kind=Compound] { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ex-node[data-kind=History] { grid-column: 1 / -1; }
  }
  @container explorer (width < 440px) {
    .ex-comparison { grid-template-columns: minmax(0,1fr); }
  }
  @container explorer (width < 330px) {
    .ex-header strong { font-size: 13px; }
    .ex-status .ex-badge { font-size: 12px; padding-inline: 5px; }
    .ex-steps button, .ex-status .ex-mono { font-size: 12px; }
    .ex-timeline .ex-actions { gap: 4px; }
    .ex-timeline .ex-actions button { padding-inline: 4px; font-size: 13px; }
    .ex-drawing .ex-line { gap: 4px; }
    .ex-key { font-size: 12px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .ex-workbench * { transition: none; }
  }
  @media (forced-colors: active) {
    .ms-lesson-article a[href] { color: CanvasText; text-decoration: underline; forced-color-adjust: none; }
    .ms-source-fold .ms-file-type { color: CanvasText; }
    .ex-workbench {
      --ms-border: CanvasText; --ms-hairline: CanvasText; --ms-accent: CanvasText;
      --ms-ink: CanvasText; --ms-ink-muted: CanvasText; --ms-well: Canvas; --ms-surface: Canvas;
      --ms-warn: CanvasText; --ms-ok: CanvasText; forced-color-adjust: none;
    }
    .ex-workbench button:enabled:is(:hover,:focus-visible), .ex-workbench button { color: CanvasText; background: Canvas; border-color: CanvasText; box-shadow: none; }
    .ex-workbench button[data-command=reset] { border: 1px solid ButtonText; }
    .ex-node[data-active] { color: CanvasText; border-width: 2px; }
    .ex-node[data-active]:not([data-kind=Compound]) { background: SelectedItem; color: SelectedItemText; }
    .ex-workbench button:disabled { color: CanvasText; border-color: CanvasText; border-style: dashed; }
    .ex-workbench button:is([aria-current=step],[aria-selected=true],[aria-pressed=true]):enabled {
      background: SelectedItem; color: SelectedItemText; border-color: SelectedItem;
    }
    .ex-workbench :focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
    .ex-drawing { background: Canvas; }
  }
 }
}`
