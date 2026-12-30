export const styles = `@layer site-components {
 @scope ([data-lesson="multiplicity/dynamic-family-views"]) {
  .ms-lesson-prose {max-inline-size: 980px}
  .ms-lesson-article .ms-inline-code {overflow-wrap:anywhere;white-space:normal;box-decoration-break:slice}
  .ms-lesson-prose :is(h2,h3) {text-wrap:balance;line-height:1.28}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:40px;padding-block-start:26px}
  .ms-lesson-prose .ms-prose a {display:inline-block;min-block-size:24px}
  .ms-lesson-prose :is(.ms-code-scroll pre,.ms-code-line,.ms-source) {min-inline-size:0}
  .ms-lesson-prose .ms-source-fold summary {flex-wrap:wrap}
  .fv {
    container:fv / inline-size; margin-block:20px 26px;
    border:1px solid var(--ms-border);border-radius:var(--ms-radius);
    background:var(--ms-surface);color:var(--ms-ink);box-shadow:var(--ms-shadow);
    font:500 15px/1.45 var(--ms-font);font-variant-numeric:tabular-nums;overflow-wrap:anywhere;
  }
  .fv > * {--pad:clamp(11px,2cqi,20px)}
  .fv code {font:500 13px/1.5 var(--ms-mono);white-space:pre-wrap;font-variant-ligatures:none}
  .fv strong {font-weight:660}
  .fv :is(button,summary) {
    min-block-size:36px;cursor:pointer;font:590 14px/1.3 var(--ms-font);
    scroll-margin-block:calc(var(--ms-header) + 14px) 18px;
  }
  .fv button {
    transition:none;padding:6px 11px;color:var(--ms-ink);background:var(--ms-surface);
    border:1px solid var(--ms-ink-muted);border-radius:var(--ms-key)
  }
  .fv :is(button:enabled:not([aria-pressed=true]),summary):hover {text-decoration:underline;text-underline-offset:3px}
  .fv :focus-visible {outline:2px solid var(--ms-accent);outline-offset:3px}
  .fv button:disabled {cursor:default;background:var(--ms-well);color:var(--ms-ink-muted);border-color:color-mix(in srgb,var(--ms-border) 45%,transparent)}
  .fv-presets,.fv-snapshot,.fv-controls,.fv-key,.fv-buttons {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .fv-presets {padding:var(--pad) var(--pad) 12px;gap:5px}
  .fv-presets button {flex:1;min-block-size:40px;background:var(--ms-well);border-color:transparent}
  .fv-presets button[aria-pressed=true] {color:var(--ms-on-accent);background:var(--ms-accent);font-weight:700}
  .fv-snapshot {padding:0 var(--pad) 14px;gap:6px 14px;font-size:14px}
  .fv-snapshot b {color:var(--ms-ok);background:var(--ms-ok-soft);border-radius:var(--ms-key);padding:3px 8px;font-size:13px}
  .fv-snapshot div {margin-inline-start:auto}
  .fv-snapshot code {margin-inline-end:8px;color:var(--ms-ink-muted)}
  .fv-pair,.fv-totals {display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
  .fv-pair > div {padding:14px var(--pad)}
  .fv-pair > div + div {border-inline-start:1px solid var(--ms-border)}
  .fv-lenses {border-block:1px solid var(--ms-border);background:var(--ms-well)}
  .fv-lens {display:grid;align-content:start;grid-template-columns:auto 1fr;gap:3px 10px;align-items:baseline}
  .fv-path,.fv-value {grid-column:1/-1}
  .fv-path,.fv-key span {color:var(--ms-ink-muted);font-size:13px}
  .fv-value {margin-block-start:8px;display:block}
  .fv-value b,.fv-detail summary,.fv-key code[data-new=true] {color:var(--ms-accent)}
  .fv-value em {color:var(--ms-ok);font-weight:700;font-style:normal}
  .fv [data-error=true] {color:var(--ms-error);background:var(--ms-error-soft)}
  .fv-value[data-error=true] {padding:6px;border-inline-start:3px solid currentColor}
  .fv-value[data-error=true] b {color:inherit}
  .fv-detail {padding-inline:var(--pad);border-block-start:1px solid var(--ms-border)}
  .fv-detail summary {padding-block:10px;font-size:13px}
  .fv-detail code {display:block}
  .fv-detail > code:nth-of-type(odd) {color:var(--ms-accent);margin-block-start:10px}
  .fv-detail > code:nth-of-type(even) {margin-block:4px 14px}
  .fv-ref {margin-block:12px}
  .fv-key strong {font:660 17px/1.4 var(--ms-mono)}
  .fv-key code {margin-inline-start:auto}
  .fv-exit {display:block;margin-block:6px 12px}
  .fv-buttons {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
  .fv-buttons button {padding-inline:3px;font-size:13px}
  .fv-buttons button:first-child:enabled {color:var(--ms-accent);background:var(--ms-accent-subtle);border-color:currentColor}
  .fv-controls {border-block-start:1px solid var(--ms-hairline);padding:12px var(--pad)}
  .fv-controls button:last-child {margin-inline-start:auto}
  .fv-totals {overflow:clip;border-block-start:1px solid var(--ms-border);background:var(--ms-well);font-size:14px}
  .fv-totals div {padding:12px var(--pad);display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap}
  .fv-totals strong {font:650 17px/1.4 var(--ms-mono)}
  .fv-totals[data-drift=true] div + div,.fv-totals span {background:var(--ms-warn-soft);color:var(--ms-warn)}
  .fv-totals span {grid-column:1/-1;padding:10px var(--pad);text-wrap:pretty}
  @container fv (width < 765px) {
    .fv-snapshot div {margin-inline-start:0}
    .fv-snapshot {display:grid;grid-template-columns:auto 1fr;justify-items:start}
    .fv-snapshot div {grid-column:1/-1}
    .fv-pair {grid-template-columns:minmax(0,1fr)}
    .fv-pair > div + div {border-inline-start:none;border-block-start:1px solid var(--ms-border)}
    .fv-lens {gap:2px 10px}
  }
  @container fv (width < 540px) {
    .fv-presets {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding-block:8px}
    .fv-presets button {min-block-size:36px}
    .fv-snapshot {gap:2px 10px;padding-block-end:8px}
    .fv button {padding-inline:2px;font-size:13px}
    .fv-controls {display:grid;grid-template-columns:1.35fr 1fr .8fr;padding-block:8px;gap:5px}
    .fv-controls button:last-child {margin:0}
    .fv-exit {margin-block:2px 6px}
    .fv-totals :is(div,span) {padding-block:7px;row-gap:2px}
    .fv-totals div {display:grid;grid-row:span 2;grid-template-rows:subgrid;align-items:start}
    .fv-totals strong {inline-size:100%;font-size:15px}
    .fv-key {gap:6px}
    .fv code {font-size:12px}
    .fv-pair > div {padding-block:7px}
    .fv-value {margin-block-start:1px}
    .fv-lens {row-gap:1px}
  }
  @container fv (width < 325px) {
    .fv > * {--pad:9px}
    .fv-lens,.fv-key {display:flex;flex-wrap:wrap;column-gap:6px}
    .fv-lens strong {font-size:14px}
    .fv-buttons {grid-template-columns:.85fr .65fr 1fr 1fr;gap:4px}
    .fv-value {inline-size:100%}
  }
  @container fv (width < 270px) {
    .fv-buttons {grid-template-columns:repeat(2,1fr)}
  }
  @media (width < 540px) {
    :scope .ms-lesson-article .ms-lesson-prose:first-child {margin-block-start:16px}
    #beat-1 h2 + p {margin-block:10px}
    .fv {margin-block-start:12px}
  }
  @media (forced-colors:active) {
    .fv {--ms-accent:CanvasText;--ms-accent-subtle:Canvas}
    .fv button:disabled {forced-color-adjust:none;color:CanvasText;background:Canvas;border:1px dashed CanvasText}
    .fv, .fv *, .fv-pair > div + div {border-color:CanvasText}
    .fv button {border-color:ButtonText}
    .fv-presets button[aria-pressed=true] {forced-color-adjust:none;color:Canvas;background:CanvasText;border-color:CanvasText;text-decoration:underline;text-underline-offset:3px}
    .fv :focus-visible {outline-color:CanvasText}
    .fv-value em {text-decoration:underline}
  }
 }
}`
