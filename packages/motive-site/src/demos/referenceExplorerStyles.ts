export const styles = `
@layer site-components {
  @scope ([data-lesson="reference/overview"]) {
    .ms-lesson-article .ms-lesson-prose:has(#explorer) { margin-block-start: 12px; }
    .ms-prose > section + section { padding-block-start: 24px; border-block-start: 1px solid var(--ms-hairline); }
    .ms-prose h2 { font-size: clamp(21px, 2vw, 26px); }
    .ms-prose #explorer > p { font-size: 13px; color: var(--ms-ink-muted); font-variant-numeric: tabular-nums; margin-block: 0 12px; }
    .ms-prose code {
      white-space: normal; overflow-wrap: anywhere; word-break: normal;
    }
    .ms-prose [id^="motive"] > h2 {
      font: 600 clamp(16px, 1.7vw, 22px)/1.5 var(--ms-mono); letter-spacing: -.025em;
      overflow-wrap: anywhere; word-break: keep-all; text-wrap: wrap;
    }
    .ms-prose .ms-inline-code {
      display: inline-block; max-inline-size: 100%; vertical-align: middle;
      padding: 0 .2em; scrollbar-width: thin; line-height: 1.42;
    }
    .ms-prose .ms-table-scroll { scrollbar-width: thin; }
    .ms-prose .ms-table-scroll :is(th,td) { text-wrap: wrap; overflow-wrap: normal; }
    .ms-prose .ms-table-scroll th { white-space: nowrap; }
    .ms-prose .ms-table-scroll td { padding-block: 12px; }
    .ms-prose .ms-table-scroll td code { font-size: 13px; background: transparent; padding: 0; }
    .ms-prose [id^="motive"] table { table-layout: fixed; }
    .ms-prose [id^="motive"] caption {
      text-align: left; padding: 10px 12px; background: var(--ms-well); color: var(--ms-ink-muted);
      font-size: 13px; line-height: 1.8; text-wrap: pretty; border: 1px solid var(--ms-hairline);
    }
    :scope[data-polarity=dark] .ms-prose [id^="motive"] caption {
      background: var(--ms-surface-raised);
    }
    .ms-prose [id^="motive"] caption code {
      color: var(--ms-ink); font-size: 14px; font-weight: 600; background: transparent; padding: 0; margin-inline-end: 10px; white-space: normal; overflow-wrap: anywhere;
    }
    .ms-prose caption .ref-safety { margin-inline-start: 6px; }
    .ms-prose [id^="motive"] th:first-child { width: 24%; }
    .ms-prose [id^="motive"] .ms-table-scroll td { padding-block: 7px; line-height: 1.7; }
    .ms-prose [id^="motive"] td:last-child code { display: inline; vertical-align: baseline; font-weight: 425; }
    @media (width < 700px) {
      .ms-prose [id^="motive"] .ms-table-scroll :is(table,caption,tbody,tr,td) { display: block; }
      .ms-prose [id^="motive"] caption code { display: block; }
      .ms-prose [id^="motive"] thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
      .ms-prose [id^="motive"] .ms-table-scroll table tr {
        border-block-start: 1px solid var(--ms-hairline); padding-block: 8px;
      }
      .ms-prose [id^="motive"] .ms-table-scroll table td[data-column] {
        padding: 0; min-width: 0; border: none;
      }
      .ms-prose [id^="motive"] .ms-table-scroll table td:first-child { color: var(--ms-ink-muted); font-weight: 555; }
      .ms-prose [id^="motive"] .ms-table-scroll table td::before { content: none; }
    }
    @media (width < 560px) {
      .ms-prose #runtime-boundaries .ms-table-scroll table { display: block; }
      .ms-prose .ms-table-scroll td[data-column] { padding-block: 5px; }
    }
    .ref-explorer {
      container: ref-explorer / inline-size; background: var(--ms-surface);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
      font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; text-wrap: wrap;
    }
    .ref-explorer :is(input,button,a,select,code):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; }
    .ref-explorer :is(button,select) { min-block-size: 32px; min-inline-size: 24px; }
    .ms-prose a { min-block-size: 24px; min-inline-size: 24px; padding-block: 3px; }
    .ref-explorer button:disabled {
      background: var(--ms-well); border: 1px dashed var(--ms-hairline); color: var(--ms-ink-muted); cursor: not-allowed;
    }
    .ref-explorer button:hover:enabled { color: var(--ms-accent); background: var(--ms-accent-subtle); }
    .ref-controls { display: grid; padding: 20px; gap: 16px; }
    .ref-search {
      display: flex; align-items: center; padding-inline: 14px 6px; gap: 12px;
      background: var(--ms-well); border: 1px solid var(--ms-border); border-radius: var(--ms-inner);
      color: var(--ms-ink-muted);
    }
    .ref-search:has(input:focus-visible) { outline: 2px solid var(--ms-accent); outline-offset: -1px; color: var(--ms-accent); }
    .ref-search svg { flex: none; }
    .ref-search input {
      flex: 1; min-inline-size: 0; min-block-size: 46px; width: 100%; color: var(--ms-ink); background: transparent;
      padding: 0; border: 0; font: 500 16px/1.4 var(--ms-font); caret-color: var(--ms-accent); text-overflow: ellipsis;
    }
    .ref-explorer .ref-search input:focus-visible { outline: none; }
    .ref-search input::placeholder { color: var(--ms-ink-muted); font-weight: 430; }
    .ref-search input::-webkit-search-cancel-button { display: none; }
    .ref-search button { font-size: 20px; }
    .ref-lookups, .ref-runtimes, .ref-actions, .ref-badges, .ref-line, .ref-filters, .ref-name {
      display: flex; gap: 6px; flex-wrap: wrap; align-items: center;
    }
    .ref-lookups { margin-block-start: -6px; }
    .ref-lookups button code { white-space: normal; }
    .ref-lookups button {
      max-inline-size: 100%; min-block-size: 27px; padding: 4px 7px; color: var(--ms-ink-muted); font-size: 12px;
      border-color: var(--ms-hairline); font-weight: 475;
    }
    .ref-lookups button[aria-pressed=true] { color: var(--ms-accent); border-color: var(--ms-accent); }
    .ref-runtimes { gap: 6px; }
    .ref-runtimes button { border-radius: 100px; padding-inline: 12px; background: var(--ms-well); }
    .ref-runtimes button span { font-size: 12px; font-weight: 470; }
    .ref-runtimes button[data-empty=true]:not([aria-pressed=true]) { color: var(--ms-ink-muted); background: transparent; }
    .ref-runtimes button[aria-pressed=true] { background: var(--ms-accent); color: var(--ms-on-accent); }
    .ref-disclosure { display: none; }
    .ref-filters { gap: 8px 12px; }
    .ref-filters select {
      appearance: auto; max-inline-size: 100%; flex: 1 1 11rem;
      color: var(--ms-ink); background: var(--ms-canvas); padding: 5px 9px;
      border: 1px solid var(--ms-border); border-radius: var(--ms-key); font-size: 13px; font-weight: 525;
    }
    .ref-filters select:first-child { flex-basis: 16rem; }
    .ref-toggle { padding: 4px; font-weight: 485; }
    .ref-toggle span {
      display: grid; place-content: center; inline-size: 16px; block-size: 16px; flex: none; border-radius: 4px;
      border: 1px solid var(--ms-border); font-size: 12px; font-weight: 700;
    }
    .ref-toggle[aria-pressed=true] span { color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent); }
    .ref-scope { justify-self: start; color: var(--ms-accent); background: var(--ms-accent-subtle); max-inline-size: 100%; }
    .ref-scope code { min-inline-size: 0; }
    .ref-summary, .ref-line { display: flex; align-items: center; justify-content: space-between; gap: 6px 14px; }
    .ref-summary {
      flex-wrap: wrap; justify-content: flex-start;
      padding: 7px 20px; font-weight: 560; font-size: 13px; border-block: 1px solid var(--ms-hairline);
      background: var(--ms-well);
    }
    .ref-summary [role=status] { min-inline-size: 0; }
    .ref-summary code { display: inline-block; max-inline-size: 100%; vertical-align: middle; }
    .ref-summary button { flex: none; border: 1px solid var(--ms-border); background: var(--ms-surface); }
    .ref-summary button:last-child { margin-inline-start: auto; }
    .ref-summary button:disabled { display: none; }
    .ref-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 14px 20px; }
    .ref-row + .ref-row { border-block-start: 1px solid var(--ms-hairline); }
    .ref-row a { font-weight: 535; font-size: 13px; text-decoration: none; min-block-size: 24px; padding-block: 3px; }
    .ref-row a:hover { text-decoration: underline; }
    .ref-row a.ref-path {
      font-size: 14px; color: var(--ms-ink); max-inline-size: 100%;
    }
    .ref-info { color: var(--ms-ink-muted); font-size: 13px; }
    .ref-note { font-size: 13px; line-height: 1.65; }
    .ref-badges span, .ref-name span, .ref-status, .ref-safety {
      display: inline-block; line-height: 1.45;
      padding: 3px 7px; background: var(--ms-well); color: var(--ms-ink-muted);
      font-size: 12px; font-weight: 555; border-radius: var(--ms-key);
    }
    .ref-status[data-deprecated=false] { background: var(--ms-accent-subtle); color: var(--ms-accent); }
    .ref-safety[data-safe=true] { background: var(--ms-ok-soft); color: var(--ms-ok); }
    .ref-safety[data-safe=false], .ref-status[data-deprecated=true] { background: var(--ms-warn-soft); color: var(--ms-warn); }
    .ref-actions { gap: 6px 12px; }
    .ref-actions > button, .ref-explorer .ms-install {
      font: 550 13px/1.4 var(--ms-font); padding: 4px 8px; min-block-size: 30px;
      border-radius: var(--ms-key); border: 1px solid var(--ms-hairline); color: var(--ms-ink); box-shadow: none;
    }
    .ref-name { gap: 10px; max-inline-size: 100%; }
    .ref-name code { font-size: 16px; font-weight: 600; min-inline-size: 0; }
    .ref-symbol { gap: 12px; padding-block: 18px; }
    .ref-symbol .ref-jump { font-size: 13px; color: var(--ms-ink-muted); }
    .ref-snippet {
      display: flex; align-items: center; padding: 6px 7px 6px 14px; gap: 12px;
      background: var(--ms-code-bg); border-radius: var(--ms-inner); border: 1px solid var(--ms-hairline);
    }
    .ref-snippet code { flex: 1; min-inline-size: 0; padding-block: 5px; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .ref-more { color: var(--ms-accent); }
    @media (width <= 640px) {
      .ref-disclosure { display: inline-flex; justify-self: start; border-color: var(--ms-border); }
      .ref-disclosure[aria-expanded=false] + .ref-filters { display: none; }
    }
    @container ref-explorer (640px <= width < 940px) {
      .ref-filters { display: grid; grid-template-columns: 1fr 1fr; }
      .ref-toggle { justify-self: start; }
    }
    @container ref-explorer (width < 640px) {
      .ref-controls { padding: 14px; gap: 10px; }
      .ref-search input::placeholder { font-size: 14px; }
      .ref-runtimes button { padding-inline: 9px; gap: 5px; }
      .ref-filters { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4px 8px; }
      .ref-filters select { min-block-size: 36px; padding-inline: 5px; }
      .ref-toggle { grid-column: 1/-1; justify-self: start; min-block-size: 30px; }
      .ref-summary, .ref-row { padding-inline: 14px; }
      .ref-actions { gap: 6px; }
      .ref-actions > button, .ref-actions .ms-install { padding-inline: 6px; }
      .ref-line, .ref-row { gap: 8px; }
      .ref-snippet { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 8px; }
      .ref-snippet .ms-clipboard { justify-self: end; }
      .ref-snippet code { inline-size: 100%; }
      .ref-name code { font-size: 14px; }
      .ref-row a.ref-path { font-size: 13px; }
    }
    @media (width <= 480px) {
      .ref-row > .ref-line:first-child { flex-direction: column; align-items: flex-start; gap: 4px; }
    }
    @container ref-explorer (width < 440px) {
      .ref-filters select { grid-column: 1/-1; }
    }
    @container ref-explorer (width < 340px) {
      .ref-actions { gap: 4px; }
      .ref-actions > button, .ref-actions .ms-install, .ref-actions a { font-size: 12px; padding-inline: 4px; }
      .ref-actions .ms-install svg { display: none; }
      .ref-actions .ms-install { padding-inline: 3px; }
      .ref-search { padding-inline: 6px 3px; gap: 2px; }
      .ref-search input { font-size: 14px; }
      .ref-search input::placeholder { font-size: 12px; }
      .ref-search svg { inline-size: 16px; }
      .ref-search button { padding-inline: 2px; min-inline-size: 24px; }
      .ref-summary { gap: 6px; font-size: 12px; }
      .ref-summary button { padding-inline: 6px; }
      .ref-name { gap: 4px; }
      .ref-name span { padding-inline: 4px; }
      .ref-info { font-size: 12px; text-wrap: pretty; }
      .ref-summary code { font-size: 12px; }
    }
    @media (scripting: none) {
      .ref-controls, .ref-actions > :not(a), .ref-summary button { display: none; }
    }
    @media (prefers-reduced-motion: reduce) {
      .ref-explorer * { transition: none; }
    }
    @media (forced-colors: active) {
      .ref-toggle[aria-pressed=true] span, .ref-runtimes button[aria-pressed=true] { border: 2px solid Highlight; }
      .ref-explorer button:disabled { border-color: GrayText; color: GrayText; }
    }
  }
}
`
