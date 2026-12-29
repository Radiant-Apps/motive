export const styles = `@layer site-components {
 @scope ([data-lesson="recipes/nested-routing"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article .ms-lesson-prose { max-inline-size: 896px; margin-block-start: 1.5rem; }
  .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; }
  .ms-prose > section + section { padding-block-start: 2rem; border-block-start: 1px solid var(--ms-hairline); }
  .ms-prose > p + section { margin-block-start: 2rem; }
  .ms-lesson-prose h2 { font-size: clamp(23px,2.1vw,29px); letter-spacing: -.025em; max-inline-size: 42ch; }
  .ms-lesson-prose .ms-prose :is(p,ol,ul) { max-inline-size: 72ch; font-size: clamp(16px,1.2vw,17px); line-height: 1.56; }
  .ms-prose li + li { margin-block-start: 1em; }
  .ms-prose li::marker { color: var(--ms-accent); font-weight: 620; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-inline-size: 0; overflow-wrap: anywhere; }
  .ms-lesson-prose .ms-table-scroll td:first-child { font-weight: 620; }
  .ms-lesson-prose .ms-prose figure { max-inline-size: none; }
  .nr-instrument {
    --pad: clamp(14px,1.5vw,20px);
    container: nr / inline-size;
    margin-block-start: 1.6rem; background: var(--ms-surface); border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 500 15px/1.5 var(--ms-font); font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere; text-wrap: pretty;
  }
  .nr-instrument :is(button,code,dd,dl,dt,h3) { min-inline-size: 0; margin: 0; }
  .nr-instrument h3 { font: 650 19px/1.28 var(--ms-font); text-wrap: balance; }
  .nr-bar, .nr-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .nr-top { justify-content: space-between; gap: 5px 10px; }
  .nr-heading, .nr-owner, .nr-scenarios, .nr-controls, .nr-lane, .nr-instrument [role=alert] { padding: var(--pad); }
  .nr-heading { justify-content: space-between; flex-wrap: nowrap; padding-block: 12px; }
  .nr-heading button { flex: none; }
  .nr-controls { background: var(--ms-well); display: grid; gap: 12px; }
  .nr-instrument :is(.nr-controls,.nr-owner,.nr-lanes,.nr-scenarios,.nr-pair) { border-block-start: 1px solid var(--ms-hairline); }
  .nr-location code { color: var(--ms-accent); font: 550 15px/1.5 var(--ms-mono); }
  .nr-owner strong { margin-inline-end: 6px; }
  .nr-instrument button {
    font: 565 14px/1.4 var(--ms-font); color: var(--ms-ink); text-wrap: balance;
    min-block-size: 38px; padding: 7px 12px; background: var(--ms-surface-raised);
    border: 1px solid var(--ms-border); border-radius: var(--ms-key); box-shadow: var(--ms-key-shadow);
    scroll-margin-block: calc(var(--ms-header) + 16px) 24px;
  }
  .nr-heading button { color: var(--ms-ink-muted); background: none; box-shadow: none; border-color: transparent; }
  .nr-instrument button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-style: dashed; box-shadow: none; }
  .nr-instrument button:enabled:is(:hover,:focus-visible) { border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .nr-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .nr-instrument button:enabled[aria-pressed=true] { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .nr-instrument button[aria-pressed=false] { padding-inline: 21px; }
  .nr-instrument button[aria-pressed=true]::before { content: "✓" / ""; display: inline-block; inline-size: 18px; flex: none; }
  .nr-instrument :is(dd,.nr-top span) { font: 500 13px/1.55 var(--ms-mono); }
  .nr-instrument dt { color: var(--ms-ink-muted); font: 550 13px/1.5 var(--ms-font); margin-block-end: 3px; }
  .nr-instrument dl { display: grid; gap: 13px; }
  .nr-instrument [data-tone=ok] { color: var(--ms-ok); }
  .nr-instrument [data-tone=error] { color: var(--ms-error); }
  .nr-instrument [data-tone=warn] { color: var(--ms-warn); }
  .nr-lanes,.nr-pair { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .nr-pair,.nr-scenarios { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .nr-lane { min-inline-size: 0; display: flex; flex-direction: column; gap: 18px; }
  .nr-lane .nr-bar { margin-block-start: auto; }
  .nr-lane + .nr-lane { border-inline-start: 1px solid var(--ms-hairline); }
  .nr-lanes .nr-lane button { padding-inline: 9px; font-size: 13px; }
  @container nr (width < 720px) {
    .nr-lanes { grid-template-columns: minmax(0,1fr); }
    .nr-lanes .nr-lane + .nr-lane { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
    .nr-owner strong { flex-basis: 100%; }
  }
  @container nr (width < 670px) {
    .nr-pair,.nr-scenarios { grid-template-columns: minmax(0,1fr); }
    .nr-pair .nr-lane + .nr-lane { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); }
    .nr-owner button { flex: 1 1 100%; }
    .nr-instrument button { min-block-size: 44px; }
    .nr-location code { font-size: 13px; }
  }
  @media (forced-colors: active) {
    .nr-instrument { border-radius: 0; }
    .nr-instrument, .nr-instrument * { forced-color-adjust: none; color: CanvasText !important; background: Canvas; border-color: CanvasText !important; box-shadow: none; }
    .nr-instrument button:enabled, .nr-instrument button:enabled:is(:hover,:focus-visible) { color: CanvasText !important; background: Canvas; outline-color: CanvasText; }
    .nr-instrument button:disabled { color: GrayText !important; background: Canvas; }
    .nr-instrument button:enabled[aria-pressed=true] { color: SelectedItemText !important; background: SelectedItem; }
  }
 }
}`
