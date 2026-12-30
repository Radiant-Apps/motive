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
  .vs-lab {
    container: voucher / inline-size; --pad: clamp(14px, 2.6cqi, 24px);
    margin-block: 24px; border-radius: var(--ms-radius); border: 1px solid var(--ms-border);
    background: var(--ms-surface); color: var(--ms-ink); box-shadow: var(--ms-shadow);
    font: 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .vs-lab * { min-inline-size: 0; }
  .vs-lab :is(h3,dl,dd) { margin: 0; }
  .vs-lab h3 { font-size: clamp(18px, 2.4cqi, 21px); }
  .vs-head, .vs-actions, .vs-policy, .vs-delivery, .vs-delivery > div { display: flex; gap: 8px; align-items: center; }
  .vs-head { padding: 14px var(--pad); justify-content: space-between; }
  .vs-lab button {
    min-block-size: 40px; padding: 7px 13px; border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-inner);
    color: var(--ms-ink); background: var(--ms-surface-raised); font: 570 14px/1.35 var(--ms-font);
    cursor: pointer; scroll-margin-block: calc(var(--ms-header) + 12px) 12px; text-wrap: balance;
  }
  .vs-lab button:disabled { color: var(--ms-ink-muted); background: var(--ms-well); border-style: dashed; cursor: default; }
  .vs-lab button:is([aria-pressed=true],[data-command=redeem]:enabled) {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .vs-lab button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; }
  .vs-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  @media (prefers-reduced-motion:no-preference) {
    .vs-lab button:active:enabled { transform: translateY(1px); }
  }
  .vs-head button { flex: none; }
  .vs-policy, .vs-actions { padding: 0 var(--pad) 14px; flex-wrap: wrap; }
  .vs-actions button { flex: auto; }
  .vs-policy button, .vs-lab code, .vs-record dd { font: 540 13px/1.5 var(--ms-mono); }
  .vs-policy button { flex: auto; }
  .vs-lab :is(.vs-record,.vs-counts,.vs-stores) {
    display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px;
    padding: 16px var(--pad); border-block-start: 1px solid var(--ms-border);
  }
  .vs-lab .vs-record { grid-template-columns: 1fr 1.25fr; gap: 13px 24px; }
  .vs-record > div { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
  .vs-record dd { text-align: end; }
  .vs-record dt, .vs-counts dt, .vs-stores span { color: var(--ms-ink-muted); font-size: 13px; }
  .vs-lab .vs-counts { background: var(--ms-well); }
  .vs-counts > div { display: flex; flex-direction: column-reverse; justify-content: end; }
  .vs-counts dd { font: 600 26px/1.35 var(--ms-mono); color: var(--ms-accent); }
  .vs-summary { padding: 13px var(--pad); min-block-size: calc(2lh + 26px); border-block-start: 1px solid var(--ms-border); }
  .vs-queue { padding: 0 var(--pad) 8px; }
  .vs-delivery { padding-block: 8px; border-block-start: 1px solid var(--ms-hairline); gap: 16px; }
  .vs-delivery code { color: var(--ms-accent); }
  .vs-delivery > div { margin-inline-start: auto; }
  .vs-delivery button { min-inline-size: 104px; }
  .vs-lab .vs-stores { grid-template-columns: 2fr 3fr; }
  .vs-stores > div { display: grid; gap: 4px; align-content: start; }
  .vs-stores strong { font-size: 20px; }
  .vs-stores > div[data-diff=true] strong { color: var(--ms-error); }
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
    .vs-lab .vs-policy { display: grid; grid-template-columns: 1fr; }
    .vs-lab .vs-record { grid-template-columns: 1fr 1fr; gap: 10px; }
    .vs-record > div { display: block; }
    .vs-record :is(dt,dd) { font-size: 12px; }
    .vs-record > div:nth-last-child(-n+2) dd { min-block-size: 2lh; }
    .vs-lab .vs-counts, .vs-lab .vs-stores { grid-template-columns: 1fr; gap: 8px; }
    .vs-counts > div { flex-direction: row; justify-content: space-between; align-items: center; gap: 8px; }
    .vs-counts dt { min-block-size: 0; }
    .vs-counts dd { font-size: 18px; }
    .vs-delivery { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; }
    .vs-delivery > div { grid-column: 2; grid-row: 1 / span 2; }
    .vs-delivery:has([data-command=hold]) > div { grid-column: 1 / -1; grid-row: 2; inline-size: 100%; margin-block-start: 5px; }
    .vs-delivery:has([data-command=hold]) { grid-template-columns: auto 1fr; }
    .vs-delivery > strong { font-size: 13px; }
    .vs-lab .vs-delivery button { min-inline-size: 86px; }
    .vs-lab :is(.vs-stores,.vs-counts) { padding-block: 11px; }
    .vs-stores > div { gap: 2px; }
    .vs-delivery button { flex: 1; }
    .vs-summary { min-block-size: calc(4lh + 26px); }
    .vs-stores code:last-child { min-block-size: 2lh; font-size: 12px; }
    .vs-stores span { min-block-size: 1lh; }
    [data-explorable=settlement-cell] .vs-summary { min-block-size: calc(3lh + 22px); padding-block: 11px; }
  }
  @media (forced-colors:active) {
    .vs-lab { --ms-accent: CanvasText; --ms-on-accent: Canvas; --ms-ink-muted: CanvasText; --ms-error: CanvasText; }
    .vs-lab, .vs-lab :is(.vs-record,.vs-counts,.vs-stores,.vs-summary,.vs-delivery) { border-color: CanvasText; }
    .vs-lab button { border-color: ButtonText; }
    .vs-lab button:disabled { border-color: GrayText; }
    .vs-lab button[aria-pressed=true] { outline: 2px solid ButtonText; outline-offset: -4px; text-decoration: underline; }
    .vs-lab button:focus-visible { outline-color: CanvasText; }
  }
}
`
