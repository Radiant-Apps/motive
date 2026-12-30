export const styles = `@layer site-components {
 @scope ([data-lesson="resource-boundaries/durable-keys-and-resource-input"]) {
  .ms-lesson-article {font-variant-numeric:tabular-nums lining-nums;overflow-wrap:anywhere}
  .ms-lesson-prose {max-inline-size:944px}
  .ms-lesson-prose .ms-prose > section + section {margin-block-start:clamp(40px,5vw,68px)}
  .ms-lesson-prose h2 {font-size:clamp(22px,2.2vw,28px);max-inline-size:42ch;text-wrap:balance;line-height:1.25}
  .ms-lesson-prose .ms-prose :is(figure,.ms-table-scroll) {max-inline-size:none}
  .ms-lesson-prose :is(p,li),.ms-lesson-intro .ms-deck {max-inline-size:66ch;text-wrap:pretty}
  .ms-lesson-prose li+li {margin-block-start:.65em}
  .ms-lesson-article .ms-inline-code {white-space:normal;overflow-wrap:anywhere}
  .ms-lesson-prose .ms-table-scroll table {table-layout:fixed}
  .ms-lesson-prose .ms-table-scroll :is(td,th):nth-child(n) {overflow-wrap:anywhere;min-inline-size:0}
  .ms-prose .ms-table-scroll thead th {background:var(--ms-well);color:var(--ms-ink);font-weight:640}
  .ms-lesson-prose .ms-source-fold summary span {color:var(--ms-ink)}
  .ms-table-scroll td .ms-inline-code {padding:0;background:none;font-size:.94em}
  .ms-table-scroll td:first-child {font-weight:620}
  #input-boundary th:first-child {width:16%}
  #input-boundary th:last-child {width:39%}
  #input-boundary td:last-child {text-wrap:balance}
  #input-boundary td:nth-child(2) .ms-inline-code {display:block;overflow-wrap:normal}
  #input-boundary td:nth-child(2) code+code {margin-block-start:5px}
  #authoring-diagnostics-and-error-channels th:first-child {width:34%}
  #authoring-diagnostics-and-error-channels th:nth-child(2) {width:19%}
  #authoring-diagnostics-and-error-channels td:last-child {word-spacing:.1em}
  .ms-lesson-prose .ms-source-fold {max-inline-size:100%}
  @media (width < 560px) {
    .ms-lesson-intro h1 {font-size:clamp(25px,8vw,34px)}
    .ms-lesson-prose .ms-table-scroll table {table-layout:auto}
  }
  .ri-lab {
    --pad:clamp(14px,2.2cqi,22px); container:claims / inline-size; margin-block:26px;
    border:1px solid var(--ms-border);border-radius:var(--ms-radius);box-shadow:var(--ms-shadow);
    background:var(--ms-surface);color:var(--ms-ink);font:500 14px/1.5 var(--ms-font);
    font-variant-numeric:tabular-nums lining-nums;overflow-wrap:anywhere;
  }
  .ri-lab * {min-inline-size:0}
  .ri-lab :is(code,pre) {font:500 13px/1.55 var(--ms-mono);font-variant-numeric:tabular-nums lining-nums;white-space:pre-wrap;overflow-wrap:anywhere}
  .ri-lab strong {font-weight:660}
  .ri-head,.ri-tools,.ri-presets,.ri-notice,.ri-path,.ri-order,.ri-option,.ri-switch,.ri-step,.ri-key {display:flex;align-items:center;flex-wrap:wrap;gap:8px}
  .ri-head,.ri-option,.ri-order {justify-content:space-between}
  .ri-head {padding:var(--pad) var(--pad) 0}
  .ri-head h3 {font-size:20px;line-height:1.3;text-wrap:balance;margin:0}
  .ri-tools,.ri-presets {padding:16px var(--pad) var(--pad)}
  .ri-tools {align-items:end;gap:14px 20px}
  .ri-loading,.ri-lab [role=alert] {padding:var(--pad)}
  .ri-lab :is(input,button) {
    color:var(--ms-ink);background:var(--ms-surface);border:1px solid var(--ms-ink-muted);border-radius:var(--ms-key);
    padding:7px 11px;max-inline-size:100%;min-inline-size:36px;min-block-size:36px;
    font:560 14px/1.35 var(--ms-font);font-variant-numeric:tabular-nums lining-nums;
    scroll-margin-block:calc(var(--ms-header) + 16px) 24px;
  }
  .ri-lab button:enabled:hover {text-decoration:underline;text-underline-offset:3px}
  .ri-lab button[aria-pressed=true] {background:var(--ms-accent-subtle);color:var(--ms-accent);border-color:currentColor;box-shadow:inset 0 0 0 1px currentColor}
  .ri-lab button:disabled {border-style:dashed;color:var(--ms-ink-muted);background:var(--ms-well)}
  .ri-lab :focus-visible {position:relative;outline:2px solid var(--ms-accent);outline-offset:3px;z-index:1}
  .ri-field {display:grid;gap:6px}
  .ri-field:first-child {flex:1 1 226px}
  .ri-key {gap:5px}
  .ri-key input {flex:1 1 110px;font:500 14px/1.45 var(--ms-mono)}
  .ri-key input[aria-invalid=true] {border-color:var(--ms-error)}
  .ri-key button {padding-inline:8px}
  .ri-step {gap:0}
  .ri-step strong {text-align:center;min-inline-size:3ch;font:600 15px/1 var(--ms-mono)}
  .ri-step button {font-size:18px;line-height:1}
  .ri-switch {gap:0;flex-wrap:nowrap}
  .ri-switch button:not(:first-child):not(:last-child) {border-radius:0;margin-inline-start:-1px}
  .ri-switch button:first-child {border-start-end-radius:0;border-end-end-radius:0}
  .ri-switch button:last-child {border-start-start-radius:0;border-end-start-radius:0;margin-inline-start:-1px}
  .ri-action {margin-inline-start:auto}
  .ri-action button {min-inline-size:100px}
  .ri-action button:enabled {background:var(--ms-accent);color:var(--ms-on-accent);border-color:var(--ms-accent)}
  .ri-notice {gap:6px 16px;align-items:baseline;padding:13px var(--pad);background:var(--ms-ok-soft);border-block:1px solid var(--ms-border)}
  .ri-notice strong {color:var(--ms-ok)}
  .ri-notice[data-error=true] {background:var(--ms-error-soft)}
  .ri-notice[data-error=true] strong {color:var(--ms-error);font-family:var(--ms-mono)}
  .ri-panels,.ri-editors,.ri-results {display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
  [data-explorable="manuscript-projections"] .ri-notice {display:grid;align-items:center;grid-template-columns:1.1fr 1fr 1.3fr}
  .ri-panels[data-stale=true] {background:var(--ms-well);color:var(--ms-ink-muted)}
  .ri-panels[data-stale=true] [data-mark] {color:inherit;background:color-mix(in srgb,currentColor 8%,transparent)}
  .ri-panels {grid-template-columns:repeat(3,minmax(0,1fr))}
  .ri-panel,.ri-editor,.ri-results>div {padding:var(--pad)}
  .ri-panel+.ri-panel,.ri-editor+.ri-editor,.ri-results>div+div {border-inline-start:1px solid var(--ms-border)}
  .ri-panel>strong,.ri-results strong {display:block;font-size:16px}
  .ri-panel>code,.ri-wait,.ri-editor>span,.ri-results span,.ri-results dt {color:var(--ms-ink-muted)}
  .ri-panel>code {font-size:12.5px}
  .ri-panel pre,.ri-wait,.ri-results pre {margin:16px 0 0}
  .ri-panel pre>span {display:block;padding-inline-start:6ch;text-indent:-6ch}
  .ri-panel [data-mark] {color:var(--ms-accent);background:var(--ms-accent-subtle);font-weight:650}
  .ri-presets button {border-radius:2em;font-size:13px}
  .ri-editors {border-block-start:1px solid var(--ms-border);background:var(--ms-well)}
  .ri-editor {display:grid;gap:9px}
  .ri-editor strong code {font-size:15px;font-weight:630}
  .ri-editor>strong {margin-block-end:5px}
  .ri-editor button {min-inline-size:46px}
  .ri-option[data-conflict] > span {color:var(--ms-error);font-weight:680;text-decoration:underline;text-underline-offset:3px}
  .ri-option[data-conflict] button[aria-pressed=true] {background:var(--ms-error-soft);color:var(--ms-error);border-color:currentColor;box-shadow:inset 0 0 0 1px currentColor}
  .ri-order {min-block-size:36px;margin-block-start:5px;padding-block-start:12px;border-block-start:1px solid var(--ms-border);box-sizing:content-box}
  .ri-id {color:var(--ms-accent)}
  .ri-results dl {margin:12px 0 0;display:grid;gap:4px}
  .ri-results dl+dl {border-block-start:1px solid var(--ms-border);padding-block-start:14px}
  .ri-results dl>div {display:grid;grid-template-columns:7em minmax(0,1fr);align-items:baseline;gap:4px}
  .ri-results dd {margin:0}
  .ri-path {margin-block:12px}
  .ri-path button {font:500 13px/1.5 var(--ms-mono)}
  .ri-results pre {margin-block:12px}
  @container claims (width < 760px) {
    [data-explorable="manuscript-projections"] .ri-notice {grid-template-columns:1fr;gap:2px}
    .ri-panels {grid-template-columns:1fr}
    .ri-panel+.ri-panel {border-inline-start:none;border-block-start:1px solid var(--ms-border)}
  }
  @container claims (width < 680px) {
    .ri-comparison {display:flex;flex-direction:column}
    .ri-comparison .ri-notice {order:1;padding-block:10px;gap:4px 12px;font-size:13px}
    .ri-comparison .ri-notice strong {order:-1}
    .ri-editors,.ri-results {grid-template-columns:1fr;order:2}
    .ri-results {border-block-start:1px solid var(--ms-border)}
    .ri-editor+.ri-editor,.ri-results>div+div {border-inline-start:none;border-block-start:1px solid var(--ms-border)}
    .ri-field:first-child {flex-basis:100%}
  }
  @container claims (width >= 680px) {
    .ri-presets {display:grid;grid-template-columns:repeat(3,1fr)}
  }
  @container claims (width >= 890px) {
    .ri-tools {column-gap:14px}
    .ri-tools button {padding-inline:8px}
    .ri-tools .ri-field:first-child {flex-basis:194px}
    .ri-presets {display:flex;justify-content:space-between}
    .ri-presets button {flex:auto}
  }
  @container claims (760px <= width < 920px) {
    .ri-panel {padding:14px}
    .ri-panel :is(code,pre) {font-size:12px}
  }
  @container claims (width < 360px) {
    .ri-lab button {padding-inline:8px}
    .ri-head h3 {font-size:18px;flex:1}
    .ri-option {align-items:first baseline}
    .ri-tools {gap:12px}
    .ri-action,.ri-action button {inline-size:100%}
  }
  @media (prefers-reduced-motion:no-preference) {
    .ri-lab button {transition:background-color 120ms ease-out,border-color 120ms ease-out}
  }
  @media (forced-colors:active) {
    .ri-action button:enabled {forced-color-adjust:none;background:Highlight;color:HighlightText;border-color:Highlight}
    .ri-lab button[aria-pressed=true] {outline:2px solid Highlight;outline-offset:-4px}
    .ri-lab button:focus-visible {outline:2px solid CanvasText;outline-offset:2px}
    .ri-panel [data-mark]>span {text-decoration:underline}
    .ri-option[data-conflict] button[aria-pressed=true] {border-style:dashed;outline-style:double}
    .ri-notice[data-error=true] {border-block-style:dashed}
  }
 }
}`
