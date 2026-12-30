export const styles = `@layer site-components {
 @scope ([data-lesson="time/restart-and-cancel"]) {
  .ms-lesson-article { --ms-measure: 66ch; }
  .ms-lesson-intro .ms-deck { max-inline-size: 66ch; }
  .ms-lesson-prose { max-inline-size: 860px; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose p[id], .lease button { scroll-margin-block-start: calc(var(--ms-header) + 20px); }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: 36px; padding-block-start: 28px; }
  .ms-lesson-article .ms-inline-code { padding-inline: .15em; }
  .ms-lesson-article h3 { font-size: 19px; margin-block: 28px 12px; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-width: 0; overflow-wrap: anywhere; }
  .ms-table-scroll td:first-child { font-weight: 570; }
  .ms-table-scroll .ms-inline-code { background: none; padding: 0; }
  .ms-lesson-prose .ms-source-fold summary, .ms-lesson-prose .ms-copy { border-color: var(--ms-border); }
  .ms-lesson-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-lesson-prose figure .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-lesson-prose figure .ms-source [data-token]:not([data-token=plain],[data-token=punct],[data-token=operator],[data-token=comment]) {
    display: inline-block; max-inline-size: 100%; text-indent: 0; vertical-align: top;
  }
  .lease {
    container: lease / inline-size;
    margin-block: 20px 24px; border-radius: var(--ms-radius); border: 1px solid var(--ms-border);
    color: var(--ms-ink); background: var(--ms-surface); font: 480 14px/1.45 var(--ms-font);
    font-variant-numeric: tabular-nums lining-nums;
  }
  .lease > * { --pad: clamp(12px, 2.7cqi, 22px); padding: 14px var(--pad); }
  .lease > * + * { border-block-start: 1px solid var(--ms-hairline); }
  .lease :is(button, code) { font-size: 13px; font-variant-numeric: tabular-nums lining-nums; }
  .lease :is(button, strong) { font-weight: 610; }
  .lease button {
    padding: 6px 10px; min-block-size: 36px; border: 1px solid var(--ms-border); line-height: 1.25;
    color: var(--ms-ink); text-wrap: balance; background: var(--ms-surface);
  }
  .lease button:enabled:hover { background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .lease button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
  .lease button:disabled { border-style: dashed; color: var(--ms-ink-muted); }
  .lease button[data-command="advance"]:enabled {
    background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent);
  }
  .lease button:enabled:is([aria-pressed="true"],[data-command="advance"]):hover {
    background: var(--ms-ink); color: var(--ms-canvas); border-color: var(--ms-ink);
  }
  .lease-head, .lease-life, .lease-times, .lease-live, .lease-trace, .lease-trace > div, .lease-row > div {
    display: flex; align-items: center; flex-wrap: wrap; gap: 4px 14px;
  }
  .lease-head, .lease-times, .lease-trace { justify-content: space-between; }
  .lease-head { flex-wrap: nowrap; padding-block: 10px; }
  .lease-life strong { font-size: 15px; }
  .lease-life span, .lease-trace div > span, .lease-history > span { font-size: 13px; color: var(--ms-ink-muted); }
  .lease-head button { flex: none; }
  .lease-clock { background: var(--ms-well); }
  .lease-times > div { display: grid; color: var(--ms-ink-muted); font-size: 13px; }
  .lease-times > div:last-child { text-align: end; }
  .lease-times strong { font: 560 clamp(20px, 4.2cqi, 30px)/1.3 var(--ms-mono); color: var(--ms-ink); }
  .lease-times > div:first-child strong, .lease-life strong { color: var(--ms-accent); }
  .lease-rail { margin: 24px 6px 12px; }
  .lease-track { position: relative; height: 6px; background: var(--ms-surface); border-block: 1px solid var(--ms-border); }
  .lease-track > * { position: absolute; }
  .lease-remaining { left: var(--now); right: calc(100% - var(--due)); inset-block: -1px; background: var(--ms-accent); }
  .lease-needle, .lease-flag, .lease-ghost { transform: translateX(-50%); }
  .lease-needle { left: var(--now); inset-block: -9px; border-left: 3px solid var(--ms-accent); }
  .lease-needle::before { content: ""; position: absolute; top: -3px; left: -8px; inline-size: 13px; block-size: 13px; border-radius: 50%; background: var(--ms-accent); }
  .lease-flag { left: var(--due); inset-block: -14px -6px; border-left: 3px solid var(--ms-ink); }
  .lease-flag::before { content: ""; position: absolute; top: 0; right: 0; inline-size: 14px; block-size: 9px; background: var(--ms-ink); }
  .lease-ghost { inset-block: -16px -11px; border-left: 2px dashed var(--ms-warn); }
  .lease-scale { display: grid; grid-template-columns: repeat(4, 1fr) 0; color: var(--ms-ink-muted); font: 500 12px/1.4 var(--ms-mono); }
  .lease-scale > span { inline-size: max-content; transform: translateX(-50%); text-align: center; }
  .lease-scale > span::before { content: ""; display: block; margin: 0 auto 6px; height: 6px; width: 1px; background: var(--ms-border); }
  .lease-scale > span:first-child { transform: none; text-align: start; }
  .lease-scale > span:first-child::before { margin-inline-start: 0; }
  .lease-scale > span:last-child { transform: translateX(-100%); text-align: end; }
  .lease-scale > span:last-child::before { margin-inline-end: 0; }
  .lease-live { font-size: 13px; gap: 4px 10px; }
  .lease-live strong { color: var(--ms-ok); }
  .lease-live strong:only-child { color: var(--ms-warn); }
  .lease-live span:last-child { margin-inline-start: auto; font-weight: 600; }
  .lease-actions, .lease-options { display: grid; gap: 9px; }
  .lease-actions { grid-template-columns: repeat(4,1fr); }
  .lease-actions button { min-block-size: 42px; font-size: 14px; }
  .lease-options { margin-block-start: 14px; grid-template-columns: 1fr 1fr; gap: 10px 24px; }
  .lease-options > div { display: grid; grid-template-columns: auto 1fr 1fr; align-items: center; gap: 4px; }
  .lease-options :is(span,code) { margin-inline-end: 6px; }
  .lease-options button { padding-inline: 5px; }
  .lease-options button[aria-pressed=true] { color: var(--ms-canvas); background: var(--ms-ink); border-color: var(--ms-ink); }
  .lease-trace { padding-block: 10px; background: var(--ms-well); gap: 6px; }
  .lease-trace code { margin-inline-start: auto; }
  .lease-trace code span { margin-inline-start: 8px; padding: 1px 5px; border: 1px solid; border-radius: var(--ms-key); }
  .lease-history > span { display: inline-block; margin-inline-start: 12px; }
  .lease-row { display: grid; grid-template-columns: 1fr auto auto; gap: 6px 14px; align-items: center; padding-block-start: 10px; }
  .lease-row + .lease-row { margin-block-start: 10px; border-top: 1px solid var(--ms-hairline); }
  .lease-row code { grid-area: 1/2; color: var(--ms-warn); }
  .lease-row button { grid-area: 1/3; }
  .lease-row strong { border-inline-start: 2px dashed var(--ms-warn); padding-inline-start: 8px; }
  @container lease (width < 755px) {
    .lease-options > div { grid-template-columns: 1fr 1fr; }
    .lease-options :is(span,code) { grid-column: 1/-1; }
    .lease-actions { grid-template-columns: repeat(2,1fr); }
    .lease-row { grid-template-columns: 1fr auto; font-size: 13px; }
    .lease-row button { grid-area: 1/2; }
    .lease-row code { grid-area: 2/1/auto/-1; }
  }
  @container lease (width < 480px) {
    .lease > * { padding-block: 10px; }
    .lease button { font-size: 13px; padding-inline: 4px; }
    .lease-head button, .lease-row button { padding-inline: 9px; }
    .lease-live { justify-content: space-between; }
    .lease-live span:last-child { margin: 0; }
    .lease-actions { gap: 7px; }
    .lease-options { grid-template-columns: 1fr; gap: 6px; margin-block-start: 10px; }
    .lease-options > div { grid-template-columns: 1.33fr 1fr 1fr; }
    .lease-options :is(code,span) { grid-column: auto; margin: 0; font-size: 12px; }
    .lease-trace > div { gap: 2px 8px; }
    .lease-row > div { gap: 2px 8px; }
    .lease-history > span { display: block; margin: 3px 0 0; }
    .lease-row code { font-size: 12px; }
  }
  @container lease (width < 312px) {
    .lease button { font-size: 12px; }
    .lease-options > div { grid-template-columns: 1fr 1fr; }
    .lease-options :is(span,code) { grid-column: 1/-1; }
    .lease-scale { font-size: 11px; }
    .lease-live { min-block-size: calc(2lh + 4px); align-content: start; }
    .lease-live span:last-child { flex-basis: 100%; }
  }
  @media (width < 460px) {
    .ms-lesson-intro h1 { font-size: clamp(26px,8.2vw,34px); }
    .ms-lesson-article .ms-deck, .ms-lesson-article .ms-prose p { font-size: 15px; }
    .ms-lesson-article .ms-lesson-prose:first-child { margin-block-start: 14px; }
    .ms-lesson-article .ms-prose .ms-code-line { font-size: 12px; }
    .ms-prose .ms-source-fold summary span { display: block; margin-inline-start: 1.1em; }
    .lease { margin-block: 14px 20px; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .lease-needle, .lease-flag, .lease-remaining { transition: left 180ms ease-out, right 180ms ease-out; }
    @keyframes lease-result { from { transform: translateY(3px); } }
    .lease-row code { animation: lease-result 180ms ease-out; }
  }
  @media (forced-colors: active) {
    .lease, .lease > *, .lease-track { border-color: CanvasText; }
    .lease button { border: 1px solid ButtonText; }
    .lease button:disabled { border: 1px dashed GrayText; color: GrayText; }
    .lease button[data-command="advance"]:enabled, .lease button[aria-pressed=true] {
      forced-color-adjust: none; color: HighlightText; background: Highlight; border-color: Highlight;
    }
    .lease-options button[aria-pressed=true] { outline: 1px solid Canvas; outline-offset: -3px; }
    .lease .lease-options button:focus-visible, .lease button:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
    .lease-remaining, .lease-needle::before, .lease-flag::before, .lease-scale > span::before {
      forced-color-adjust: none; background: CanvasText;
    }
    .lease-needle, .lease-flag, .lease-ghost, .lease-row strong { border-color: CanvasText; }
    .lease-row code { padding-inline-start: 6px; border-inline-start: 3px double CanvasText; }
    .ms-lesson-article :is(code,code *,strong) { text-decoration: none; color: CanvasText; }
  }
 }
}`
