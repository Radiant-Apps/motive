export const styles = `@layer site-components {
 @scope ([data-lesson="data-and-queries/query-gen"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article .ms-lesson-prose .ms-prose { max-inline-size: 68rem; }
  .ms-lesson-article .ms-lesson-intro .ms-deck { max-inline-size: 72ch; text-wrap: balance; }
  .ms-lesson-article .ms-prose > section > :is(p,ul) {
    max-inline-size: 68ch; font-size: clamp(16px, 1.18vw, 17px); line-height: 1.62;
  }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-lesson-article .ms-prose h2 { max-inline-size: 40ch; font-size: clamp(21px,2vw,27px); }
  .ms-prose li > strong { display: block; margin-block: 1em .3em; }
  .ms-lesson-article .ms-prose code.ms-inline-code {
    padding-inline: .16em; overflow-wrap: normal; font-size: .87em; box-decoration-break: slice;
  }
  .ms-lesson-prose figure .ms-source { overflow-wrap: normal; }
  .ms-source [data-token="punct"]::after { content: "\\200b"; }
  @container ms-code (width < 440px) {
    .ms-code-scroll .ms-code-line { font-size: 12px; }
  }
  .ms-prose figure figcaption { max-inline-size: 84ch; font-size: 14px; }
  .ms-lesson-article .ms-lesson-prose .ms-prose .ms-table-scroll { container: qg-table / inline-size; max-inline-size: 60rem; }
  .ms-prose .ms-table-scroll :is(th,td) { overflow-wrap: normal; text-wrap: pretty; }
  .ms-prose .ms-table-scroll th { font-weight: 650; font-size: 14px; color: var(--ms-ink); }
  #query-gen-vs-effect-gen th:first-child { width: 20%; }
  #query-gen-vs-effect-gen td:first-child { font-weight: 600; }
  #inactive-sibling-reads td:nth-child(2) { text-wrap: wrap; color: var(--ms-error); font: 500 13px/1.55 var(--ms-mono); }
  #inactive-sibling-reads td:nth-child(2) code { font: inherit; background: none; color: inherit; padding: 0; }
  #inactive-sibling-reads th:nth-child(2) { width: 40%; }
  @container qg-table (width < 640px) {
    #inactive-sibling-reads table {
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody, & tr, & td { display: block; }
      & tr { border-block-start: 1px solid var(--ms-border); padding-block: 10px; }
      & td[data-column] { padding: 5px 0; border: 0; }
      & td::before {
        display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
        font: 600 12px/1.5 var(--ms-font);
      }
    }
  }
  @media (width < 560px) {
    .ms-lesson-article .ms-prose code.ms-inline-code { font-size: 13px; }
  }

  .qg-instrument {
    container: qg / inline-size; margin-block: 28px; border-radius: var(--ms-radius);
    background: var(--ms-surface); border: 1px solid var(--ms-hairline); box-shadow: var(--ms-shadow);
    font-size: 14px; line-height: 1.5; overflow-wrap: normal; font-variant-numeric: tabular-nums;
  }
  .qg-instrument > * { --pad: clamp(12px,2cqi,22px); }
  .qg-instrument h3 { font-size: 17px; letter-spacing: -.015em; margin-block: 0 14px; }
  .qg-instrument code { font-size: 13px; }
  .qg-instrument button {
    border-color: var(--ms-border); background: var(--ms-surface-raised); min-block-size: 40px;
    padding: 7px 10px; font-size: 13px; scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .qg-instrument button:disabled { border-style: dashed; color: var(--ms-ink-muted); background: var(--ms-well); }
  .qg-instrument button[aria-pressed] { transition: none; }
  .qg-instrument button[data-command="Reset"] { background: transparent; border-color: transparent; }
  .qg-instrument button[data-command="Reset"]::before { content: "↺" / ""; font-size: 17px; }
  .qg-instrument button:enabled:is(:hover,:focus-visible) {
    color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: var(--ms-accent);
  }
  .qg-instrument button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .qg-instrument button:enabled[aria-pressed="true"] {
    background: var(--ms-accent); border-color: var(--ms-accent); color: var(--ms-on-accent);
  }
  .qg-instrument button[aria-pressed="true"] code { text-decoration: underline 2px; text-underline-offset: .24em; }
  .qg-bar,.qg-actions,.qg-feedback,.qg-status,.qg-field,.qg-balance {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px; justify-content: space-between;
  }
  .qg-bar { padding: 14px var(--pad); border-block-end: 1px solid var(--ms-hairline); gap: 12px; }
  .qg-actions { justify-content: start; }
  .qg-feedback { flex: 1 0 auto; max-inline-size: 100%; justify-content: end; flex-wrap: nowrap; }
  .qg-feedback button { flex: none; }
  .qg-status { justify-content: start; font-size: 13px; }
  .qg-status code { background: var(--ms-well); border-radius: 2em; padding: 4px 10px; }
  .qg-status[data-outcome="Handled"] strong { color: var(--ms-ok); }
  .qg-status[data-outcome="Refused"] strong, .qg-balance[data-over="true"] { color: var(--ms-error); }
  .qg-pair { display: grid; grid-template-columns: minmax(300px, 34%) 1fr; }
  .qg-pair > div { padding: var(--pad); }
  .qg-states { border-inline-end: 1px solid var(--ms-hairline); }
  .qg-tree { font: 13px/1.55 var(--ms-mono); margin-block-end: 22px; }
  .qg-node { position: relative; padding: 0 0 14px 18px; }
  .qg-node + .qg-node { margin-inline-start: 16px; }
  .qg-node:nth-child(3) { margin-inline-start: 32px; }
  .qg-node::before {
    content: ""; position: absolute; inset: 6px auto auto 0; inline-size: 8px; block-size: 8px;
    border: 2px solid var(--ms-accent); border-radius: 50%;
  }
  .qg-node:has(+ .qg-node)::after {
    content: ""; position: absolute; inset: 16px auto -11px 3px; width: 11px;
    border-inline-start: 1px solid var(--ms-border); border-block-end: 1px solid var(--ms-border);
    border-end-start-radius: 5px;
  }
  .qg-node strong { font-size: 14px; color: var(--ms-accent); }
  .qg-node small { display: block; color: var(--ms-ok); font: 550 13px/1.5 var(--ms-font); }
  .qg-field { gap: 0 8px; padding-block-start: 3px; }
  .qg-field span,.qg-proof,.qg-channels dt { color: var(--ms-ink-muted); }
  .qg-balance { padding-block: 10px; border-block: 1px solid var(--ms-hairline); color: var(--ms-ok); }
  .qg-anchors,.qg-queries { display: grid; gap: 8px; }
  .qg-anchors { grid-template-columns: 1fr; }
  .qg-proof { margin-block-start: 12px; font-size: 13px; }
  .qg-proof code { display: block; color: var(--ms-ink); }
  .qg-queries { grid-template-columns: repeat(3,minmax(0,1fr)); }
  .qg-queries button { flex-direction: column; gap: 4px; padding-inline: 4px; }
  .qg-queries small { font-size: 12px; font-weight: 500; }
  .qg-queries button[aria-pressed="false"]:not(:hover,:focus-visible) small { color: var(--ms-ink-muted); }
  .qg-verdict {
    display: grid; gap: 6px; margin-block: 16px; background: var(--ms-ok-soft); color: var(--ms-ok);
    border-inline-start: 3px solid; padding: 12px; border-radius: var(--ms-key); font-size: 13px;
  }
  .qg-verdict[data-valid="false"] { background: var(--ms-error-soft); color: var(--ms-error); }
  .qg-verdict [aria-hidden] { margin-inline-end: .2em; }
  .qg-verdict > code { font-weight: 600; white-space: pre-wrap; }
  .qg-channels { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; font-size: 13px; }
  .qg-channels dd > code { display: block; }
  .qg-channels [data-missing=true] { color: var(--ms-error); text-decoration: underline wavy; text-underline-offset: 3px; }
  .qg-instrument .qg-source {
    margin-block-start: 16px; border-radius: var(--ms-key); background: var(--ms-code-bg);
    padding: 12px; white-space: pre-wrap; font-size: 13px; line-height: 1.55; font-family: var(--ms-mono);
    font-variant-ligatures: none; text-wrap: wrap;
  }
  @container qg (680px <= width < 800px) {
    .qg-pair { grid-template-columns: 265px 1fr; }
    .qg-queries { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
  @container qg (width < 680px) {
    .qg-pair { grid-template-columns: 1fr; }
    .qg-states { border-inline-end: 0; border-block-end: 1px solid var(--ms-hairline); }
  }
  @container qg (width < 840px) {
    .qg-actions { align-items: stretch; flex: 1 1 100%; }
    .qg-feedback { justify-content: space-between; }
    .qg-actions button { flex: 1 1 125px; }
  }
  @container qg (480px <= width < 680px) {
    .qg-anchors { grid-template-columns: repeat(3,1fr); }
  }
  @container qg (width < 480px) {
    .qg-queries { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .qg-instrument button code { font-size: 12px; }
    .qg-channels { grid-template-columns: 1fr; gap: 2px; }
    .qg-channels dt:not(:first-child) { margin-block-start: 6px; }
    .qg-instrument .qg-source { font-size: 12px; }
  }
  @container qg (width < 320px) {
    .qg-queries small { font-size: 11.5px; }
    .qg-status code { padding-inline: 5px; }
    .qg-feedback button { padding-inline: 4px; }
  }
  @media (forced-colors:active) {
    .qg-node strong, .ms-file-type { color: CanvasText; }
    .ms-prose :is(p,li) a, .ms-pagination a { color: LinkText; }
    .qg-instrument button { border-color: ButtonText; }
    .qg-instrument button:disabled { border-color: GrayText; }
    .qg-instrument button:enabled[aria-pressed="true"] {
      forced-color-adjust: none; color: Canvas; background: CanvasText; border-color: CanvasText;
    }
    .qg-instrument button:enabled[aria-pressed="false"]:is(:hover,:focus-visible),
    .qg-instrument button[data-command]:enabled:is(:hover,:focus-visible) {
      color: ButtonText; border-color: ButtonText; text-decoration: underline;
    }
    .qg-instrument button:focus-visible { outline-color: CanvasText; }
    .qg-verdict,.qg-node::before { border-color: CanvasText; }
  }
 }
}`
