export const styles = `
@scope ([data-lesson="observability/committed-inspection-and-provenance"]) {
  .ms-lesson-article { max-inline-size: 70rem; font-variant-numeric: tabular-nums lining-nums; }
  .ms-prose { container: inspection / inline-size; }
  .ms-lesson-article .ms-deck, .ms-prose :is(p,ul,.ms-callout) { max-inline-size: 74ch; line-height: 1.62; }
  .ms-prose :is(p,li) a { padding-block: 3px; box-decoration-break: clone; }
  .ms-prose h2 { max-inline-size: 44ch; line-height: 1.22; text-wrap: balance; }
  .ms-prose > section > h3 { max-inline-size: 54ch; margin: 1.7em 0 .6em; line-height: 1.38; text-wrap: balance; }
  .ms-prose ul { padding-inline-start: 1.2em; }
  .ms-prose li + li { margin-block-start: .8em; }
  .ms-prose .ms-inline-code { overflow-wrap: anywhere; white-space: normal; box-decoration-break: slice; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: none; }
  .ms-prose .ms-source-fold { margin-block: 12px; border-block-start: 1px solid var(--ms-hairline); }
  .ms-source-fold summary { padding-block: 10px; }
  .ms-source-fold summary code { overflow-wrap: anywhere; }
  .ms-prose .ms-code-line { grid-template-columns: auto minmax(0, 1fr); }
  .ms-prose .ms-code-line .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-prose .ms-table-scroll { margin-block: 20px; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll :is(th,td):nth-child(n) {
    min-width: 0; padding: 10px 8px; vertical-align: top; line-height: 1.45;
  }
  .ms-prose .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink); font-size: 13px; }
  .ms-prose .ms-table-scroll td:first-child { font-weight: 600; }
  .ms-table-scroll .ms-inline-code { padding: 0; background: transparent; font-size: .92em; }
  #cold-read th:first-child { width: 21%; }
  #cold-read th:nth-child(2) { width: 32%; }
  #cold-read th:nth-child(3) { width: 23%; }
  #projections th:first-child { width: 24%; }
  #projections th:last-child { width: 36%; }
  #geometry th:first-child { width: 28%; }
  @container inspection (width < 630px) {
    .ms-prose #cold-read .ms-table-scroll table {
      & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & tbody { display: block; }
      & tbody tr { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 4px 14px; padding-block: 10px; border-block-start: 1px solid var(--ms-border); }
      & td[data-column]:nth-child(n) { padding: 0; border: 0; }
      & td:nth-child(-n+2) { grid-column: 1 / -1; }
      & td:first-child .ms-inline-code { font-size: 15px; font-weight: 650; }
      & td:nth-child(2) .ms-inline-code { display: inline-block; }
      & td:nth-child(-n+2)::before { content: none; }
      & td:nth-child(n+3)::before {
        display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
        font-size: 12px; font-weight: 560; margin-block: 4px 2px;
      }
    }
    .ms-prose :is(#projections,#geometry) .ms-table-scroll table {
      & thead { position: static; inline-size: auto; block-size: auto; clip-path: none; }
      & tbody { display: table-row-group; }
      & tr { display: table-row; }
      & td[data-column] { display: table-cell; border-block-end: 1px solid var(--ms-hairline); }
      & td[data-column]::before { content: none; }
    }
    .ms-prose #projections .ms-table-scroll table {
      font-size: 13px;
      & :is(th,td):nth-child(n) { padding: 9px 4px; }
      & th:first-child { width: 37%; }
      & th:last-child { width: 31%; }
      & td:first-child .ms-inline-code { font-size: clamp(11px, 3.3cqi, 13px); }
    }
    #geometry .ms-table-scroll th:first-child { width: 33%; }
  }
  .ci-lab {
    container: ci / inline-size; --pad: clamp(14px, 2.4cqi, 24px);
    margin-block: 26px; background: var(--ms-surface); border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
    font: 14px/1.5 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
    scroll-margin-block: calc(var(--ms-header) + 12px);
  }
  .ci-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .ci-lab :is(code,pre) { font: 500 13px/1.55 var(--ms-mono); font-variant-numeric: tabular-nums lining-nums; }
  .ci-lab :is(h3,dl,dd,pre) { margin: 0; }
  .ci-lab h3 { font-size: clamp(17px, 2.4cqi, 21px); line-height: 1.25; text-wrap: balance; }
  .ci-lab :is(button,summary) {
    font: inherit; font-weight: 550; cursor: pointer; min-block-size: 36px; line-height: 1.35;
    scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .ci-lab button {
    border: 1px solid var(--ms-ink-muted); border-radius: var(--ms-inner); padding: 7px 10px;
    background: var(--ms-surface-raised); color: var(--ms-ink); text-wrap: balance;
  }
  .ci-lab button:enabled:hover { color: var(--ms-accent); border-color: var(--ms-accent); }
  .ci-lab button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-color: var(--ms-border); opacity: .65; cursor: default; }
  .ci-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .ci-lab button[aria-pressed=true] { border-color: var(--ms-accent); color: var(--ms-accent); background: var(--ms-accent-subtle); box-shadow: inset 0 0 0 1px currentColor; }
  .ci-lab button:enabled[data-active=true] { border-color: var(--ms-accent); color: var(--ms-on-accent); background: var(--ms-accent); }
  .ci-head,.ci-status,.ci-writer,.ci-page,.ci-row,.ci-return { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
  .ci-head,.ci-status,.ci-writer,.ci-page,.ci-loading,.ci-lab [role=alert] { padding: 12px var(--pad); }
  .ci-head { flex-wrap: nowrap; justify-content: space-between; }
  .ci-head button { flex: none; border-color: transparent; background: transparent; color: var(--ms-accent); }
  .ci-status,.ci-writer,.ci-result,.ci-evidence,.ci-page { border-block-start: 1px solid var(--ms-hairline); }
  .ci-status,.ci-writer { background: var(--ms-well); }
  .ci-status,.ci-options > span,.ci-lab dt,.ci-row code,.ci-return span,.ci-published span { color: var(--ms-ink-muted); font-size: 13px; }
  .ci-status > :first-child,.ci-writer strong { margin-inline-end: auto; }
  .ci-gate strong { color: var(--ms-ok); }
  .ci-controls { padding: 6px var(--pad); }
  .ci-options { display: grid; grid-template-columns: 7rem minmax(0,1fr); align-items: baseline; gap: 6px; padding-block: 8px; }
  .ci-options > div { display: grid; gap: 6px; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .ci-options > div:has(> :nth-child(2):last-child) { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .ci-options button { font-size: 13px; }
  .ci-queries { padding-block: 10px; display: grid; gap: 6px; }
  .ci-queries .ci-options,.ci-page .ci-options { padding: 0; }
  .ci-queries .ci-options button { min-block-size: 34px; padding: 5px 4px; }
  .ci-options[aria-label="Limit"] { grid-template-columns: auto auto; }
  .ci-options[aria-label="Limit"] button { min-inline-size: 34px; }
  .ci-options[aria-label="Projection"] button { font-family: var(--ms-mono); }
  .ci-result { padding: 0 var(--pad) 4px; }
  .ci-call { display: block; background: var(--ms-well); margin-inline: calc(-1 * var(--pad)); padding: 14px var(--pad); }
  .ci-return,.ci-row { padding-block: 10px; gap: 5px 12px; }
  .ci-return { justify-content: space-between; }
  .ci-count { word-spacing: .18em; white-space: nowrap; }
  .ci-notice { color: var(--ms-warn); font-size: 14px; margin-block-start: 8px; }
  .ci-cursor, .ci-gate [data-mixed=true], .ci-page [data-command=next][data-active=true] { white-space: nowrap; }
  .ci-page [data-command=next] wbr { display: none; }
  .ci-row { border-block-start: 1px solid var(--ms-hairline); }
  .ci-row code { margin-inline-start: auto; }
  .ci-row span { border-radius: 2em; color: var(--ms-accent); background: var(--ms-accent-subtle); padding: 3px 10px; font-size: 13px; }
  .ci-row :is([data-state=exhausted],[data-state=parked]),.ci-compare { background: var(--ms-warn-soft); color: var(--ms-warn); }
  .ci-compare { padding: 10px 12px; border-inline-start: 3px solid; }
  .ci-lab summary { padding-block: 9px; color: var(--ms-accent); }
  .ci-lab pre { white-space: pre-wrap; padding: 12px; background: var(--ms-well); margin-bottom: 12px; }
  .ci-page button { flex: 1 1 auto; }
  .ci-evidence { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
  .ci-evidence dl { padding: 6px var(--pad); }
  .ci-evidence dl div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; padding-block: 9px; }
  .ci-evidence dl div + div { border-block-start: 1px solid var(--ms-hairline); }
  .ci-evidence dd { font: 500 13px/1.5 var(--ms-mono); }
  .ci-published { background: var(--ms-well); border-end-end-radius: var(--ms-radius); padding: var(--pad); }
  .ci-published strong { display: block; margin-block-start: 6px; line-height: 1.3; }
  .ci-gate { padding-block-end: 18px; border-block-end: 1px solid var(--ms-hairline); font-size: 17px; }
  .ci-gate[data-hold=true] strong { color: var(--ms-warn); }
  .ci-visible { padding-block-start: 16px; font-size: 16px; }
  .ci-visible strong { font-size: clamp(21px, 3.1cqi, 30px); margin-bottom: 4px; }
  @container ci (width < 780px) {
    .ci-controls .ci-options,.ci-evidence { grid-template-columns: minmax(0,1fr); }
    .ci-queries { padding-block: 5px; gap: 7px; }
    .ci-queries .ci-options { row-gap: 2px; }
    .ci-queries .ci-options > span { line-height: 14px; }
    .ci-queries .ci-options[aria-label="Step range"] { grid-template-columns: auto 1fr; }
    .ci-published { grid-row: 1; border-radius: 0; border-block-end: 1px solid var(--ms-hairline); }
    .ci-evidence dl div { flex-direction: column; padding-block: 5px; }
    .ci-row code { flex-basis: 100%; }
  }
  @container ci (width < 580px) {
    .ci-options[aria-label="Build artifact"] > div { grid-template-columns: minmax(0,1fr); }
    .ci-queries .ci-options button { min-block-size: 32px; font-size: 12px; }
    .ci-queries .ci-options > div { gap: 4px; }
    .ci-page { gap: 6px; font-size: 13px; }
    .ci-page button { padding-inline: 6px; }
    .ci-gate [data-mixed=true] { font-size: min(16px, 5.1cqi); }
    .ci-options[aria-label="Projection"] > div { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ci-options button { min-block-size: 34px; padding-block: 5px; }
    .ci-options[aria-label="Projection"] button { font-size: 12px; padding-inline: 3px; }

    .ci-writer strong { flex-basis: 100%; }
    .ci-status { font-size: 12px; gap: 4px 8px; padding-block: 8px; justify-content: space-between; }
    .ci-writer button { flex: 1 1 auto; font-size: 13px; }
    .ci-lab :is(code,pre) { font-size: 12px; }
  }
}
`
