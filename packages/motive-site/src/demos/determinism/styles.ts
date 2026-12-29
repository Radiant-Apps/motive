export const styles = `@layer site-components {
 @scope ([data-lesson="understand/determinism-canonical-ir-and-identity"]) {
  .ms-lesson-intro .ms-eyebrow { display:none; }
  .ms-lesson-prose { max-inline-size: 56rem; }
  .ms-lesson-prose :is(.ms-inline-code,a) { overflow-wrap:anywhere; }
  .ms-lesson-prose .ms-inline-code { box-decoration-break:slice; }
  .ms-lesson-prose p a { padding-block:3px; }
  .ms-lesson-prose .ms-table-scroll :is(th,td) { min-inline-size:0; overflow-wrap:anywhere; }
  @media (width >= 560px) {
    .ms-table-scroll td[data-column="Sequence changes?"] {white-space:nowrap}
  }
  .dt-instrument {
    container: dt / inline-size; --pad:clamp(12px,2vw,20px);
    background:var(--ms-surface); color:var(--ms-ink); box-shadow:var(--ms-shadow);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    margin-block:1.6rem; line-height:1.5; font-size:14px; overflow-wrap:anywhere;
    font-variant-numeric:tabular-nums lining-nums;
  }
  .dt-instrument * { min-inline-size:0; }
  .dt-instrument strong {font-weight:625}
  .dt-instrument .dt-mono, .dt-instrument .dt-badge {
    font:500 13px/1.55 var(--ms-mono); font-variant-ligatures:none;
    font-variant-numeric:tabular-nums lining-nums;
  }
  .dt-instrument [data-tone=ok] {color:var(--ms-ok)}
  .dt-instrument [data-tone=warn] {color:var(--ms-warn)}
  .dt-instrument [data-tone=error] {color:var(--ms-error)}
  .dt-instrument [data-tone=muted],.dt-header,.dt-hash,.dt-original {color:var(--ms-ink-muted)}
  .dt-instrument .dt-badge {
    display:inline-block; padding:2px 7px; border:1px solid currentColor; border-radius:5px;
    font-weight:600; font-size:12px; line-height:1.45;
  }
  .dt-bar,.dt-result,.dt-line,.dt-modes {
    display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px;
  }
  .dt-bar,.dt-result,.dt-json { padding:14px var(--pad); }
  .dt-bar {justify-content:space-between; border-block-end:1px solid var(--ms-hairline)}
  .dt-modes {align-items:stretch; gap:5px; padding:4px; border:1px solid var(--ms-hairline); border-radius:calc(var(--ms-key) + 4px); background:var(--ms-well)}
  .dt-modes button {flex:auto}
  .dt-actions {display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:8px; padding:var(--pad)}
  .dt-commands .dt-actions {grid-template-columns:repeat(6,minmax(0,1fr))}
  .dt-commands button {grid-column:span 2}
  .dt-commands button:nth-last-child(-n+2) {grid-column:span 3}
  .dt-instrument button {
    color:var(--ms-ink); background:var(--ms-surface-raised); border:1px solid var(--ms-border);
    border-radius:var(--ms-key); min-block-size:40px; min-inline-size:32px;
    padding:7px 11px; font:560 14px/1.4 var(--ms-font); text-wrap:balance;
    box-shadow:var(--ms-key-shadow); white-space:normal;
  }
  .dt-modes button[aria-pressed=false], .dt-bar button[data-command=reset-commands] {
    border-color:transparent; background:transparent; box-shadow:none;
  }
  .dt-bar button[data-command=reset-commands] {color:var(--ms-ink-muted)}
  .dt-instrument button:enabled:not([aria-pressed=true]):is(:hover,:focus-visible) {background:var(--ms-accent-subtle); color:var(--ms-accent); border-color:currentColor}
  .dt-instrument button:disabled {border-style:dashed; color:var(--ms-ink-muted); box-shadow:none; background:var(--ms-well)}
  .dt-instrument button[aria-pressed=true] {background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent)}
  .dt-instrument button[aria-pressed=true]::before {content:"✓" / ""; margin-inline-end:6px}
  .dt-instrument button[aria-pressed=false] {padding-inline:20px}
  .dt-instrument :is(button, summary) {scroll-margin-block:calc(var(--ms-header) + 16px) 24px}
  .dt-instrument :is(button, summary):focus-visible {outline:2px solid var(--ms-accent); outline-offset:3px}
  .dt-instrument button:active {box-shadow:none}
  .dt-result {background:var(--ms-well); border-block:1px solid var(--ms-hairline)}
  .dt-result > .dt-mono {margin-inline-start:auto; white-space:nowrap}
  .dt-result .dt-badge {font-size:14px}
  .dt-payload,.dt-ledger {display:grid; grid-template-columns:repeat(2,minmax(0,1fr))}
  .dt-payload > div,.dt-slot {display:grid; align-content:start; gap:8px; padding:var(--pad)}
  .dt-digest {grid-column:1/-1; border-block-start:1px solid var(--ms-hairline)}
  .dt-hash strong {color:var(--ms-ink)}
  .dt-original {font-size:13px}
  .dt-ledger {border-block-end:1px solid var(--ms-hairline)}
  .dt-slot > :last-child {color:var(--ms-accent)}
  .dt-slot + .dt-slot,.dt-payload > div:nth-child(2) {border-inline-start:1px solid var(--ms-hairline)}
  .dt-row {display:grid; grid-template-columns:minmax(10.5rem, .95fr) repeat(2,minmax(0,1.15fr)) 5.25rem; align-items:baseline; gap:8px 12px; padding:10px var(--pad)}
  .dt-row + .dt-row,.dt-json {border-block-start:1px solid var(--ms-hairline)}
  .dt-row > :last-child {justify-self:end}
  .dt-row[data-same=false] {background:var(--ms-warn-soft,var(--ms-well))}
  .dt-header {font-size:13px}
  .dt-row small {display:none}
  .dt-value summary,.dt-value summary .dt-mono {font-size:12px}
  .dt-instrument .dt-value[open] > .dt-mono {display:block; margin-block:5px; user-select:all;}
  .dt-instrument summary {cursor:pointer; min-block-size:28px; padding-block:3px; color:var(--ms-accent); font-weight:560}
  .dt-instrument summary:hover {text-decoration:underline}
  .dt-json > .dt-mono {display:block; margin-block-start:12px; user-select:all}
  @container dt (width < 735px) {
    .dt-presets {grid-template-columns:repeat(2,minmax(0,1fr))}
  }
  @container dt (width < 670px) {
    .dt-row {grid-template-columns:repeat(2,minmax(0,1fr))}
    .dt-row .dt-badge {grid-area:1/2}
    .dt-row small {display:block; color:var(--ms-ink-muted); font-size:12px}
    .dt-header {display:none}
  }
  @container dt (width < 580px) {
    .dt-instrument .dt-actions,.dt-ledger,.dt-payload {grid-template-columns:minmax(0,1fr)}
    .dt-commands .dt-actions button {grid-column:auto}
    .dt-slot + .dt-slot,.dt-payload > div:nth-child(2) {border-inline-start:0; border-block-start:1px solid var(--ms-hairline)}
    .dt-result > .dt-mono {margin-inline-start:0}
  }
  @container dt (width < 410px) {
    .dt-row {grid-template-columns:1fr auto}
    .dt-before,.dt-after {grid-column:1/-1; display:grid; grid-template-columns:4.25rem minmax(0,1fr); column-gap:6px; align-items:baseline}
    .dt-bar .dt-modes {inline-size:100%; display:grid; grid-template-columns:repeat(2,minmax(0,1fr))}
    .dt-modes button[aria-pressed] {padding-inline:4px}
  }
  @media (prefers-reduced-motion: no-preference) {
    .dt-instrument button {transition:box-shadow 100ms ease}
  }
  @media (prefers-reduced-motion: reduce) { .dt-instrument button { transition:none; } }
  @media (forced-colors:active) {
    .dt-instrument summary {color:LinkText}
    .dt-slot > :last-child {color:CanvasText}
    .dt-instrument .dt-bar button,.dt-instrument button {border-color:ButtonText}
    .dt-instrument button[aria-pressed=true] {outline:2px solid Highlight; outline-offset:-4px}
    .dt-instrument :is(button,summary):focus-visible {outline-color:Highlight}
    .dt-instrument .dt-badge {border-color:CanvasText}
  }
 }
}`
