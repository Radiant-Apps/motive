export const styles = `@layer site-components {
 @scope ([data-lesson="supervision/required-and-optional-defect-dispositions"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-prose .ms-prose > section { max-inline-size: 60rem; }
  .ms-lesson-article :is(.ms-deck,.ms-prose > section > p,.ms-prose > section > :is(ul,ol)) { max-inline-size: 64ch; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  .ms-lesson-prose .ms-prose .ms-inline-code { padding-inline: .15em; box-decoration-break: slice; }
  .ms-prose :is(p,li) a { display: inline-block; min-block-size: 24px; }
  .ms-prose .ms-table-scroll { container: coverage / inline-size; }
  .ms-prose .ms-table-scroll :is(th,td) { min-inline-size: 0; vertical-align: top; }
  .ms-prose .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); font-size: 13px; }
  .ms-prose .ms-table-scroll :is(th,td):first-child { padding-inline-start: 9px; }
  #required-vs-optional-matrix th:first-child { width: 17%; }
  #required-vs-optional-matrix th:nth-child(2) { width: 25%; }
  #required-vs-optional-matrix th:nth-child(3) { width: 22%; }
  #coverage-and-assembly-diagnostics th:first-child { width: 30%; }
  #exact-vs-scope-precedence th:first-child { width: 38%; }
  #exact-vs-scope-precedence th:nth-child(2) { width: 32%; }
  @container coverage (width >= 680px) {
    #exact-vs-scope-precedence td .ms-inline-code { display: inline-block; max-inline-size: 100%; vertical-align: top; }
  }
  @container coverage (width < 680px) {
    .ms-prose .ms-table-scroll table:has(td[data-column]) {
      display: block;
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody, & tr, & td[data-column] { display: block; }
      & tr { padding-block: 12px; border-block-start: 1px solid var(--ms-border); }
      & td[data-column] { padding: 4px 0; border: 0; }
      & td::before { content: attr(data-column) / ""; display: block; font-size: 13px; color: var(--ms-ink-muted); }
      & td:first-child::before { display: none; }
      & td:first-child { font-size: 16px; font-weight: 620; }
    }
  }
  .dd-panel {
    container: dd / inline-size; margin-block: 21px 28px;
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    background: var(--ms-surface); box-shadow: var(--ms-shadow);
    font: 500 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums;
    text-wrap: wrap; overflow-wrap: anywhere;
  }
  .dd-panel > * { --pad: clamp(11px,2.4cqi,19px); }
  .dd-panel :is(.dd-head,.dd-path,.dd-fibers,.dd-result) { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
  .dd-panel .dd-head { padding: 10px var(--pad); }
  .dd-panel :is(h3,h4) { margin: 0; color: var(--ms-ink); letter-spacing: normal; }
  .dd-panel h3 { font-size: 18px; font-weight: 630; }
  .dd-panel h4 { font-size: 14px; font-weight: 600; }
  .dd-panel code { font: 500 13px/1.5 var(--ms-mono); background: none; padding: 0; color: inherit; }
  .dd-engine { padding: 6px var(--pad); color: var(--ms-ink-muted); border-block-start: 1px solid var(--ms-hairline); }
  .dd-engine code { font-size: 12px; }
  .dd-head button { margin-inline-start: auto; }
  .dd-panel button {
    min-block-size: 40px; padding: 7px 6px; color: var(--ms-ink); background: var(--ms-surface-raised);
    border: 1px solid var(--ms-border); border-radius: var(--ms-key);
    font: 570 13px/1.35 var(--ms-font); text-wrap: balance;
    scroll-margin-block: calc(var(--ms-header) + 16px) 24px;
  }
  .dd-panel button:disabled { color: var(--ms-ink-muted); background: transparent; cursor: default; }
  .dd-panel .dd-triggers button[data-active], .dd-panel button:enabled:is(:hover,:focus-visible) { color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: currentColor; }
  .dd-panel button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .dd-controls { display: grid; gap: 12px; padding: 0 var(--pad) var(--pad); }
  .dd-policies,.dd-triggers { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 6px; }
  .dd-policies { border: 1px solid var(--ms-hairline); background: var(--ms-well); border-radius: var(--ms-inner); padding: 4px; }
  .dd-policies button:not(:hover,:focus-visible) { border-color: transparent; background: transparent; }
  .dd-panel .dd-policies button[aria-pressed="true"] { background: var(--ms-accent); color: var(--ms-on-accent); }
  .dd-pair { border-block-start: 1px solid var(--ms-hairline); display: grid; grid-template-columns: minmax(0,52fr) minmax(0,48fr); }
  .dd-machine,.dd-probes { padding: var(--pad); }
  .dd-path { justify-content: space-between; }
  .dd-path strong { font: 610 17px/1.4 var(--ms-mono); color: var(--ms-accent); }
  .dd-badge,.dd-fiber { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 99px; font-size: 13px; background: var(--ms-well); border: 1px solid var(--ms-hairline); }
  .dd-fibers { margin-block: 12px 18px; }
  .dd-fiber::before { content: ""; flex: none; inline-size: 8px; block-size: 8px; border: 1px solid currentColor; border-radius: 50%; }
  .dd-fiber[data-work="Running"]::before { background: var(--ms-accent); border-color: var(--ms-accent); }
  .dd-fiber[data-work="Interrupted on park"]::before { border-radius: 1px; border: 2px solid var(--ms-error); }
  .ms-prose .dd-panel ul { list-style: none; padding: 0; margin: 7px 0 0; }
  .dd-panel ul li { border-block-start: 1px solid var(--ms-hairline); padding-block: 7px; margin: 0; }
  .dd-panel .dd-rules li { color: var(--ms-ink-muted); }
  .dd-rules li:has(code) { display: grid; grid-template-columns: 68px 1fr; gap: 6px; }
  .dd-rules li span { font-size: 12px; line-height: 1.625; }
  .dd-panel .dd-rules li[data-winner] { color: var(--ms-ok); border-inline-start: 3px solid; padding-inline-start: 8px; background: var(--ms-ok-soft); }
  .dd-rules strong { display: block; font-size: 12px; }
  .dd-panel .dd-rules li[data-miss] { color: var(--ms-error); border-inline-start: 3px solid; padding-inline-start: 8px; }
  .dd-probes { background: var(--ms-well); border-inline-start: 1px solid var(--ms-hairline); --tone: var(--ms-accent); }
  .dd-probes[data-status="Parked"] { --tone: var(--ms-error); }
  .dd-probes[data-status="Handled"] { --tone: var(--ms-ok); }
  .dd-probes[data-status="Escalated"] { --tone: var(--ms-warn); }
  .dd-result .dd-badge { color: var(--tone); border-color: currentColor; background: color-mix(in srgb, currentColor 7%, transparent); }
  .dd-probes ul li { display: grid; gap: 3px; }
  .dd-probes li code { color: var(--ms-ink-muted); }
  .dd-incident { display: grid; gap: 4px; padding-block-start: 8px; border-block-start: 1px solid var(--ms-border); }
  .dd-incident a { display: inline-flex; align-items: center; min-block-size: 38px; }
  @container dd (width < 680px) {
    .dd-pair { grid-template-columns: minmax(0,1fr); }
    .dd-probes { border-inline-start: 0; border-block-start: 1px solid var(--ms-hairline); }
    .dd-policies,.dd-triggers { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .dd-controls { gap: 7px; }
    .dd-fibers { margin-block-end: 10px; }
  }
  @container dd (width < 460px) {
    .dd-panel .dd-head { gap: 1px; padding-block: 8px; }
    .dd-panel button { min-block-size: 38px; font-size: 13px; padding: 6px 3px; }
    .dd-head button { padding-inline: 10px; }
    .dd-panel .dd-fibers { gap: 4px; }
    .dd-rules li:has(code) { grid-template-columns: 1fr; gap: 0; }
    .dd-rules li span { display: flex; gap: 8px; }
    .dd-fiber,.dd-panel code { font-size: 12px; }
    .dd-path strong { font-size: 15px; }
  }
  @media (forced-colors: active) {
    .dd-panel .dd-path strong { color: CanvasText; }
    .dd-panel .dd-incident a { color: LinkText; }
    .dd-panel .dd-policies button { border-color: ButtonText; }
    .dd-panel .dd-policies button[aria-pressed="true"] {
      forced-color-adjust: none; background: Highlight; color: HighlightText;
      border-color: Highlight; text-decoration: underline 2px; text-underline-offset: 3px;
    }
    .dd-panel .dd-triggers button[data-active] {
      forced-color-adjust: none; background: Canvas; color: CanvasText;
      border: 2px solid CanvasText; text-decoration: underline 2px; text-underline-offset: 3px;
    }
    .dd-panel button:focus-visible { outline: 2px solid CanvasText; }
    .dd-panel :is(.dd-badge,.dd-fiber) { border: 1px solid CanvasText; }
    .dd-fiber[data-work="Running"]::before { border: 4px solid CanvasText; }
    .dd-fiber[data-work="Interrupted on park"]::before { border-color: CanvasText; }
  }
 }
}`
