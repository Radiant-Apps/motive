export const styles = `@layer site-components {
 @scope ([data-lesson="observability/explorer"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article .ms-lesson-prose { max-inline-size: 960px; margin-block-start: 24px; }
  .ms-lesson-article .ms-lesson-intro .ms-deck { max-inline-size: none; }
  .ms-lesson-prose .ms-prose > section > p { max-inline-size: 69ch; line-height: 1.56; }
  .ms-lesson-prose .ms-prose #pin-inspect-fork > p { max-inline-size: 84ch; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px,2vw,28px); text-wrap: balance; }
  .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; max-inline-size: 100%; }
  .ms-lesson-prose :is(.ms-source-fold,figure) { max-inline-size: none; }
  .ms-table-scroll table :is(th,td):nth-child(n) { min-width: 0; text-wrap: pretty; }
  @media (width >= 560px) {
    .ms-table-scroll td:first-child { width: 14%; font-weight: 625; }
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
  .ex-workbench button > span, .ex-mono, .cc-tree, .ex-workbench pre code {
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
    content: ""; inline-size: 12px; block-size: 12px; border-radius: 3px; border: 1px solid currentColor;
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
  .ex-body, .ex-config > * + * { border-block-start: 1px solid var(--ms-hairline); }
  .ex-inset { justify-items: start; gap: 9px; }
  .ex-drawing, .ex-inspector { justify-items: stretch; }
  .ex-drawing {
    background: radial-gradient(var(--ms-hairline) .8px,transparent .9px) center / 16px 16px var(--ms-well);
  }
  .ex-drawing .ex-mono { color: var(--ms-ink-muted); }
  .cc-tree { display: grid; gap: 8px; font-size: 14px; }
  .cc-branch { position: relative; padding-inline-start: 20px; }
  .cc-branch::before { content:""; position:absolute; left:0; top:6px; width:10px; height:10px; border:2px solid var(--ms-accent); border-radius:50%; }
  .cc-branch[data-entered]::before { background:var(--ms-accent); }
  .cc-branch:not(:last-child)::after { content:""; position:absolute; left:4px; top:19px; width:10px; height:18px; border:solid var(--ms-border); border-width:0 0 1px 1px; border-end-start-radius:5px; }
  .cc-branch:nth-child(2) { margin-inline-start:16px; }
  .cc-branch:nth-child(3) { margin-inline-start:32px; }
  .cc-branch[data-leaf] { color: var(--ms-accent); font-weight: 690; }
  .ex-comparison { width: 100%; gap: 12px; font-size: 12px; }
  .ex-comparison > :first-child strong { color: var(--ms-accent); }
  .ex-comparison > :last-child strong { color: var(--ms-ok); }
  .ex-inspector { border-inline-start: 1px solid var(--ms-hairline); gap: 18px; }
  .ex-inspector [role=tablist] { display: flex; gap: 4px; padding: 3px; border-radius: calc(var(--ms-key) + 4px); background: var(--ms-well); border: 1px solid var(--ms-hairline); }
  .ex-inspector [role=tab] { flex: 1; background: transparent; border-color: transparent; box-shadow: none; padding-inline: 4px; }
  .ex-field { display: flex; flex-wrap: wrap; gap: 3px 16px; justify-content: space-between; align-items: baseline; }
  .ex-field > :first-child { color: var(--ms-ink-muted); }
  .ex-phases { display: grid; gap: 6px; padding-block: 10px; border-block: 1px solid var(--ms-hairline); }
  .ex-inspector pre { margin: 0; padding: 12px; max-block-size: 310px; overflow: auto; background: var(--ms-well); border-radius: var(--ms-key); white-space: pre-wrap; }
  @container explorer (width < 760px) {
    .ex-body { grid-template-columns: minmax(0,1fr); }
    .ex-inspector { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
    .ex-controls .ex-actions[role=group] { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); width:100%; }
  }
  @container explorer (width < 420px) {
    .ex-controls .ex-actions[role=group] { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ex-workbench button { min-block-size: 40px; padding-inline: 7px; }
    .ex-controls .ex-line { gap: 8px; }
    .ex-comparison { grid-template-columns: minmax(0,1fr); }
  }
  @media (prefers-reduced-motion: reduce) {
    .ex-workbench * { transition: none; }
  }
  @media (forced-colors: active) {
    .ex-workbench {
      --ms-border: CanvasText; --ms-hairline: CanvasText; --ms-accent: CanvasText;
      --ms-ink: CanvasText; --ms-ink-muted: CanvasText; --ms-well: Canvas; --ms-surface: Canvas;
      --ms-warn: CanvasText; --ms-ok: CanvasText; forced-color-adjust: none;
    }
    .ex-workbench button:enabled:is(:hover,:focus-visible), .ex-workbench button { color: CanvasText; background: Canvas; border-color: CanvasText; box-shadow: none; }
    .ex-workbench button:disabled { color: CanvasText; border-color: CanvasText; border-style: dashed; }
    .ex-workbench button:is([aria-current=step],[aria-selected=true],[aria-pressed=true]):enabled {
      background: SelectedItem; color: SelectedItemText; border-color: SelectedItem;
    }
    .ex-workbench :focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
    .ex-drawing { background: Canvas; }
  }
 }
}`
