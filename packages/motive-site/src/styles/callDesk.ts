export const callDesk = `
[data-lesson='start/getting-started'] {
  .ms-call-intro { grid-column: 1 / -1; max-inline-size: 76ch; margin-block-start: 10px; text-wrap: pretty; }
  .ms-lesson-beats :is(ol,ul) { margin-block: 12px; padding-inline-start: 1.2em; }
  .ms-lesson-beats li + li { margin-block-start: 10px; }
  .ms-lesson-beats :is(p,li), .ms-inline-code { overflow-wrap: anywhere; }
  .ms-applications section { position: relative; }
  .ms-applications h3 a::after { content: ""; position: absolute; inset: 0; }
  .ms-applications section:has(a:is(:hover,:focus-visible)) { border-color: var(--ms-accent); }
  .ms-applications h3 a:focus-visible::after { outline: 2px solid currentColor; outline-offset: 3px; }

  .ms-call-snapshot, .ms-engine-bar, .ms-line-head, .ms-line-controls, .ms-line-status {
    display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px;
  }
  .ms-call-snapshot, .ms-switchboard, .ms-program-output {
    color: var(--ms-ink-muted); font: 500 12px/1.5 var(--ms-mono);
    font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
  }
  .ms-call-snapshot, .ms-engine-bar {
    background: var(--ms-surface-raised); border-block-end: 1px solid var(--ms-hairline);
    padding: 7px 12px; justify-content: space-between; min-block-size: 43px;
  }
  .ms-call-snapshot :is(code,strong), .ms-engine-bar strong { color: var(--ms-ink); }
  .ms-lesson-configuration:has(.ms-call) > .ms-call-config {
    display: flex; flex-wrap: wrap; grid-column: 1 / -1; gap: 2px 10px; margin-block: 4px;
    font: 500 12px/1.5 var(--ms-mono); overflow-wrap: anywhere; color: var(--ms-ink-muted);
    & code { color: var(--ms-accent); }
  }
  @media (min-width: 1024px) {
    [data-beat="beat-1"] .ms-lesson-graph .ms-lesson-drawing { block-size: clamp(220px, 32dvh, 320px); }
  }
  @media (width < 1024px) {
    .ms-call-snapshot + .ms-lesson-panel .ms-lesson-topology {
      grid-template-rows: auto minmax(192px, 1fr);
    }
    .ms-call-snapshot + .ms-lesson-panel .ms-lesson-configuration { grid-row: 1; }
  }
  .ms-call-snapshot + .ms-lesson-panel .ms-lesson-configuration { align-content: center; }
  .ms-call-snapshot + .ms-lesson-panel .ms-call-action, .ms-engine-bar [data-action="run"] {
    color: var(--ms-on-accent); background: var(--ms-accent); border-color: var(--ms-accent);
  }
  .ms-switchboard button {
    color: var(--ms-ink); font: 560 13px/1.35 var(--ms-font); padding: 3px 7px;
    min-block-size: 32px; min-inline-size: 0; border: 1px solid var(--ms-ink-muted);
    border-radius: var(--ms-key); background: var(--ms-surface-raised);
  }
  .ms-switchboard button:hover:enabled { text-decoration: underline; border-color: currentColor; }
  .ms-switchboard button:disabled { color: var(--ms-ink-muted); border-style: dashed; background: var(--ms-well); }
  .ms-engine-bar button:first-of-type { margin-inline-start: auto; }
  .ms-engine-bar span { color: var(--ms-ok); }
  .ms-call-lines { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); border-block-end: 1px solid var(--ms-hairline); }
  .ms-call-line { padding: 8px 10px; border-block-start: 3px solid transparent; }
  .ms-call-line + .ms-call-line { border-inline-start: 1px solid var(--ms-hairline); }
  .ms-call-line[data-focused="true"] { border-block-start-color: var(--ms-accent); background: var(--ms-accent-subtle); }
  .ms-line-head { justify-content: space-between; }
  .ms-line-head button { font-family: var(--ms-mono); border-radius: 24px; }
  .ms-line-head button[aria-pressed="true"] { color: var(--ms-accent); border-color: currentColor; text-decoration: underline; text-underline-offset: 3px; }
  .ms-call-line .ms-call {
    display: grid; grid-template-columns: minmax(0,1fr) auto auto; align-items: center;
    padding: 4px 6px; gap: 5px; margin-block: 6px;
  }
  .ms-call-line .ms-call-action { inline-size: auto; }
  .ms-line-controls { gap: 4px; }
  .ms-line-controls button { flex: 1 1 auto; font-size: 12px; padding-inline: 4px; white-space: nowrap; }
  .ms-line-status { margin-block-start: 6px; align-items: baseline; }
  .ms-line-status strong { color: var(--ms-ink); }
  .ms-line-status[data-outcome="Handled"] strong { color: var(--ms-ok); }
  .ms-line-status:is([data-outcome="InstanceNotStarted"],[data-outcome="Refused"]) strong { color: var(--ms-warn); }
  .ms-line-status code { font: inherit; }
  .ms-switchboard + .ms-lesson-topology .ms-lesson-drawing { block-size: clamp(260px, 35dvh, 380px); }
  .ms-program-output { border-block-start: 1px solid var(--ms-hairline); }
  .ms-call-log { position: relative; display: block; max-block-size: 9lh; overflow: auto; scrollbar-width: thin; }
  .ms-call-log > div { display: flex; flex-wrap: wrap; gap: 0 12px; padding-block: 3px; }
  .ms-call-log code { font: inherit; }
  .ms-prose .ms-code-scroll pre { inline-size: 100%; }
  .ms-prose .ms-code-line { block-size: auto; }
  .ms-prose .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  @container ms-stage (width < 670px) {
    .ms-call-line { padding: 6px; }
    .ms-call-line .ms-call { grid-template-columns: minmax(0,1fr) auto; }
    .ms-call-line .ms-call strong { grid-column: 1 / -1; grid-row: 1; }
    .ms-line-controls { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .ms-line-controls button:first-child { grid-column: 1 / -1; }
    .ms-line-controls button { font-size: 12px; padding-inline: 1px; }
    .ms-line-status { display: grid; gap: 2px; }
    .ms-engine-bar, .ms-call-snapshot { padding: 5px 8px; gap: 4px 6px; }
    .ms-engine-bar strong { flex: 1 0 100%; }
    .ms-line-head button { font-size: 12px; }
    .ms-lesson-panel:has(.ms-switchboard) { display: flex; flex-direction: column; }
    .ms-lesson-panel:has(.ms-switchboard) > * { flex: none; }
    .ms-switchboard { order: -2; }
    .ms-program-output { order: -1; }
  }
  @container ms-stage (width < 360px) {
    .ms-line-head { gap: 2px; font-size: 11px; }
    .ms-line-head button { padding-inline: 4px; font-size: 11px; }
    .ms-line-status code { font-size: 11px; }
    .ms-engine-bar:has([data-action="run"]) {
      display: grid; grid-template-columns: auto auto;
      & strong, & span { grid-column: 1 / -1; }
      & button { margin: 0; }
    }
  }
  /* A soft wrap changes token coordinates. Use the selectable native rows
     instead of the fixed-column motion layer when the pane gets narrow. */
  .ms-lesson-source .ms-code-scroll { font-size: 12px; }
  @container ms-code (width < 740px) {
    .ms-lesson-source .ms-code-scroll pre { inline-size: 100%; }
    .ms-lesson-source .ms-source-rows .ms-code-line { block-size: auto; }
    .ms-source-rows .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ms-ink); forced-color-adjust: auto; }
    .ms-source-rows .ms-brush-token { color: var(--ms-syn-type); }
    .ms-source-rows [data-brushed].ms-brush-token { background: var(--ms-accent); color: var(--ms-on-accent); }
    .ms-source-rows :is(.ms-source, .ms-brush-token)::selection { color: HighlightText; background: Highlight; }
    motive-code-morph { display: none; }
  }
  @media (forced-colors: active) {
    .ms-call-snapshot + .ms-lesson-panel .ms-call-action, .ms-engine-bar [data-action="run"] {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight;
      &:focus-visible { outline: 2px solid ButtonText; outline-offset: 2px; }
    }
    .ms-call-line[data-focused="true"] { border-block-start-color: Highlight; }
    .ms-line-head button[aria-pressed="true"] { outline: 2px solid Highlight; }
    .ms-switchboard button:focus-visible { outline: 3px double Highlight; outline-offset: 1px; }
    .ms-source-rows [data-brushed].ms-brush-token { text-decoration: underline; }
    .ms-source-rows .ms-code-line[data-highlight] { border-inline-start: 2px solid Highlight; }
  }
}
`
