import { themeCss } from "../Theme.js"

const scope = "[data-motive-chart]"
const live = `${scope}:not([data-document],[data-motive-motion="reduced"])`
/** All rules are local to a diagram. No layout is affected by opening the key. */
export const diagramCss =
  themeCss +
  `
${scope} {
  position:relative; display:grid; grid-template-rows:auto minmax(0,1fr);
  min-height:0; min-width:0; height:100%;
  background:var(--motive-surface); isolation:isolate;
}
${scope}[data-mode="overview"] { grid-template-rows:minmax(0,1fr); }
${scope}[data-mode="inline"], ${scope}[data-document] { display:block; height:auto; margin:0; }
${scope} [data-toolbar], ${scope} [data-tools], ${scope} [data-heading] {
  display:flex; align-items:center; min-width:0;
}
${scope} [data-toolbar] {
  justify-content:space-between; padding:6px clamp(10px,2.2vw,12px) 6px clamp(10px,2.2vw,16px); gap:8px;
  border-bottom:1px solid var(--motive-hairline); flex-wrap:wrap;
  container:motive-toolbar / inline-size;
}
${scope} [data-heading] { gap:10px; flex:1 1 auto; }
${scope} [data-heading] strong {
  font-size:var(--motive-title-size); font-weight:640; letter-spacing:-.02em; overflow-wrap:anywhere;
}
${scope} [data-heading] svg { flex:none; color:var(--motive-accent); }
${scope} [data-tools] { gap:3px; flex-wrap:wrap; }
${scope} [data-tools] button {
  display:inline-flex; justify-content:center; align-items:center; box-sizing:border-box;
  min-width:30px; min-height:30px; padding:4px; border:0; background:none;
  color:var(--motive-ink); border-radius:5px; font:540 12px/1.2 var(--motive-font-sans); cursor:pointer;
}
${scope} [data-tools] button:is(:hover,[aria-expanded=true]) { background:var(--motive-surface-subtle); }
${scope} [data-tools] button[data-camera-action] { font-size:17px; }
${scope} [data-tools] button[data-zoom] { font:12px/1 var(--motive-font-mono); min-width:44px; }
${scope} [data-tools] button[data-legend-toggle] { padding-inline:9px; gap:6px; color:var(--motive-muted); }
${scope} [data-tools] [data-divider] { height:18px; width:1px; background:var(--motive-hairline); margin:0 6px; }
${scope} [data-stage] {
  position:relative; min-width:0; min-height:0; overflow:clip; background-color:var(--motive-canvas);
  background-image:radial-gradient(circle,var(--motive-hairline) .7px,transparent .85px);
  background-size:20px 20px; background-position:center;
}
${scope}:is([data-mode="viewport"],[data-mode="overview"]) [data-stage] { contain:strict; }
${scope}[data-mode="viewport"] [data-stage] { cursor:grab; touch-action:none; user-select:none; }
${scope} [data-stage]:focus-visible { outline-offset:-3px; }
${scope} [data-stage] svg[data-motive-diagram] { display:block; }
@keyframes motive-wire-flow {
  from { stroke-dashoffset:0; }
  to { stroke-dashoffset:-20; }
}
@media (prefers-reduced-motion: no-preference) {
  ${live} [data-wire="executed"] {
    stroke-dasharray:6 4;
  }
  ${live}:not([data-scrubbing]) [data-wire="executed"] {
    animation:motive-wire-flow 500ms linear 2;
  }
  /* Switch a solid leaf and its reverse ink together. Only the contour,
     compound plane and header interpolate between steps. */
  ${live}:not([data-diagram-morphing],[data-scrubbing]) [data-surface] {
    transition:fill 180ms ease, stroke 180ms ease;
  }
}
${scope} [data-stage] [data-state], ${scope} [data-stage] [data-route] { cursor:pointer; }
${scope} [data-stage][data-dragging],
${scope} [data-stage][data-dragging] [data-state],
${scope} [data-stage][data-dragging] [data-route] { cursor:grabbing; }
${scope}:not([data-mode="viewport"]) [data-stage] svg,
${scope}:not([data-mode="viewport"]) [data-stage] [data-hit-route] { pointer-events:none; cursor:default; }
${scope} [data-anchors] {
  position:absolute; left:0; top:0; width:0; height:0; --motive-zoom:1;
  pointer-events:none; contain:layout style;
}
${scope} [data-anchor] {
  position:absolute; transform:translate(-50%,-50%); padding:0; margin:0;
  border:0; background:transparent; border-radius:5px; cursor:pointer; box-sizing:border-box;
  min-width:24px; min-height:24px; pointer-events:auto;
}
${scope} [data-anchor^="transition:"] { z-index:1; border-radius:999px; }
${scope} [data-anchor][data-hovered] { box-shadow:inset 0 0 0 1.5px var(--motive-focus); }
${scope} [data-anchor]:focus-visible { outline:2px solid var(--motive-focus); outline-offset:2px; }
${scope} [data-hidden] { position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden; white-space:nowrap; }
${scope} [data-legend] {
  position:absolute; z-index:3; top:calc(100% + 6px); right:8px; padding:12px 14px;
  box-sizing:border-box; width:min(350px,100% - 16px); max-height:calc(var(--motive-stage-height, 50dvh) - 14px);
  overflow:auto; overscroll-behavior:contain; color:var(--motive-ink);
  border:1px solid var(--motive-hairline); border-radius:var(--motive-radius-inner);
  background:var(--motive-surface-raised); box-shadow:0 3px 16px #0002;
  font-size:var(--motive-control-size); line-height:1.4; overflow-wrap:anywhere;
}
${scope} [data-key-group] {
  display:grid; grid-template-columns:repeat(auto-fit,minmax(min(130px,100%),1fr)); gap:5px 8px;
}
${scope} [data-key-group] strong { grid-column:1/-1; font-weight:650; font-size:var(--motive-prose-size); }
${scope} [data-key-group] div { display:flex; align-items:center; gap:6px; min-height:23px; }
${scope} [data-legend] b {
  flex:0 0 26px; display:grid; place-items:center; font:600 14px var(--motive-font-mono); color:var(--motive-active);
}
${scope} [data-done-key] { font-size:18px; color:var(--motive-done); }
${scope} [data-error-key] { display:flex; color:var(--motive-rejected); }
${scope} [data-history-key] {
  display:grid; place-items:center; width:16px; height:16px; border:3px double; border-radius:50%;
  box-sizing:content-box; font-size:10px;
}
${scope} [data-key-group] + [data-key-group], ${scope} [data-legend] p {
  border-top:1px solid var(--motive-hairline); margin:10px 0 0; padding-top:9px;
}
${scope} [data-legend] p { color:var(--motive-muted); }
${scope} [data-toolbar] { position:relative; z-index:2; }
${scope} [data-pending-layout] * { pointer-events:none; }
${scope} [data-pending-layout]:not(:empty) + [data-notice] { position:absolute; width:1px; height:1px; overflow:hidden; }
${scope} [data-notice] { margin:16px; overflow-wrap:anywhere; }
${scope} [data-document-tree] { display:grid; gap:10px; padding:8px; }
${scope} [data-document-tree] article {
  display:grid; gap:6px; padding:10px; border:1px solid var(--motive-node-border);
  border-radius:var(--motive-radius-inner); overflow-wrap:anywhere; min-width:0;
}
${scope} [data-document-tree] article.motive-doc-active { border:2px solid var(--motive-active); background:var(--motive-active-plane); }
${scope} [data-document-tree] article[data-region] { border-style:dashed; }
${scope} [data-document-tree] span { font:12px/1.5 var(--motive-font-mono); }
@container motive-toolbar (max-width:510px) {
  ${scope} [data-tools] [data-divider], ${scope} [data-legend-toggle] span { display:none; }
  ${scope} [data-tools] { gap:1px; }
  ${scope} [data-heading] { gap:6px; }
  ${scope} [data-tools] button[data-legend-toggle] { padding-inline:5px; }
}
@media(forced-colors:active) {
  ${scope} [data-anchor] { forced-color-adjust:none; }
  ${scope} [data-anchor]:focus-visible { outline-color:Highlight; }
}
`
