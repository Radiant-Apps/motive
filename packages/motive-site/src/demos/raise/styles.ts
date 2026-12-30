export const styles = `
@scope ([data-lesson="actions/raise"]) {
  .ms-lesson-article { --ms-measure: 66ch; }
  .ms-lesson-article .ms-prose, .ms-pagination { max-inline-size: 920px; }
  .ms-prose :is(p,ol,ul) { max-inline-size: var(--ms-measure); text-wrap: pretty; line-height: 1.62; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose li + li { margin-block-start: .85em; }
  .ms-prose li::marker { color: var(--ms-accent); font-weight: 600; }
  .ms-lesson-intro .ms-deck { text-wrap: balance; }
  .ms-prose h2 { font-size: clamp(22px,2vw,28px); text-wrap: balance; line-height: 1.25; }
  .ms-prose .ms-inline-code { white-space: normal; box-decoration-break: slice; overflow-wrap: anywhere; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-width: 0; line-height: 1.5; overflow-wrap: anywhere; }
  .ms-table-scroll th { color: var(--ms-ink); }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; font-size: .92em; }
  #internal-delivery th:first-child { width: 26%; }
  #internal-delivery th:nth-child(2) { width: 23%; }
  #diagnostics th:first-child { width: 25%; }
  #diagnostics th:nth-child(2) { width: 18%; }
  .ms-prose :is(figure,.ms-source-fold) { max-inline-size: 100%; }
  .ms-prose .ms-source-fold summary { min-block-size: 42px; overflow-wrap: anywhere; }
  .ms-prose figure:has(+ .ms-source-fold) { margin-block-end: 0; }
  .ms-prose figure + .ms-source-fold { margin-block-start: 4px; }
  .ms-prose .ms-code-scroll pre { inline-size: 100%; }
  .ms-prose .ms-code-line { block-size: auto; min-block-size: 1lh; grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-prose .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }

  .rq-lab {
    container: raise / inline-size;
    --pad: clamp(12px, 1.5vw, 20px);
    --rule: 1px solid var(--ms-hairline);
    color: var(--ms-ink); background: var(--ms-surface); border: var(--rule);
    border-radius: var(--ms-radius); margin-block: 24px;
    font: 500 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums;
  }
  .rq-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .rq-lab :is(code,button) { font-variant-ligatures: none; }
  .rq-lab code { white-space: pre-wrap; font: 500 13px/1.55 var(--ms-mono); color: inherit; }
  .rq-lab small { font-size: 13px; color: var(--ms-ink-muted); }
  .rq-lab strong { font-weight: 635; color: inherit; }
  .rq-lab button {
    padding: 8px 12px; min-block-size: 40px; background: var(--ms-surface-raised);
    border-radius: var(--ms-inner); color: var(--ms-ink); border: 1px solid var(--ms-border);
    font: 575 14px/1.35 var(--ms-font); text-wrap: balance;
    scroll-margin-block: calc(var(--ms-header) + 20px) 20px;
  }
  .rq-lab button:enabled:hover { color: var(--ms-accent); border-color: currentColor; text-decoration: underline; text-underline-offset: 3px; }
  .rq-lab button[aria-pressed=true] {
    color: var(--ms-accent); border-color: currentColor; background: var(--ms-accent-subtle);
    box-shadow: inset 0 -2px currentColor;
  }
  .rq-lab button[data-command=submit]:enabled { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
  .rq-lab button:disabled { color: var(--ms-ink-muted); border-style: dashed; opacity: 1; }
  .rq-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .rq-modes, .rq-options, .rq-options > div, .rq-send, .rq-rail, .rq-observer, .rq-title {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  }
  .rq-modes,.rq-options,.rq-send,.rq-title,.rq-rail,.rq-observer,.rq-error,.rq-source { padding: var(--pad); }
  .rq-modes { border-block-end: var(--rule); }
  .rq-modes button { border-radius: 32px; padding-inline: 16px; }
  .rq-options { gap: 12px 24px; padding-block-end: 0; }
  .rq-options strong { flex-basis: 100%; color: var(--ms-ink-muted); font-size: 13px; }
  .rq-options button,.rq-rail button { font-size: 13px; padding: 7px 10px; min-block-size: 36px; }
  .rq-send > div { margin-inline-start: auto; display: grid; justify-items: end; }
  .rq-lab .rq-ok { color: var(--ms-ok); }
  .rq-warn { margin-block-start: 6px; padding: 5px 9px; border-inline-start: 3px solid; }
  .rq-lab .rq-warn,.rq-slot[data-state=skipped] { color: var(--ms-warn); background: var(--ms-warn-soft); }
  .rq-frame { margin: 0 var(--pad) var(--pad); border: 1px solid var(--ms-border); border-radius: var(--ms-inner); }
  .rq-title { justify-content: space-between; padding-block-end: 0; }
  .rq-title strong { font-size: 17px; }
  .rq-title span { color: var(--ms-ink-muted); }
  .rq-rail { padding-block-start: 12px; }
  .rq-rail button { flex: 1 1 auto; font-family: var(--ms-mono); }
  .rq-inside { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); border-block-start: var(--rule); }
  .rq-inside > div { padding: var(--pad); display: grid; gap: 10px; align-content: start; }
  .rq-inside > div + div { border-inline-start: var(--rule); }
  .rq-slot { display: grid; padding: 8px 10px; border-inline-start: 3px solid; gap: 3px; }
  .rq-slot[data-state=matched] { color: var(--ms-ok); background: var(--ms-ok-soft); }
  .rq-slot[data-state=waiting] { color: var(--ms-accent); background: var(--ms-accent-subtle); border-inline-start-style: dashed; }
  .rq-slot > span { font: 610 13px/1.5 var(--ms-font); }
  .rq-read > div { display: grid; gap: 2px; padding-inline-start: 10px; border-inline-start: 2px solid var(--ms-border); }
  .rq-read > div code:first-child { color: var(--ms-ink-muted); }
  .rq-observer { background: var(--ms-accent-subtle); border-radius: inherit; gap: 4px 16px; padding-block: 12px; }
  .rq-inside + .rq-observer { border-block-start: 3px double var(--ms-accent); border-start-start-radius: 0; border-start-end-radius: 0; }
  .rq-observer .rq-ids { flex-basis: 100%; color: var(--ms-accent); font-weight: 620; }
  .rq-error { color: var(--ms-error); background: var(--ms-error-soft); display: grid; gap: 3px; }
  .rq-error strong > span { display: inline-block; max-inline-size: 100%; }
  .rq-source { display: grid; gap: 14px; background: var(--ms-code-bg); border-block-start: var(--rule); border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .rq-source strong { display: block; color: var(--ms-ink-muted); font-size: 13px; margin-block-end: 4px; }
  .rq-source .ms-source { display: block; }
  .rq-line { display: block; border-inline-start: 2px solid transparent; padding-inline: 8px; }
  .rq-line[data-change] { background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
  @container raise (width < 720px) {
    .rq-inside { grid-template-columns: 1fr; }
    .rq-inside > div + div { border-inline-start: 0; border-block-start: var(--rule); }
    .rq-send > div { flex-basis: 100%; margin: 0; justify-items: start; }
    .rq-modes button,.rq-options button { padding-inline: 8px; font-size: 13px; flex: 1 1 auto; }
    .rq-options > div { flex: 1 1 100%; }
    .rq-rail { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .rq-rail button { padding-inline: 4px; }
    .rq-frame { margin-inline: 0; border-inline: 0; border-radius: 0; margin-block-end: 0; }
    .rq-slot code { font-size: 12.5px; }
    .rq-line { padding-inline: calc(4px + 2ch) 0; text-indent: -2ch; }
    .rq-rail button:last-child:nth-child(odd) { grid-column: 1 / -1; }
    .rq-slot .rq-payload { display: inline-block; max-inline-size: 100%; }
    .rq-source .rq-line { text-wrap: pretty; }
  }
  @container raise (width < 340px) {
    .rq-slot .rq-payload { display: block; padding-inline-start: 3ch; }
    .rq-send button { flex-grow: 1; }
  }
  @media (forced-colors: active) {
    .rq-lab button[data-command], .rq-lab button[data-command]:enabled {
      forced-color-adjust: none; color: ButtonText; background: ButtonFace; border-color: ButtonText; box-shadow: none; transition: none;
    }
    .rq-lab button[aria-pressed=true] { outline: 1px solid ButtonText; outline-offset: -4px; }
    .rq-lab button[aria-pressed=true]:focus-visible { box-shadow: inset 0 0 0 2px ButtonFace, inset 0 0 0 3px ButtonText; }
    .rq-lab button[data-command=submit]:enabled { outline: 1px solid ButtonText; }
    .rq-lab button:focus-visible { outline: 3px solid CanvasText; outline-offset: 3px; }
    .rq-frame,.rq-slot,.rq-error,.rq-inside + .rq-observer,.rq-line[data-change] { border-color: CanvasText; }
    .rq-slot[data-state=skipped],.rq-error { border: 2px dashed CanvasText; }
    .ms-prose :is(code, [data-token], .rq-lab :is(small,strong,span)) { color: CanvasText; text-decoration: none; }
  }
}
`
