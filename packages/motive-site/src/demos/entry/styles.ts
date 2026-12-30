export const styles = `@layer site-components {
 @scope ([data-lesson="actions/entry"]) {
  .ms-lesson-article .ms-lesson-prose { max-inline-size: 896px; margin-block-start: 1.5rem; }
  .ms-prose > section + section { padding-block-start: 2rem; border-block-start: 1px solid var(--ms-hairline); }
  .ms-lesson-prose .ms-prose :is(p,ol,ul) { max-inline-size: 64ch; font-size: clamp(16px,1.2vw,17px); line-height: 1.58; text-wrap: pretty; }
  .ms-lesson-prose .ms-prose .ms-inline-code { box-decoration-break: slice; overflow-wrap: anywhere; }
  .ms-lesson-prose h2 { font-size: clamp(23px,2.1vw,29px); text-wrap: balance; }
  .ms-prose li + li { margin-block-start: 1em; }
  .ms-prose li::marker { color: var(--ms-accent); font-weight: 620; }
  .ms-lesson-prose .ms-prose figure { max-inline-size: none; }
  .ms-lesson-prose figure .ms-source [data-token] { overflow-wrap: normal; }
  .ms-lesson-prose figure .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }
  .en-lab {
    --pad: clamp(14px,1.5vw,20px);
    container: entry / inline-size; margin-block: 1.6rem;
    background: var(--ms-surface); color: var(--ms-ink); border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 500 15px/1.5 var(--ms-font); overflow-wrap: anywhere;
  }
  .en-lab :is(button,h3,dl,dt,dd) { margin: 0; min-inline-size: 0; }
  .en-top { display: flex; align-items: center; gap: 10px; justify-content: space-between; padding: 12px var(--pad); }
  .en-top h3 { font: 600 15px/1.45 var(--ms-mono); text-wrap: balance; }
  .en-lab button {
    display: flex; flex-direction: column; gap: 2px; align-items: center; justify-content: center;
    font: 600 14px/1.35 var(--ms-font); padding: 8px 6px; min-block-size: 40px;
    color: var(--ms-ink); background: var(--ms-surface-raised);
    border: 1px solid var(--ms-border); box-shadow: var(--ms-key-shadow); border-radius: var(--ms-key);
    scroll-margin-block: calc(var(--ms-header) + 16px);
  }
  .en-top button { flex: none; padding-inline: 12px; box-shadow: none; }
  .en-lab small { font: 470 12px/1.4 var(--ms-mono); }
  .en-lab button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-style: dashed; box-shadow: none; opacity: 1; }
  .en-lab button:enabled:is(:hover,:focus-visible) { background: var(--ms-accent-subtle); color: var(--ms-accent); border-color: currentColor; }
  .en-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .en-lab button:enabled:active { background: var(--ms-accent); color: var(--ms-on-accent); box-shadow: none; }
  .en-controls {
    display: grid; grid-template-columns: 1fr 1.6fr 1fr 1.4fr .85fr 1fr 1fr; gap: 8px;
    padding: var(--pad); background: var(--ms-well); border-block: 1px solid var(--ms-hairline);
  }
  [data-explorable=entry-timing] .en-controls { grid-template-columns: 1fr 1fr; }
  .en-lab dl { display: grid; padding: var(--pad); gap: 12px; }
  .en-lab dl + dl { border-block-start: 1px solid var(--ms-hairline); }
  .en-lab dt { color: var(--ms-ink-muted); font: 540 14px/1.45 var(--ms-font); }
  .en-lab dd { font: 530 14px/1.5 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums; }
  .en-lab .en-counts, .en-lab .en-data { grid-template-columns: repeat(3,minmax(0,1fr)); }
  .en-counts dd { color: var(--ms-accent); font-size: 26px; font-weight: 600; }
  .en-lab .en-paths { background: var(--ms-well); }
  .en-paths:last-child { border-radius: 0 0 var(--ms-radius) var(--ms-radius); grid-template-columns: 1fr 1fr; }
  .en-paths dd { color: var(--ms-accent); }
  .en-timeline > div { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .en-timeline dt { display: flex; gap: 12px; align-items: baseline; }
  .en-timeline dt span {
    flex: none; text-align: center; inline-size: 24px; font: 580 13px/22px var(--ms-mono);
    border: 1px solid var(--ms-border); border-radius: 50%; color: var(--ms-ink);
  }
  .en-timeline dd { margin-inline-start: auto; }
  .en-timeline > div:nth-child(2) :is(dt,dd) { color: var(--ms-accent); font-weight: 620; }
  @container entry (width < 790px) {
    .en-controls { grid-template-columns: repeat(4,1fr); }
    .en-controls button:nth-child(7) { grid-column: span 2; }
  }
  @container entry (width < 620px) {
    .en-lab .en-data, .en-paths:last-child { grid-template-columns: 1fr; }
    .en-data > div { display: flex; justify-content: space-between; gap: 8px; }
    .en-data dd { text-align: end; }
    .en-lab :is(dd,dt) { font-size: 13px; }
    .en-lab .en-counts dd { font-size: 22px; }
    .en-counts > div { display: flex; flex-direction: column; justify-content: space-between; }
    .en-controls { grid-template-columns: 1fr 1fr; }
    .en-lab .en-timeline > div { display: grid; gap: 0; }
    .en-timeline dd { margin-inline-start: 36px; }
    .en-lab dl { gap: 9px; }
  }
  @media (forced-colors: active) {
    .en-lab button:enabled { border-color: ButtonText; }
    .en-lab button:disabled { color: GrayText; border-color: GrayText; }
    .en-lab button:focus-visible { outline-color: Highlight; }
  }
  @media (prefers-reduced-motion: reduce) {
    .en-lab button { transition: none; }
  }
 }
}`
