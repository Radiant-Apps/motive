export const styles = `@layer site-components {
 @scope ([data-lesson="events-and-transitions/on"]) {
  .ms-lesson-prose { max-inline-size:60rem; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose .ms-table-scroll :is(td,th) { min-inline-size:0; overflow-wrap:anywhere; }
  .ms-lesson-prose .ms-table-scroll :is(td,th):first-child { width:27%; }
  @media (width >= 560px) {
    #signature-reference .ms-table-scroll :is(td,th):last-child { width:19%; min-inline-size:7.5em; }
    #diagnostics .ms-table-scroll :is(td,th):first-child { width:34%; }
    #diagnostics .ms-table-scroll :is(td,th):nth-child(2) { width:13%; }
  }
  .ms-lesson-prose .ms-inline-code { box-decoration-break:slice; }
  .ms-lesson-prose .ms-prose figure .ms-source {
    white-space:pre; overflow-wrap:normal; text-indent:0; padding-inline-start:0;
  }
  .ms-lesson-prose .ms-prose figure .ms-code-scroll pre { inline-size:max-content; }
  .ms-source-fold summary, .ms-code-head .ms-copy { min-block-size:36px; }
  .ms-code-head .ms-copy { min-inline-size:36px; }
  .on-lab {
    container: vault / inline-size; display:flex; flex-direction:column;
    --pad:clamp(12px,1.4vw,20px);
    margin-block:1rem; color:var(--ms-ink); background:var(--ms-surface);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    box-shadow:var(--ms-shadow); font: 460 14px/1.5 var(--ms-font);
    font-variant-numeric:tabular-nums; overflow-wrap:anywhere;
  }
  .on-lab code, .on-tree strong, .on-controls button {
    font:500 13px/1.5 var(--ms-mono); font-variant-ligatures:none;
  }
  .on-tour {
    display:flex; flex-wrap:wrap; gap:2px 6px; color:var(--ms-ink-muted);
    font-size:13px; padding:12px var(--pad) 0;
  }
  .on-controls {
    display:grid; grid-template-columns:1.15fr .72fr 1.45fr .72fr 1.3fr auto;
    padding:10px var(--pad) var(--pad); gap:8px; border-block-end:1px solid var(--ms-hairline);
  }
  .on-controls button {
    flex-direction:column; gap:0; padding:7px 6px;
    min-block-size:40px; background:var(--ms-surface-raised); border:1px solid var(--ms-border);
    font-weight:630; box-shadow:var(--ms-key-shadow); scroll-margin-block:calc(var(--ms-header) + 14px);
  }
  .on-controls small { font:450 12px/1.5 var(--ms-mono); color:var(--ms-ink-muted); }
  .on-controls button[data-command=Reset] { background:transparent; border-color:transparent; color:var(--ms-ink-muted); box-shadow:none; padding-inline:12px; font-family:var(--ms-font); }
  .on-controls button:is(:hover,:focus-visible) { border-color:var(--ms-accent); background:var(--ms-accent-subtle); color:var(--ms-accent); }
  .on-controls button:active {
    background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent); box-shadow:none;
  }
  .on-controls button:active small { color:inherit; }
  .on-panels { display:grid; grid-template-columns: 43% 1fr; }
  .on-panels > div { padding:var(--pad); }
  .on-panels h3 { text-align:start; font-size:14px; font-weight:610; letter-spacing:normal; margin-block-end:10px; line-height:1.5; }
  .on-tree div, .on-rules li, .on-result, .on-changes {
    display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 12px;
  }
  .on-tree div { position:relative; padding-block:6px; }
  .on-tree [data-depth="1"] { margin-inline-start:22px; }
  .on-tree [data-depth="2"] { margin-inline-start:44px; }
  .on-tree [data-depth]:not([data-depth="0"])::before {
    content:""; position:absolute; inset-inline-start:-16px; inset-block-start:-5px;
    block-size:21px; inline-size:11px; border:solid var(--ms-ink-muted); border-width:0 0 1px 1px;
  }
  .on-tree [data-depth="2"]:not(:last-child)::after {
    content:""; position:absolute; inset-inline-start:-16px; inset-block:16px 0; border-inline-start:1px solid var(--ms-ink-muted);
  }
  .on-tree strong, .on-rules h3 code, .on-match code { color:var(--ms-accent); font-weight:640; }
  .on-rules { border-inline-start:1px solid var(--ms-hairline); }
  .on-panels .on-rules ul { list-style:none; padding:0; margin:0 -9px; }
  .on-panels .on-rules li { padding:6px 9px; margin:0; }
  .on-rules li code { flex:1 1 16em; }
  .on-rules [data-status=matched] { background:var(--ms-accent-subtle); color:var(--ms-accent); border-radius:var(--ms-key); }
  .on-rules strong { font-size:12px; white-space:nowrap; }
  .on-rules [data-status=declined] strong { color:var(--ms-warn); }
  .on-rules [data-status=excluded] strong {
    color:var(--ms-ink-muted); border:1px solid; border-radius:5px; padding-inline:6px;
  }
  .on-step {
    display:grid; align-content:start; min-block-size:8em; gap:7px; padding:14px var(--pad); background:var(--ms-well);
    border-block-start:1px solid var(--ms-hairline); border-radius:0 0 var(--ms-radius) var(--ms-radius);
  }
  .on-result { color:var(--ms-ink); font-weight:570; }
  .on-result strong { color:var(--ms-accent); border:1px solid; border-radius:5px; padding:1px 7px; }
  .on-result [data-outcome=Handled] { color:var(--ms-ok); }
  .on-result [data-outcome=Refused] { color:var(--ms-warn); }
  .on-seq { margin-inline-start:auto; order:1; white-space:nowrap; }
  .on-changes { gap:4px 24px; color:var(--ms-ink-muted); }
  .on-changes code { color:var(--ms-ink); }
  @container vault (width >= 760px) {
    .on-panels { min-block-size:12em; }
  }
  @container vault (width < 760px) {
    .on-controls { grid-template-columns:repeat(3,minmax(0,1fr)); }
    .on-controls button { min-block-size:56px; }
    .on-controls button[data-command=Reset]:not(:hover,:focus-visible) { border-color:var(--ms-border); }
    .on-panels { grid-template-columns:1fr; order:1; }
    .on-step { min-block-size:10em; border-block-start:0; border-block-end:1px solid var(--ms-hairline); border-radius:0; }
    .on-rules { border-inline-start:0; border-block-start:1px solid var(--ms-hairline); }
    .on-result span { flex-basis:100%; order:2; }
  }
  @container vault (width < 475px) {
    .on-controls { grid-template-columns:1.2fr 1fr; gap:6px; }
    .on-controls button { padding-inline:3px; }
    .on-controls small { font-size:11px; }
    .on-tree div { gap:0 8px; }
    .on-tree code { flex-basis:100%; }
    .on-lab code { font-size:12px; }
    .on-changes { flex-direction:column; }
  }
  @media (width < 560px) {
    #how-on-dispatches .ms-inline-code { font-size:.85em; }
    .ms-lesson-prose .ms-table-scroll table :is(td,th):first-child { width:auto; }
    .ms-table-scroll td a { min-block-size:36px; }
  }
  @media (forced-colors:active) {
    .on-controls button, .on-controls button[data-command=Reset] { border-color:ButtonText; }
    .on-controls button:active, .on-rules [data-status=matched] {
      forced-color-adjust:none; color:HighlightText; background:Highlight; border-color:Highlight;
    }
    .on-rules [data-status=excluded] strong { color:CanvasText; border-color:CanvasText; }
    .on-controls button:focus-visible { outline:2px solid Highlight; outline-offset:3px; }
  }
 }
}`
