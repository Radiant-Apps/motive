export const styles = `@layer site-components {
 @scope ([data-lesson="start/crash-course"]) {
  .ms-lesson-prose, .ms-pagination { max-inline-size:60rem }
  .ms-prose :is(p,li) a { padding-block:3px }
  .ms-prose > section { scroll-margin-block-start:calc(var(--ms-header) + 16px) }
  .ms-prose .ms-inline-code { box-decoration-break:slice }
  .ms-table-scroll :is(td,th) { min-width:0; padding-inline:10px }
  .ms-table-scroll :is(td,th):nth-child(2) code { white-space:nowrap }
  .ms-source-fold summary, .ms-code-head .ms-copy { min-block-size:36px }
  .co {
    container:checkout / inline-size; --pad:clamp(14px,1.6vw,22px);
    font:460 14px/1.5 var(--ms-font); text-wrap:wrap; overflow-wrap:anywhere;
    color:var(--ms-ink); background:var(--ms-surface); margin-block:20px;
    border:1px solid var(--ms-border); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
  }
  .co code, .co-picks button { font:500 13px/1.5 var(--ms-mono) }
  .ms-prose .co :is(h3,h4,p,pre) { margin:0 }
  .co h3 { font:625 18px/1.3 var(--ms-font) }
  .co h4 { font:600 16px/1.45 var(--ms-font) }
  .co-bar,.co-status,.co-fields,.co-options,.co-error {
    display:flex; gap:6px 14px; align-items:center; flex-wrap:wrap; padding:12px var(--pad);
  }
  .co-bar,.co-amount { justify-content:space-between }
  .co :is(button,input,summary) {
    min-block-size:38px; min-inline-size:38px; scroll-margin-block:calc(var(--ms-header) + 14px);
  }
  .co :is(button,input) {
    padding:7px 10px; border:1px solid var(--ms-border); border-radius:var(--ms-key);
    background:var(--ms-surface-raised); color:var(--ms-ink); box-shadow:var(--ms-key-shadow);
  }
  .co button:disabled { color:var(--ms-ink-muted); box-shadow:none; border-color:var(--ms-hairline); background:var(--ms-well) }
  .co button:is(:enabled:hover,[aria-pressed=true]) { color:var(--ms-accent); border-color:currentColor; background:var(--ms-accent-subtle) }
  .co [aria-pressed=true] { box-shadow:inset 0 -3px var(--ms-accent) }
  .co button:is([data-command=SubmitOrder],[data-command=authorize]):enabled {
    background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent); font-size:15px; min-block-size:42px;
  }
  .co button:is([data-command=SubmitOrder],[data-command=authorize]):enabled:hover { text-decoration:underline; text-underline-offset:3px }
  .co :focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px }
  @media (prefers-reduced-motion:no-preference) {
    .co button { transition:transform 90ms ease }
    .co button:active:enabled { transform:translateY(1px) }
  }
  .co-status,.co-fields,.co-rollup,.co-source,.co-tree { background:var(--ms-well) }
  .co-status,.co-fields,.co-rollup,.co-source,.co-cause { border-block:1px solid var(--ms-hairline) }
  .co-status strong { color:var(--ms-accent); font-weight:650 }
  .co-status code:last-of-type { margin-inline-start:auto }
  .co .co-warn, .co-status[data-status=Error] strong { color:var(--ms-warn) }
  .co .co-ok,.co-status[data-status=Done] strong { color:var(--ms-ok) }
  .co-grid,.co-cause { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) }
  .co-panel,.co-guard,.co-saved,.co-rollup,.co-armed,.co-cause > div { display:grid; gap:10px; padding:var(--pad); align-content:center; min-inline-size:0 }
  .co-amount { display:flex; align-items:center; gap:10px; font-weight:580 }
  .co-amount input { font:500 16px/1.4 var(--ms-mono); width:45%; text-align:end }
  .co-picks,.co-probes { display:grid; gap:8px; grid-template-columns:repeat(4,1fr) }
  .co-probes { grid-template-columns:repeat(2,1fr) }
  .co-probes button:last-child { grid-column:1/-1 }
  .co-guard { padding:0; gap:2px }
  .co-restart { display:flex; align-items:center; gap:10px; cursor:pointer; min-block-size:34px }
  .co-restart input { min-inline-size:24px; min-block-size:24px; margin:0; padding:0; box-shadow:none; accent-color:var(--ms-accent); cursor:pointer }
  .co-reset { padding:12px var(--pad) 0 }
  .co-hint,.co-idle { color:var(--ms-ink-muted) }
  .co-tree { border-inline-start:1px solid var(--ms-hairline); padding:var(--pad); display:grid; align-content:center; gap:2px }
  .co-branch { margin-inline-start:14px; padding-inline-start:15px; border-inline-start:1px solid var(--ms-border) }
  .co-node { position:relative; padding:5px 8px; color:var(--ms-ink-muted); border-radius:var(--ms-key); margin-block:2px }
  .co-branch > .co-node::before { position:absolute; content:""; inset:15px auto auto -16px; width:15px; border-block-start:1px solid var(--ms-border) }
  .co-node[data-active=true] { background:var(--ms-accent-subtle); color:var(--ms-accent); outline:1px solid currentColor; outline-offset:-1px }
  .co-node[data-active=true][data-state-path=Fulfilled] { color:var(--ms-ok); background:var(--ms-ok-soft) }
  .co-node[data-active=true][data-state-path=Declined] { color:var(--ms-warn); background:var(--ms-warn-soft) }
  .co-tree[data-status=Escalated] .co-node[data-active=true],.co-status[data-status=Escalated] strong { color:var(--ms-error); background:var(--ms-error-soft) }
  .co-node[data-active=true] code { font-weight:650 }
  .co-armed { padding:4px 0; gap:2px }
  .co-fields { gap:6px 24px }
  .co-saved,.co-rollup { background:var(--ms-ok-soft); color:var(--ms-ok); gap:4px }
  .co-saved { padding:12px; border-radius:var(--ms-key) }
  .co-cause > div { align-content:start; gap:5px }
  .co-cause > div:nth-child(2) { border-inline-start:1px solid var(--ms-hairline) }
  .co-cause > div:last-child { grid-column:1/-1; border-block-start:1px solid var(--ms-hairline) }
  .co-cause strong { color:var(--ms-warn); font-family:var(--ms-mono) }
  .co-reason { display:flex; gap:8px }
  .co-reason > span:first-child { flex:none }
  .co-log { padding:6px var(--pad) 10px }
  .co .co-log table { margin:0; table-layout:auto }
  .co-log :is(td,th) { font:510 13px/1.5 var(--ms-mono); padding:6px 4px }
  .co-log :is(td,th):last-child { text-align:end }
  .co-log tr:last-child td { border:0 }
  .co-options { padding-block:0; gap:8px }
  .co-options button { flex:auto }
  .co-source-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding:10px var(--pad); background:var(--ms-well); border-block-start:1px solid var(--ms-hairline) }
  .co-segments { display:flex }
  .co-segments button { box-shadow:none; min-block-size:34px; padding:5px 12px; border-radius:0; font-size:13px }
  .co-segments button:first-child { border-start-start-radius:var(--ms-key); border-end-start-radius:var(--ms-key) }
  .co-segments button:last-child { border-start-end-radius:var(--ms-key); border-end-end-radius:var(--ms-key) }
  .co-segments button + button { margin-inline-start:-1px }
  .co-segments button:is([aria-pressed=true],:focus-visible) { z-index:1 }
  .co-segments button[aria-pressed=true] { box-shadow:inset 0 -2px currentColor; font-weight:650 }
  .co-source { padding:var(--pad); line-height:1.7; overflow-x:auto; white-space:pre; overflow-wrap:normal }
  .co details code { white-space:pre-wrap; overflow-wrap:anywhere }
  .co-source u { text-decoration:wavy underline var(--ms-error); text-underline-offset:3px }
  .co-error code { min-inline-size:0 }
  .co-error { padding:10px 12px; background:var(--ms-error-soft); color:var(--ms-error); border-inline-start:3px solid }
  .co summary { padding-block:8px; color:var(--ms-accent); font-weight:560 }
  .co-proof details code { display:block; padding:12px; background:var(--ms-well) }
  @container checkout (width < 640px) {
    .co-grid,.co-cause { grid-template-columns:minmax(0,1fr) }
    .co-tree,.co-cause > div:nth-child(2) { border-inline:0; border-block-start:1px solid var(--ms-hairline) }
    .co-status code:last-of-type { margin:0; flex-basis:100% }
    .co-node { padding-block:2px }
    .co-branch > .co-node::before { top:12px }
    .co-options button { flex-basis:100% }
  }
  @container checkout (width < 480px) {
    .co-log thead { position:absolute; clip-path:inset(50%); inline-size:1px; block-size:1px; overflow:hidden }
    .co-log tr { display:grid; grid-template-columns:3ch 1fr auto; column-gap:7px; align-items:baseline; padding-block:6px }
    .co-log tr + tr { border-block-start:1px solid var(--ms-hairline) }
    .co-log td { padding:2px 0; border:0 }
    .co-log td:nth-child(2) { grid-column:2/-1 }
    .co-log td:nth-child(3) { grid-column:2 }
    .co-log td:last-child::after { content:" " attr(data-unit) }
    .co-picks button { padding-inline:4px }
    .co-source code { font-size:12px }
    .co-segments button { padding-inline:8px }
    .co-bar { gap:8px }
    .co-bar h3 { flex:1; font-size:16px }
  }
  @media (forced-colors:active) {
    .co { --ms-accent:CanvasText; --ms-on-accent:Canvas }
    .co button:is([aria-pressed=true],[data-command=SubmitOrder],[data-command=authorize]):enabled {
      forced-color-adjust:none; color:ButtonFace; background:ButtonText; border-color:ButtonText; box-shadow:none;
    }
    .co button[aria-pressed=true],.co-node[data-active=true] { text-decoration:underline; text-underline-offset:3px }
    .co-node[data-active=true] { outline:3px double CanvasText; outline-offset:-3px }
    .co-saved { border-inline-start:3px solid CanvasText }
    .co button:disabled { color:GrayText }
    .co :focus-visible { outline:3px solid Highlight; outline-offset:3px }
    .co-source u { text-decoration-color:CanvasText }
  }
 }
}`
