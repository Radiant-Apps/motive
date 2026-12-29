export const styles = `@layer site-components {
 @scope ([data-lesson="data-and-queries/query-option"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  @media (560px < width < 1024px) {
    .ms-lesson-intro h1 { grid-column: 1; }
    .ms-lesson-context { grid-column: 2; grid-row: 1; align-self: center; }
  }
  @media (width <= 560px) {
    .ms-lesson-context { grid-column: 1 / -1; grid-row: auto; justify-self: start; margin-block-start: 4px; }
  }
  .ms-lesson-article .ms-lesson-prose,
  .ms-lesson-prose .ms-prose :is(figure, .ms-source-fold, .ms-table-scroll) {
    max-inline-size: max(60rem, 960px);
  }
  .ms-lesson-prose .ms-prose > section > :is(p,ul) { max-inline-size: 64ch; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-prose .ms-prose h2 { font-size: clamp(22px, 2vw, 28px); line-height: 1.2; }
  .ms-lesson-prose .ms-prose > section > h3 { margin-block: 22px 8px; font-size: clamp(16px, 1.3vw, 18px); }
  .ms-lesson-prose .ms-prose h2 + h3 { margin-block-start: 14px; }
  .ms-lesson-prose .ms-inline-code { padding-inline: .15em; box-decoration-break: slice; }
  .ms-lesson-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-width: 0; overflow-wrap: anywhere; }
  .ms-source-fold summary, .ms-lesson-prose .ms-copy { min-block-size: 38px; }
  .qo-lab {
    container: qo / inline-size; margin-block: 20px 28px;
    background: var(--ms-surface); border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 480 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums;
    text-wrap: wrap; overflow-wrap: break-word;
  }
  .qo-lab > * { --pad: clamp(12px, 2cqi, 20px); }
  .ms-prose .qo-lab :is(ul,li,h3,pre) { margin: 0; padding: 0; list-style: none; max-inline-size: none; }
  .ms-prose .qo-lab h3 { font: 630 16px/1.4 var(--ms-font); }
  .qo-bar, .qo-steps, .qo-lenses, .qo-live h3 { display: flex; align-items: center; gap: 8px; }
  .qo-bar { flex-wrap: wrap; padding: 14px var(--pad); gap: 10px 18px; }
  .qo-bar > button { margin-inline-start: auto; }
  .qo-steps { flex-wrap: wrap; }
  .qo-lab button {
    min-block-size: 40px; border-radius: var(--ms-key); border: 1px solid var(--ms-border);
    padding: 6px 10px; background: var(--ms-surface-raised); color: var(--ms-ink);
    font: 575 13px/1.4 var(--ms-font); scroll-margin-block-start: calc(var(--ms-header) + 16px);
  }
  .qo-steps button { font-family: var(--ms-mono); }
  .qo-lab button:hover { border-color: var(--ms-accent); background: var(--ms-accent-subtle); color: var(--ms-accent); }
  .qo-lab button:where([data-command])[aria-pressed="true"] {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
    font-weight: 670;
  }
  .qo-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .qo-cases {
    display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); background: var(--ms-well);
    border-block: 1px solid var(--ms-hairline);
  }
  .ms-prose .qo-cases li {
    display: flex; gap: 12px; align-items: center; color: var(--ms-ink-muted);
    padding: 14px var(--pad); border-block-end: 3px solid transparent;
  }
  .qo-cases li + li { border-inline-start: 1px solid var(--ms-hairline); }
  .qo-cases strong { display: block; color: var(--ms-ink); font: 620 clamp(14px,1.75cqi,17px)/1.6 var(--ms-mono); }
  .qo-cases li div span { font-size: 13px; }
  .qo-cases small { font-size: 12px; font-weight: 600; margin-inline-start: auto; white-space: nowrap; }
  .ms-prose .qo-cases li[aria-current] { background: var(--ms-accent-subtle); color: var(--ms-ink); border-block-end-color: var(--ms-accent); }
  .qo-cases [aria-current] :is(strong,small,.qo-symbol) { color: var(--ms-accent); }
  .qo-symbol, .qo-symbol span {
    display: grid; place-items: center; flex: none; inline-size: 32px; aspect-ratio: 1;
    border: 2px solid; border-radius: 9px;
  }
  .qo-symbol span { inline-size: 16px; border-radius: 4px; }
  [data-case="some-none"] .qo-symbol span, [data-case="none"] .qo-symbol { border-style: dashed; }
  [data-case="some-some"] .qo-symbol span { background: currentColor; }
  [data-case="none"] .qo-symbol span { display: none; }
  .qo-pair { display: grid; grid-template-columns: minmax(0,.92fr) minmax(0,1.08fr); }
  .qo-live, .qo-query { padding: var(--pad); min-inline-size: 0; }
  .qo-live h3 span {
    color: var(--ms-ink-muted); background: var(--ms-well); border: 1px solid var(--ms-hairline);
    padding: 2px 8px; border-radius: 99px; font: 550 12px/1.4 var(--ms-mono);
  }
  .qo-live h3 span::before {
    content: ""; display: inline-block; inline-size: 8px; aspect-ratio: 1; margin-inline-end: 6px;
    border-radius: 50%; border: 1px solid var(--ms-ok); background: var(--ms-ok);
  }
  .qo-live [data-status="Done"]::before { border-radius: 2px; border-color: currentColor; background: transparent; }
  .ms-prose .qo-live ul { margin-block-start: 9px; font: 510 13px/1.55 var(--ms-mono); }
  .ms-prose .qo-live .qo-tree { margin-block-end: 16px; min-block-size: 5lh; }
  .ms-prose .qo-tree li { position: relative; padding-block: .22lh; }
  .ms-prose .qo-tree li + li { margin-inline-start: 22px; }
  .ms-prose .qo-tree li:nth-child(3) { margin-inline-start: 44px; }
  .qo-tree li + li::before {
    position: absolute; content: ""; inset: -.25lh auto auto -16px; inline-size: 11px;
    block-size: 1lh; border-inline-start: 1px solid; border-block-end: 1px solid;
    border-end-start-radius: 5px; color: var(--ms-border);
  }
  .qo-tree strong { color: var(--ms-accent); font-weight: 620; }
  .qo-tree span { margin-inline-start: 10px; }
  .qo-results button {
    display: grid; grid-template-columns: minmax(0,1fr); gap: 1px; inline-size: 100%; text-align: start; font: inherit;
    border: 0; border-inline-start: 3px solid transparent; border-radius: 0; background: transparent;
  }
  .qo-results span { color: var(--ms-ink-muted); font-size: 12px; text-decoration: underline; text-underline-offset: 3px; }
  .qo-results button[aria-pressed="true"] { border-inline-start-color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .qo-results :is([aria-pressed="true"],button:hover) span { color: var(--ms-accent); }
  .qo-lab code { font: 560 13px/1.6 var(--ms-mono); font-variant-ligatures: none; }
  .qo-query {
    display: flex; flex-direction: column; gap: 15px; background: var(--ms-well);
    border-inline-start: 1px solid var(--ms-hairline); border-end-end-radius: var(--ms-radius);
  }
  .qo-lenses { gap: 4px; }
  .qo-lenses button { flex: auto; padding-inline: 5px; }
  .qo-lenses button[aria-pressed="false"]:not(:hover) { border-color: transparent; background: transparent; }
  .qo-query .ms-source { display: block; white-space: pre-wrap; overflow-wrap: break-word; font-weight: 480; }
  @container qo (width >= 760px) {
    .qo-query .ms-source { min-block-size: 11lh; }
    .qo-verdict code { min-block-size: 24px; }
    .qo-verdict span { min-block-size: 2lh; }
  }
  .qo-line[data-read-kind="valid"] [data-token="keyword"] { color: var(--ms-ok); }
  .qo-line[data-read-kind="invalid"] [data-token="type"] { text-decoration: wavy underline var(--ms-error); text-underline-offset: 4px; }
  .qo-verdict {
    --ink: var(--ms-ok); display: grid; gap: 4px; background: var(--ms-surface);
    margin-block-start: auto; padding: 10px 14px; border-inline-start: 3px solid var(--ink);
  }
  .qo-verdict[data-rejected="true"] { --ink: var(--ms-error); }
  .qo-verdict strong { color: var(--ink); font-size: 13px; }
  .qo-verdict code { font-size: 15px; }
  .qo-verdict[data-rejected="true"] code { font-size: 12.5px; text-wrap: balance; }
  @media (prefers-reduced-motion: no-preference) {
    .qo-cases li, .qo-results button { transition: background-color 140ms ease-out, border-color 140ms ease-out; }
  }
  @container qo (width < 860px) {
    .qo-bar { gap: 8px; }
    .qo-steps { order: 3; flex-basis: 100%; }
    .qo-query .ms-source { font-size: 12px; }
    .qo-lenses { display: grid; grid-template-columns: 1fr 1fr; }
    .qo-lenses button[aria-pressed="false"]:not(:hover) { border-color: var(--ms-border); }
    .ms-prose .qo-cases li { padding: 10px; gap: 7px; }
    .qo-symbol { inline-size: 26px; border-radius: 7px; }
    .qo-symbol span { inline-size: 13px; }
    .qo-cases small { font-size: 11px; }
  }
  @container qo (width < 760px) {
    .qo-pair,.qo-cases { grid-template-columns: minmax(0,1fr); }
    .qo-query { border-inline-start: none; border-block-start: 1px solid var(--ms-hairline); border-end-start-radius: var(--ms-radius); }
    .ms-prose .qo-cases li { border: 0; border-inline-start: 3px solid transparent; padding: 6px 12px; gap: 12px; }
    .qo-cases li + li { border-block-start: 1px solid var(--ms-hairline); }
    .ms-prose .qo-cases li[aria-current] { border-inline-start-color: var(--ms-accent); }
    .qo-cases strong { line-height: 1.35; }
    .qo-cases li div span { font-size: 12px; }
    .qo-bar { padding-block: 8px 12px; }
    .qo-steps { gap: 6px; }
    .qo-steps button { flex: auto; font-size: 12px; padding-inline: 6px; }
    .qo-lab code { font-size: 12px; }
    .qo-verdict code { font-size: 14px; }
    .ms-prose .qo-live .qo-tree { min-block-size: 0; margin-block-end: 10px; }
  }
  @media (forced-colors: active) {
    .qo-lab { --ms-accent: CanvasText; }
    .qo-lab button { border: 1px solid ButtonText; }
    .qo-lab button[aria-pressed="true"], .ms-prose .qo-cases li[aria-current] {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: HighlightText;
    }
    .qo-results button[aria-pressed="true"] span { color: HighlightText; }
    .ms-prose .qo-cases li[aria-current] :is(strong,small,.qo-symbol) { color: HighlightText; }
    .qo-lab button[aria-pressed="true"] { text-decoration: underline 2px; text-underline-offset: 3px; }
    .qo-lab button:focus-visible { outline-color: CanvasText; }
    .qo-live h3 span, .qo-live h3 span::before { border: 1px solid CanvasText; }
    .ms-prose .qo-cases li { border-block-end: 0; }
    .qo-cases li:not([aria-current]) .qo-symbol { forced-color-adjust: none; color: CanvasText; }
    .qo-verdict { border-inline-start-color: CanvasText; }
  }
 }
}`
