export const styles = `
@scope ([data-lesson="completion-and-history/error"]) {
  .ms-lesson-article { --ms-measure:64ch; line-height:1.5; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start:24px; }
  .ms-lesson-prose, .ms-pagination { max-inline-size:60rem; }
  .ms-prose p[id], .je, .je :is(button,input) { scroll-margin-block-start:calc(var(--ms-header) + 16px); }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose .ms-inline-code { box-decoration-break:slice; overflow-wrap:anywhere; white-space:normal; }
  .ms-table-scroll table { table-layout:fixed; }
  .ms-table-scroll :is(th,td):nth-child(n) { min-width:0; padding:12px; line-height:1.5; }
  .ms-table-scroll th { background:var(--ms-well); }
  .ms-table-scroll th:first-child { width:20%; }
  .ms-table-scroll th:nth-child(2) { width:40%; }
  .ms-table-scroll td:first-child { font-weight:600; }
  .ms-table-scroll td:nth-child(2) .ms-inline-code { padding:0; background:transparent; }
  @media (width < 560px) {
    .ms-table-scroll table tbody { display:grid; gap:12px; }
    .ms-table-scroll table tbody tr {
      background:var(--ms-surface); border:1px solid var(--ms-border); border-radius:var(--ms-inner); padding:8px 14px;
    }
    .ms-table-scroll td[data-column]:first-child { font-size:16px; }
    .ms-table-scroll td[data-column]:first-child::before { content:none; }
  }
  .je {
    container:job / inline-size; margin-block:24px; --pad:clamp(12px,1.5vw,20px);
    color:var(--ms-ink); background:var(--ms-surface); border:1px solid var(--ms-border);
    border-radius:var(--ms-radius); font:460 14px/1.5 var(--ms-font); text-wrap:wrap; overflow-wrap:anywhere;
  }
  .je h3 { margin:0; padding:var(--pad); font:625 18px/1.35 var(--ms-font); text-wrap:balance; }
  .je h4 { margin:0; font:600 15px/1.4 var(--ms-font); }
  .je-grid,.je-check { display:grid; gap:var(--pad); border-block-start:1px solid var(--ms-hairline); padding:var(--pad); }
  .je-grid { grid-template-columns:minmax(14rem,31%) minmax(0,1fr); }
  .je :is(button,input) {
    border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key); min-block-size:40px;
    min-inline-size:0; padding:8px 12px; background:var(--ms-surface-raised); color:var(--ms-ink);
  }
  .je input { inline-size:100%; font:450 16px/1.4 var(--ms-font); background:var(--ms-well); }
  .je button { font:550 14px/1.35 var(--ms-font); text-wrap:balance; }
  .je button:enabled:hover { color:var(--ms-accent); border-color:currentColor; }
  .je button[aria-pressed=true] { background:var(--ms-accent-subtle); border-color:var(--ms-accent); box-shadow:inset 3px 0 var(--ms-accent); font-weight:675; }
  .je button[data-command=failed]:enabled { color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent); }
  .je button:disabled { cursor:default; color:var(--ms-ink-muted); border-style:dashed; background:var(--ms-well); }
  .je :is(button,input):focus-visible, .ms-source-fold summary:focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px; }
  .je-choices, .je-experiment { display:grid; min-inline-size:0; gap:8px; align-content:start; }
  .je-choices button { justify-content:start; text-align:start; }
  .je-experiment { gap:14px; }
  .je-actions, .je-follow, .je-switch, .je-diagnostic { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
  .je-actions { align-items:end; }
  .je-actions label { flex:1 1 13rem; display:grid; gap:6px; min-inline-size:0; font:550 13px/1.5 var(--ms-mono); }
  .je-switch h4 { margin-inline-end:auto; }
  .je-snapshot, .je-diagnostic { padding:14px; border-radius:var(--ms-inner); background:var(--ms-well); border:1px solid var(--ms-border); }
  .je-snapshot { display:grid; align-items:start; grid-template-columns:minmax(0,1fr) minmax(0,1.4fr); gap:14px; }
  .je-snapshot > div { display:grid; gap:4px; justify-items:start; }
  .je-snapshot span { color:var(--ms-ink-muted); font-size:13px; }
  .je [data-status] { font:600 13px/1.5 var(--ms-mono); border:1px solid; border-radius:5px; padding:1px 7px; color:var(--ms-error); }
  .je [data-status=Running], .je-diagnostic[data-build=accepted] strong { color:var(--ms-ok); }
  .je [data-status=Escalated] { color:var(--ms-warn); }
  :is(.je-follow,.je-snapshot,.je-diagnostic) code { font:500 13px/1.5 var(--ms-mono); }
  .je-follow code { flex:1 1 8rem; }
  .je-diagnostic { gap:6px 20px; justify-content:space-between; border-inline-start:3px solid var(--ms-ok); }
  .je-diagnostic[data-build=rejected] { border-inline-start-color:var(--ms-error); }
  .je-diagnostic[data-build=rejected] strong { color:var(--ms-error); }
  .je .ms-code-frame { margin:0; border:0; border-block-start:1px solid var(--ms-border); border-radius:0 0 var(--ms-radius) var(--ms-radius); }
  .ms-prose .je .ms-code-scroll pre { inline-size:100%; }
  .ms-prose .ms-code-line { grid-template-columns:auto minmax(0,1fr); block-size:auto; min-block-size:20px; }
  .ms-prose .ms-source { white-space:pre-wrap; overflow-wrap:anywhere; }
  .ms-code-head .ms-copy { min-inline-size:36px; min-block-size:36px; }
  .ms-source-fold { position:relative; }
  .ms-source-fold summary { min-block-size:46px; padding-inline-end:54px; }
  .ms-source-fold .ms-code-frame { container-type:normal; }
  .ms-source-fold .ms-code-head { display:contents; }
  .ms-source-fold :is(.ms-file,.ms-copy span) { display:none; }
  .ms-source-fold .ms-code-actions { position:absolute; inset:5px 8px auto auto; }
  @container job (width < 710px) {
    .je-grid { grid-template-columns:minmax(0,1fr); }
    .je-choices { grid-template-columns:repeat(2,minmax(0,1fr)); }
    .je-choices button:last-child { grid-column:1/-1; }
    .je :is(button,.je-snapshot,.je-diagnostic) { padding:8px 10px; }
    .je button { font-size:13px; }
  }
  @container job (width < 460px) {
    .je-actions label, .je-switch h4 { flex-basis:100%; }
    :is(.je-actions,.je-switch,.je-follow) button { flex:auto; }
    .je-snapshot { grid-template-columns:1fr; gap:8px; }
    .je-snapshot > div { gap:1px; }
    .je-snapshot > div:has(strong) { display:flex; align-items:center; gap:10px; }
    .je-check, .je-snapshot, .je-diagnostic { min-inline-size:0; }
    .je .ms-code-line { column-gap:6px; padding-inline:4px; }
  }
  @media (forced-colors: active) {
    .ms-lesson-article { --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-border:CanvasText; --ms-accent:CanvasText; }
    .ms-lesson-article :is(button,input,summary) { border:1px solid ButtonText; color:ButtonText; background:ButtonFace; }
    .je button:is([aria-pressed=true],[data-command=failed]:enabled) {
      forced-color-adjust:none; background:ButtonText; color:ButtonFace; border-color:ButtonText; box-shadow:none;
    }
    .je button:disabled { forced-color-adjust:none; background:ButtonFace; color:GrayText; border:1px dashed GrayText; }
    .je :is(.je-diagnostic,.je-snapshot,[data-status]) { border:1px solid CanvasText; color:CanvasText; background:Canvas; }
    .ms-lesson-article :focus-visible { outline:2px solid Highlight; }
    .ms-code-line { border-inline-start:4px solid Canvas; }
    .ms-code-line[data-highlight] { border-inline-start-color:Highlight; }
    .ms-code-line[data-highlight] .ms-line-number {
      forced-color-adjust:none; background:Highlight; color:HighlightText; font-weight:700;
    }
  }
}`
