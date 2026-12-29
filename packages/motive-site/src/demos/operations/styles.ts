export const styles = `
@scope ([data-lesson="operations/overview"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
  .ms-lesson-article { max-inline-size: 78rem; overflow-wrap: normal; }
  .ms-lesson-intro h1 { margin-block: 10px; }
  .ms-prose { container: op-article / inline-size; }
  .ms-prose h2 { max-inline-size: 40ch; line-height: 1.2; }
  .ms-prose > section + section {
    padding-block-start: clamp(22px, 3vw, 38px); border-block-start: 1px solid var(--ms-hairline);
  }
  .ms-prose > section > :is(ol,ul) { padding-inline-start: 1.15em; }
  .ms-prose > section > :is(ol,ul) li + li { margin-block-start: 1em; }
  .ms-lesson-prose :is(.ms-inline-code,a), .ms-table-scroll :is(td,th) { overflow-wrap: normal; }
  .ms-prose .ms-inline-code { box-decoration-break: slice; }
  .ms-prose :is(figure, .ms-source-fold) { max-inline-size: 62rem; }
  .ms-prose figure .ms-code-scroll pre { inline-size: max-content; min-inline-size: 100%; }
  .ms-prose figure .ms-source { white-space: pre; text-indent: 0; padding: 0; }
  .ms-table-scroll table { table-layout: fixed; }
  .ms-table-scroll th:nth-child(1) { width: 15%; }
  .ms-table-scroll th:nth-child(2) { width: 30%; }
  .ms-table-scroll th:nth-child(3) { width: 37%; }
  .ms-table-scroll :is(td,th) { padding: 14px 12px; min-inline-size: 0; }
  .ms-table-scroll th { background: var(--ms-well); color: var(--ms-ink-muted); }
  .ms-table-scroll :is(th,td):first-child { padding-inline-start: 12px; }
  .ms-table-scroll td:first-child { font-weight: 640; text-wrap: balance; }
  .ms-prose a { padding-block: 4px; text-decoration: underline; text-underline-offset: .17em; }
  .ms-table-scroll td a { display: inline; }
  .ms-prose .ms-callout { max-inline-size: 73ch; }
  @container op-article (width < 900px) {
    .ms-table-scroll :is(table,tbody,tr,td) { display: block; }
    .ms-table-scroll thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .ms-table-scroll tr {
      display: grid; gap: 12px 24px; padding-block: 18px; border-block-start: 1px solid var(--ms-hairline);
    }
    .ms-table-scroll td[data-column] { min-inline-size: 0; padding: 0; border: 0; font-size: 14px; }
    .ms-table-scroll td[data-column]:first-child { font-size: 17px; }
    .ms-table-scroll td:first-child::before { display: none; }
    .ms-table-scroll td:not(:first-child)::before {
      display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
      font-size: 13px; font-weight: 580; margin-block-end: 3px;
    }
  }
  @container op-article (600px <= width < 900px) {
    .ms-table-scroll tr { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .ms-table-scroll td:is(:first-child,:last-child) { grid-column: 1 / -1; }
    .ms-table-scroll td:last-child::before { display: inline-block; margin-inline-end: 10px; }
  }
  @container op-article (width < 360px) {
    .ms-prose .ms-inline-code { font-size: 12px; }
    .ms-prose > section > :is(ol,ul) { padding-inline-start: 16px; }
  }

  .op-lab {
    container: op / inline-size; --op-pad: clamp(12px, 2.15cqi, 22px);
    margin-block: 26px 6px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius);
    background: var(--ms-surface); box-shadow: var(--ms-shadow);
    font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums;
    scroll-margin-block: calc(var(--ms-header) + 16px) 16px;
  }
  .op-lab :is(div,section,button,dd,dt,li) { min-inline-size: 0; }
  .op-lab :is(h3,h4) { text-wrap: balance; line-height: 1.24; }
  .op-lab h3 { max-inline-size: 46ch; font-size: clamp(17px, 2.2cqi, 22px); }
  .op-lab h4 { font-size: 16px; font-weight: 630; }
  .op-lab button { scroll-margin-block: calc(var(--ms-header) + 10px) 12px; }
  .op-lab button {
    color: var(--ms-ink); background: var(--ms-surface-raised); font: inherit; font-weight: 550;
    padding: 8px 12px; min-block-size: 42px; max-inline-size: 100%; border-radius: var(--ms-inner);
    border: 1px solid var(--ms-border); text-wrap: balance; line-height: 1.35;
    cursor: pointer; transition: background-color 110ms ease, border-color 110ms ease;
  }
  .op-lab button:enabled:hover { background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
  .op-lab button[aria-pressed="true"] {
    color: var(--ms-accent); background: var(--ms-accent-soft); border-color: var(--ms-accent);
    box-shadow: inset 0 0 0 1px var(--ms-accent);
  }
  .op-lab button:disabled { color: var(--ms-ink-muted); cursor: default; border-color: var(--ms-hairline); }
  .op-lab :focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
  .op-heading {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: var(--op-pad); background: var(--ms-well); border-radius: var(--ms-radius) var(--ms-radius) 0 0;
  }
  .op-heading button { flex: none; color: var(--ms-accent); background: transparent; border-color: transparent; }
  .op-area { padding: var(--op-pad); border-block-start: 1px solid var(--ms-hairline); }
  .op-tabs, .op-roles, .op-toggles, .op-calls, .op-actions {
    display: flex; align-items: stretch; flex-wrap: wrap; gap: 8px;
  }
  .op-tabs button { flex: 1 1 110px; padding-inline: 6px; }
  .op-access, .op-evidence { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
  .op-evidence code { overflow-wrap: anywhere; color: var(--ms-ink-muted); }
  .op-evidence strong { color: var(--ms-ink); }
  .op-roles {
    gap: 2px; flex: 1 1 16rem; max-inline-size: 23rem; flex-wrap: nowrap; border-radius: 99px;
    background: var(--ms-well); padding: 3px; border: 1px solid var(--ms-hairline);
  }
  .op-roles button {
    flex: 1 1 0; padding: 6px 3px; border-radius: 99px; border-color: transparent;
    min-block-size: 34px; background: transparent;
  }
  .op-pair { display: grid; grid-template-columns: minmax(0,1fr); }
  .op-facts { display: grid; margin-block-start: 10px; }
  .op-facts > div, .op-lab li > div {
    display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 3px 16px;
  }
  .op-facts > div { padding-block: 7px; }
  .op-facts > div + div { border-block-start: 1px solid var(--ms-hairline); }
  .op-facts :is(dt,dd), .op-lab code, .op-calls button { font: 500 13px/1.5 var(--ms-mono); }
  .op-facts dt, .op-lab small, .op-lab li span { color: var(--ms-ink-muted); }
  .op-facts dd { margin: 0; }
  .op-lab [data-tone="ok"] { color: var(--ms-ok); }
  .op-lab [data-tone="error"], .op-lab [role="alert"] { color: var(--ms-error); }
  .op-lab [data-tone="warn"] { color: var(--ms-warn); }
  .op-probe { display: flex; flex-direction: column; align-items: stretch; }
  .op-probe button { color: var(--ms-accent); border-color: var(--ms-accent); }
  .op-actions button { flex: 1 1 auto; }
  .op-probe button[aria-pressed=true], .op-calls button[aria-pressed=true] {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .op-wire {
    margin-block-start: 10px; padding: 12px; border-radius: var(--ms-inner); background: var(--ms-code-bg);
  }
  .op-wire pre {
    margin: 0; tab-size: 2; white-space: pre-wrap; overflow-wrap: anywhere; font: 400 12px/1.5 var(--ms-mono);
  }
  .op-wire pre span { white-space: nowrap; }
  .op-target { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: baseline; }
  .op-target code { color: var(--ms-ink-muted); }
  .op-tier { display: grid; gap: 8px 16px; padding-block: 14px; }
  .op-tier-label { color: var(--ms-ink-muted); font-size: 13px; font-weight: 600; }
  .op-lab [aria-busy=true] button { cursor: progress; }
  .op-toggles button {
    display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap;
    gap: 4px 8px; flex: 1 1 45%; font-size: 13px; text-align: start;
  }
  .op-toggles button strong {
    display: flex; align-items: center; gap: 7px; font-weight: 620; color: var(--ms-ink-muted);
  }
  .op-toggles button strong::before {
    content: ""; width: 26px; height: 15px; border-radius: 10px;
    background: radial-gradient(circle at 7.5px 50%, var(--ms-surface) 5px, transparent 5.5px), currentColor;
  }
  .op-toggles button[aria-checked=true] strong { color: var(--ms-accent); }
  .op-toggles button[aria-checked=true] strong::before { transform: scaleX(-1); }
  .op-toggles button[data-tone=warn] strong { color: var(--ms-warn); }
  .op-toggles button[data-tone=warn] { background: var(--ms-warn-soft); border-color: var(--ms-warn); }
  .op-calls button { flex: 1 1 14em; }
  .op-lab ol { margin: 12px 0 0; padding-inline-start: 20px; }
  .op-lab li { padding: 5px 0 5px 4px; font-size: 13px; }
  .op-lab li + li { margin-block-start: 4px; border-block-start: 1px solid var(--ms-hairline); }
  .op-lab li span { text-wrap: pretty; }
  .op-lab small { overflow-wrap: anywhere; display: block; margin-block-start: 2px; font: 12px/1.4 var(--ms-mono); }
  @container op (width >= 670px) {
    .op-pair { grid-template-columns: repeat(2, minmax(0,1fr)); }
    .op-pair > div + div { border-inline-start: 1px solid var(--ms-hairline); }
    .op-calls button { flex-basis: 15%; padding-inline: 4px; }
  }
  @container op (width >= 820px) {
    .op-tier { grid-template-columns: 7.5rem minmax(0,1fr); align-items: center; }
    .op-toggles button { flex-basis: 20%; flex-direction: column; }
  }
  @container op (670px <= width < 840px) {
    .op-lab li > div { display: grid; gap: 4px; }
    .op-lab li { padding-block: 8px; }
  }
  @container op (670px <= width < 760px) {
    .op-calls button { font-size: 12px; }
  }
  @container op (width < 500px) {
    .op-target { gap: 4px 6px; }
    .op-separator { display: none; }
    .op-heading { align-items: start; gap: 6px; }
    .op-heading button { padding: 5px; min-block-size: 32px; }
    .op-lab :is(.op-facts dt,.op-facts dd, code) { font-size: 12px; }
    .op-calls button { flex-basis: 45%; padding-inline: 4px; font-size: 12px; }
    .op-toggles button { flex-direction: column; padding-inline: 8px; }
    .op-tabs button { flex-basis: 44%; }
    .op-actions button { flex-basis: 100%; }
  }
  @container op (width < 345px) {
    .op-wire pre { tab-size: 1; }
    .op-toggles button { flex-direction: row; flex-basis: 100%; }
    .op-calls button { flex-basis: 100%; }
    .op-roles button { font-size: 13px; }
  }
  @media (prefers-reduced-motion: reduce) { .op-lab button { transition: none; } }
  @media (forced-colors: active) { .op-lab button[aria-pressed="true"] { border: 2px solid Highlight; } }
}
`
