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
  .ms-table-scroll td:first-child {color:var(--ms-accent)}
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
  .ms-slot button:enabled:hover {background:var(--ms-accent-subtle);color:var(--ms-accent);border-color:currentColor}
  .ms-slot button:focus-visible {outline:2px solid var(--ms-accent);outline-offset:2px}
  .slot-result {
    --tone:var(--ms-warn); padding:14px; gap:5px; border-inline-start:3px solid var(--tone);
    background:var(--ms-well); font:480 13px/1.55 var(--ms-mono); border-radius:var(--ms-inner);
  }
  .slot-result[data-verdict=Passed] {--tone:var(--ms-ok)}
  .slot-result[data-verdict=Violated] {--tone:var(--ms-error)}
  .slot-result strong {color:var(--tone);font-size:16px}
  .slot-result span {color:var(--ms-ink-muted)}
  .slot-result pre {white-space:pre-wrap; overflow-wrap:anywhere; margin:4px 0; font:inherit}
  .slot-result b {padding-block-start:8px;border-block-start:1px solid var(--ms-border)}
  .slot-foot {padding:12px var(--pad); border-block-start:1px solid var(--ms-hairline); color:var(--ms-ink-muted)}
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
    .ms-table-scroll td[data-column] {min-inline-size:0;padding:4px 0;border:0}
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
  /* Keep the verdict beside the controls on phones, where the active leaves
     would otherwise push it past the bottom of the scrollable diagram. */
  @media(width <= 520px) {
    .ms-lesson-panel[data-panel=Topology] {overflow-anchor:none}
    .ms-lesson-topology {display:grid;grid-template-columns:minmax(0,1fr)}
    .ms-lesson-configuration {display:contents}
    .ms-lesson-configuration > * {margin-inline:10px}
    .ms-lesson-configuration h3 {margin-block-start:8px}
    .ms-lesson-configuration .ms-lesson-readouts {margin-block:4px}
    .ms-lesson-topology:has(.ms-lesson-readouts > :first-child:not([data-tone=neutral])),
    .ms-lesson:is([data-beat=beat-2],[data-beat=beat-5]) .ms-lesson-topology {
      & .ms-lesson-readouts {order:-1}
      & .ms-lesson-drawing {block-size:clamp(184px,22svh,216px)}
    }
  }
  @media(width < 360px) {
    .ms-lesson-controls .ms-lesson-actions {gap:3px}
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
    .ms-slot button {border:1px solid ButtonText}
    .ms-slot button[aria-pressed=true] {text-decoration:underline 2px; text-underline-offset:3px; border:2px solid Highlight}
    .slot-result {border:1px solid CanvasText}
  }
 }
}`
