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

  .ms-call-snapshot, .ms-engine-bar, .ms-line-status {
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
  .ms-lesson-evidence .ms-program-output { margin-block-end: 12px; }
  .ms-engine-bar span { color: var(--ms-ok); }
  .ms-call-lines {
    display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 6px 10px;
    padding: 8px 10px; border-block-end: 1px solid var(--ms-hairline);
  }
  .ms-call-lines .ms-call {
    display: grid; grid-column: auto; grid-template-columns: auto 1fr auto;
    gap: 4px 8px; margin: 0; min-block-size: 42px; font: inherit;
  }
  .ms-call-lines .ms-call[aria-pressed="true"] {
    border-color: var(--ms-accent); background: var(--ms-accent-subtle);
    box-shadow: inset 0 -2px var(--ms-accent);
    & .ms-line-id { color: var(--ms-accent); }
  }
  .ms-line-id { font-weight: 650; }
  .ms-call-lines strong { display: flex; align-items: center; justify-content: center; gap: 4px; }
  .ms-call-lines svg { inline-size: 16px; }
  .ms-line-seq { font-weight: 600; white-space: nowrap; }
  .ms-line-controls { display: flex; flex-wrap: wrap; gap: 4px; }
  .ms-line-controls button { flex: 1 1 auto; font-size: 12px; padding-inline: 4px; white-space: nowrap; }
  .ms-line-status { margin-block-start: 6px; align-items: baseline; }
  .ms-line-status strong { color: var(--ms-ink); }
  .ms-line-status[data-outcome="Handled"] strong { color: var(--ms-ok); }
  .ms-line-status:is([data-outcome="InstanceNotStarted"],[data-outcome="Refused"]) strong { color: var(--ms-warn); }
  .ms-line-status code { font: inherit; }
  .ms-switchboard + .ms-lesson-topology .ms-lesson-drawing { block-size: clamp(260px, 35dvh, 380px); }
  .ms-program-output { border-block-start: 1px solid var(--ms-hairline); }
  .ms-call-log { display: block; }
  .ms-call-log > div { display: flex; flex-wrap: wrap; gap: 0 12px; padding-block: 3px; }
  .ms-call-log code { font: inherit; }
  .ms-prose .ms-code-scroll pre { inline-size: 100%; }
  .ms-prose .ms-code-line { block-size: auto; }
  .ms-prose .ms-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ms-lesson-source .ms-code-scroll { font-size: 12px; }
  /* Reserve the inset outside the scrolling rows. At the end of the file
     the first visible line must still fit above the horizontal scrollbar. */
  [data-panel="Source"] .ms-lesson-source {
    padding-block: 9px;
    & .ms-code-scroll { padding-block: 0; }
  }
  [data-panel="Source"] .ms-lesson-source:not(:has([data-morph-state])) {
    block-size: 100dvh; container-type: size;
    & .ms-code-scroll {
      --bar: var(--ms-scrollbar, 0px);
      max-block-size: calc(round(down, 100cqh - var(--bar), 1lh) + var(--bar));
    }
  }
  @media (width < 680px) and (height > 500px) {
    .ms-lesson { --reading-height: 34svh; }
  }
  .ms-lesson-panel { border-end-start-radius: inherit; border-end-end-radius: inherit; }
  @container ms-stage (width < 640px) {
    .ms-engine-bar, .ms-call-snapshot { min-block-size: 0; padding: 4px 6px; gap: 4px 6px; }
    .ms-engine-bar strong, .ms-engine-bar:has([data-action="run"]) span { display: none; }
    .ms-engine-bar button[data-action="run"] { margin: 0; }
    .ms-call-lines { padding: 5px 6px; gap: 5px; }
    .ms-call-lines .ms-call {
      grid-template-columns: 1fr auto; gap: 0 4px; padding: 3px 6px;
      & strong { grid-area: 2 / 1 / 3 / -1; }
    }
    .ms-line-id { text-align: start; }
    .ms-call-line { grid-column: 1 / -1; }
    .ms-call-line[data-focused="false"], .ms-line-status { display: none; }
    .ms-line-controls { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .ms-lesson-panel:has(.ms-switchboard) {
      display: grid; grid-template-rows: auto minmax(160px, 1fr) auto;
      & :is(.ms-lesson-graph,.ms-lesson-drawing) { block-size: 100%; }
      & .ms-program-output { padding: 5px 8px; font-size: 11px; line-height: 1.4; min-block-size: calc(4lh + 14px); }
      & .ms-program-output strong { position: absolute; }
      & .ms-call-log time { margin-inline-start: 11ch; }
      & .ms-call-log span { display: none; }
      & .ms-call-log > div { padding: 0; gap: 0 6px; }
      & .ms-call-log > div:not(:last-child) { display: none; }
      & .ms-call-log code { margin-block-start: 2px; }
    }
  }
  @container ms-stage (width < 360px) {
    .ms-lesson-stage-head { gap: 2px; padding-inline: 3px; }
    .ms-lesson-stage-head :is(button,.ms-lesson-playground) { padding-inline: 3px; font-size: 11px; }
    .ms-call-lines .ms-call { font-size: 11px; padding-inline: 4px; }
    .ms-call-lines strong { gap: 2px; white-space: nowrap; }
    .ms-call-lines svg { inline-size: 13px; }
  }
  @media (forced-colors: active) {
    .ms-call-snapshot + .ms-lesson-panel .ms-call-action, .ms-engine-bar [data-action="run"] {
      forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight;
      &:focus-visible { outline: 2px solid ButtonText; outline-offset: 2px; }
    }
    .ms-call-lines .ms-call[aria-pressed="true"] {
      outline: 2px solid Highlight; outline-offset: -2px; text-decoration: underline;
    }
    .ms-switchboard button:focus-visible { outline: 3px double Highlight; outline-offset: 1px; }
    .ms-source-rows [data-brushed].ms-brush-token { text-decoration: underline; }
    @media (width < 1024px) {
      .ms-lesson-progress { padding-block-start: 8px; }
      .ms-lesson-beats:has(.ms-lesson-progress) { --step-offset: calc(var(--stage-bottom) + 53px); }
    }
  }
}
`
