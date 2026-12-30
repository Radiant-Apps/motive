export const styles = `
@scope ([data-lesson="capacity-and-settlement/resource-settlement-and-retention"]) {
  .ms-lesson-article { --ms-measure: 65ch; }
  .ms-lesson-prose .ms-prose, .ms-pagination { max-inline-size: 58rem; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ol,ul) { max-inline-size: var(--ms-measure); line-height: 1.6; }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.25; }
  .ms-prose :is(.ms-table-scroll,figure) { max-inline-size: 100%; }
  .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content; }
  .ms-lesson-prose figure .ms-code-line { padding-inline-end: 10px; }
  .ms-lesson-prose figure .ms-source { white-space: pre; overflow-wrap: normal; }
  .ms-prose .ms-inline-code { white-space: normal; }
  .ms-prose > section[id^="beat-"] { margin: 0; padding: 0; border: none; scroll-margin-block-start: calc(var(--ms-header) + 12px); }
  .ms-prose > section[id^="beat-"] + section { margin-block-start: 0; }
  .ms-table-scroll :is(td,th) { line-height: 1.55; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; font-size: .93em; }
  @media (width >= 560px) {
    .ms-table-scroll :is(td,th), .ms-table-scroll td .ms-inline-code { overflow-wrap: normal; word-break: normal; }
    .ms-table-scroll td .ms-inline-code { display: inline-block; white-space: nowrap; }
    .ms-table-scroll td .ms-inline-code wbr { display: none; }
    .ms-table-scroll th:first-child { width: 25%; }
  }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .vs-lab {
    container: voucher / inline-size; --pad: clamp(14px, 2.6cqi, 24px);
    --band: light-dark(var(--ms-well),var(--ms-surface-raised));
    margin-block: 24px; border-radius: var(--ms-radius); border: 1px solid var(--ms-border);
    background: var(--ms-surface); color: var(--ms-ink); box-shadow: var(--ms-shadow);
    font: 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .vs-lab * { min-inline-size: 0; }
  .vs-lab :is(h3,dl,dd) { margin: 0; }
  .vs-lab h3 { font-size: clamp(18px, 2.4cqi, 21px); }
  .vs-head, .vs-actions, .vs-policy, .vs-delivery, .vs-boundary, .vs-balance { display: flex; gap: 8px; align-items: center; }
  .vs-head { padding: 14px var(--pad); justify-content: space-between; }
  .vs-lab button {
    min-block-size: 40px; padding: 7px 13px; border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-inner);
    color: var(--ms-ink); background: var(--ms-surface-raised); font: 570 14px/1.35 var(--ms-font);
    cursor: pointer; scroll-margin-block: calc(var(--ms-header) + 12px) 12px; text-wrap: balance;
  }
  .vs-lab button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); border-style: dashed; cursor: default; }
  .vs-actions button:is([data-command=redeem],[data-command=confirm]):enabled {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .vs-lab button:enabled:hover:not([aria-pressed]) { text-decoration: underline; text-underline-offset: 3px; }
  .vs-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; z-index: 1; }
  @media (prefers-reduced-motion:no-preference) {
    .vs-actions button:active:enabled { transform: translateY(1px); }
  }
  .vs-head button { flex: none; }
  .vs-policy { gap: 0; margin: 0 var(--pad) 16px; inline-size: fit-content; }
  .vs-policy button, .vs-lab code, .vs-record dd { font: 540 13px/1.5 var(--ms-mono); }
  .vs-policy button { min-block-size: 36px; padding: 6px 11px; background: var(--band); }
  .vs-policy button:first-child { border-start-end-radius: 0; border-end-end-radius: 0; }
  .vs-policy button:last-child { border-start-start-radius: 0; border-end-start-radius: 0; margin-inline-start: -1px; }
  .vs-policy button[aria-pressed=true] {
    background: var(--ms-accent-soft); color: var(--ms-accent); border-color: currentColor;
    box-shadow: inset 0 0 0 1px currentColor; font-weight: 650; position: relative;
  }
  .vs-policy button[aria-pressed=false]:hover { color: var(--ms-accent); }
  .vs-actions { padding: 0 var(--pad) 16px; }
  .vs-actions button { flex: auto; }
  .vs-boundary {
    padding: 10px var(--pad); justify-content: space-between; background: var(--band);
    border-block: 1px solid var(--ms-hairline); border-block-start-width: 2px; font-size: 13px;
  }
  .vs-boundary[data-receipt=Publishing] { background: var(--ms-warn-soft); color: var(--ms-warn); border-block-start-color: currentColor; }
  .vs-boundary[data-receipt=Published] { background: var(--ms-ok-soft); color: var(--ms-ok); border-block-start-color: currentColor; }
  .vs-lab :is(.vs-record,.vs-counts,.vs-stores) {
    display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px;
    padding: 16px var(--pad);
  }
  .vs-lab .vs-record { grid-template-columns: 1fr 1.15fr; gap: 12px 28px; }
  .vs-record > div { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
  .vs-record dd { text-align: end; }
  .vs-record dt, .vs-counts dt, .vs-stores span, .vs-delivery span { color: var(--ms-ink-muted); font-size: 13px; }
  .vs-record :is([data-value=Consumed],[data-value=Publishing]) { color: var(--ms-warn); font-weight: 650; }
  .vs-record :is([data-value=Failed],[data-value=Cancelled]) { color: var(--ms-error); font-weight: 650; }
  .vs-record :is([data-value=Redeemed],[data-value=Published],[data-value=Succeeded]), .vs-delivery [data-delivered=true] { color: var(--ms-ok); font-weight: 650; }
  .vs-lab :is(.vs-counts,.vs-stores) { background: var(--band); border-block: 1px solid var(--ms-hairline); }
  .vs-counts > div { display: flex; flex-direction: column-reverse; justify-content: end; }
  .vs-counts dd { font: 600 26px/1.35 var(--ms-mono); color: var(--ms-accent); }
  .vs-summary { padding: 12px var(--pad); min-block-size: calc(2lh + 24px); }
  @container voucher (width >= 640px) {
    .vs-summary { min-block-size: calc(1.5lh + 24px); }
  }
  .vs-note { padding: 10px var(--pad); border-block-start: 1px solid var(--ms-hairline); color: var(--ms-ink-muted); font-size: 12px; text-wrap: pretty; }
  .vs-cue { padding: 0 var(--pad) 12px; text-wrap: pretty; }
  .vs-queue { padding: 0 var(--pad) 8px; }
  .vs-delivery { padding-block: 8px; border-block-start: 1px solid var(--ms-hairline); gap: 16px; }
  .vs-delivery code { color: var(--ms-accent); }
  .vs-delivery span { margin-inline-start: auto; }
  .vs-delivery button { min-inline-size: 104px; }
  .vs-lab .vs-stores { grid-template-columns: 2fr 3fr; gap: 20px; }
  .vs-stores > div { display: grid; gap: 4px; align-content: start; }
  .vs-stores > div + div { border-inline-start: 1px solid var(--ms-border); padding-inline-start: 20px; }
  .vs-balance { flex-wrap: wrap; }
  .vs-balance strong { font-size: 20px; }
  .vs-balance span { border: 1px solid currentColor; border-radius: 1em; padding: 1px 8px; font: 640 12px/1.4 var(--ms-font); }
  .vs-balance .vs-stale { color: var(--ms-error); background: var(--ms-error-soft); }
  .vs-balance .vs-protected { color: var(--ms-ok); background: var(--ms-ok-soft); }
  .vs-stores code:last-child { min-block-size: 2lh; overflow-wrap: anywhere; }
  @container voucher (width < 740px) {
    .vs-record > div { display: grid; }
    .vs-record dd { text-align: start; }
    .vs-actions { display: grid; grid-template-columns: 1fr 1fr; }
    .vs-actions button:first-child { grid-column: 1 / -1; }
    .vs-counts dt { min-block-size: 2lh; }
  }
  @container voucher (width < 560px) {
    .vs-lab button { font-size: 13px; padding-inline: 7px; min-block-size: 42px; }
    .vs-head { padding-block: 10px; }
    .vs-actions { padding-block-end: 12px; }
    .vs-lab .vs-policy { display: grid; inline-size: auto; margin-block-end: 12px; }
    .vs-lab .vs-policy button { min-block-size: 36px; }
    .vs-policy button:first-child { border-radius: var(--ms-inner) var(--ms-inner) 0 0; }
    .vs-policy button:last-child { border-radius: 0 0 var(--ms-inner) var(--ms-inner); margin: -1px 0 0; }
    .vs-boundary { display: grid; gap: 1px; padding-block: 8px; }
    .vs-lab .vs-record { grid-template-columns: 1fr 1fr; gap: 8px; padding-block: 12px; }
    .vs-record > div { display: block; }
    .vs-record :is(dt,dd) { font-size: 12px; }
    .vs-lab .vs-counts, .vs-lab .vs-stores { grid-template-columns: 1fr; gap: 6px; }
    .vs-counts > div { flex-direction: row; justify-content: space-between; align-items: center; gap: 8px; }
    .vs-counts dt { min-block-size: 0; }
    .vs-counts dd { font-size: 18px; }
    .vs-delivery { display: grid; grid-template-columns: auto 1fr auto; gap: 2px 8px; }
    .vs-delivery span { grid-column: 2; grid-row: 1; margin: 0; font-size: 12px; }
    .vs-delivery strong { grid-column: 1 / 3; font-size: 13px; }
    .vs-lab .vs-delivery button { grid-column: 3; grid-row: 1 / 3; min-inline-size: 86px; }
    .vs-lab :is(.vs-stores,.vs-counts) { padding-block: 11px; }
    .vs-stores > div { gap: 2px; }
    .vs-stores > div + div { border-inline-start: none; border-block-start: 1px solid var(--ms-border); padding: 10px 0 0; }
    .vs-summary { min-block-size: calc(3lh + 16px); padding-block: 8px; }
    .vs-stores + .vs-summary { min-block-size: calc(2.5lh + 16px); }
    .vs-stores code:last-child { min-block-size: 2lh; font-size: 12px; }
  }
  @media (forced-colors:active) {
    .vs-lab { --ms-accent: CanvasText; --ms-on-accent: Canvas; --ms-ink-muted: CanvasText; }
    .vs-lab, .vs-lab :is(.vs-boundary,.vs-counts,.vs-stores,.vs-note,.vs-delivery) { border-color: CanvasText; }
    .vs-lab button { border-color: ButtonText; }
    .vs-lab button:disabled { forced-color-adjust: none; background: Canvas; color: GrayText; border-color: GrayText; }
    .vs-policy button[aria-pressed=true] { forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight; box-shadow: none; text-decoration: none; }
    .vs-lab button:focus-visible { outline-color: CanvasText; }
  }
}
`
