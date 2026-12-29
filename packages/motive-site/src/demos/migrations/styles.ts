// The article keeps the normal reading measure. Only evidence and code use the wider rail.
export const styles = `
@scope ([data-lesson="versioning-and-migrations/migrations"]) {
  .ms-lesson-article { --mig-rail: 72rem; }
  .ms-lesson-prose .ms-prose, .ms-lesson-intro { max-inline-size: var(--mig-rail); }
  .ms-prose > section > :is(ul,ol,.ms-callout), .ms-prose h2 { max-inline-size: var(--ms-measure); }
  .ms-prose .ms-callout p + p { margin-block-start: .9em; }
  .ms-lesson-prose .ms-prose .ms-inline-code { padding: .045em .18em; overflow-wrap: normal; }
  .ms-prose .ms-table-scroll table { table-layout: fixed; }
  .ms-prose .ms-table-scroll .ms-inline-code { box-decoration-break: slice; }
  @media (width < 560px) {
    .ms-prose .ms-table-scroll .ms-inline-code { font-size: .88em; }
  }
  .ms-prose .ms-code-scroll {
    white-space: pre; overflow-x: auto; font-variant-ligatures: none; overflow-wrap: normal;
    overscroll-behavior-inline: contain; scrollbar-width: thin;
  }
  .ms-prose figure { max-inline-size: 100%; }
  .ms-prose figure .ms-code-scroll pre { inline-size: max-content; }
  .ms-prose figure .ms-source { white-space: pre; overflow-wrap: normal; font-variant-ligatures: none; }
  .ms-prose .ms-table-scroll :is(th,td) { vertical-align: top; }
  @media (width >= 560px) {
    .ms-prose .ms-table-scroll th:first-child { width: 18%; }
    .ms-prose .ms-table-scroll th:nth-child(2) { width: max(23%, 11em); }
  }
  .mig {
    container: mig / inline-size;
    margin-block: 26px; background: var(--ms-surface); border: 1px solid var(--ms-hairline);
    border-radius: var(--ms-radius); font: 450 14px/1.5 var(--ms-font);
    font-variant-numeric: tabular-nums; overflow-wrap: normal; text-wrap: pretty;
    scroll-margin-block-start: calc(var(--ms-header) + 16px);
  }
  .mig > * { --pad: clamp(12px, 2.5cqi, 22px); }
  .mig-head, .mig-line, .mig-result, .mig-order { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px 12px; }
  .mig-head { padding: 16px var(--pad); align-items: center; }
  .mig h3 { font-size: 19px; font-weight: 650; margin-inline-end: auto; }
  .mig h4 { font-size: 15px; font-weight: 625; letter-spacing: -.01em; }
  .mig button { border-color: var(--ms-border); min-block-size: 40px; padding: 6px 10px; }
  .mig :is(button,summary):focus-visible { position: relative; z-index: 1; }
  .mig button:disabled {
    color: color-mix(in oklab, var(--ms-ink-muted) 86%, var(--ms-well));
    background: var(--ms-well); border-color: transparent;
  }
  .mig-label { color: var(--ms-ink-muted); font-size: 13px; font-weight: 550; margin-block-end: -6px; }
  .mig-segments, .mig-actions { display: grid; gap: 6px; }
  .mig-actions { grid-template-columns: 1fr 1.2fr 1fr .58fr; padding-inline: var(--pad); }
  .mig-segments { grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); padding: 3px;
    border-radius: var(--ms-inner); background: var(--ms-well); border: 1px solid var(--ms-hairline); }
  .mig-segments button { padding-inline: 2px; border: 0; font: 500 13px/1.35 var(--ms-mono); }
  .mig-preset { margin-inline: var(--pad); margin-block-end: var(--pad); }
  .mig-preset button { font: 555 14px/1.4 var(--ms-font); }
  .mig button[aria-pressed="true"] { background: var(--ms-accent-soft); color: var(--ms-accent);
    box-shadow: inset 0 0 0 1px var(--ms-accent); font-weight: 600; }
  .mig button[data-demo-action="upgrade"]:enabled,
  .mig[data-phase="interrupted"] button[data-demo-action="retry"]:enabled {
    background: var(--ms-accent); color: var(--ms-on-accent); border-color: var(--ms-accent);
  }
  .mig-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); border-block-start: 1px solid var(--ms-hairline); }
  .mig-pane { padding: var(--pad); display: flex; flex-direction: column; gap: 10px; }
  .mig-details, .ms-prose figure, .ms-table-scroll { scroll-margin-block-start: calc(var(--ms-header) + 14px); }
  .ms-prose p a { display: inline-block; min-block-size: 24px; }
  .mig-output { scroll-margin-block-start: calc(var(--ms-header) + 140px); }
  .mig-output { border-inline-start: 1px solid var(--ms-hairline); }
  .mig-output h4 { font-family: var(--ms-mono); }
  .mig-code, .mig-result, .mig-order { font: 450 13px/1.55 var(--ms-mono); font-variant-numeric: tabular-nums; font-variant-ligatures: none; }
  .mig-code, .mig-result span, .mig-order { color: var(--ms-ink-muted); }
  .mig-line, .mig-result { justify-content: space-between; }
  .mig-code strong { font-weight: 580; color: var(--ms-ink); }
  .mig-pane > .mig-code.mig-line { margin-block-start: 6px; }
  .mig-output > .mig-line { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 14px; }
  .mig-states, .mig pre { background: var(--ms-well); border-radius: var(--ms-inner); padding: 12px; }
  .mig-states { margin-block: 3px 8px; }
  .mig-state { position: relative; padding-inline-start: 18px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 12px; padding-block: 3px; }
  .mig-state::before { content: ""; position: absolute; inset-inline-start: 0; inset-block-start: 11px; inline-size: 7px; block-size: 7px; border-radius: 50%;
    background: var(--ms-accent); transform: translateY(-1px); }
  .mig-output .mig-state::before { background: var(--ms-ok); }
  .mig-state span { color: var(--ms-ink-muted); }
  .mig-state:has(+ .mig-children)::after {
    content: ""; position: absolute; inset-inline-start: 3px; inset-block: 16px 0; border-inline-start: 1px solid var(--ms-border);
  }
  .mig-children { padding-inline-start: 20px; }
  .mig-children > .mig-branch { position: relative; }
  .mig-children > .mig-branch::before {
    content: ""; position: absolute; inset-inline-start: -17px; inset-block-start: 0;
    inline-size: 12px; block-size: 14px; border: solid var(--ms-border); border-width: 0 0 1px 1px;
    border-end-start-radius: 5px;
  }
  .mig-children > .mig-branch:not(:last-child)::after {
    content: ""; position: absolute; inset-inline-start: -17px; inset-block: 0; border-inline-start: 1px solid var(--ms-border);
  }
  .mig-tag { font: 550 13px/1.5 var(--ms-mono); }
  .mig pre {
    font: 450 13px/21px var(--ms-mono); font-variant-ligatures: none;
    white-space: pre; overflow-wrap: normal; word-break: normal;
    overflow: auto; scrollbar-width: thin; overscroll-behavior-inline: contain;
  }
  .mig pre:focus-visible { outline-offset: -3px; }
  .mig-clock { grid-template-columns: minmax(0,1fr); }
  @container mig (600px <= width < 826px) {
    .mig-history { grid-auto-flow: row; }
  }
  .mig-unchanged { color: var(--ms-ink-muted); border-block-start: 1px solid var(--ms-hairline); padding-block-start: 12px; }
  .mig [data-tone="ok"], .mig-node[data-release="V2"] .mig-receipt { color: var(--ms-ok); }
  .mig [data-tone="warn"] { color: var(--ms-warn); }
  .mig [data-tone="active"], .mig-details summary { color: var(--ms-accent); }
  .mig [data-tone="error"] { color: var(--ms-error); }
  .mig-cards { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 62px; padding: var(--pad); }
  .mig-node { position: relative; padding: 12px; border: 1px solid var(--ms-hairline); border-radius: var(--ms-inner); background: var(--ms-well); }
  .mig-node .mig-line { align-items: center; }
  .mig-node .mig-code { margin-block: 9px 3px; font-size: 12px; }
  .mig-badge { padding: 2px 8px; border-radius: 20px; font: 550 12px/1.6 var(--ms-mono); background: var(--ms-hairline); }
  [data-release="Fenced"] .mig-badge { color: var(--ms-warn); background: var(--ms-warn-soft); }
  [data-release="V2"] .mig-badge { color: var(--ms-ok); background: var(--ms-ok-soft); }
  .mig-receipt { font-size: 13px; }
  .mig-link { position: absolute; inset-block-start: 50%; transform: translateY(-50%); inset-inline-end: 100%; inline-size: 62px;
    font-size: 12px; line-height: 1.2; color: var(--ms-ink-muted); text-align: center; }
  .mig-link::after { content: "→"; display: block; font-size: 18px; }
  .mig-order { padding: 0 var(--pad) var(--pad); align-items: center; gap: 6px; }
  .mig-order span:first-child { margin-inline-end: auto; font: 550 14px/1.5 var(--ms-font); color: var(--ms-ink); }
  .mig-order [data-tone="ok"] { font-weight: 600; }
  .mig-clock, .mig-details { padding: 14px var(--pad); border-block-start: 1px solid var(--ms-hairline); }
  .mig-clock { display: grid; gap: 6px; }
  .mig-clock .mig-line strong { font-family: var(--ms-mono); }
  .mig-clock .mig-line:empty { display: none; }
  .mig-details summary { min-block-size: 40px; align-content: center; font-weight: 550; }
  .mig-json { margin-block-start: 10px; padding: 12px; background: var(--ms-well); border-radius: var(--ms-inner); }
  /* Size the content in whole lines so native scrollbars add to the outer height. */
  .mig-json code { display: block; font: inherit; max-block-size: 15lh; }
  .mig-json pre {
    padding: 0; border-radius: 0;
    /* Local covers hide each scroll shadow when that edge is in view. */
    --shade: color-mix(in srgb, var(--ms-ink) 15%, transparent);
    background:
      linear-gradient(var(--ms-well), transparent) top / 100% 36px local,
      linear-gradient(transparent, var(--ms-well)) bottom / 100% 36px local,
      linear-gradient(var(--shade), transparent) top / 100% 8px,
      linear-gradient(transparent, var(--shade)) bottom / 100% 8px;
    background-repeat: no-repeat;
  }
  @media (width < 700px) {
    .mig-pair { grid-template-columns: minmax(0,1fr); }
    .mig-output { border: 0; border-block-start: 1px solid var(--ms-hairline); }
  }
  @container mig (width < 700px) {
    .mig-actions { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .mig-preset button { font-size: 13px; }
  }
  @container mig (width < 640px) {
    .mig-cards { grid-template-columns: 1fr; gap: 34px; }
    .mig-node { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 10px; }
    .mig-node .mig-line:first-of-type { grid-column: 1 / -1; }
    .mig-node .mig-code { margin: 0; }
    .mig-receipt { justify-self: end; text-align: end; }
    .mig-link { inset: auto auto 100% 50%; transform: translateX(-50%); inline-size: auto; line-height: 34px; }
    .mig-link::after { content: " ↓"; display: inline; font-size: 14px; }
  }
  @container mig (width < 520px) {
    .mig-head { display: grid; grid-template-columns: 1fr auto; gap: 8px; }
    .mig-head h3 { grid-column: 1 / -1; font-size: 17px; }
    .mig-preset, .mig-history { grid-auto-flow: row; }
    .mig-segments { gap: 2px; }
    .mig-segments button { font-size: 12px; }
    .mig-preset button, .mig-history button { font-size: 13px; }
    .mig-code { font-size: 12px; }
    .mig-children { padding-inline-start: 16px; }
    .mig-children > .mig-branch::before { inset-inline-start: -13px; inline-size: 9px; }
    .mig-children > .mig-branch:not(:last-child)::after { inset-inline-start: -13px; }
    .mig-order span:first-child { flex-basis: 100%; }
  }
  @container mig (width < 320px) {
    .mig-actions button { font-size: 13px; padding-inline: 7px; text-wrap: balance; }
    .mig-segments button { padding-inline: 0; }
    .mig-state { column-gap: 6px; }
    .mig-head .mig-code { font-size: 11px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .mig * { transition: none; }
  }
}
`
