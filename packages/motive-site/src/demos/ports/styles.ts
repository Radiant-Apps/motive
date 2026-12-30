export const styles = `
@scope ([data-lesson="child-charts/ports"]) {
  .ms-lesson-article { --ms-measure: 64ch; font-variant-numeric: tabular-nums lining-nums; }
  .ms-lesson-article .ms-deck, .ms-prose > section > :is(p,ul) {
    max-inline-size: var(--ms-measure); line-height: 1.62; text-wrap: pretty;
  }
  .ms-lesson-prose .ms-prose, .ms-pagination { max-inline-size: 59rem; }
  .ms-prose h2 { line-height: 1.24; text-wrap: balance; max-inline-size: 48ch; }
  .ms-prose li + li { margin-block-start: .8em; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(.ms-table-scroll,figure) { max-inline-size: 100%; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0,1fr); }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-inline-size: 0; line-height: 1.5; overflow-wrap: anywhere; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); }
  .ms-table-scroll th:first-child { width: 38%; }
  .ms-table-scroll th:last-child { width: 30%; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; font-size: .92em; }
  .ms-prose #beat-1 { padding: 0; border: none; scroll-margin-top: calc(var(--ms-header) + 18px); }

  .pt-lab {
    container: ports / inline-size; --pad: clamp(14px, 2.5cqi, 24px); margin-block: 26px;
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow); border: 1px solid var(--ms-border);
    background: var(--ms-surface); color: var(--ms-ink);
    font: 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .pt-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .pt-lab :is(h3,h4,dl,dd) { margin: 0; }
  .pt-lab h3 { font-size: clamp(17px, 2.5cqi, 21px); line-height: 1.25; text-wrap: balance; }
  .pt-lab :is(code,dd,.pt-row strong,.pt-row span:first-child) {
    font: 500 13px/1.55 var(--ms-mono); font-variant-ligatures: none; font-variant-numeric: tabular-nums lining-nums;
  }
  .pt-head, .pt-layers, .pt-caption { display: flex; align-items: center; gap: 8px; }
  .pt-caption, .pt-head { justify-content: space-between; }
  .pt-head, .pt-loading, .pt-lab [role=alert] { padding: 16px var(--pad); }
  .pt-lab button {
    font: 560 14px/1.35 var(--ms-font); min-block-size: 40px; min-inline-size: 36px; padding: 7px 12px;
    background: var(--ms-surface-raised); color: var(--ms-ink); border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-inner); text-wrap: balance; cursor: pointer;
    scroll-margin-block: calc(var(--ms-header) + 14px) 14px;
  }
  .pt-head button { flex: none; color: var(--ms-accent); }
  .pt-lab button:enabled:hover { border-color: var(--ms-accent); color: var(--ms-accent); text-decoration: underline; text-underline-offset: 3px; }
  .pt-lab button[aria-pressed=true] {
    color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor;
    box-shadow: inset 0 0 0 1px currentColor; font-weight: 680;
  }
  .pt-lab button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-color: var(--ms-border); cursor: default; }
  :scope:where([data-polarity=dark]) .pt-lab button:disabled {
    background: var(--ms-canvas); border-color: var(--ms-hairline); color: var(--ms-border);
  }
  .pt-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .pt-layers { flex-wrap: wrap; padding: 0 var(--pad) 12px; }
  .pt-layers strong { margin-inline-end: 8px; }
  .pt-orders, .pt-probes, .pt-stats { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; }
  .pt-probes { padding: 0 var(--pad) var(--pad); }
  .pt-orders { margin-inline: var(--pad); padding: 14px 0; border-block-start: 1px solid var(--ms-hairline); }
  .pt-stats, .pt-result .pt-example {
    padding: 14px var(--pad); background: var(--ms-well); border-block: 1px solid var(--ms-hairline);
  }
  .pt-stats { grid-template-columns: 1fr 1.3fr 1fr; }
  .pt-lab dt, .pt-caption span, .pt-row span { font-size: 13px; color: var(--ms-ink-muted); }
  .pt-stats dd { margin-block-start: 4px; }
  .pt-stats > div:first-child dd { font-weight: 680; color: var(--ms-accent); }
  .pt-stats > div:last-child dd { display: flex; flex-wrap: wrap; gap: 4px; }
  .pt-closed, .pt-runtime h4 span {
    color: var(--ms-ok); background: var(--ms-ok-soft); font-weight: 650;
    padding: 1px 7px; border-radius: 6px;
  }
  .pt-log { padding: 6px var(--pad) 12px; }
  .pt-caption { padding-block: 10px; }
  .pt-row, .pt-result dl > div { display: grid; align-items: baseline; gap: 12px; padding-block: 8px; }
  .pt-row { grid-template-columns: 3ch 1fr 1fr 2fr; border-block-start: 1px solid var(--ms-hairline); }
  .pt-row strong { color: var(--ms-accent); }
  .pt-row[data-stage=accepted] strong { color: var(--ms-ok); }
  .pt-result h4 { display: flex; gap: 8px; align-items: center; font-size: 15px; letter-spacing: normal; line-height: 1.5; }
  .pt-runtime h4 span { font-size: 12px; }
  .pt-runtime { padding: 14px var(--pad); }
  :scope[data-polarity=dark] .pt-example { background: var(--ms-surface-raised); }
  .pt-result dl > div:last-child { padding-block-end: 0; }
  .pt-example code { white-space: normal; word-break: normal; overflow-wrap: normal; }
  .pt-result dl > div { grid-template-columns: 10rem 1fr; }
  .pt-result dl > div + div { border-block-start: 1px solid var(--ms-hairline); }
  .pt-runtime dl > div:last-child dd { color: var(--ms-error); font-weight: 650; }
  @container ports (width < 640px) {
    .pt-layers { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .pt-layers strong { grid-column: 1 / -1; }
    .pt-orders { padding-block: 16px; }
    .pt-stats > div:last-child dd { justify-content: end; }
    .pt-lab button { font-size: 13px; padding-inline: 8px; }
    .pt-stats,.pt-probes,.pt-result dl > div { grid-template-columns: 1fr; }
    .pt-stats > div { display:flex; justify-content:space-between; gap: 8px; align-items:baseline; }
    .pt-stats dt { flex:none; }
    .pt-stats dd { margin: 0; text-align: end; }
    .pt-result dl > div { gap: 2px; }
    .pt-row { grid-template-columns: 3ch 1fr auto; gap: 2px 6px; }
    .pt-row code { grid-column: 2 / -1; }
  }
  @media (forced-colors:active) {
    .pt-lab { --ms-accent: CanvasText; --ms-error: CanvasText; --ms-ok: CanvasText; }
    .pt-lab button, .pt-lab button:enabled:hover {
      color: ButtonText; background: ButtonFace; border: 1px solid ButtonText;
    }
    .pt-lab button[aria-pressed=true], .pt-lab button[aria-pressed=true]:enabled:hover {
      forced-color-adjust: none; color: HighlightText; background: Highlight; text-decoration: underline;
    }
    .pt-closed, .pt-runtime h4 span { border: 1px solid CanvasText; }
    .pt-lab button:focus-visible { outline: 3px solid ButtonText; outline-offset: 2px; }
    :scope .pt-lab button:disabled { color: GrayText; border-color: GrayText; }
  }
  @media (prefers-reduced-motion:reduce) {
    .pt-lab * { animation: none; transition: none; }
  }
}
`
