/** A self-contained stylesheet for the shell. Host theme tokens take
 * precedence over both palettes. Dividers are decorative. Controls and
 * keyboard focus use a separate, higher-contrast stroke. */
const light = `
  color-scheme: light;
  --mw-paper: var(--motive-surface, oklch(1 0 0));
  --mw-base: var(--motive-background, oklch(0.979 0.004 255));
  --mw-raised: var(--motive-surface-raised, oklch(0.955 0.006 255));
  --mw-ink: var(--motive-text, oklch(0.235 0.018 255));
  --mw-secondary: var(--motive-text-muted, oklch(0.445 0.022 255));
  --mw-line: var(--motive-divider, oklch(0.872 0.011 255));
  --mw-stroke: var(--motive-border-strong, oklch(0.545 0.027 255));
  --mw-accent: var(--motive-accent, oklch(0.437 0.155 259));
  --mw-active: var(--motive-selected, oklch(0.929 0.032 255));
  --mw-good: var(--motive-success, oklch(0.391 0.084 164));
  --mw-warn: var(--motive-warning, oklch(0.409 0.088 67));
  --mw-error: var(--motive-danger, oklch(0.46 0.165 27));
  --mw-on-accent: var(--motive-on-accent, oklch(1 0 0));
  --mw-shadow: 0 8px 24px oklch(0.24 0.02 255 / 0.12);`

const dark = `
  color-scheme: dark;
  --mw-paper: var(--motive-surface, oklch(0.219 0.011 255));
  --mw-base: var(--motive-background, oklch(0.184 0.009 255));
  --mw-raised: var(--motive-surface-raised, oklch(0.271 0.014 255));
  --mw-ink: var(--motive-text, oklch(0.955 0.004 255));
  --mw-secondary: var(--motive-text-muted, oklch(0.765 0.018 255));
  --mw-line: var(--motive-divider, oklch(0.339 0.014 255));
  --mw-stroke: var(--motive-border-strong, oklch(0.627 0.024 255));
  --mw-accent: var(--motive-accent, oklch(0.811 0.097 255));
  --mw-active: var(--motive-selected, oklch(0.321 0.053 255));
  --mw-good: var(--motive-success, oklch(0.818 0.107 164));
  --mw-warn: var(--motive-warning, oklch(0.842 0.106 77));
  --mw-error: var(--motive-danger, oklch(0.815 0.118 27));
  --mw-on-accent: var(--motive-on-accent, oklch(0.18 0.02 255));
  --mw-shadow: 0 8px 24px oklch(0 0 0 / 0.32);`

