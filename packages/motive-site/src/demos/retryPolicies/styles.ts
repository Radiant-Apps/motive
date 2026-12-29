export const styles = `@layer site-components {
  @scope ([data-lesson="supervision/retry-policies-and-exhaustion"]) to (.site-workbench, .motive-wb, [data-motive-chart]) {
    .ms-lesson-intro .ms-eyebrow { display: none; }
    .ms-lesson-article .ms-prose > section > :is(ul,ol) { max-inline-size: var(--ms-measure); }
    .ms-prose > section > p a { padding-block: 2px; }
    .ms-prose > section > h3 { margin-block: 1.65em .6em; font-size: 19px; }
    .ms-prose > section > h2 { max-inline-size: 38ch; font-size: clamp(22px, 3vw, 28px); }
    .ms-lesson-article .ms-prose .ms-callout { max-inline-size: 72ch; }
    .ms-lesson-article .ms-prose code.ms-inline-code {
      padding-inline: .15em; overflow-wrap: anywhere; font-variant-ligatures: none;
    }
    .ms-prose :is(figure,.ms-table-scroll,.rp-lab) { max-inline-size: 62rem; }
    .ms-prose .ms-table-scroll { container: retry-table / inline-size; }
    .ms-prose .ms-table-scroll :is(th,td) { text-wrap: pretty; }
    @container retry-table (width < 860px) {
      .ms-prose .ms-table-scroll table {
        display: block; font-size: 14px;
        & thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
        & tbody { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,max(46%,260px)),1fr)); gap: 16px; }
        & tr { display: block; border-block-start: 1px solid var(--ms-border); padding-block: 8px; }
        & td[data-column] { display: block; min-width: 0; padding: 5px 6px 5px 0; border: 0; }
        & td[data-column]:has(code) { text-wrap: balance; }
        & td::before {
          display: block; content: attr(data-column) / ""; color: var(--ms-ink-muted);
          font-size: 12px; font-weight: 555;
        }
      }
    }
    @container retry-table (536px <= width < 860px) {
      #exhaustion-and-defects .ms-table-scroll tbody { row-gap: 0; }
      #exhaustion-and-defects .ms-table-scroll tbody tr {
        display: grid; grid-row: span 5; grid-template-rows: subgrid;
      }
    }
    @media (width < 560px) {
      .ms-lesson-article .ms-prose code[data-long-identifier] { font-size: .86em; }
    }
    .rp-lab {
      container: retry / inline-size; margin-block: 28px; background: var(--ms-surface);
      border: 1px solid var(--ms-hairline); border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
      line-height: 1.42; font-size: 14px; overflow-wrap: normal;
      font-variant-numeric: tabular-nums lining-nums; font-variant-ligatures: none;
    }
    .rp-lab > * { --pad: clamp(12px,2.4cqi,22px); }
    .rp-lab [data-tone="accent"] { color: var(--ms-accent); }
    .rp-lab [data-tone="error"] { color: var(--ms-error); }
    .rp-lab [data-tone="warn"] { color: var(--ms-warn); }
    .rp-lab [data-tone="ok"] { color: var(--ms-ok); }
    .rp-lab [data-tone="muted"] { color: var(--ms-ink-muted); }
    .rp-lab :is(h3,h4) { line-height: 1.2; }
    .rp-lab h3 { font-size: clamp(18px,2.5cqi,22px); }
    .rp-lab h4 { font-size: 15px; letter-spacing: -.012em; }
    .rp-lab code {
      font: 500 12px/1.55 var(--ms-mono); font-variant-ligatures: none;
      white-space: pre; max-inline-size: 100%; overflow-x: auto;
    }
    .rp-heading, .rp-bar, .rp-status, .rp-row, .rp-range {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 5px 12px;
    }
    .rp-heading { padding: 12px var(--pad); flex-wrap: nowrap; border-bottom: 1px solid var(--ms-hairline); }
    .rp-lab button {
      min-block-size: 40px; padding: 7px 8px; font-size: 13px; font-weight: 575; text-wrap: balance;
      border-color: var(--ms-border); background: var(--ms-surface-raised); line-height: 1.3;
      scroll-margin-block: calc(var(--ms-header) + 10px) 12px;
    }
    .rp-lab button:disabled { background: var(--ms-well); color: var(--ms-ink-muted); border-color: var(--ms-hairline); }
    :scope[data-polarity="dark"] .rp-lab button:disabled {
      background: var(--ms-canvas); color: color-mix(in srgb, var(--ms-ink-muted) 72%, var(--ms-canvas));
      border-color: transparent; box-shadow: none;
    }
    .rp-lab button:enabled:hover { color: var(--ms-accent); background: var(--ms-accent-subtle); border-color: var(--ms-accent); }
    .rp-lab button:enabled:active { transform: translateY(1px); }
    .rp-lab button:focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
    .rp-lab button[data-command="Reset"] { flex: none; color: var(--ms-ink-muted); border-color: transparent; min-block-size: 34px; }
    .rp-lab button[data-command="Reset"]::before { content: "↺" / ""; font-size: 17px; line-height: 1; }
    .rp-bar { padding: var(--pad) var(--pad) 0; row-gap: 12px; }
    .rp-status { justify-content: flex-end; gap: 6px 12px; font-size: 13px; }
    .rp-status code { white-space: nowrap; color: var(--ms-ink-muted); }
    .rp-status code:first-of-type { padding: 3px 9px; border-radius: 2em; background: var(--ms-well); color: var(--ms-ink); }
    .rp-state { font-size: 14px; }
    .rp-modes {
      display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 3px;
      padding: 3px; border: 1px solid var(--ms-hairline); background: var(--ms-well); border-radius: var(--ms-inner);
    }
    .rp-modes button { min-block-size: 34px; background: transparent; border-color: transparent; color: var(--ms-ink-muted); }
    .rp-policy {
      display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; font-size: 13px;
      margin: 12px var(--pad) 0; padding-top: 12px; border-top: 1px solid var(--ms-hairline);
    }
    .rp-policy code { margin-inline-start: auto; color: var(--ms-ink-muted); }
    .rp-policy button[aria-pressed="true"]:disabled { border-color: var(--ms-border); }
    .rp-lab button[aria-pressed="true"]:enabled { background: var(--ms-accent-subtle); border-color: var(--ms-accent); color: var(--ms-accent); }
    .rp-lab button[data-command="RateLimited"]:enabled, .rp-lab button[data-command="Fail"]:enabled,
    .rp-lab button[data-command="Jump"]:enabled,
    [data-explorable="childBudget"] button[data-command="Advance"]:enabled, .rp-lab button[data-command="RetryOrder"]:enabled {
      border-color: var(--ms-accent); background: var(--ms-accent); color: var(--ms-on-accent);
    }
    .rp-lab :is(button[data-command="RateLimited"],button[data-command="Fail"],button[data-command="Jump"],button[data-command="RetryOrder"]):enabled:hover,
    [data-explorable="childBudget"] button[data-command="Advance"]:enabled:hover {
      background: color-mix(in srgb, var(--ms-accent) 88%, var(--ms-ink));
    }
    .rp-controls { display: grid; gap: 8px; padding: 14px var(--pad) var(--pad); }
    .rp-actions, .rp-events { display: grid; gap: 8px; grid-template-columns: repeat(4,minmax(0,1fr)); }
    .rp-wait { display: grid; gap: 8px; grid-template-columns: repeat(3,minmax(0,1fr)); }
    .rp-events { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .rp-events button { font-family: var(--ms-mono); font-size: 12px; }
    .rp-evidence, .rp-children { display: grid; grid-template-columns: minmax(0,1.15fr) minmax(0,1fr); }
    .rp-evidence { border-top: 1px solid var(--ms-hairline); }
    .rp-track, .rp-checkpoint, .rp-parent, .rp-incarnation { padding: var(--pad); }
    .rp-checkpoint { background: var(--ms-well); border-bottom-right-radius: var(--ms-radius); border-left: 1px solid var(--ms-hairline); }
    .rp-checkpoint dl { margin-block-start: 10px; font: 12px/1.6 var(--ms-mono); }
    .rp-checkpoint dl > div { display: flex; flex-wrap: wrap; gap: 2px 8px; justify-content: space-between; border-top: 1px solid var(--ms-hairline); padding-block: 7px; }
    .rp-checkpoint dt { color: var(--ms-ink-muted); }
    .rp-checkpoint dd { text-align: end; margin-inline-start: auto; }
    .rp-checkpoint dd strong, .rp-range code:last-child { color: var(--ms-accent); }
    .rp-eval { display: block; }
    .rp-ticks {
      position: relative; block-size: 12px; margin-block: 7px 22px;
      background: linear-gradient(to right, var(--ms-accent) var(--progress), var(--ms-hairline) 0);
    }
    .rp-ticks::before { content: ""; position: absolute; inset: 0; background: repeating-linear-gradient(90deg,transparent 0 calc(6.25% - 2px),var(--ms-surface) 0 6.25%); }
    .rp-ticks::after {
      content: ""; position: absolute; inset: -3px 0 -3px auto; inline-size: 2px; background: var(--ms-accent);
    }
    .rp-row > code, .rp-range code { color: var(--ms-ink-muted); }
    .rp-attempt { display: grid; align-items: center; grid-template-columns: 1fr auto; gap: 4px 8px; padding: 12px 0 12px 18px; border-top: 1px solid var(--ms-hairline); position: relative; }
    .rp-attempt strong { font-size: 13px; }
    .rp-attempt::before { content:""; position:absolute; inset: 17px auto auto 0; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
    .rp-attempt:has(> :only-child)::before { background: transparent; border: 1px solid currentColor; }
    .rp-track > .rp-row { margin-bottom: 9px; }
    .rp-key { display: flex; gap: 6px; align-items: center; }
    .rp-key span { font-size: 12px; font-weight: 575; }
    .rp-attempt > span { grid-column: 1/-1; font-size: 13px; text-wrap: pretty; }
    .rp-marker { padding: 9px 12px; border-left: 2px solid var(--ms-warn); background: var(--ms-warn-soft); color: var(--ms-warn); font-size: 13px; }
    .rp-divider { font: 12px/1.6 var(--ms-mono); color: var(--ms-accent); margin-top: 14px; }
    .rp-parent { border-block: 1px solid var(--ms-hairline); background: var(--ms-well); display: grid; gap: 8px; }
    .rp-connector { display: flex; justify-content: center; align-items: center; gap: 8px; padding: 12px var(--pad); font-size: 13px; }
    .rp-connector > span:first-child { font-size: 18px; color: var(--ms-accent); }
    .rp-children { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; padding: 0 var(--pad) var(--pad); }
    .rp-incarnation { border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); display: flex; flex-direction: column; gap: 9px; }
    .rp-incarnation[data-active="false"] { background: var(--ms-well); color: var(--ms-ink-muted); border-style: dashed; }
    .rp-call { display: grid; gap: 4px; font-size: 12px; border-top: 1px solid var(--ms-hairline); padding-top: 8px; }
    .rp-call .rp-row:first-child code { color: var(--ms-ink); }
    @container retry (width < 860px) {
      .rp-bar, .rp-bar .rp-modes, .rp-status { inline-size: 100%; }
      .rp-status { justify-content: space-between; }
    }
    @container retry (670px <= width < 780px) {
      .rp-evidence { grid-template-columns: repeat(2,minmax(0,1fr)); }
    }
    @container retry (width < 670px) {
      .rp-evidence, .rp-children { grid-template-columns: minmax(0,1fr); }
      .rp-checkpoint { border-left: 0; border-top: 1px solid var(--ms-hairline); border-bottom-left-radius: var(--ms-radius); }
      .rp-actions { grid-template-columns: repeat(2,minmax(0,1fr)); }
      .rp-lab button { min-block-size: 42px; }
      .rp-status { font-size: 12px; }
    }
    @container retry (width < 530px) {
      .rp-policy .rp-modes { order: 1; inline-size: 100%; }
    }
    @container retry (width < 390px) {
      .rp-lab button { font-size: 12px; padding-inline: 4px; }
      .rp-actions, .rp-controls, .rp-wait, .rp-events { gap: 6px; }
      .rp-status, .rp-row { gap: 4px 6px; }
      .rp-state { font-size: 13px; }
      .rp-status strong { flex-basis: 100%; }
      .rp-lab code, .rp-checkpoint dl { font-size: 11.5px; }
      .rp-modes button { padding-inline: 2px; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .rp-marker, .rp-eval { animation: retry-entry 150ms ease-out; }
      @keyframes retry-entry { from { transform: translateY(-3px); opacity: .6; } }
    }
    @media (forced-colors: active) {
      .rp-lab button[aria-pressed="true"] { outline: 2px solid Highlight; outline-offset: -3px; }
    }
  }
}`
