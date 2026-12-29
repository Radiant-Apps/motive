export const styles = `@layer site-components {
@scope ([data-lesson="run-and-observe/overview"]) {
  .ms-lesson-body .ms-lesson-prose { max-inline-size: 900px }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start: clamp(40px, 5vw, 72px) }
  .ms-lesson-prose .ms-prose h2 { max-inline-size: 38ch; font-size: clamp(22px, 2.2vw, 29px) }
  .ms-lesson-prose .ms-prose > section > :is(p,ol,ul) { line-height: 1.6; max-inline-size: 66ch }
  .ms-lesson-prose .ms-prose li + li { margin-block-start: .9em }
  .ms-lesson-prose p a { padding-block: 2px }
  .ms-lesson-article .ms-lesson-prose :is(a,.ms-inline-code), .ms-lesson-article .ms-deck .ms-inline-code {
    overflow-wrap: normal; word-break: normal; box-decoration-break: slice;
  }
  .ms-lesson-prose .ms-source-fold { max-inline-size: 100% }
  .ms-lesson-prose .ms-source-fold summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; overflow-wrap: normal }
  .ms-source-fold summary::before { content: "▸"; color: var(--ms-accent) }
  .ms-lesson-prose .ms-source-fold[open] {
    position: relative;
    & summary {
      position: absolute; z-index: 1; inset: 0 5rem auto 0; min-block-size: 44px;
      background: transparent; border: 0; align-items: center;
    }
    & summary::before { content: "▾" }
    & summary :is(code,span) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%) }
    & figure { margin-block-start: 0 }
    & .ms-code-head { padding-inline-start: 36px }
    & .ms-file { flex-shrink: 1; overflow-wrap: normal }
  }
  .ms-source-fold summary span { margin-inline-start: auto }
  .ms-lesson-prose .ms-prose figure { max-inline-size: none }
  .ms-lesson-prose figure .ms-code-head { flex-wrap: nowrap }
  .ms-lesson-prose figure .ms-code-actions { margin-inline-start: auto }
  .ms-lesson-prose figure .ms-code-scroll pre { inline-size: max-content }
  .ms-lesson-prose figure .ms-source { white-space: pre; overflow-wrap: normal; text-indent: 0; padding-inline-start: 0 }
  .ms-prose .ms-table-scroll { container: roadmap / inline-size }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) {
    min-width: 0; overflow-wrap: normal; word-break: normal; line-height: 1.55; text-wrap: pretty; padding-block: 15px;
  }
  .ms-table-scroll table td:first-child { font-weight: 650; width: 14% }
  .ms-table-scroll table td:nth-child(2) { width: 31% }
  .ms-lesson-prose .ms-table-scroll td a { display: inline; font-weight: 575; text-decoration-thickness: 1px }
  @container roadmap (width >= 680px) {
    .ms-repeated-label { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%) }
  }
  @container roadmap (width < 680px) {
    .ms-table-scroll table:has(td[data-column]):not(:has(thead a)) {
      display: block; font-size: 14px;
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%) }
      & tbody, & tr { display: block }
      & tr { padding-block: 14px; border-block-start: 1px solid var(--ms-hairline) }
      & td[data-column]:nth-child(n) { display: block; width: auto; padding: 3px 0; border: 0 }
      & td[data-column]::before { display: none }
      & td[data-column]:first-child { color: var(--ms-ink-muted); font-size: 13px }
      & td[data-column]:nth-child(2) { font-size: 16px }
    }
  }
  @media (width <= 520px) {
    .ms-lesson-prose .ms-prose .ms-inline-code { font-size: .85em }
    .ms-lesson-prose .ms-source-fold summary { padding-inline: 9px; font-size: 12px; gap: 4px 8px }
  }

  @media (width <= 420px) {
    .ms-pagination { flex-direction: column; align-items: stretch }
    .ms-pagination a { inline-size: 100%; word-break: normal; overflow-wrap: normal }
  }

  .ro-ticket {
    --pad: clamp(12px, 2vw, 21px);
    --line: 1px solid var(--ms-hairline);
    container: ticket / inline-size;
    margin-block: 26px; border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    background: var(--ms-surface); border: var(--line); font: 480 14px/1.5 var(--ms-font);
    font-variant-numeric: tabular-nums; text-wrap: pretty; overflow-wrap: normal;
  }
  .ro-ticket button { min-block-size: 40px; scroll-margin-block-start: calc(var(--ms-header) + 14px); text-wrap: balance; font-weight: 600 }
  .ro-head, .ro-head h3, .ro-resets, .ro-buttons, .ro-events { display: flex; align-items: center; flex-wrap: wrap; gap: 8px }
  .ro-head { padding: 14px var(--pad) 0; justify-content: space-between }
  .ro-head h3 { font-size: 19px; gap: 8px 14px }
  .ro-status {
    color: var(--ms-ok); background: var(--ms-ok-soft); border-radius: 2em;
    padding: 5px 10px; font: 600 13px/1.5 var(--ms-mono); letter-spacing: normal;
  }
  .ro-status:not([data-state]) { color: var(--ms-ink-muted); background: var(--ms-well) }
  .ro-resets button {
    color: var(--ms-ink-muted); font-weight: 550; padding-inline: 12px;
    border: 1px solid var(--ms-border); border-radius: 2em; background: var(--ms-well);
  }
  .ro-buttons { padding: 12px var(--pad) 18px }
  .ro-buttons button {
    background: var(--ms-surface-raised); box-shadow: var(--ms-key-shadow); padding: 7px 14px;
    border: 1px solid var(--ms-border);
  }
  .ro-buttons button:disabled {
    cursor: not-allowed; background: var(--ms-well); box-shadow: none; color: var(--ms-ink-muted);
    border: 1px dashed var(--ms-border); font-weight: 480;
  }
  :scope[data-polarity="dark"] .ro-buttons button:disabled {
    background: color-mix(in srgb, var(--ms-well), black 42%); box-shadow: inset 0 1px 3px #0006;
  }
  .ro-ticket button:enabled:is(:hover,:focus-visible) { color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: var(--ms-accent) }
  .ro-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); background: var(--ms-well); border-block: var(--line) }
  .ro-tabs button { padding: 10px 9px; border-radius: 0; color: var(--ms-ink-muted); gap: 5px }
  .ro-tabs button[aria-selected=true] {
    color: var(--ms-accent); background: var(--ms-accent-subtle);
    box-shadow: inset 0 -3px var(--ms-accent);
  }
  .ro-tabs button:focus-visible, .ro-panel:focus-visible { outline-offset: -3px }
  .ro-panel .ro-buttons { padding-block: 16px 0 }
  .ro-row { display: grid; grid-template-columns: minmax(150px, 26%) minmax(0,1fr); align-items: baseline; gap: 5px 16px; padding-block: 12px; margin-inline: var(--pad) }
  .ro-row + .ro-row, .ro-split + .ro-row { border-block-start: var(--line) }
  .ro-label { color: var(--ms-ink-muted) }
  .ro-value, .ro-ticket :is(code,pre,samp) { font: 500 13px/1.55 var(--ms-mono); font-variant-numeric: tabular-nums }
  .ro-ticket :is(code,pre,samp) { overflow-x: auto; overscroll-behavior-inline: contain; scrollbar-width: thin }
  .ro-row code { display: inline-block; vertical-align: bottom; max-inline-size: 100%; white-space: pre }
  .ro-split {
    display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 18px;
    padding: var(--pad);
  }
  .ro-split > div { display: grid; gap: 8px; align-content: start }
  .ro-split strong { font-weight: 650 }
  .ro-split * + strong { margin-block-start: 10px }
  .ro-split code { color: var(--ms-ink-muted) }
  .ro-split samp, .ro-duty, .ro-checkpoint {
    padding: 12px; border-radius: var(--ms-inner); background: var(--ms-well);
  }
  .ro-split samp, .ro-duty code:first-child { color: var(--ms-accent) }
  .ro-split .ro-duty { display: grid; gap: 5px }
  .ro-duty code { white-space: pre }
  .ro-checkpoint { white-space: pre-wrap; background: var(--ms-code-bg) }
  .ro-events { margin-block-start: 6px; gap: 4px 14px }
  .ro-events span { color: var(--ms-accent) }
  .ro-result { background: var(--ms-accent-subtle); border-block-start: var(--line); border-radius: 0 0 var(--ms-radius) var(--ms-radius) }
  .ro-result .ro-value { color: var(--ms-accent); font-weight: 600 }
  .ro-result:is([data-outcome=Refused],[data-outcome=InstanceEnded]) { background: var(--ms-warn-soft) }
  .ro-result:is([data-outcome=Refused],[data-outcome=InstanceEnded]) .ro-value { color: var(--ms-warn) }
  @container ticket (width < 700px) {
    .ro-row { grid-template-columns: minmax(0,1fr); gap: 2px; padding-block: 9px }
    .ro-split { grid-template-columns: minmax(0,1fr) }
    .ro-panel .ro-buttons button { flex: 1 1 40% }
  }
  @container ticket (width < 490px) {
    .ro-tabs { grid-template-columns: repeat(2, minmax(0,1fr)) }
    .ro-tabs button { padding: 8px 6px; font-size: 12px }
    .ro-tabs button:nth-child(-n+2) { border-block-end: var(--line) }
    .ro-head { gap: 10px }
    .ro-head h3 { font-size: 17px; gap: 8px }
    .ro-resets { inline-size: 100% }
    .ro-resets button { flex: 1; padding-inline: 4px; font-size: 12px }
    .ro-status { font-size: 12px; padding: 4px 8px }
    .ro-buttons { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); padding-block: 6px 12px }
    .ro-buttons button { padding-inline: 5px; font-size: 12.5px; min-block-size: 44px }
    .ro-label { font-size: 13px }
    .ro-value, .ro-ticket :is(code,pre,samp) { font-size: 12px }
  }
}`
