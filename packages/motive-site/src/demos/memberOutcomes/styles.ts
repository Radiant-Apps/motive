export const styles = `
@layer site-components {
 @scope ([data-lesson="multiplicity/member-outcomes-and-aggregate-barriers"]) {
  .ms-lesson-article { --ms-measure: 65ch; }
  .ms-lesson-prose, .ms-pagination { max-inline-size: 960px; }
  .ms-lesson-prose .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) { max-inline-size: 100%; }
  @media (width < 365px) { .ms-lesson-article .ms-lesson-intro h1 { font-size: 7.9vw; } }
  .ms-lesson-article .ms-lesson-prose:first-child { margin-block-start: 0; }
  .ms-lesson-article .ms-inline-code { white-space: normal; overflow-wrap:anywhere; }
  .mo-lab {
    container: rollout / inline-size; font: 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums;
    margin-block: 16px 24px; background: var(--ms-surface); border: 1px solid var(--ms-border);
    border-radius: var(--ms-radius); box-shadow: var(--ms-shadow);
  }
  .mo-lab > * { --pad: clamp(12px,2cqi,18px); }
  .mo-controls, .mo-pick, .mo-actions, .mo-policy, .mo-buttons, .mo-roster, .mo-row, .mo-heading, .mo-progress {
    display:flex; align-items:center; flex-wrap:wrap; gap: 6px;
  }
  .mo-controls, .mo-regions, .mo-barrier, .mo-trace { padding: var(--pad); }
  .mo-controls { justify-content: space-between; gap: 10px; }
  .mo-policy { gap: 10px; font-size: 13px; }
  .mo-lab button {
    min-block-size: 34px; padding: 5px 10px; font: 560 13px/1.3 var(--ms-font);
    background: var(--ms-surface-raised); border-radius: 6px;
    border: 1px solid var(--ms-ink-muted); color: var(--ms-ink); box-shadow:var(--ms-key-shadow);
  }
  .mo-lab :is(button,summary) { scroll-margin-block: calc(var(--ms-header) + 8px); }
  .mo-lab :is(button,summary):focus-visible { outline: 2px solid var(--ms-accent); outline-offset: 2px; z-index: 1; }
  .mo-lab button:disabled { border-style:dashed; color:var(--ms-ink-muted); box-shadow:none; }
  .mo-pick { gap: 0; padding: 2px; background:var(--ms-well); border: 1px solid var(--ms-ink-muted); border-radius:9px; }
  .mo-pick button { box-shadow: none; background:transparent; border-color: transparent; min-block-size:30px; }
  .mo-pick button[aria-pressed=true] { background:var(--ms-accent); color:var(--ms-on-accent); }
  .mo-lab button:enabled:hover { border-color:var(--ms-accent); text-decoration:underline; text-underline-offset:3px; }
  .mo-grid { display:grid; grid-template-columns: minmax(0,1.1fr) minmax(0,1fr); border-block:1px solid var(--ms-border); }
  .mo-barrier { background:var(--ms-well); border-inline-start:1px solid var(--ms-border); }
  .mo-lab small, .mo-progress, .mo-roster { color:var(--ms-ink-muted); font-size:13px; }
  .mo-roster, .mo-progress { gap:4px 12px; }
  .mo-roster { display:grid; grid-template-columns:auto 1fr; margin-block-end:10px; }
  .mo-roster span, .mo-progress, .mo-key, .mo-heading, .mo-commit, .mo-exit, .mo-barrier pre, .mo-buttons strong {
    font-family:var(--ms-mono); font-variant-ligatures:none;
  }
  .mo-roster span, .mo-progress span, .mo-exit strong { color:var(--ms-ink); }
  .mo-row { padding-block: 11px; border-block-start:1px solid var(--ms-hairline); gap: 6px 10px; }
  .mo-key { display:flex; align-items:baseline; flex-wrap:wrap; gap:3px 10px; }
  .mo-key strong, .mo-heading strong { font-size:15px; }
  .mo-slot { margin-inline-start:auto; font-size:13px; font-weight:570; color:var(--ms-ink-muted); }
  [data-slot=Running] .mo-slot { color:var(--ms-accent); }
  .mo-buttons { inline-size:100%; min-block-size:34px; }
  .mo-buttons button { flex:auto; }
  .mo-buttons [data-command^=Again] { margin-inline-start:auto; flex:none; }
  .mo-buttons strong { font-size:13px; }
  .mo-progress { padding-block-start:12px; border-block-start:1px solid var(--ms-border); }
  .mo-heading { justify-content:space-between; }
  .mo-outcome { font: 600 13px/1.4 var(--ms-font); color:var(--ms-error); }
  [data-phase=RollingOut] .mo-outcome { color:var(--ms-accent); }
  [data-phase=Reviewed] .mo-outcome, [data-channel=MemberDone] { color:var(--ms-ok); }
  [data-channel=MemberError] { color:var(--ms-warn); }
  [data-channel=MemberDefect], .mo-warning { color:var(--ms-error); }
  .mo-row .mo-key { color:var(--ms-ink); }
  .mo-barrier > small { display:block; padding-block: 8px; }
  .mo-lab .mo-token summary { border:0; font-size:13px; padding-block:8px; }
  .mo-exit:not([data-channel]) { color:var(--ms-ink-muted); }
  .mo-exit { display:grid; gap:4px; padding-block:11px; border-block-start:1px solid var(--ms-hairline); font-size:13px; }
  .mo-lab summary { color:var(--ms-accent); padding-block:9px; font-weight:560; border-block-start:1px solid var(--ms-border); }
  .mo-barrier pre { white-space:pre-wrap; overflow-wrap:anywhere; font-size:13px; }
  .mo-commit { display:grid; grid-template-columns:minmax(0, 29ch) minmax(0,1fr); gap:4px 16px; padding-block:8px; font-size:13px; }
  .mo-commit + .mo-commit { border-block-start:1px solid var(--ms-hairline); }
  .mo-commit:last-child { padding-block-end:0; }
  .mo-trace .mo-heading { margin-block-end:6px; }
  .mo-trace .mo-heading strong { font:600 14px/1.4 var(--ms-font); }
  .mo-step { display:grid; grid-template-columns: 11ch minmax(0,1fr); gap:12px; }
  .mo-step + .mo-step { margin-block-start:5px; }
  .mo-step[data-rule="Regions.Done"] { color:var(--ms-ok); font-weight:600; }
  @container rollout (width >= 685px) {
    .mo-roster { min-block-size:47px; align-content:start; }
    .mo-row, .mo-exit { min-block-size:85px; align-content:center; }
  }
  @container rollout (width < 850px) {
    .mo-policy { order:1; inline-size:100%; }
    .mo-controls { gap:8px; }
    .mo-lab button { padding-inline:7px; }
  }
  @container rollout (width < 685px) {
    .mo-grid { grid-template-columns:minmax(0,1fr); }
    .mo-barrier { border-inline-start:0; border-block-start:1px solid var(--ms-border); }
    .mo-exit { grid-template-columns:minmax(8ch,auto) 1fr; gap:12px; }
    .mo-commit { grid-template-columns:minmax(0,1fr); }
  }
  @container rollout (width < 470px) {
    .mo-lab button { font-size:12px; padding-inline:5px; }
    .mo-pick button { flex:auto; }
    .mo-policy { display:grid; gap:4px; }
    .mo-actions, .mo-buttons { gap:4px; }
    .mo-actions button { flex:auto; }
    .mo-roster { gap:4px 8px; font-size:12px; }
    .mo-roster span, .mo-key small, .mo-slot, .mo-progress, .mo-exit { font-size:12px; }
  }
  @container rollout (width < 335px) {
    .mo-controls > .mo-pick, .mo-actions { width:100%; }
    .mo-policy .mo-pick, .mo-buttons { flex-wrap:nowrap; }
    .mo-buttons button { padding-inline:3px; }
    .mo-exit { grid-template-columns:1fr; gap:2px; }
    .mo-key { gap:5px; }
  }
  @media (forced-colors:active) {
    .mo-lab { --ms-accent: CanvasText; --ms-ok: CanvasText; --ms-error: CanvasText; --ms-warn: CanvasText; }
    .mo-pick button[aria-pressed=true] { forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:Highlight; }
    .mo-lab :is(button,summary):focus-visible { outline-color:CanvasText; }
    .mo-step[data-rule="Regions.Done"] span { text-decoration:underline; }
  }
 }
}
`