export const workbenchStyles = `
.motive-wb {
  ${light}
  display: flex;
  flex-direction: column;
  --mw-radius: var(--motive-radius, 7px);
  --mw-inset: 2px;
  --mw-inner: max(0px, calc(var(--mw-radius) - var(--mw-inset)));
  --mw-mono: var(--motive-font-mono, ui-monospace, "SFMono-Regular", Consolas, monospace);
  font: 400 13px/1.5 var(--motive-font-sans, system-ui, sans-serif);
  font-variant-numeric: tabular-nums lining-nums;
  color: var(--mw-ink);
  background: var(--mw-paper);
  border: 1px solid var(--mw-line);
  border-radius: var(--mw-radius);
  position: relative;
  isolation: isolate;
  max-inline-size: 100%;
  overflow-wrap: anywhere;
  text-align: start;
  container: motive-wb / inline-size;
}
.motive-wb[data-motive-polarity="dark"] { ${dark} }
@media (prefers-color-scheme: dark) {
  .motive-wb:not([data-motive-polarity]) { ${dark} }
}
.motive-wb, .motive-wb * { box-sizing: border-box; min-inline-size: 0; }
.motive-wb [hidden] { display: none; }
.motive-wb :where(h3,h4,ul,ol,dl,dd,p,pre) { margin: 0; padding: 0; }
.motive-wb :where(button,input,textarea,select,summary) {
  min-block-size: 24px;
  min-inline-size: 24px;
  color: inherit;
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums lining-nums;
}
.motive-wb :where(button,summary) { cursor: pointer; }
.motive-wb :where(button,input,textarea,select) {
  border: 1px solid var(--mw-stroke);
  border-radius: var(--mw-inner);
  background: var(--mw-paper);
  padding-inline: 7px;
  max-inline-size: 100%;
}
.motive-wb :where(button) {
  font-weight: 520;
  line-height: 1.3;
  transition: background-color 100ms ease-out, border-color 100ms ease-out;
}
.motive-wb button:disabled, .motive-wb [aria-disabled="true"] {
  color: var(--mw-secondary);
  background-color: var(--mw-base);
  cursor: default;
}
.motive-wb[data-motive-polarity="dark"] button:disabled,
.motive-wb[data-motive-polarity="dark"] [aria-disabled="true"] {
  color: oklch(0.68 0.014 260);
  background-color: var(--mw-base);
  border-style: solid;
  border-color: var(--mw-line);
}
.motive-wb[data-motive-polarity="dark"] .mw-transport-buttons button:disabled {
  background-color: transparent;
  border-color: transparent;
}
.motive-wb button:hover:enabled, .motive-wb .mw-row:hover { background-color: var(--mw-raised); }
.motive-wb button:active:enabled { background-color: var(--mw-active); }
.motive-wb:focus-visible, .motive-wb :focus-visible {
  outline: 2px solid var(--mw-accent);
  outline-offset: -2px;
}
.motive-wb :where(button,input,textarea,select,summary,[role="slider"]):focus-visible { outline-offset: 1px; }
.motive-wb :where(code,pre,time,kbd,.mw-seq,.mw-countdown) { font: 12px/1.5 var(--mw-mono); }
.motive-wb :where(.mw-meta,.mw-storage,.mw-caption,.mw-availability,kbd) { font-size: 12px; color: var(--mw-secondary); }
.motive-wb :where(.mw-line,.mw-actions,.mw-bar,.mw-caption,.mw-status,.mw-status-group,.mw-status-actions,
  .mw-segment,.mw-transport-bar,.mw-transport-buttons,.mw-configuration) { display: flex; align-items: center; gap: 8px; }
.motive-wb :where(.mw-line,.mw-actions,.mw-configuration,.mw-transport-bar) { flex-wrap: wrap; }
.motive-wb :where(.mw-bar,.mw-caption,.mw-status,.mw-transport-bar) {
  background: var(--mw-base);
  padding-inline: 10px;
  min-block-size: 32px;
  border-block-end: 1px solid var(--mw-line);
}
.motive-wb .mw-status {
  justify-content: space-between;
  min-block-size: 36px;
  border-radius: var(--mw-radius) var(--mw-radius) 0 0;
  white-space: nowrap;
  font-size: 12px;
  contain: layout style;
}
.motive-wb .mw-health { display: inline-flex; align-items: center; gap: 10px; }
.motive-wb .mw-availability::before {
  content: "";
  display: inline-block;
  inline-size: 6px;
  block-size: 6px;
  background: currentColor;
  border-radius: 50%;
  margin-inline-end: 5px;
  vertical-align: 1px;
}
.motive-wb .mw-status-group { gap: 12px; overflow-x: auto; scrollbar-width: thin; }
.motive-wb :where(.mw-status-group,.mw-status-actions) * { flex: none; }
.motive-wb .mw-status-actions { flex: none; gap: 6px; contain: layout style; }
.motive-wb .mw-segment {
  gap: 0;
  border-radius: var(--mw-radius);
  padding: var(--mw-inset);
  background: var(--mw-raised);
}
.motive-wb .mw-segment button { border-color: transparent; background: transparent; }
.motive-wb .mw-segment button[aria-pressed="true"] {
  background: var(--mw-paper);
  border-color: var(--mw-stroke);
  color: var(--mw-accent);
}
.motive-wb :where(.mw-badge,.mw-token) {
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  padding-inline: 6px;
  border-radius: var(--mw-inner);
  background: var(--mw-raised);
}
.motive-wb .mw-badge { color: var(--mw-accent); background: var(--mw-active); white-space: nowrap; }
.motive-wb .mw-badge[data-live="true"], .motive-wb .mw-token[data-status="delivered"],
.motive-wb .mw-availability[data-status="Ready"], .motive-wb [data-change="Added"] { color: var(--mw-good); }
.motive-wb .mw-availability:not([data-status="Ready"]), .motive-wb .mw-token[data-status="warning"],
.motive-wb .mw-token[data-status="exhausted"] { color: var(--mw-warn); }
.motive-wb .mw-token[data-status="refused"], .motive-wb .mw-token[data-status="error"],
.motive-wb .mw-error, .motive-wb [data-change="Removed"] { color: var(--mw-error); }
.motive-wb .mw-pane-switch { display: none; }
.motive-wb .mw-main { display: flex; flex-direction: column; }
.motive-wb .mw-split {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0,1fr) 0 minmax(248px,var(--mw-inspector-width));
  align-items: stretch;
}
.motive-wb .mw-splitter {
  position: relative;
  z-index: 2;
  display: grid;
  place-items: center;
  inline-size: 24px;
  margin-inline-start: -12px;
  cursor: col-resize;
  touch-action: none;
}
.motive-wb .mw-splitter span {
  background: var(--mw-stroke);
  inline-size: 3px;
  block-size: 32px;
  border-radius: 2px;
}
.motive-wb .mw-splitter:is(:hover,:focus-visible,[data-dragging="true"]) span { background: var(--mw-accent); }
.motive-wb .mw-side { position: relative; border-inline-start: 1px solid var(--mw-line); }
.motive-wb .mw-canvas {
  display: grid;
  flex: 1;
  min-block-size: clamp(280px, 44vh, 520px);
  background: var(--mw-paper);
  border-block-end: 1px solid var(--mw-line);
}
.motive-wb .mw-main[data-fork] .mw-canvas { min-block-size: 224px; }
.motive-wb .mw-preview {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 16px;
  min-block-size: clamp(248px, 41vh, 480px);
  padding: 44px 13%;
}
.motive-wb .mw-preview .mw-caption { background: none; border: 0; color: var(--mw-ink); }
.motive-wb .mw-main[data-fork] .mw-preview { min-block-size: 192px; padding-block: 28px; }
.motive-wb .mw-configuration { justify-content: center; }
.motive-wb .mw-config-item {
  background: var(--mw-base);
  font: 12px/1.4 var(--mw-mono);
  padding: 6px 10px;
  overflow-wrap: anywhere;
}
.motive-wb .mw-config-item[data-focused="true"] { border-color: var(--mw-accent); background: var(--mw-active); }
.motive-wb .mw-transport { container: mw-deck / inline-size; }
.motive-wb .mw-transport-bar {
  min-block-size: 36px;
  padding-block: 3px;
  background: var(--mw-paper);
  contain: layout style;
}
.motive-wb .mw-transport-buttons {
  gap: 0;
  padding: var(--mw-inset);
  border-radius: var(--mw-radius);
  background: var(--mw-base);
}
.motive-wb .mw-transport-buttons button { border-color: transparent; background-color: transparent; }
.motive-wb .mw-transport-buttons button:hover:enabled { color: var(--mw-accent); background: var(--mw-active); }
.motive-wb .mw-status-actions kbd {
  display: inline-grid;
  place-items: center;
  min-inline-size: 17px;
  padding: 0 3px;
  margin-inline-start: 3px;
  font: 500 11px/15px var(--mw-mono);
  background: var(--mw-raised);
  border: 1px solid var(--mw-line);
  border-radius: 4px;
}
.motive-wb .mw-transport-buttons button { min-inline-size: 26px; padding-inline: 3px; font-size: 13px; }
.motive-wb .mw-track {
  position: relative;
  flex: 1 1 96px;
  block-size: 28px;
  min-inline-size: 64px;
  margin-inline: 8px;
  cursor: ew-resize;
  touch-action: none;
  user-select: none;
  contain: layout style;
}
.motive-wb .mw-track-line, .motive-wb .mw-thumb {
  position: absolute;
  inset-block-start: 50%;
  border-radius: 2px;
  pointer-events: none;
}
.motive-wb .mw-track-line {
  inset-inline: 0;
  block-size: 3px;
  transform: translateY(-50%);
  background: linear-gradient(to right, var(--mw-accent) var(--mw-position), var(--mw-stroke) var(--mw-position));
}
.motive-wb .mw-thumb {
  inset-inline-start: var(--mw-position);
  transform: translate(-50%,-50%);
  block-size: 18px;
  inline-size: 8px;
  border: 1px solid var(--mw-on-accent);
  border-radius: 3px;
  background-color: var(--mw-accent);
}
.motive-wb .mw-seq { font-weight: 560; }
.motive-wb .mw-diary {
  position: relative;
  block-size: calc(var(--mw-visible) * var(--mw-row-height));
  overflow: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  contain: strict;
  container: mw-deck / inline-size;
  cursor: default;
}
.motive-wb .mw-runway { position: relative; }
.motive-wb .mw-row {
  display: grid;
  grid-template-columns: minmax(50px, 10%) minmax(0, 1fr) minmax(0, 0.75fr) minmax(0, 1.5fr) 94px;
  align-items: center;
  gap: 10px;
  padding-inline: 12px;
  position: absolute;
  inset-inline: 0;
  block-size: var(--mw-row-height);
  border-block-end: 1px solid var(--mw-line);
  border-inline-start: 3px solid transparent;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  user-select: none;
  contain: size layout style;
}
.motive-wb .mw-row * { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.motive-wb .mw-outcome { color: var(--mw-secondary); }
.motive-wb .mw-row[aria-selected="true"] {
  border-inline-start-color: var(--mw-accent);
  color: var(--mw-accent);
  background-color: var(--mw-active);
}
.motive-wb .mw-side .mw-inspector { position: absolute; inset: 0; contain: strict; }
.motive-wb .mw-inspector-base { display: flex; flex-direction: column; block-size: 100%; }
.motive-wb .mw-tabs { gap: 4px; padding-inline: 8px; min-block-size: 36px; }
.motive-wb .mw-tabs button {
  background: transparent;
  border-color: transparent;
  border-block-end: 2px solid transparent;
  border-radius: 0;
  min-block-size: 32px;
}
.motive-wb .mw-tabs button[aria-selected="true"] { border-block-end-color: var(--mw-accent); color: var(--mw-accent); }
.motive-wb :where(.mw-panel,.mw-anatomy) { overflow: auto; overscroll-behavior: contain; }
.motive-wb .mw-panel { flex: 1; }
.motive-wb .mw-anatomy { position: absolute; inset: 0; background: var(--mw-paper); z-index: 1; }
.motive-wb :where(.mw-anatomy,.mw-overlay) .mw-bar { position: sticky; inset-block-start: 0; z-index: 1; }
.motive-wb .mw-bar .mw-close { margin-inline-start: auto; }
.motive-wb .mw-section { padding: 12px 14px; border-block-end: 1px solid var(--mw-line); contain: layout style; }
.motive-wb :where(h3,h4) { font-size: 13px; font-weight: 600; }
.motive-wb h3 { margin-block-end: 6px; }
.motive-wb h3 .mw-meta { margin-inline-start: 8px; }
.motive-wb .mw-group { padding-block: 6px; }
.motive-wb .mw-group + .mw-group { border-block-start: 1px solid var(--mw-line); }
.motive-wb .mw-data .mw-line { display: grid; grid-template-columns: minmax(70px, 28%) 1fr; }
.motive-wb .mw-sub, .motive-wb .mw-tree .mw-tree {
  border-inline-start: 1px solid var(--mw-line);
  padding-inline-start: 10px;
  margin-inline-start: 4px;
}
.motive-wb :where(.mw-list,.mw-tree) { list-style: none; }
.motive-wb .mw-list li { padding-block: 4px; }
.motive-wb .mw-main > .mw-outbox {
  border-block-start: 1px solid var(--mw-line);
  border-block-end: 0;
  padding-block: 6px;
}
.motive-wb .mw-main > .mw-outbox .mw-list {
  max-block-size: 146px;
  overflow: auto;
  scrollbar-gutter: stable;
}
.motive-wb .mw-outbox { container: mw-outbox / inline-size; }
.motive-wb .mw-outbox .mw-line { row-gap: 2px; }
.motive-wb .mw-outbox .mw-error { flex-basis: 100%; }
@container mw-outbox (min-width: 680px) {
  .motive-wb .mw-outbox .mw-line {
    display: grid;
    grid-template-columns: 98px 82px 1.3fr 78px 1fr 1.4fr;
    justify-items: start;
  }
}
.motive-wb .mw-outbox li + li { border-block-start: 1px solid var(--mw-line); }
.motive-wb .mw-change { white-space: pre-wrap; overflow-wrap: anywhere; }
.motive-wb .mw-change code { white-space: inherit; }
.motive-wb .mw-change .mw-field-name { font-weight: 600; color: var(--mw-ink); }
.motive-wb .mw-list [data-selected="true"] { color: var(--mw-accent); }
.motive-wb .mw-link {
  background: transparent;
  border-color: transparent;
  padding-inline: 2px;
  color: var(--mw-accent);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.motive-wb :where(.mw-notice,.mw-target) { padding: 8px 10px; background: var(--mw-raised); }
.motive-wb .mw-json {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  min-inline-size: 0;
  padding: 8px;
  margin-block-start: 6px;
  border-radius: var(--mw-inner);
  color: var(--mw-ink);
  background-color: var(--mw-base);
  tab-size: 2;
}
.motive-wb .mw-full { margin: 0; padding: 14px; background: var(--mw-paper); }
.motive-wb .mw-fork { border-block-end: 1px solid var(--mw-line); }
.motive-wb .mw-fork-error:not(:empty) { padding: 6px 10px; border-block-end: 1px solid var(--mw-line); }
.motive-wb .mw-compare { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
.motive-wb .mw-compare section { padding: 12px; }
.motive-wb .mw-compare section + section { border-inline-start: 1px solid var(--mw-line); }
.motive-wb .mw-compare li { padding-block: 2px; }
.motive-wb .mw-compare .mw-list { margin-block-start: 4px; }
.motive-wb .mw-fork .mw-form { border-block-start: 1px solid var(--mw-line); }
.motive-wb .mw-differences { padding-inline: 12px; }
.motive-wb .mw-overlay {
  position: absolute;
  inset: 38px 4px auto auto;
  z-index: 3;
  inline-size: min(380px, calc(100% - 8px));
  max-block-size: calc(100% - 44px);
  overflow: auto;
  background-color: var(--mw-paper);
  border: 1px solid var(--mw-stroke);
  border-radius: var(--mw-radius);
  box-shadow: var(--mw-shadow);
}
.motive-wb .mw-controls { inset-block-end: 4px; }
.motive-wb .mw-keys { z-index: 4; }
.motive-wb .mw-key-list { padding: 8px 14px; }
.motive-wb .mw-key-list div { display: grid; grid-template-columns: 80px 1fr; align-items: center; min-block-size: 32px; }
.motive-wb .mw-form { display: grid; padding: 12px; gap: 8px; }
.motive-wb .mw-target { font-size: 12px; color: var(--mw-accent); background: var(--mw-active); }
.motive-wb .mw-field { display: grid; grid-template-columns: minmax(0,1fr); gap: 4px; }
.motive-wb .mw-field :where(input,select,textarea) { inline-size: 100%; min-block-size: 30px; }
.motive-wb .mw-field textarea { font-family: var(--mw-mono); min-block-size: 92px; padding-block: 6px; resize: vertical; }
.motive-wb [aria-invalid="true"] { border-color: var(--mw-error); }
.motive-wb .mw-error { font-size: 12px; }
.motive-wb .mw-error:empty { display: none; }
.motive-wb .mw-primary[aria-disabled="false"] {
  color: var(--mw-on-accent);
  background: var(--mw-accent);
  border-color: var(--mw-accent);
  min-block-size: 28px;
  padding-inline: 12px;
}
.motive-wb[data-motive-polarity="dark"] .mw-primary[aria-disabled="false"] {
  color: oklch(0.99 0.002 260);
  background: oklch(0.49 0.185 258);
  border-color: oklch(0.62 0.14 258 / 0.55);
}
@container motive-wb (min-width: 769px) {
  .motive-wb .mw-status { block-size: 36px; contain: strict; }
}
@container mw-deck (min-width: 600px) {
  .motive-wb .mw-transport-bar { block-size: 36px; flex-wrap: nowrap; contain: strict; }
}
@container mw-deck (min-width: 680px) {
  .motive-wb .mw-fork .mw-form { grid-template-columns: minmax(150px, 1fr) minmax(180px, 1.3fr) auto; align-items: end; }
  .motive-wb .mw-fork .mw-target { grid-column: 1 / -1; padding: 0; background: none; color: var(--mw-secondary); }
  .motive-wb .mw-fork .mw-actions { min-block-size: 30px; }
  .motive-wb .mw-fork .mw-form > .mw-error { grid-column: 1 / -1; }
}
@container motive-wb (max-width: 920px) {
  .motive-wb .mw-status-group { gap: 6px; }
}
@container mw-deck (max-width: 680px) {
  .motive-wb .mw-row { grid-template-columns: 54px minmax(0,1fr) minmax(0,1.2fr) 94px; }
  .motive-wb .mw-cause { display: none; }
}
@container mw-deck (max-width: 490px) {
  .motive-wb .mw-row {
    grid-template-columns: 32px minmax(58px,0.45fr) minmax(0,1.55fr);
    gap: 5px;
    padding-inline: 6px;
  }
  .motive-wb .mw-row time { display: none; }
}
@container motive-wb (max-width: 768px) {
  .motive-wb .mw-main > .mw-outbox { display: none; }
  .motive-wb .mw-split { grid-template-columns: minmax(0,1fr); align-content: start; }
  .motive-wb .mw-pane-switch {
    display: grid; grid-template-columns: 1fr 1fr; padding: 5px 8px; gap: 2px;
    background: var(--mw-base); border-block-end: 1px solid var(--mw-line);
  }
  .motive-wb .mw-pane-switch button { min-height: 30px; background: transparent; border-color: transparent; }
  .motive-wb .mw-pane-switch [aria-pressed="true"] { color: var(--mw-accent); background: var(--mw-active); }
  .motive-wb .mw-split[data-pane="steps"] .mw-side,
  .motive-wb .mw-main > .mw-caption,
  .motive-wb .mw-split[data-pane="inspector"] .mw-main > .mw-diary { display: none; }
  .motive-wb .mw-side { border-inline-start: none; border-block-start: 1px solid var(--mw-line); }
  .motive-wb .mw-side .mw-inspector { position: relative; contain: style; }
  .motive-wb .mw-inspector-base { block-size: auto; }
  .motive-wb .mw-anatomy { position: relative; }
  .motive-wb .mw-inspector-base[inert], .motive-wb .mw-splitter { display: none; }
  .motive-wb .mw-status { flex-wrap: wrap; gap: 0; padding: 0; }
  .motive-wb .mw-status-group, .motive-wb .mw-status-actions {
    inline-size: 100%;
    min-block-size: 30px;
    padding-inline: 8px;
  }
  .motive-wb .mw-status-actions { border-block-start: 1px solid var(--mw-line); }
  .motive-wb .mw-segment { margin-inline-end: auto; }
  .motive-wb .mw-overlay { inset-block-start: 68px; max-block-size: min(75dvh,calc(100% - 72px)); }
  .motive-wb .mw-canvas { min-block-size: 240px; }
  .motive-wb .mw-preview { min-block-size: 215px; padding-block: 32px; }
}
@container motive-wb (max-width: 540px) {
  .motive-wb .mw-status-actions { gap: 4px; }
  .motive-wb .mw-status-actions button { padding-inline: 5px; }
  .motive-wb .mw-status-group > .mw-meta { display: none; }
  .motive-wb .mw-health { margin-inline-start: auto; gap: 6px; }
  .motive-wb .mw-track { flex: 1 0 90%; order: 1; }
  .motive-wb .mw-transport-bar { gap: 4px; padding-inline: 6px; justify-content: space-between; }
  .motive-wb .mw-transport-buttons button { min-inline-size: 24px; }
  .motive-wb .mw-compare { grid-template-columns: minmax(0,1fr); }
  .motive-wb .mw-compare section + section { border-inline-start: none; border-block-start: 1px solid var(--mw-line); }
  .motive-wb .mw-status-group { flex-wrap: wrap; column-gap: 6px; row-gap: 0; padding-block: 3px; }
}
@container motive-wb (max-width: 440px) {
  .motive-wb .mw-canvas [data-motive-chart] [data-toolbar] {
    min-block-size: 24px; padding-block: 0; justify-content: center;
    border-block-end: 0; box-shadow: inset 0 -1px var(--motive-hairline);
  }
  .motive-wb .mw-canvas [data-tools] button {
    min-height: 24px; min-width: 40px; padding-block: 0;
  }
  .motive-wb .mw-canvas [data-tools] button:focus-visible { outline-offset: -2px; }
  .motive-wb .mw-canvas [data-motive-chart] [data-legend] { top: calc(100% + 6px); }
}
.motive-wb[data-motive-motion="reduced"] *, .motive-wb[data-motive-motion="reduced"] *::before,
.motive-wb[data-motive-motion="reduced"] *::after { transition: none; animation: none; scroll-behavior: auto; }
@media (prefers-reduced-motion: reduce) {
  .motive-wb *, .motive-wb *::before, .motive-wb *::after { transition: none; animation: none; scroll-behavior: auto; }
}
`
