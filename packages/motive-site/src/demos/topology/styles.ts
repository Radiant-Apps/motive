export const styles = `@layer site-components {
 @scope ([data-lesson="understand/state-topology-and-history"]) {
  .ms-lesson-article { --ms-measure:64ch; font-variant-numeric:lining-nums tabular-nums; }
  .ms-lesson-prose { max-inline-size:56rem; }
  .ms-lesson-article .ms-prose > section > p, .ms-lesson-prose .ms-prose > p, .ms-lesson-intro p { max-inline-size:64ch; text-wrap:pretty; }
  .ms-lesson-prose :is(figure,.ms-source-fold) { max-inline-size:100%; }
  .ms-lesson-prose :is(li,.ms-inline-code,.ms-file) { min-inline-size:0; overflow-wrap:anywhere; }
  .ms-lesson-prose p[id] { scroll-margin-top:calc(var(--ms-header) + 1rem); }
  .th-lab {
    container: topology / inline-size; margin-block:22px;
    --pad:clamp(12px,2vw,22px);
    background:var(--ms-surface); color:var(--ms-ink);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
    font:500 14px/1.5 var(--ms-font); font-variant-numeric:lining-nums tabular-nums;
    overflow-wrap:anywhere;
  }
  .th-lab * { min-inline-size:0; }
  .th-bar,.th-actions,.th-scenarios { display:flex; align-items:center; gap:8px; }
  .th-actions { flex-wrap:wrap; }
  .th-bar { flex-wrap:nowrap; justify-content:space-between; padding:14px var(--pad); border-block-end:1px solid var(--ms-hairline); }
  .th-bar button { flex:none; }
  .ms-prose .th-bar h3 { font-size:18px; margin:0; }
  .th-lab span { color:var(--ms-ink-muted); }
  .th-lab b,.th-lab button span { font:550 13px/1.5 var(--ms-mono); font-variant-numeric:lining-nums tabular-nums; }
  .th-body,.th-return { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; }
  .th-body { padding:var(--pad); }
  .th-return { gap:6px; }
  .th-options,.th-fields,.th-modes,.th-advance { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
  .th-lab button,.ms-lesson-prose .ms-copy {
    padding:8px 13px; min-block-size:40px; color:var(--ms-ink); background:var(--ms-surface-raised);
    border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key);
    font:600 14px/1.4 var(--ms-font); scroll-margin-block:calc(var(--ms-header) + 12px) 20px;
  }
  .th-options button { text-align:start; padding:11px; display:flex; flex-direction:column; align-items:start; justify-content:start; gap:3px; }
  .th-modes { gap:4px; grid-template-columns:1fr 1fr 1.35fr; }
  .th-modes button { border-radius:24px; padding:5px; background:transparent; }
  .th-lab button:enabled:hover,.th-modes button[aria-pressed=true],.th-scenarios button[aria-pressed=true] {
    border-color:var(--ms-accent); background:var(--ms-accent-subtle);
  }
  .th-lab button:disabled { cursor:default; border-style:dashed; color:var(--ms-ink-muted); background:var(--ms-well); }
  .th-options button[aria-pressed=true] {
    background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent);
  }
  .th-lab button[aria-pressed=true] strong { text-decoration:underline; text-underline-offset:3px; }
  .th-lab button[aria-pressed=true] span { color:inherit; }
  .th-lab :focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px; }
  .th-lab [role=status] { background:var(--ms-well); border-radius:var(--ms-inner); padding:12px 15px; }
  .th-lab [role=status] > .th-path b,.th-tracks strong { color:var(--ms-accent); }
  .th-path { display:grid; gap:8px; grid-template-columns:4.5em minmax(0,1fr); }
  .th-path b { display:inline-block; white-space:nowrap; }
  .th-fields,.th-tree,.th-trace { border-block-start:1px solid var(--ms-border); padding-block-start:10px; margin-block-start:10px; }
  .th-body > .th-trace { margin:0; }
  .th-children { margin-inline-start:12px; padding-inline-start:18px; border-inline-start:1px solid var(--ms-ink-muted); }
  .th-node { position:relative; display:flex; align-items:baseline; gap:6px; padding:5px 7px; margin-block-start:3px; border-radius:var(--ms-key); }
  .th-children > .th-node::before { content:""; position:absolute; inset-inline-start:-18px; inset-block-start:15px; inline-size:18px; border-block-start:1px solid var(--ms-ink-muted); }
  .th-node > b { display:flex; align-items:center; gap:7px; color:var(--ms-ink-muted); }
  .th-parallel > strong { display:flex; align-items:center; justify-content:center; gap:7px; padding:5px; }
  .th-node > b::before,.th-parallel > strong::before { content:""; flex:none; inline-size:9px; block-size:9px; border:1px solid; border-radius:50%; }
  .th-lab [data-status=saved] > :is(b,strong)::before { border-radius:0; transform:rotate(45deg); }
  .th-node[data-status=saved] { outline:1px dashed var(--ms-ink-muted); outline-offset:-1px; }
  .th-node[data-status=saved] > b { font-weight:700; }
  .th-parallel[data-status=saved] { border-style:dashed; }
  .th-parallel[data-status=saved] strong { color:var(--ms-ink-muted); }
  .th-node[data-status=active] { background:var(--ms-surface-raised); }
  .th-node[data-status=active] > b { color:var(--ms-accent); font-weight:700; }
  .th-lab [data-status=active] > :is(b,strong)::before { background:currentColor; }
  .th-node > div { margin-inline-start:auto; }
  .th-node span,.th-tracks span { margin-inline-end:8px; }
  .th-parallel { border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key); margin-block-start:10px; }
  .th-tracks { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); border-block-start:1px solid var(--ms-border); }
  .th-tracks > div { padding:10px; }
  .th-tracks > div + div { border-inline-start:1px dashed var(--ms-ink-muted); }
  .th-tracks > div > b { display:block; margin-block:3px 6px; }
  .th-fields b,.th-refs b { display:block; }
  .th-refs summary { cursor:pointer; padding-block:5px; }
  .th-refs b { white-space:pre-wrap; overflow-wrap:anywhere; padding:6px 8px; margin-block:3px 8px; background:var(--ms-well); border-radius:var(--ms-key); }
  @container topology (width < 540px) {
    .th-options { grid-template-columns:minmax(0,1fr); gap:6px; }
    .th-options button { display:grid; grid-template-columns:7em minmax(0,1fr); align-items:center; padding:7px 10px; }
    .th-tracks span { display:block; }
    .th-tracks > div { padding:8px; }
    .th-tracks div div b { display:block; }
    .th-lab [role=status] { padding:10px; }
    .th-lab button { padding:7px 6px; font-size:13px; text-wrap:balance; }
    .th-body { gap:10px; }
    .th-advance { grid-template-columns:1fr 1.15fr .65fr; gap:5px; align-items:stretch; }
    .th-children { margin-inline-start:9px; padding-inline-start:10px; }
    .th-children > .th-node::before { inset-inline-start:-10px; inline-size:10px; }
    .th-node { flex-wrap:wrap; gap:0; padding:4px; }
    .th-node > div { flex-basis:100%; margin-inline-start:16px; }
    .th-path { grid-template-columns:minmax(0,1fr); gap:0; }
    .th-fields { grid-template-columns:repeat(2,minmax(0,1fr)); }
  }
  @container topology (width < 360px) {
    .th-options button { grid-template-columns:5.8em minmax(0,1fr); }
    .th-lab b,.th-lab button span { font-size:12px; }
    .th-tracks > div { padding:6px; }
    .th-tracks div div:last-child b { min-block-size:3em; }
    .th-modes button { font-size:12px; padding-inline:6px; }
    .th-bar span { font-size:12px; }
  }
  @media (forced-colors:active) {
    .ms-lesson-article { --ms-accent:CanvasText; --ms-on-accent:Canvas; }
    .th-lab button { border-color:ButtonText; }
    .th-lab button[aria-pressed=true] { outline:1px solid ButtonText; outline-offset:-4px; border-color:ButtonText; background:ButtonFace; color:ButtonText; }
    .th-lab :is(button,summary):focus-visible { outline:2px solid CanvasText; outline-offset:3px; }
    .th-lab [data-status=active] > :is(b,strong)::before { background:CanvasText; }
  }
 }
}`
