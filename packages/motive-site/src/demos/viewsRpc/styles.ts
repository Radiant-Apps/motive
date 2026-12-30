export const styles = `
@scope ([data-lesson="views-and-rpc/overview"]) {
  .ms-lesson-article { max-inline-size: 78rem; }
  .ms-lesson-article .ms-lesson-intro .ms-deck, #view-surface > p { max-inline-size: 75ch; }
  .ms-lesson-intro h1 { margin-block: 10px; }
  .ms-prose { container: vr-article / inline-size; }
  .ms-prose h2 { max-inline-size: 41ch; line-height: 1.2; text-wrap: balance; }
  .ms-prose > section + section {
    padding-block-start: clamp(22px, 3vw, 38px); border-block-start: 1px solid var(--ms-hairline);
  }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(td,th) a { display: inline-block; min-block-size: 24px; }
  .ms-prose > section > :is(ol,ul) { padding-inline-start: 1.15em; }
  .ms-prose > section > :is(ol,ul) li + li { margin-block-start: 1em; }
  .ms-lesson-prose .ms-prose :is(figure, .ms-source-fold) { max-inline-size: none; }
  .ms-prose .ms-callout { max-inline-size: 73ch; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; overflow-wrap: normal; }
  .ms-table-scroll table { table-layout: fixed; }
  @container vr-article (width >= 540px) {
    .ms-prose > section > p .ms-inline-code[data-long-identifier] { white-space: nowrap; }
  }
  .ms-table-scroll :is(th,td) { min-inline-size: 0; padding: 14px 12px; overflow-wrap: normal; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink-muted); }
  #transports-and-keys td .ms-inline-code { overflow-wrap: break-word; word-break: normal; }
  #transports-and-keys td:not(:first-child) .ms-inline-code wbr { display: none; }
  #transports-and-keys td[data-column="Wire protocol"] [data-short-code] { white-space: nowrap; }
  #transports-and-keys .ms-table-scroll th:nth-child(1) { width: 23%; }
  #transports-and-keys .ms-table-scroll th:nth-child(3) { width: 21%; }
  #transports-and-keys .ms-table-scroll:has(th:nth-child(2):last-child) th:first-child { width: 6rem; }
  #operator-surfaces th:first-child { width: 25%; }
  #operator-surfaces th:last-child { width: 42%; }
  @container vr-article (width < 880px) {
    .ms-table-scroll:has(th:nth-child(3)) {
      & :is(table,tbody,tr,td) { display: block; }
      position: relative;
      & table thead { position: absolute; inline-size: 100%; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      & thead :is(tr,th) { display: block; width: auto; padding: 0; overflow-wrap: anywhere; }
      & tbody tr { display: grid; gap: 12px 20px; padding-block: 18px; border-block-start: 1px solid var(--ms-hairline); }
      & td[data-column] { padding: 0; border: 0; font-size: 14px; }
      & td[data-column]:first-child { font-weight: 640; font-size: 16px; }
      & td:first-child::before { display: none; }
      & td:not(:first-child)::before {
        display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
        font-size: 13px; font-weight: 580; margin-block-end: 3px;
      }
    }
  }
  @container vr-article (width < 490px) {
    .ms-prose .ms-inline-code { font-size: 12px; overflow-wrap: anywhere; }
    #transports-and-keys .ms-table-scroll:has(th:nth-child(2):last-child) {
      & thead { position: static; clip-path: none; display: table-header-group; }
      & tbody { display: table-row-group; }
      & tr { display: table-row; }
      & th:first-child { width: 4.3rem; }
      & td[data-column] { display: table-cell; padding: 9px 6px; border-bottom: 1px solid var(--ms-hairline); }
      & td::before { display: none; }
    }
    .ms-table-scroll :is(th,td) { padding: 10px 6px; }
  }

  .vr-lab {
    container: vr / inline-size; --pad: clamp(14px, 2.4cqi, 24px);
    margin-block: 26px 8px; background: var(--ms-surface); border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow); font: 14px/1.5 var(--ms-font);
    font-variant-numeric: tabular-nums; scroll-margin-top: calc(var(--ms-header) + 12px);
  }
  .vr-lab :is(div,button,li,pre,dd,dt) { min-inline-size: 0; overflow-wrap: anywhere; }
  .vr-lab :is(h3,h4) { margin: 0; line-height: 1.28; text-wrap: balance; }
  .vr-lab h3 { font-size: clamp(17px, 2.4cqi, 22px); }
  .vr-lab h4 { font-size: 16px; font-weight: 640; }
  .vr-lab :is(small,dt,.vr-empty) { color: var(--ms-ink-muted); font-size: 13px; }
  .vr-lab small { display: block; margin-top: 4px; }
  .vr-lab :is(code,li,.vr-read,.vr-wire) { font: 500 13px/1.5 var(--ms-mono); overflow-wrap: anywhere; }
  .vr-lab button {
    min-block-size: 42px; border-radius: var(--ms-inner); background: var(--ms-surface-raised);
    font: inherit; font-weight: 550; line-height: 1.3; color: var(--ms-ink); cursor: pointer;
    border: 1px solid var(--ms-border); padding: 9px 12px; text-wrap: balance;
    scroll-margin-block: calc(var(--ms-header) + 12px) 12px;
  }
  .vr-lab button:enabled:hover { border-color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .vr-lab button:disabled {
    color: var(--ms-ink-muted); cursor: default; background: var(--ms-well); border-style: dashed;
  }
  .vr-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .vr-head,.vr-path { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .vr-head { padding: 10px var(--pad); }
  .vr-head button { flex: none; color: var(--ms-accent); background: transparent; border-color: transparent; }
  .vr-loading,.vr-lab [role=alert] { padding: var(--pad); }
  .vr-actions,.vr-switches { display: flex; gap: 8px; flex-wrap: wrap; }
  .vr-tabs,.vr-pills { display: flex; gap: 4px; }
  .vr-tabs { margin: 0 var(--pad) 12px; padding: 4px; background: var(--ms-well); border-radius: var(--ms-inner); }
  .vr-tabs button,.vr-pills button {
    min-block-size: 34px; padding: 6px 10px; font-size: 13px;
    border-color: transparent; background: transparent; color: var(--ms-ink-muted);
  }
  .vr-tabs button { flex: 1; }
  .vr-short { display: none; }
  .vr-tabs button[aria-pressed=true] {
    background: var(--ms-surface-raised); color: var(--ms-ink);
    border-color: var(--ms-hairline); box-shadow: 0 1px 3px #0002;
  }
  .vr-operations {
    display: flex; align-items: center; justify-content: space-between;
    flex-wrap: wrap; gap: 8px; min-block-size: 48px; padding: 0 var(--pad) 12px;
  }
  .vr-pills { flex-wrap: wrap; }
  .vr-pills button {
    border-radius: 2rem; font: 500 12px/1.3 var(--ms-mono);
    border-color: var(--ms-border); background: var(--ms-surface-raised); color: var(--ms-ink);
  }
  .vr-pills button[aria-pressed=true] {
    color: var(--ms-accent); border-color: var(--ms-accent); background: var(--ms-accent-soft);
  }
  .vr-operations .vr-switches button { min-block-size: 36px; padding-block: 6px; }
  .vr-controls button { min-block-size: 38px; padding-block: 7px; }
  .vr-controls,.vr-split { border-block-start: 1px solid var(--ms-hairline); }
  .vr-controls { padding: 12px var(--pad); background: var(--ms-well); }
  .vr-actions button { flex: 1 1 auto; }
  .vr-lab button[data-active=true] {
    color: var(--ms-accent); border-color: var(--ms-accent); background: var(--ms-accent-subtle);
  }
  .vr-actions[data-refused=true] button[data-active=true],
  .vr-requests[data-refused=true] button[data-active=true] {
    color: var(--ms-warn); border-color: var(--ms-warn); background: var(--ms-warn-soft);
  }
  .vr-controls .vr-switches { margin-top: 8px; }
  .vr-switches button { flex: 1 1 17rem; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
  .vr-switches strong { display: flex; align-items: center; gap: 7px; color: var(--ms-ink-muted); }
  .vr-switches strong::before {
    content: ""; width: 26px; height: 15px; border-radius: 10px; flex: none;
    background: radial-gradient(circle at 7.5px 50%, var(--ms-surface) 5px, transparent 5.5px), currentColor;
  }
  .vr-switches [aria-checked=true] strong { color: var(--ms-accent); }
  .vr-switches [aria-checked=true] strong::before { transform: scaleX(-1); }
  .vr-split { display: grid; grid-template-columns: minmax(0, 1fr); }
  .vr-split > div { padding: var(--pad); }
  .vr-reply { border-block-start: 1px solid var(--ms-hairline); }
  .vr-reply > small,.vr-reply .vr-label { display: block; margin: 14px 0 6px; color: var(--ms-ink-muted); }
  .vr-path { margin: 18px 0 5px; }
  .vr-path code { color: var(--ms-accent); background: var(--ms-accent-soft); padding: 3px 8px; border-radius: var(--ms-inner); }
  .vr-server > code { color: var(--ms-accent); }
  .vr-field { display: flex; align-items: baseline; gap: 12px; margin-top: 18px; }
  .vr-field code { color: var(--ms-ink-muted); }
  .vr-private { display: grid; gap: 4px; margin-top: 18px; padding: 12px 14px; border-inline-start: 3px solid var(--ms-warn); background: var(--ms-warn-soft); }
  .vr-private code,.vr-lab [data-tone=warn] { color: var(--ms-warn); }
  .vr-lab [data-tone=ok] { color: var(--ms-ok); }
  .vr-lab [data-tone=quiet] { color: var(--ms-ink-muted); }
  .vr-lab ol { list-style: none; padding: 0; margin: 0; }
  .vr-lab ol li { position: relative; margin: 0; padding: 3px 0 3px 18px; }
  .vr-lab ol li::before { content: ""; position: absolute; left: 1px; top: 9px; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  .vr-lab li[data-tone=quiet]::before { background: none; border: 1px solid currentColor; }
  .vr-requests { display: grid; align-content: start; gap: 8px; }
  .vr-requests button { text-align: start; }
  .vr-server-head {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    border-top: 1px solid var(--ms-hairline); margin-top: 6px; padding-top: 12px;
  }
  .vr-server-head [data-tone=quiet] { background: var(--ms-well); }
  .vr-metadata { display: grid; margin-block: 8px 14px; gap: 2px; }
  .vr-status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .vr-status span,.vr-server-head strong {
    display: inline-block; padding: 3px 8px; border-radius: var(--ms-inner);
    font-size: 13px; background: var(--ms-ok-soft);
  }
  .vr-status [data-cached=true] { color: var(--ms-accent); background: var(--ms-accent-soft); }
  .vr-empty,.vr-wire { padding: 12px; border-radius: var(--ms-inner); background: var(--ms-code-bg); }
  .vr-lab .vr-wire { font-size: 12px; margin: 8px 0 0; white-space: pre-wrap; }
  .vr-wire > span {
    display: block; white-space: pre-wrap; overflow-wrap: anywhere;
    padding-inline-start: calc((var(--indent) + 2) * 1ch);
    text-indent: -2ch;
  }
  .vr-payload summary { list-style: none; cursor: pointer; }
  .vr-payload summary::-webkit-details-marker { display: none; }
  .vr-payload h4 { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .vr-payload h4 span:not(:first-child) {
    display: grid; align-items: center; min-block-size: 28px; max-inline-size: 45%;
    color: var(--ms-accent); font-size: 13px; text-align: end;
  }
  .vr-payload summary:hover span:not(:first-child) { text-decoration: underline; }
  .vr-payload details:not([open]) h4 span:last-child,
  .vr-payload details[open] h4 span:nth-child(2),
  .vr-payload details[open] + .vr-wire { display: none; }
  .vr-payload > .vr-wire { mask-image: linear-gradient(black calc(100% - 3.5em), #0005); }
  .vr-highlight { color: var(--ms-warn); background: var(--ms-warn-soft); font-weight: 650; }
  .vr-payload[data-redacted=true] .vr-highlight { color: var(--ms-accent); background: var(--ms-accent-soft); }
  .vr-lab dl { margin-block: 14px; }
  .vr-lab dl div { padding: 8px 0; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; border-bottom: 1px solid var(--ms-hairline); }
  .vr-lab dd { margin: 0; font-weight: 620; }
  .vr-explain { font-size: 14px; line-height: 1.55; }
  @container vr (width >= 680px) {
    .vr-controls + .vr-split > div { padding-block-start: 14px; }
    .vr-path { margin-block: 8px 2px; }
    .vr-field { margin-top: 8px; }
    .vr-private { margin-top: 8px; padding-block: 8px; }
    .vr-split { grid-template-columns: minmax(0, 43fr) minmax(0, 57fr); }
    .vr-reply { border-block-start: 0; border-inline-start: 1px solid var(--ms-hairline); }
  }
  @container vr (width <= 640px) {
    .vr-lab .vr-wire { font-size: 11px; padding: 8px; }
  }
  @container vr (width < 620px) {
    .vr-wide { display: none; }
    .vr-short { display: inline; }
    .vr-tabs button { padding-inline: 4px; }
    .vr-pills button { padding-inline: 7px; }
    .vr-lab dl { margin-block: 8px; }
    .vr-lab dl div { padding-block: 4px; }
    .vr-explain { font-size: 13px; }
  }
  @container vr (width < 460px) {
    .vr-operations { min-block-size: 60px; }
    .vr-operations .vr-switches button { flex-direction: column; gap: 2px; font-size: 12px; }
    .vr-payload h4 { font-size: 14px; }
    .vr-payload h4 span:not(:first-child) { font-size: 12px; }
    .vr-actions button { flex: 1 1 40%; padding-inline: 6px; }
    .vr-switches button { padding-inline: 8px; }
  }
}
`
