export const styles = `
@scope ([data-lesson="time/named-timer-occurrences"]) {
  .ms-lesson-article { --ms-measure: 64ch; }
  .ms-prose, .ms-pagination { max-inline-size: 840px; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 24px; }
  .ms-prose :is(p,ul), .ms-deck { max-inline-size: var(--ms-measure); text-wrap: pretty; line-height: 1.5; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.25; overflow-wrap: anywhere; }
  .ms-prose .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-source-fold summary { min-block-size: 40px; overflow-wrap: anywhere; }
  .ms-prose li + li { margin-block-start: .75em; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; line-height: 1.5; overflow-wrap: anywhere; }
  .ms-table-scroll th:first-child { width: 21%; }
  .ms-table-scroll td:first-child { color: var(--ms-ink); font-weight: 630; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; }
  @media (width < 560px) {
    .ms-table-scroll tr { background: var(--ms-surface); }
    .ms-table-scroll td[data-column] { padding-inline: 12px; }
    .ms-table-scroll td:first-child { font-size: 16px; }
    .ms-table-scroll td:first-child::before { display: none; }
  }

  .nt-lab {
    container: timers / inline-size; --pad: clamp(12px, 1.8vw, 20px);
    background: var(--ms-surface); color: var(--ms-ink);
    font: 480 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius); margin-block: 24px;
  }
  .nt-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .ms-prose .nt-lab h3 { font-size: 18px; margin: 0; padding: var(--pad) var(--pad) 0; }
  .nt-lab :is(dl,dt,dd) { margin: 0; }
  .nt-lab :is(input,dd,code) { font: 560 14px/1.5 var(--ms-mono); }
  .nt-lab :is(small,label,dt,.nt-help) { color: var(--ms-ink-muted); font: 510 13px/1.5 var(--ms-font); }
  .nt-lab :is(input,button) {
    min-block-size: 40px; padding: 7px 10px; border-radius: var(--ms-inner);
    color: var(--ms-ink); background: var(--ms-surface-raised); border: 1px solid var(--ms-ink-muted);
    scroll-margin-block: calc(var(--ms-header) + 16px);
  }
  .nt-lab input { background: var(--ms-well); inline-size: 100%; }
  .nt-lab input[aria-invalid=true] { border-color: var(--ms-error); border-style: dashed; }
  .nt-lab input[aria-invalid=true]:focus {
    border-style: solid; outline: 2px solid var(--ms-error); outline-offset: 0;
  }
  .nt-lab button { font: 570 14px/1.35 var(--ms-font); text-wrap: balance; }
  .nt-lab button[aria-pressed=true] {
    background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: currentColor;
    box-shadow: inset 0 -2px currentColor;
  }
  .nt-lab button[data-command=next]:enabled {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .nt-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .nt-lab button:disabled { opacity: 1; color: var(--ms-ink-muted); border-style: dashed; background: var(--ms-well); }
  .nt-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .nt-presets,.nt-actions,.nt-pair {
    display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: var(--pad);
  }
  .nt-presets { grid-template-columns: repeat(3,1fr); padding-block-end: 8px; }
  .nt-help { padding-inline: var(--pad); }
  .nt-clock { background: var(--ms-well); border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); padding: 14px; }
  .nt-row,.nt-data,.nt-clock dl,.nt-clock label { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; }
  .nt-clock strong { font-size: 17px; font-weight: 640; }
  [data-clock=Reminder],[data-lane=Reminder] { --lane: var(--ms-accent); }
  [data-clock=Expiration],[data-lane=Expiration] { --lane: var(--ms-warn); }
  .nt-clock strong::before,.nt-track span::after {
    content: ""; display: inline-block; inline-size: 10px; block-size: 10px; background: var(--lane);
    border-radius: 50%; margin-inline-end: 8px; vertical-align: 1px;
  }
  [data-clock=Expiration] strong::before,[data-lane=Expiration] span::after { border-radius: 1px; transform: rotate(45deg); }
  .nt-badge { font-weight: 620; color: var(--lane); border: 1px solid currentColor; padding: 1px 9px; font-size: 13px; border-radius: 1em; }
  [data-status=Fired] .nt-badge { color: var(--ms-ok); }
  :is([data-status=Idle],[data-status=Canceled]) .nt-badge { color: var(--ms-ink-muted); border-style: dashed; }
  .nt-clock label { margin-block: 10px; font-family: var(--ms-mono); }
  .nt-clock input { max-inline-size: 10em; background: var(--ms-surface); }
  .nt-clock dl,.nt-data { justify-content: start; }
  .nt-clock dl > div,.nt-data > div { flex: 1 1 auto; }
  .nt-time { padding-inline: calc(var(--pad) + 6px); }
  .nt-time .nt-row { font: 500 13px/1.5 var(--ms-mono); color: var(--ms-ink-muted); }
  .nt-time strong { color: var(--ms-ink); }
  .nt-time strong::before { content: ""; display: inline-block; block-size: 1em; border-inline-start: 2px solid currentColor; margin-inline-end: 6px; vertical-align: -.12em; }
  .nt-ruler {
    position: relative; display: grid; gap: 19px; padding-block: 16px; margin-block: 5px 12px;
    background: repeating-linear-gradient(to right,var(--ms-hairline) 0 1px,transparent 1px 10%);
    border-inline-end: 1px solid var(--ms-hairline);
  }
  .nt-ruler::after { content: ""; position: absolute; inset-block: 0; inset-inline-start: var(--now); border-inline-start: 2px solid var(--ms-ink); }
  .nt-track { position: relative; block-size: 3px; background: var(--ms-hairline); }
  .nt-track span { display: block; position: relative; margin-inline-start: var(--start); inline-size: calc(var(--due) - var(--start)); border-block-start: 3px solid var(--lane); }
  .nt-track span::after { position: absolute; inset-inline-end: -5px; inset-block-start: -7px; margin: 0; }
  .nt-track[data-status=Canceled] span { border-block-start-style: dashed; }
  .nt-data { padding: 8px var(--pad) 0; }
  .nt-actions { grid-template-columns: auto auto auto auto; }
  .nt-message,.nt-verdict { padding: 14px var(--pad); border-block-start: 1px solid var(--ms-border); background: var(--ms-well); border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .nt-alias { display: grid; gap: 12px; padding: var(--pad); }
  .nt-lab .nt-expression,.nt-lab .nt-toggle { display: flex; align-items: center; gap: 6px; color: var(--ms-ink); }
  .nt-lab .nt-expression { font: 560 14px/1.5 var(--ms-mono); white-space: nowrap; }
  .nt-expression input { flex: 1; max-inline-size: 28ch; }
  .nt-checks { display: flex; flex-wrap: wrap; gap: 8px; }
  .nt-checks button { font-family: var(--ms-mono); }
  .nt-lab .nt-toggle { width: fit-content; gap: 10px; min-block-size: 36px; font-size: 14px; cursor: pointer; }
  .nt-toggle input { inline-size: 24px; block-size: 24px; min-block-size: 24px; margin: 0; padding: 0; accent-color: var(--ms-accent); }
  .nt-verdict { display: grid; gap: 5px; }
  .nt-verdict code { white-space: pre-wrap; }
  .nt-verdict strong { color: var(--ms-error); }
  .nt-verdict[data-accepted=true] strong { color: var(--ms-ok); }
  @container timers (width < 630px) {
    .nt-lab button { font-size: 13px; padding-inline: 5px; }
    .nt-pair,.nt-presets,.nt-actions { gap: 6px; }
    .nt-clock { padding: 9px; }
    .nt-clock strong { font-size: 15px; }
    .nt-clock :is(dd,label) { font-size: 12px; }
    .nt-clock label,.nt-clock dl { display: grid; grid-template-columns: 1fr; gap: 5px; }
    .nt-clock input { max-inline-size: none; }
    .nt-row { gap: 5px; }
    .nt-actions { grid-template-columns: 1fr 1fr; }
    .nt-data > div:last-child { display: flex; flex-basis: 100%; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .nt-checks { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .nt-lab .nt-expression { font-size: 13px; gap: 4px; }
  }
  @container timers (width < 375px) {
    .nt-time .nt-row { font-size: 12px; }
    .nt-clock { padding: 7px; }
    .nt-presets button { padding-inline: 2px; }
    .nt-clock .nt-row { display: grid; justify-items: start; }
    .nt-clock strong { font-size: 14px; }
    .nt-clock :is(dd,label) { font-family: var(--ms-font); font-size: 13px; }
  }
  @container timers (width < 346px) {
    .nt-pair,.nt-presets { grid-template-columns: 1fr; }
    .nt-clock .nt-row,.nt-clock dl { display: flex; }
    .nt-clock { padding: 10px; }
    .nt-clock label { display: flex; }
    .nt-clock input { max-inline-size: 8em; }
    .nt-expression input { padding-inline: 5px; }
  }
  @media (forced-colors: active) {
    .nt-lab {
      --ms-accent: CanvasText; --ms-warn: CanvasText; --ms-error: CanvasText; --ms-ok: CanvasText;
      --ms-ink-muted: CanvasText; --ms-ink: CanvasText; --ms-surface: Canvas; --ms-well: Canvas;
    }
    .nt-lab,.nt-clock,.nt-verdict,.nt-message,.nt-badge { border-color: CanvasText; }
    .nt-lab :is(input,button),.nt-lab button:enabled {
      background: ButtonFace; color: ButtonText; border-color: ButtonText;
    }
    .nt-lab button[data-command=next]:enabled {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: ButtonText; font-weight: 700;
    }
    .nt-lab button[aria-pressed=true] { outline: 1px solid ButtonText; outline-offset: -4px; text-decoration: underline; }
    .nt-lab button:disabled { border-color: ButtonText; color: ButtonText; border-style: dashed; }
    .nt-lab :focus-visible,.nt-lab button[aria-pressed=true]:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
    .nt-clock strong::before,.nt-track span::after { forced-color-adjust: none; background: CanvasText; }
    .nt-track,.nt-ruler { background: transparent; }
    .nt-ruler { outline: 1px solid CanvasText; }
    .nt-track { border-block-start: 1px dotted CanvasText; }
    .nt-ruler,.nt-track span,.nt-ruler::after { border-color: CanvasText; }
    .nt-verdict[data-accepted=false] { border-block-start-style: dashed; }
  }
}
`
