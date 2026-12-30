export const styles = `@layer site-components {
@scope ([data-lesson="state-modeling/compound-states"]) {
  .ms-prose > section { max-inline-size: 800px; }
  .ms-lesson-article .ms-lesson-intro .ms-deck, .ms-prose > section > :is(p,ul) { max-inline-size: 66ch; text-wrap: pretty; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-prose .ms-inline-code { padding-inline: .15em; box-decoration-break: slice; font-variant-ligatures: none; }
  .ms-prose .ms-source-fold summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 12px; }
  .ms-prose .ms-source-fold summary span { margin: 0; }
  .ms-prose .ms-source-fold summary::before { content: "▸" / ""; }
  .ms-prose .ms-source-fold[open] summary::before { content: "▾" / ""; }
  .ms-prose .ms-table-scroll { container: checks / inline-size; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll :is(th,td) { vertical-align: top; min-inline-size: 0; }
  .ms-prose th:first-child { width: 38%; }
  @container checks (width < 670px) {
    .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
    .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .ms-table-scroll tr { padding-block: 10px; border-block-start: 1px solid var(--ms-border); }
    .ms-table-scroll td[data-column] { padding: 5px 0; border: 0; }
    .ms-table-scroll td[data-column]::before { display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted); font-size: 13px; font-weight: 570; }
  }
  .ms-prose .cs-lab {
    container: call / inline-size; margin-block: 22px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); box-shadow: var(--ms-shadow); color: var(--ms-ink); overflow-wrap: anywhere;
    font: 500 14px/1.45 var(--ms-font); scroll-margin-block: calc(var(--ms-header) + 10px) 10px;
  }
  .cs-lab > * { --pad: clamp(12px, 2.4cqi, 20px); }
  .cs-lab :is(h3,div,dl,dt,dd,button) { margin: 0; min-inline-size: 0; }
  .cs-lab h3 { font: 650 17px/1.3 var(--ms-font); }
  .cs-lab :is(code,dl,.cs-path,.cs-after,.cs-order strong,.cs-walk,.cs-leaf,.cs-owner,.cs-error strong) {
    font: 500 13px/1.5 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums;
  }
  .cs-lab button {
    cursor: pointer; font: 580 13px/1.3 var(--ms-font); min-block-size: 38px; padding: 7px 10px;
    border: 1px solid var(--ms-ink-muted); background: var(--ms-surface-raised); color: var(--ms-ink); border-radius: var(--ms-inner);
    scroll-margin-block: calc(var(--ms-header) + 10px) 10px;
  }
  .cs-lab button:hover { border-color: var(--ms-accent); color: var(--ms-accent); }
  .cs-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
  .cs-placement,.cs-actions,.cs-footer,.cs-lookup,.cs-result,.cs-path,.cs-walk > div { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .cs-placement,.cs-lab > h3 { padding: 12px var(--pad); justify-content: space-between; }
  .cs-switch { display: flex; gap: 4px; padding: 3px; border-radius: var(--ms-inner); background: var(--ms-well); }
  .cs-switch button { flex: 1 0 auto; background: transparent; border-color: transparent; min-block-size: 34px; }
  .cs-lab button[aria-pressed=true] { background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent); }
  .cs-source,.cs-log { background: var(--ms-well); border-block: 1px solid var(--ms-hairline); padding: 12px var(--pad); }
  .cs-source { display: grid; gap: 5px; }
  .cs-source code { padding-inline-start: 2ch; text-indent: -2ch; }
  .cs-source strong,.cs-path > span:first-child,.cs-owner strong { color: var(--ms-accent); font-weight: 640; }
  .cs-snapshot,.cs-boundary,.cs-boundary dl { display: flex; align-items: center; gap: var(--pad); }
  .cs-snapshot { padding: var(--pad) var(--pad) 0; }
  .cs-boundary { flex: 1; padding: 14px; border: 1.5px solid var(--ms-accent); border-radius: var(--ms-inner); background: var(--ms-accent-subtle); }
  .cs-boundary dl { flex: 1; justify-content: space-evenly; }
  .cs-owner { display: grid; }
  .cs-owner span { font: 550 13px/1.5 var(--ms-font); }
  .cs-owner span::before { content: "● " / ""; color: var(--ms-accent); }
  .cs-lab .cs-leaf { inline-size: fit-content; text-align: center; border: 1px solid currentColor; padding: 8px 12px; border-radius: var(--ms-inner); background: var(--ms-surface); color: var(--ms-accent); font-weight: 650; }
  .cs-boundary[data-active=false] { border-color: var(--ms-ink-muted); border-style: dashed; background: transparent; }
  .cs-boundary[data-active=false] :is(strong,dd,span),.cs-lab dt,.cs-lookup > span,.cs-arrow,.cs-walk span { color: var(--ms-ink-muted); }
  .cs-boundary[data-active=false] .cs-owner span::before { content: "○ " / ""; color: currentColor; }
  .cs-lab dd { font-weight: 570; }
  .cs-readings { display: grid; gap: 6px; padding: 12px var(--pad); }
  .cs-readings > div { display: flex; flex-wrap: wrap; gap: 2px 12px; }
  .cs-lookup { padding: 12px var(--pad) 0; border-block-start: 1px solid var(--ms-hairline); }
  .cs-actions { padding: 10px var(--pad) 14px; gap: 6px; }
  .cs-actions button { flex: auto; padding-inline: 8px; }
  .cs-result { justify-content: space-between; }
  .cs-result [data-result=Handled] { color: var(--ms-ok); }
  .cs-result [data-result=Refused],.cs-error strong { color: var(--ms-error); }
  .cs-walk { display: grid; padding-block: 6px; }
  .cs-walk > div { position: relative; padding-inline-start: 18px; gap: 0 10px; }
  .cs-walk > div::before { content: ""; position: absolute; inset-inline-start: 2px; inset-block-start: .52em; inline-size: 8px; block-size: 8px; border: 1.5px solid currentColor; border-radius: 50%; }
  .cs-walk > div:not(:last-child)::after { content: ""; position: absolute; inset-inline-start: 5.5px; inset-block: calc(.52em + 8px) -.52em; border-inline-start: 1px solid currentColor; }
  .cs-walk > div:last-child::before { border-width: 4px; }
  .cs-footer { padding: 9px var(--pad); justify-content: space-between; }
  .cs-footer button { background: transparent; border-color: transparent; color: var(--ms-accent); padding-inline: 9px; }
  .cs-footer button:first-child::before { content: "↺ " / ""; }
  .cs-entry { display: grid; grid-template-columns: minmax(244px, 36%) 1fr; gap: var(--pad); padding: 0 var(--pad); }
  .cs-choices { display: grid; gap: 12px; }
  .cs-order { display: grid; gap: 4px; }
  .cs-order > strong { color: var(--ms-ink-muted); }
  .cs-order .cs-switch { padding: 0; gap: 0; background: none; display: flex; }
  .cs-order .cs-switch button {
    flex: 1 1 auto; border-radius: 0; border-color: var(--ms-ink-muted); padding-inline: 6px; min-block-size: 38px;
    font-family: var(--ms-mono); font-size: 12px;
  }
  .cs-order button:first-child { border-start-start-radius: var(--ms-inner); border-end-start-radius: var(--ms-inner); }
  .cs-order button:last-child { border-start-end-radius: var(--ms-inner); border-end-end-radius: var(--ms-inner); }
  .cs-order button + button { margin-inline-start: -1px; }
  .cs-order .cs-switch button[aria-pressed=true] {
    background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: currentColor; font-weight: 700;
    box-shadow: inset 0 -2px currentColor; z-index: 1;
  }
  .cs-order .cs-switch button:hover { z-index: 2; border-color: currentColor; }
  .cs-tree {
    --arm: clamp(9px, 6cqi, 52px); display: grid; place-content: center; background: var(--ms-well);
    border-radius: var(--ms-inner); font: 500 14px/1.5 var(--ms-mono);
  }
  .cs-node { display: flex; align-items: center; position: relative; color: var(--ms-ink-muted); }
  .cs-node > span { display: flex; align-items: center; gap: .45em; }
  .cs-node > span::before {
    content: ""; box-sizing: border-box; inline-size: 10px; block-size: 10px; border-radius: 50%; border: 1.5px solid;
  }
  .cs-node[data-entered=true] > span { color: var(--ms-accent); font-weight: 700; }
  .cs-node[data-entered=true] > span::before { border-width: 5px; }
  .cs-branches { display: grid; grid-template-rows: 1fr 1fr; padding-inline-start: var(--arm); position: relative; }
  .cs-branches::before {
    content: ""; position: absolute; inset-inline-start: .4em; inset-block-start: 50%; inline-size: calc(var(--arm) - .4em);
    border-block-start: 1px solid;
  }
  .cs-branches > .cs-node { padding-inline-start: var(--arm); min-block-size: 44px; }
  .cs-branches > .cs-node::before {
    content: ""; position: absolute; inset-inline-start: 0; inline-size: calc(var(--arm) - .35em);
    inset-block: 50% 0; border-inline-start: 1px solid; border-block-start: 1px solid; border-start-start-radius: 7px;
  }
  .cs-branches > .cs-node:last-child::before {
    inset-block: 0 50%; border-block-start: 0; border-block-end: 1px solid; border-radius: 0 0 0 7px;
  }
  .cs-branches > .cs-node[data-entered=true]::before,.cs-node[data-entered=true] > .cs-branches::before { color: var(--ms-accent); border-width: 2px; }
  .cs-birth { padding: var(--pad); }
  .cs-birth > div:not(.cs-error) { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 18px; }
  .cs-birth .cs-path { font-size: 16px; }
  .cs-birth + .cs-source { border-block-end: 0; border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .cs-error { display: grid; justify-items: start; gap: 8px; padding-inline-start: 12px; border-inline-start: 3px solid var(--ms-error); }
  @container call (width < 690px) {
    .cs-lab :is(code,dl,.cs-path,.cs-walk,.cs-after) { font-size: 12px; }
    .cs-placement { display: grid; grid-template-columns: minmax(0,1fr); gap: 4px; }
    .cs-switch { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .cs-switch button { padding-inline: 2px; }
    .cs-snapshot,.cs-boundary { display: grid; grid-template-columns: minmax(0,1fr); gap: 8px; }
    .cs-boundary { padding: 9px; }
    .cs-boundary dl { display: grid; gap: 3px; justify-content: stretch; }
    .cs-owner,.cs-boundary dl > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 6px; }
    .cs-lab .cs-leaf { padding-block: 5px; }
    .cs-source,.cs-readings,.cs-log { padding-block: 9px; }
    .cs-lookup { gap: 3px; }
    .cs-path { gap: 4px; }
    .cs-actions button { padding: 5px; }
    .cs-entry { grid-template-columns: minmax(0,1fr); }
    .cs-choices { gap: 7px; }
    .cs-tree { --arm: clamp(11px, 7cqi, 42px); font-size: 13px; }
    .cs-branches > .cs-node { min-block-size: 38px; }
    .cs-footer { gap: 4px; padding-block: 5px; }
    .cs-footer button { font-size: 12px; padding-inline: 7px; }
    .cs-readings > div { display: grid; }
  }
  @container call (width < 330px) {
    .cs-switch button { font-size: 12px; }
    .cs-lab .cs-actions { padding-block: 7px; gap: 4px; }
    .cs-lab .cs-actions button { font-size: 12px; padding: 4px; }
    .cs-lab .cs-placement { padding-block: 7px; }
    .cs-lab .cs-lookup { padding-block-start: 6px; }
    .cs-lab .cs-snapshot { padding-block-start: 7px; }
    .cs-lab :is(.cs-readings,.cs-log,.cs-source) { padding-block: 6px; }
    .cs-lab :is(dl,.cs-walk,.cs-after) { line-height: 1.42; }
    .cs-lab .cs-walk { padding-block: 3px; }
    .cs-tree { --arm: 15px; font-size: 12px; }
    .cs-lab .cs-footer button { padding-inline: 6px; }
    .cs-lookup > span { flex-basis: 100%; }
    .cs-lab .cs-source code { padding-inline-start: 1ch; text-indent: -1ch; }
  }
  @media (width < 460px) {
    .ms-prose > section > ul { padding-inline-start: 1em; }
    .ms-lesson-article .ms-prose .ms-inline-code { font-size: .83em; }
  }
  @media (forced-colors: active) {
    .cs-lab { --ms-accent: CanvasText; --ms-ink-muted: CanvasText; --ms-error: CanvasText; --ms-ok: CanvasText; }
    .cs-lab :is(code,strong,span,.cs-leaf,.cs-after) { color: CanvasText; text-decoration: none; }
    .cs-lab button,.cs-order .cs-switch button { border-color: ButtonBorder; color: ButtonText; background: ButtonFace; }
    .cs-lab button[aria-pressed=true],.cs-order .cs-switch button[aria-pressed=true] {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight;
    }
    .cs-lab button:focus-visible { outline-color: Highlight; }
    .cs-lab [data-result] { border: 1px solid; padding: 1px 5px; }
    .cs-lab [data-result=Refused] { border-style: dashed; }
    .cs-boundary[data-active=true] { border: 3px double CanvasText; }
  }
}
}`
