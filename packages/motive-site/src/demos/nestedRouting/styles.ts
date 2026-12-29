export const styles = `@layer site-components {
 @scope ([data-lesson="recipes/nested-routing"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article .ms-lesson-prose { max-inline-size: 896px; margin-block-start: 1.5rem; }
  .ms-prose :is(p,li) a { display: inline; padding-block: 3px; text-underline-offset: 3px; box-decoration-break: clone; overflow-wrap: normal; }
  .ms-prose > section + section { padding-block-start: 2rem; border-block-start: 1px solid var(--ms-hairline); }
  .ms-lesson-prose .ms-prose .ms-inline-code { overflow-wrap: normal; word-break: normal; }
  .ms-lesson-prose h2 { font-size: clamp(23px,2.1vw,29px); letter-spacing: -.025em; max-inline-size: 42ch; }
  .ms-lesson-prose .ms-prose :is(p,ol,ul) { max-inline-size: 66ch; font-size: clamp(16px,1.2vw,17px); line-height: 1.56; }
  .ms-lesson-prose .ms-prose .ms-inline-code:not(:has(wbr)) { white-space: nowrap; }
  .ms-lesson-prose figure .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }
  .ms-lesson-prose figure .ms-source [data-token] { overflow-wrap: normal; }
  .ms-prose li + li { margin-block-start: 1em; }
  .ms-prose li::marker { color: var(--ms-accent); font-weight: 620; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-inline-size: 0; overflow-wrap: break-word; }
  .ms-lesson-prose .ms-prose .ms-table-scroll { max-inline-size: none; }
  .ms-lesson-prose .ms-table-scroll td:first-child { font-weight: 620; }
  .ms-lesson-prose .ms-prose figure { max-inline-size: none; }
  .nr-instrument {
    --pad: clamp(14px,1.5vw,20px);
    container: nr / inline-size;
    margin-block-start: 1.6rem; background: var(--ms-surface); border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 500 15px/1.5 var(--ms-font); font-variant-numeric: tabular-nums;
    overflow-wrap: normal; text-wrap: pretty;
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
  .nr-heading button { color: var(--ms-ink-muted); background: none; box-shadow: none; border-color: var(--ms-hairline); }
  .nr-instrument button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-style: dashed; box-shadow: none; }
  .nr-instrument button:enabled:is(:hover,:focus-visible,[aria-current=page]) { border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .nr-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 3px; }
  .nr-instrument button:enabled[aria-pressed=true] { background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent); }
  .nr-instrument button[aria-pressed] { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
  .nr-instrument button[aria-pressed=false] { padding-inline: 21px; }
  .nr-instrument button[aria-pressed=true]::before { content: "✓" / ""; display: inline-block; inline-size: 12px; flex: none; }
  .nr-instrument dd { text-wrap: balance; }
  .nr-html { display: inline-block; }
  .nr-instrument :is(dd,.nr-top span) { font: 500 13px/1.55 var(--ms-mono); }
  .nr-instrument dt { color: var(--ms-ink-muted); font: 550 13px/1.5 var(--ms-font); margin-block-end: 3px; }
  .nr-instrument dl { display: grid; gap: 13px; }
  .nr-summary { padding: 10px var(--pad); border-block-start: 1px solid var(--ms-hairline); background: var(--ms-well); font-size: 14px; }
  .nr-caption { padding: 9px var(--pad); color: var(--ms-ink-muted); font-size: 13px; }
  .nr-instrument [data-tone=neutral] { color: var(--ms-ink-muted); }
  .nr-instrument [data-tone=ok] { color: var(--ms-ok); }
  .nr-instrument [data-tone=error] { color: var(--ms-error); }
  .nr-instrument [data-tone=warn] { color: var(--ms-warn); }
  .nr-lanes,.nr-pair { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .nr-pair,.nr-scenarios { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .nr-lane { min-inline-size: 0; display: flex; flex-direction: column; gap: 18px; }
  .nr-lane .nr-bar { margin-block-start: auto; }
  .nr-lane + .nr-lane { border-inline-start: 1px solid var(--ms-hairline); }
  .nr-lanes .nr-lane button { padding-inline: 6px; font-size: 13px; }
  @container nr (width >= 720px) {
    .nr-lanes .nr-lane { padding-inline: 14px; gap: 12px; }
    .nr-lanes .nr-bar { gap: 5px; }
    .nr-controls,.nr-owner { padding-block: 12px; }
    .nr-controls { gap: 8px; }
  }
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
    .nr-location code { color: CanvasText; }
    .nr-instrument button:enabled { color: ButtonText; background: ButtonFace; border-color: ButtonText; }
    .nr-instrument button:disabled { color: GrayText; border-color: GrayText; background: ButtonFace; }
    .nr-instrument button:enabled:is([aria-pressed=true],[aria-current=page]) {
      forced-color-adjust: none; background: SelectedItem; color: SelectedItemText; border-color: Highlight; box-shadow: none;
    }
    .nr-instrument button:enabled:is(:hover,:focus-visible) { border-color: Highlight; outline: 2px solid Highlight; outline-offset: 3px; }
  }
 }
}`
