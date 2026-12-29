import { instrumentStyles } from "../coreConcepts/styles.js"

export const styles = `@layer site-components {
 @scope ([data-lesson="side-effects/activity-error"]) {
  ${instrumentStyles}
  .ms-lesson-article .ms-lesson-prose {max-inline-size:60rem}
  .ms-prose p { text-wrap:pretty; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose figure .ms-code-scroll pre {inline-size:max-content}
  .ms-prose figure .ms-code-scroll :is(code,.ms-source) {white-space:pre;overflow-wrap:normal}
  .ms-source-fold summary, .ms-code-frame .ms-copy {min-block-size:36px}
  .ms-prose .ms-table-scroll {overflow-wrap:anywhere}
  .ae-lab {margin-block:1.25rem 1.75rem; --pad:clamp(12px,1.6vw,20px)}
  .ae-lab > .cc-bar {padding-block:12px}
  .ae-lab button:enabled[data-command=retry], .ae-lab .ae-choices button[aria-current=true] {
    background:var(--ms-accent);color:var(--ms-on-accent);border:1px solid var(--ms-accent)
  }
  .ae-lab button[aria-current=true] small {color:inherit}
  .ae-choices {display:grid;grid-template-columns:2fr 1fr;gap:12px;padding:14px var(--pad) 18px}
  .ae-choices > div {display:grid;gap:8px;grid-template-columns:minmax(0,1fr);align-content:start}
  .ae-choices > div:first-child {grid-template-columns:repeat(2,minmax(0,1fr))}
  .ae-choices strong {grid-column:1/-1;font-weight:600}
  .ae-choices button {display:grid;align-content:start;justify-content:stretch;justify-items:start;text-align:start;gap:2px;font-family:var(--ms-mono);text-wrap:pretty}
  .ae-choices small {font-size:13px}
  .ae-status {background:var(--ms-well);border-radius:0 0 var(--ms-radius) var(--ms-radius)}
  @container cc (width >= 670px) { .ae-status {grid-template-columns:52% 48%} }
  .ae-status dl {display:grid;align-content:start;gap:10px;padding:var(--pad);margin:0;min-inline-size:0}
  .ae-status dl:first-child > div {display:grid;grid-template-columns:8.5rem minmax(0,1fr);gap:8px;align-items:baseline}
  .ae-status dt {font:540 14px/1.5 var(--ms-font);color:var(--ms-ink-muted)}
  .ae-status dd {font:500 13px/1.6 var(--ms-mono);margin:0;white-space:normal}
  .ae-status dl + dl dt {margin-block-end:2px}
  .ae-status dl + dl > :nth-child(-n+2) dt {font-family:var(--ms-mono);font-size:13px}
  .ae-status [data-ink] {font-weight:650}
  @container cc (width >= 760px) {
    .ae-status dl:first-child > div {grid-template-columns:9.5rem minmax(0,1fr)}
  }
  @container cc (width < 800px) {
    .ae-lab button {--key-pad:8px;font-size:13px}
    .ae-lab .cc-actions {align-self:center}
  }
  @container cc (width < 670px) {
    .ae-status dl:first-child > div {grid-template-columns:1fr;gap:1px}
    .ae-choices, .ae-status {grid-template-columns:minmax(0,1fr)}
    .ae-choices > div:last-child {grid-template-columns:repeat(2,minmax(0,1fr))}
    .ae-status dl + dl {border-inline-start:none;border-block-start:1px solid var(--ms-hairline)}
    .ae-lab :is(.cc-actions,.cc-options) {inline-size:100%;justify-content:space-between}
    .ae-lab .cc-bar:has(.cc-actions > :only-child) {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px}
    .ae-lab .cc-options {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:stretch}
  }
  @container cc (width < 410px) {
    .ae-choices button {gap:1px;padding:6px 4px}
    .ae-choices small {font-size:12px}
    .ae-lab .cc-actions {gap:4px}
  }
  @container cc (width < 340px) {
    .ae-lab .cc-bar button {--key-pad:3px}
    .ae-lab .cc-options button[data-command=on][aria-pressed=false] {padding-inline:var(--key-pad)}
    .ae-lab .ae-choices > div {grid-template-columns:minmax(0,1fr);gap:6px}
    .ae-choices button {padding-inline:var(--key-pad)}
  }
  @media(prefers-reduced-motion:no-preference) {
    .ae-lab button:enabled:active {transform:translateY(1px)}
  }
  @media(forced-colors:active) {
    .ae-lab button:enabled:is([aria-pressed=true],[data-command=retry]), .ae-lab .ae-choices button[aria-current=true] {
      forced-color-adjust:none;background:Highlight;color:HighlightText;border:1px solid Highlight
    }
    .ae-lab [data-ink] {color:CanvasText}
    .ae-lab button:focus-visible {outline:2px solid CanvasText;outline-offset:2px}
  }
 }
}`
