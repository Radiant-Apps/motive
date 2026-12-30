export const styles = `
@scope ([data-lesson="time/timer-inputs"]) {
  .ms-lesson-article { --ms-measure: 66ch; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start: 22px; }
  .ms-prose, .ms-pagination { max-inline-size: 940px; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(p,ol,ul) { max-inline-size: var(--ms-measure); line-height: 1.6; text-wrap: pretty; }
  .ms-prose li + li { margin-block-start: .8em; }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.25; scroll-margin-block-start: calc(var(--ms-header) + 24px); }
  .ms-prose h2 { font-size: clamp(22px,2vw,28px); }
  .ms-prose h3 { margin-block: 32px 12px; }
  .ms-lesson-article .ms-inline-code { box-decoration-break: slice; white-space: normal; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; }
  .ms-lesson-article [data-short-code] { display: inline-block; max-inline-size: 100%; line-height: 1.35; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-prose figure:has(+ .ms-source-fold) { margin-block-end: 0; }
  .ms-prose figure + .ms-source-fold { margin-block-start: 6px; }
  .ms-source-fold summary { min-block-size: 38px; }
  .ms-prose .ms-code-scroll pre { inline-size: 100%; }
  .ms-prose .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-prose .ms-source [data-token] { display: inline-block; text-indent: 0; max-inline-size: 100%; }
  @media (width < 420px) {
    .ms-lesson-article .ms-prose p { font-size: 15px; line-height: 1.5; }
    .ms-lesson-article .ms-prose .ms-code-line { column-gap: 5px; padding-inline: 3px; }
    .ms-lesson-article .ms-prose .ms-source { padding-inline-start: 1.4ch; text-indent: -1.4ch; }
  }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(td,th):nth-child(n) { min-inline-size: 0; overflow-wrap: anywhere; line-height: 1.5; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll .ms-inline-code { padding: 0; background: none; }
  @media (width >= 560px) {
    #typed-timer-inputs th:first-child { width: 20%; }
    #typed-timer-inputs th:last-child { width: 29%; }
    #defaults-and-diagnostics th:first-child { width: 28%; }
  }
  .ti-lab {
    container: timer-inputs / inline-size;
    margin-block: 22px; border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); color: var(--ms-ink);
    font: 480 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .ti-lab > * { --pad: clamp(12px,2.4cqi,22px); }
  .ti-lab .ms-sr-only { white-space: nowrap; }
  .ti-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .ti-lab :is(dl,dt,dd) { margin: 0; }
  .ti-lab :where(code,dd,.ti-ticks) { font: 500 13px/1.45 var(--ms-mono); white-space: pre-wrap; font-variant-ligatures: none; }
  .ti-lab button {
    min-block-size: 38px; padding: 7px 12px; color: var(--ms-ink); background: var(--ms-surface);
    border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-inner); scroll-margin-block: calc(var(--ms-header) + 16px);
  }
  .ti-lab button { font: 570 14px/1.32 var(--ms-font); text-wrap: balance; transition: none; }
  .ti-lab button:enabled:hover { border-color: currentColor; color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .ti-lab button:disabled { color: var(--ms-ink-muted); border-style: dashed; background: var(--ms-well); opacity: 1; }
  .ti-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .ti-lab button[aria-pressed=true]:enabled { color: var(--ms-canvas); background: var(--ms-ink); border-color: var(--ms-ink); }
  .ti-lab button[data-primary=true]:enabled { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
  .ti-lab button:is([aria-pressed=true],[data-primary=true]):enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .ti-head,.ti-modes,.ti-clock,.ti-key,.ti-equation,.ti-actions,.ti-presets,.ti-trace > div {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  }
  .ti-head { padding: 12px var(--pad); gap: 12px; }
  .ti-modes button { font: 540 13px/1.4 var(--ms-mono); }
  .ti-clock { margin-inline-start: auto; gap: 12px; }
  .ti-clock strong,.ti-strip > div:last-child dd,.ti-ledger [data-changed=true] dd:last-child { color: var(--ms-accent); }
  .ti-evidence { background: var(--ms-well); border-block: 1px solid var(--ms-hairline); }
  .ti-strip { display: grid; grid-template-columns: repeat(4,1fr); }
  .ti-strip > div { display: grid; grid-row: span 3; grid-template-rows: subgrid; gap: 3px; padding: 14px var(--pad); }
  .ti-strip > div + div { border-inline-start: 1px solid var(--ms-hairline); }
  .ti-strip dt { font-size: 13px; font-weight: 600; align-self: end; }
  .ti-lab .ti-strip dd { font-size: clamp(17px,2.5cqi,23px); font-weight: 610; align-self: center; }
  .ti-strip small,.ti-ticks,.ti-equation,.ti-trace span { font-size: 13px; color: var(--ms-ink-muted); }
  .ti-strip [data-drift=true] { background: var(--ms-warn-soft); outline: 2px dashed var(--ms-warn); outline-offset: -3px; }
  .ti-strip [data-drift=true] :is(small,dd) { color: var(--ms-warn); }
  .ti-outcome { display: block; padding: 10px var(--pad); border-block-end: 1px solid var(--ms-hairline); }
  .ti-ruler { padding: 22px var(--pad) 10px; }
  .ti-axis { position: relative; margin-inline: 7px; border-block-start: 2px solid var(--ms-ink-muted); }
  .ti-axis::after { content: ""; position: absolute; inset: 2px -1px auto; height: 5px;
    background: repeating-linear-gradient(to right,var(--ms-ink-muted) 0 1px, transparent 1px 5%); }
  .ti-axis span { position: absolute; left: var(--at); transform: translateX(-50%); }
  .ti-axis .ti-elapsed { left: 0; width: var(--at); transform: none; top: -3px; border-block-start: 4px solid var(--ms-accent); }
  .ti-now,.ti-key span:first-child::before { width: 12px; height: 12px; border: 3px solid var(--ms-ink); background: var(--ms-well); border-radius: 50%; top: -7px; }
  .ti-pin,.ti-key span:nth-child(2)::before { width: 11px; height: 11px; rotate: 45deg; background: var(--ms-accent); border: 2px solid var(--ms-accent); }
  .ti-axis .ti-pin { top: -16px; transform: translateX(-50%) rotate(45deg); rotate: none; }
  .ti-old,.ti-key span:last-child:nth-child(3)::before { height: 14px; border-inline-start: 2px dashed var(--ms-ink-muted); top: -5px; }
  .ti-ticks { display: flex; justify-content: space-between; padding-block-start: 10px; font-size: 12px; }
  .ti-key { gap: 5px 20px; font-size: 13px; padding-block-start: 6px; }
  .ti-key span::before { content: ""; display: inline-block; vertical-align: middle; margin-inline: 2px 8px; }
  .ti-equation { border-block-start: 1px solid var(--ms-hairline); padding: 9px var(--pad); justify-content: space-between; }
  .ti-equation code { color: var(--ms-ink); }
  .ti-presets { padding: 0 var(--pad) 14px; }
  .ti-presets button[aria-pressed] { border-radius: 2em; min-block-size: 34px; font-size: 13px; }
  .ti-presets strong { margin-inline-end: 6px; }
  .ti-presets button:last-child { margin-inline-start: auto; }
  .ti-actions { padding: 14px var(--pad); }
  .ti-actions button:last-child { margin-inline-start: auto; }
  .ti-trace,.ti-ledger,.ti-probe { padding: 12px var(--pad); border-block-start: 1px solid var(--ms-hairline); }
  .ti-trace > div { justify-content: space-between; }
  .ti-trace summary { cursor: pointer; min-block-size: 30px; padding-block: 6px; }
  .ti-lab .ti-trace ol { margin: 0; padding-inline: 2ch 1ch; font: 13px/1.5 var(--ms-mono); }
  .ti-trace li + li { margin-block-start: 3px; }
  .ti-ledger > div,.ti-ledger dl > div { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; padding-block: 6px; border-block-end: 1px solid var(--ms-hairline); }
  .ti-ledger dl > div:last-child { border: 0; }
  .ti-ledger [data-changed=true] dd:last-child { font-weight: 680; }
  .ti-cases { display: grid; grid-template-columns: 9em repeat(4, 1fr); gap: 8px; padding: var(--pad); align-items: center; }
  .ti-cases + .ti-cases { border-block-start: 1px solid var(--ms-hairline); }
  .ti-cases button { align-self: stretch; }
  .ti-probe { --result: var(--ms-accent); display: grid; gap: 10px; background: var(--ms-well); border-radius: 0 0 var(--ms-radius) var(--ms-radius); }
  .ti-probe[data-defect=true] { --result: var(--ms-error); }
  .ti-probe strong { justify-self: start; border: 1px solid currentColor; border-radius: var(--ms-inner); padding: 2px 8px; }
  .ti-probe strong,.ti-probe code:last-child { color: var(--result); }
  @container timer-inputs (width < 740px) {
    .ti-strip { grid-template-columns: 1fr 1fr; }
    .ti-strip > div { padding-block: 9px; }
    .ti-strip > div:nth-child(3) { border-inline-start: 0; }
    .ti-strip > div:nth-child(n+3) { border-block-start: 1px solid var(--ms-hairline); }
    .ti-head { gap: 8px; }
    .ti-modes { flex-basis: 100%; }
    .ti-modes button,.ti-presets button[aria-pressed] { flex: 1; }
    .ti-clock { margin-inline-start: 0; margin-inline-end: auto; }
    .ti-presets strong,.ti-presets button:last-child { flex-basis: 100%; }
    .ti-cases strong { grid-column: 1 / -1; }
    .ti-actions,.ti-cases { display: grid; grid-template-columns: 1fr 1fr; }
    .ti-actions button:last-child { margin-inline-start: 0; }
    .ti-lab button { padding-inline: 5px; font-size: 13px; }
    .ti-lab .ti-presets button[aria-pressed] { padding-inline: 3px; font-size: 12px; }
    .ti-equation { gap: 4px 8px; }
    .ti-equation code,.ti-trace,.ti-ledger,.ti-ledger dd,.ti-modes button { font-size: 12px; }
  }
  @container timer-inputs (width < 420px) {
    .ti-ledger > div,.ti-ledger dl > div { grid-template-columns: 1fr 1fr; gap: 4px 14px; }
    .ti-ledger strong:first-child,.ti-ledger dt { grid-column: 1 / -1; }
    .ti-ledger dt { color: var(--ms-ink-muted); }
    .ti-lab .ti-strip dd { font-size: 15px; }
  }
  @container timer-inputs (width < 330px) {
    .ti-presets { gap: 4px; }
    .ti-lab .ti-presets button[aria-pressed] { padding-inline: 1px; font-variant-numeric: tabular-nums; }
    .ti-strip :is(dt,small),.ti-key,.ti-clock code { font-size: 12px; }
    .ti-strip > div { padding-inline: 8px; }
    .ti-key { gap: 4px 12px; }
    .ti-ticks { font-size: 11px; }
  }
  @media (forced-colors: active) {
    .ms-lesson-article { --ms-accent: CanvasText; --ms-warn: CanvasText; --ms-hairline: CanvasText; --ms-ink: CanvasText; --ms-ink-muted: CanvasText; }
    .ti-lab button,.ti-lab button[data-primary=true]:enabled,.ti-lab button:disabled {
      forced-color-adjust: none; background: ButtonFace; color: ButtonText; border-color: ButtonText;
    }
    .ti-lab button[aria-pressed=true]:enabled { forced-color-adjust: none; color: Canvas; background: CanvasText; border-color: CanvasText; }
    .ti-lab button[data-primary=true]:enabled { border: 3px double ButtonText; }
    .ti-lab button:disabled { border-style: dashed; }
    .ti-probe[data-defect=true] strong { border: 3px double CanvasText; }
    .ti-lab :focus-visible { outline-color: Highlight; }
    .ti-axis .ti-pin,.ti-key span:nth-child(2)::before { forced-color-adjust: none; background: CanvasText; }
    .ti-ledger [data-changed=true] dd:last-child { border-inline-start: 3px solid CanvasText; padding-inline-start: 4px; }
  }
}
`
