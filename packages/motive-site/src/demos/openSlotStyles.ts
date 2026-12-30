export const styles = `@layer site-components {
 @scope ([data-lesson="run-and-observe/model-checking"]) {
  .ms-lesson-article {overflow-wrap:anywhere; --ms-measure:68ch}
  .ms-lesson-intro .ms-deck {max-inline-size:82ch}
  .ms-lesson-beats .ms-eyebrow {display:none}
  .ms-lesson-beats .ms-inline-code, .ms-prose .ms-inline-code {overflow-wrap:anywhere; box-decoration-break:slice}
  .ms-lesson-beats h2 button {min-block-size:28px}
  .ms-lesson-article .ms-lesson-prose {margin-block-start:32px}
  .ms-lesson-prose .ms-prose {max-inline-size:960px}
  .ms-lesson-prose .ms-prose > section + section {border-block-start:1px solid var(--ms-hairline); padding-block-start:28px}
  .ms-prose > section > :is(p,ol,ul) {max-inline-size:var(--ms-measure); line-height:1.62}
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(li + li) {margin-block-start:1em}
  .ms-prose :is(figure,.ms-source-fold,.ms-table-scroll) {max-inline-size:none}
  .ms-table-scroll table {font-size:15px}
  .ms-table-scroll td:first-child {color:var(--ms-accent);white-space:nowrap}
  /* The preview positions tokens in ch units. Keep its text and paint layers aligned. */
  .ms-lesson-panel .ms-lesson-preview .ms-code-scroll {font-size:clamp(11px,1.5cqi,12px)}
  .ms-table-scroll :is(th,td) {padding:12px 16px 12px 0}
  .ms-lesson-actions button:enabled, .ms-lesson-status .ms-reset:enabled {border-color:var(--ms-ink-muted)}
  .ms-lesson-actions [data-action=Check]:enabled:not(:hover), .ms-slot [data-command=run] {
    background:var(--ms-accent); border-color:var(--ms-accent); color:var(--ms-on-accent);
  }
  .ms-lesson-action-group {padding:0; flex:0 1 auto}
  .ms-lesson-action-group .ms-lesson-group-label {margin:0; flex:0 1 auto}
  .ms-lesson-action-group button[aria-pressed] {padding-inline:5px; min-inline-size:30px}
  .ms-lesson-actions button[aria-pressed=true] {text-decoration:underline; text-underline-offset:3px}
  .ms-lesson-readouts dd {overflow-wrap:anywhere}
  .ms-more-reads {min-block-size:28px}
  .ms-slot {
    container: slot / inline-size; --pad:clamp(12px,2vw,20px);
    background:var(--ms-surface); border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    box-shadow:var(--ms-shadow); margin-block:24px; font-size:14px; line-height:1.5;
    text-wrap:wrap; scroll-margin-block-start:calc(var(--ms-header) + 12px);
  }
  .ms-slot button {
    min-block-size:40px; min-inline-size:0; padding:7px 12px; border-radius:var(--ms-key);
    font:560 14px/1.3 var(--ms-font); color:var(--ms-ink); text-wrap:balance;
    background:var(--ms-surface-raised); border:1px solid var(--ms-ink-muted);
  }
  .slot-modes {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-block-end:1px solid var(--ms-border)}
  .slot-modes button {background:transparent;border:0;border-radius:0;min-block-size:48px;color:var(--ms-ink-muted)}
  .slot-modes button[aria-pressed=true] {color:var(--ms-accent);box-shadow:inset 0 -3px currentColor}
  .slot-body, .slot-settings, .slot-settings > div, .slot-result {display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
  .slot-body {padding:var(--pad); gap:16px}
  .slot-settings {grid-template-columns:1.25fr 1fr}
  .slot-settings > div {align-content:start;gap:6px}
  .slot-settings button {text-align:start}
  .slot-settings button[aria-pressed=true] {color:var(--ms-accent);border-color:currentColor;background:var(--ms-accent-subtle);box-shadow:inset 3px 0 currentColor}
  .slot-binding {grid-column:1/-1; color:var(--ms-ink-muted); font:500 13px/1.5 var(--ms-mono)}
  .slot-actions {display:flex;gap:8px;flex-wrap:wrap}
  .ms-slot button:enabled:hover:not([data-command=run]) {background:var(--ms-accent-subtle);color:var(--ms-accent);border-color:currentColor}
  .ms-lesson-actions [data-action=Check]:focus-visible,
  .ms-slot [data-command=run]:hover,
  .ms-slot button:focus-visible {outline:2px solid var(--ms-accent);outline-offset:2px}
  .slot-result {
    --tone:var(--ms-warn); padding:14px; gap:5px; border-inline-start:3px solid var(--tone);
    background:var(--ms-well); font:480 13px/1.55 var(--ms-mono); border-radius:var(--ms-inner);
  }
  .slot-result[data-verdict=Passed] {--tone:var(--ms-ok)}
  .slot-result[data-verdict=Violated] {--tone:var(--ms-error)}
  .slot-result strong {color:var(--tone);font-size:16px}
  .slot-result span {color:var(--ms-ink-muted)}
  .slot-result pre {white-space:pre-wrap; overflow-wrap:break-word; word-break:normal; margin:4px 0; font:inherit}
  .slot-result b {padding-block-start:8px;border-block-start:1px solid var(--ms-border)}
  @container slot (width < 570px) {
    .slot-body,.slot-settings {gap:10px}
    .slot-settings {grid-template-columns:minmax(0,1fr)}
    .slot-settings > div {grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch}
    .slot-settings strong {grid-column:1/-1}
    .ms-slot button {font-size:13px;padding:6px}
    .slot-settings button {text-align:center}
    .slot-binding,.slot-result {font-size:12px}
    .slot-result {padding:10px}
    .slot-result strong {font-size:14px}
  }
  @media(width < 760px) {
    .ms-table-scroll :is(table,tbody,tr,td) {display:block}
    .ms-table-scroll thead {position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%)}
    .ms-table-scroll tr {border-block-start:1px solid var(--ms-border);padding-block:10px}
    .ms-table-scroll tr td {min-inline-size:0;padding:4px 0;border:0}
    .ms-table-scroll td:first-child {font-weight:600}
    .ms-lesson-controls .ms-lesson-actions button {font-size:11.5px;min-block-size:32px;padding-inline:5px}
    .ms-lesson-controls .ms-lesson-action-group button {min-inline-size:30px}
    .ms-lesson-controls {max-block-size:44%}
    .ms-lesson-controls .ms-lesson-status .ms-reset {min-block-size:30px}
    .ms-lesson-configuration {padding-block:6px}
    .ms-lesson-configuration h3 {margin-block-end:4px}
    .ms-lesson-configuration .ms-lesson-readouts > div {padding-block:2px}
    .ms-lesson-configuration .ms-lesson-readouts {grid-template-columns:minmax(0,1fr)}
    .ms-lesson-configuration .ms-lesson-readouts > div {display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 8px}
    .ms-lesson-configuration .ms-lesson-readouts dd {text-align:end}
  }
  @media(width <= 520px) {
    .ms-lesson-stage {margin-inline:-8px}
    .ms-lesson-controls .ms-lesson-actions {display:contents}
    .ms-lesson-controls {justify-content:flex-start;gap:4px}
    .ms-lesson-panel[data-panel=Topology] {overflow-anchor:none;container-type:size}
    .ms-lesson-topology {display:grid;grid-template-columns:minmax(0,1fr)}
    .ms-lesson-configuration {display:contents}
    .ms-lesson-configuration > * {margin-inline:10px}
    .ms-lesson-configuration h3 {margin-block-start:8px}
    .ms-lesson-configuration .ms-lesson-readouts {order:-1;margin-block:4px}
    /* Reserve space for the readouts and let the chart use the rest of the panel.
       The order starts with a long choice list and violations include a trace. */
    .ms-lesson-drawing {block-size:max(200px,100cqh - 80px)}
    .ms-lesson[data-beat=beat-1] .ms-lesson-drawing,
    .ms-lesson[data-beat=beat-4] .ms-lesson-topology:has([data-tone=error]) .ms-lesson-drawing {block-size:max(200px,100cqh - 118px)}
    .ms-lesson[data-beat=beat-5] .ms-lesson-drawing {block-size:max(234px,100cqh - 56px)}
    @media(height >= 680px) {
      .ms-lesson {--reading-height:31svh}
    }
    @media(forced-colors:active) {
      .ms-lesson-progress {padding-block-start:8px}
      .ms-lesson-beats:has(.ms-lesson-progress) {--step-offset:calc(var(--stage-bottom) + 53px)}
    }
  }
  @media(width < 360px) {
    .ms-source-fold summary span {display:block;margin-inline-start:1.2em}
    .ms-lesson-controls {gap:3px}
    .ms-lesson-controls .ms-lesson-actions button {font-size:11px;min-block-size:29px;padding-inline:3px}
    .ms-lesson-controls .ms-lesson-action-group button {min-inline-size:26px}
    .ms-lesson-controls .ms-lesson-action-group {gap:3px}
  }
  @media(forced-colors:active) {
    /* Keep the system foreground and fill together. Chromium otherwise
       paints a Canvas backdrop over the selected button, behind its text. */
    .ms-lesson-actions button:enabled:is([data-action=Check],[aria-pressed=true]),
    .ms-slot button:enabled[data-command=run] {
      forced-color-adjust:none; background:Highlight; border-color:Highlight; color:HighlightText
    }
    .ms-lesson-actions button:disabled {
      forced-color-adjust:none; background:ButtonFace; color:GrayText; border:1px dashed GrayText;
    }
    .ms-slot button {border:1px solid ButtonText}
    .ms-slot button[aria-pressed=true] {text-decoration:underline 2px; text-underline-offset:3px; border:2px solid Highlight}
    .slot-result {border:1px solid CanvasText}
  }
 }
}
/* The site puts phone tools in a side rail. A horizontal toolbar gives
   the parallel regions the whole width of the stage. */
[data-motive-site] [data-lesson="run-and-observe/model-checking"] {
  @media(width <= 520px) {
    & .ms-lesson-drawing [data-motive-chart][data-mode=viewport] {grid-template-rows:auto minmax(0,1fr)}
    & .ms-lesson-drawing [data-toolbar] {position:relative;inset:auto;justify-content:center;padding:2px 0;pointer-events:auto}
    & .ms-lesson-drawing [data-stage] {margin-inline-end:0}
    & .ms-lesson-drawing [data-tools] {flex-direction:row;gap:8px}
    /* Sizes here are SVG units before the fit transform. Only enlarge leaf names
       in the overview, where each has a single line and no secondary label. */
    & [data-lod=macro] [data-kind=Atomic] > text {font-size:30px}
    & [data-lod=macro] [data-kind=Done] > text {font-size:35px}
    & .ms-lesson-drawing [data-legend] {top:100%;right:8px;width:calc(100% - 16px)}
  }
}`
