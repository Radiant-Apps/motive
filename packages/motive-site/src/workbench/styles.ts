import { themeCss } from "@radiantops/motive-workbench/Theme"

export const hostStyles =
  themeCss +
  `
.site-workbench[data-motive-theme] {
  --site-paper: oklch(0.978 0.004 95);
  --site-surface: oklch(0.998 0.001 95);
  --site-ink: oklch(0.18 0.008 260);
  --site-muted: oklch(0.446 0.015 260);
  --site-hairline: oklch(0.864 0.007 260);
  --site-stroke: oklch(0.56 0.018 260);
  --site-cobalt: oklch(0.477 0.19 258);
  --site-selected: oklch(0.933 0.028 258);
  --site-elevated: oklch(0.952 0.005 95);
  --site-well: var(--site-paper);
  --site-success: oklch(0.404 0.087 162);
  --site-focus: oklch(0.55 0.21 258);
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--site-ink);
  background: var(--site-paper);
  font-size: 13px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}
.site-workbench[data-motive-theme="dark"] {
  --site-paper: oklch(0.145 0.008 260);
  --site-surface: oklch(0.185 0.009 260);
  --site-elevated: oklch(0.228 0.01 260);
  --site-well: oklch(0.122 0.007 260);
  --site-ink: oklch(0.945 0.006 260);
  --site-muted: oklch(0.755 0.016 260);
  --site-hairline: oklch(0.314 0.012 260);
  --site-stroke: oklch(0.559 0.025 260);
  --site-cobalt: oklch(0.72 0.16 255);
  --site-selected: oklch(0.288 0.054 257);
  --site-success: oklch(0.8 0.123 163);
  --site-focus: var(--site-cobalt);
}
.site-workbench[data-motive-theme], .site-workbench [data-motive-chart][data-motive-theme] {
  --motive-canvas: var(--site-well);
  --motive-surface: var(--site-surface);
  --motive-surface-raised: var(--site-elevated);
  --motive-background: var(--site-paper);
  --motive-text: var(--site-ink);
  --motive-text-muted: var(--site-muted);
  --motive-muted: var(--site-muted);
  --motive-ink: var(--site-ink);
  --motive-accent: var(--site-cobalt);
  --motive-divider: var(--site-hairline);
  --motive-border-strong: var(--site-stroke);
  --motive-selected: var(--site-selected);
  --motive-success: var(--site-success);
  --motive-radius: 5px;
  --motive-focus: var(--site-focus);
}
.site-workbench > .motive-wb { flex: 1; min-width: 0; }
/* The stage gets its bounds from the shell. Isolate the SVG and reserve the
   inspector gutter so swapping short and long diffs cannot move the chart. */
.site-diagram { display:grid; min-width:0; min-height:0; grid-template-rows:minmax(0,1fr) auto; contain:size layout style; }
@container motive-wb (min-width:769px) {
  .site-workbench .mw-side .mw-panel { contain:strict; scrollbar-gutter:stable; }
}
.site-active-leaves { display:none; }
/* The virtual list advances by 32 pixels per step. A qualified event name
   and its outcome can each use two lines in the narrow diary. */
@container mw-deck (max-width:490px) {
  .site-workbench .motive-wb .mw-row {
    padding-inline:8px; gap:6px; grid-template-columns:minmax(30px,max-content) minmax(0,0.65fr) minmax(0,1.35fr);
  }
  .site-workbench .motive-wb .mw-row :is(.mw-trigger,.mw-outcome) {
    white-space:normal; line-height:1.16; overflow-wrap:anywhere; text-overflow:clip; overflow:visible;
  }
}
.site-diagram > [data-lod="macro"] + .site-active-leaves {
  display:flex; flex-wrap:wrap; gap:4px 10px; border-block-start:1px solid var(--site-hairline);
  padding:6px 10px; color:var(--site-cobalt); font-size:12px; font-weight:560;
}
.site-active-leaves span { color:var(--site-muted); font-weight:450; }
.site-workbench .motive-wb .mw-status-actions button[aria-keyshortcuts="s"] {
  background:var(--site-cobalt); color:var(--site-surface); border-color:transparent;
  padding-inline:12px; font-weight:620;
}
.site-workbench .mw-status-actions button[aria-keyshortcuts="s"] kbd { color:inherit; background:#fff2; border-color:#ffffff6b; }
.site-workbench[data-motive-theme="dark"] .motive-wb .mw-status-actions button[aria-keyshortcuts="s"] {
  background:oklch(0.49 0.185 258); color:oklch(0.99 0.002 260); border-color:oklch(0.62 0.14 258 / 0.55);
}
.site-workbench[data-motive-theme="dark"] .mw-status-actions button[aria-keyshortcuts="s"] kbd {
  color:oklch(0.99 0.002 260); background:oklch(0.38 0.15 258); border-color:oklch(0.74 0.12 258 / 0.55);
}
.site-workbench[data-motive-theme="dark"] .motive-wb button:disabled,
.site-workbench[data-motive-theme="dark"] .motive-wb [aria-disabled="true"] {
  background-color:var(--site-paper); border-style:solid; border-color:var(--site-hairline);
  color:oklch(0.68 0.014 260);
}
.site-workbench[data-motive-theme="dark"] .motive-wb .mw-transport-buttons button:disabled {
  background-color:transparent; border-color:transparent;
}
.site-workbench .mw-status-actions button[aria-keyshortcuts="s"]:hover { filter:brightness(1.08); }
.site-scenario-bar {
  display:flex;
  align-items:center;
  gap: 12px 18px;
  min-width:0;
  flex-wrap:wrap;
  padding-block: 6px;
}
.site-scenario-tabs {
  display:flex;
  flex-wrap:wrap;
  gap: 2px;
  background:var(--site-elevated);
  border:1px solid var(--site-hairline);
  border-radius:6px;
  padding:2px;
}
.site-scenario-bar button {
  color:var(--site-muted);
  background:transparent;
  cursor:pointer;
  font: 550 13px/1.4 var(--motive-font-sans);
  min-height:30px;
  min-width:24px;
  padding:4px 12px;
  border:1px solid transparent;
  border-radius:4px;
}
.site-scenario-bar button:hover { color:var(--site-ink); background:var(--site-surface); }
.site-scenario-bar [aria-pressed="true"] { background:var(--site-surface); color:var(--site-cobalt); border-color:var(--site-stroke); }
.site-scenario-bar .site-instance-action { border-color:var(--site-stroke); color:var(--site-ink); margin-inline-start:auto; }
.site-scenario-bar button:disabled { cursor:default; color:var(--site-muted); }
.site-scenario-bar button:focus-visible { outline:2px solid var(--site-focus); outline-offset:2px; }
/* Keep the host controls and the borrowed Workbench status on one baseline. */
@media (min-width:1040px) {
  .site-workbench { position:relative; margin-block-start:10px; }
  .site-workbench[data-live="true"] > .site-scenario-bar {
    position:absolute; z-index:2; inset-block-start:1px; inset-inline-start:calc(clamp(12px,2vw,24px) + 8px);
    height:46px; padding:0; gap:8px; flex-wrap:nowrap;
  }
  .site-scenario-bar button { padding-inline:8px; min-height:28px; font-size:12px; }
  .site-workbench .motive-wb .mw-status { block-size:46px; padding-inline-start:440px; }
  .site-workbench .site-diagram [data-toolbar] { padding-block:2px; }
}
.site-instance { padding-block:8px; color:var(--site-muted); font:12px/1.5 var(--motive-font-mono); overflow-wrap:anywhere; }
.site-document { display:grid; gap:12px; min-width:0; }
.site-document p { margin:0; color:var(--site-muted); }
.site-document [data-document-tree] { grid-template-columns:minmax(0,1fr); }
.site-document [data-document-tree] article { grid-template-columns:repeat(auto-fit,minmax(min(100%,165px),1fr)); }
.site-document [data-document-tree] article > :is(strong,span) { grid-column:1/-1; }
@media (max-width:768px) {
  .site-workbench > .motive-wb { flex:0 0 auto; }
  .site-instance-action span { display:none; }
  .site-workbench .motive-wb .mw-status-group,
  .site-workbench .motive-wb .mw-status-actions { inline-size:auto; border:0; min-block-size:34px; }
  .site-workbench .motive-wb .mw-status-actions { margin-inline-start:auto; }
  .site-workbench .motive-wb .mw-health { margin-inline-start:4px; }
  .site-workbench [data-motive-chart] { grid-template-rows:auto minmax(0,1fr); }
  .site-workbench [data-motive-chart] [data-heading] { display:none; }
  .site-workbench [data-motive-chart] [data-toolbar] {
    min-block-size:34px; padding:2px 6px; justify-content:flex-end;
    border-block-end:1px solid var(--motive-hairline); background:var(--motive-surface);
  }
  .site-workbench [data-motive-chart] [data-legend] {
    right:6px; top:36px; width:min(252px, calc(100cqi - 12px));
  }
  .site-scenario-bar { flex-wrap:nowrap; gap:6px; padding-block:6px; }
  .site-scenario-tabs { flex:1; min-inline-size:0; flex-wrap:nowrap; overflow-x:auto; scrollbar-width:none; }
  .site-scenario-tabs::-webkit-scrollbar { display:none; }
  .site-scenario-tabs button { flex:1 0 auto; white-space:nowrap; overflow-wrap:normal; }
  .site-scenario-bar button { padding-inline:5px; font-size:12px; }
}
@media (max-width:360px) {
  .site-scenario-bar { gap:4px; }
  .site-scenario-bar button { padding-inline:4px; font-size:11.5px; }
}
@media (max-width:540px) {
  .site-workbench .motive-wb .mw-status-actions :is(kbd,button[aria-keyshortcuts="?"]) { display:none; }
  .site-workbench .motive-wb .mw-canvas { min-block-size:clamp(344px, 46dvh, 420px); }
  .site-workbench .motive-wb .mw-transport-bar { gap:4px; padding-block:4px; }
  .site-workbench .motive-wb .mw-transport-bar .mw-track { flex:1 0 calc(100% - 16px); order:1; margin-inline:8px; }

  .site-instance { font-size:11px; }
}
`
