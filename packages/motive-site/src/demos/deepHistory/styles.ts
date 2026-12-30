export const styles = `
@scope ([data-lesson="completion-and-history/deep-history"]) {
  .ms-lesson-article .ms-lesson-prose { max-inline-size: 940px; margin-block-start: 16px; }
  .ms-prose > section + section { border-block-start: 1px solid var(--ms-hairline); padding-block-start: 28px; }
  .ms-lesson-article :is(.ms-deck,p,ul,ol) { max-inline-size: 67ch; line-height: 1.6; text-wrap: pretty; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose li + li { margin-block-start: .8em; }
  .ms-prose li::marker { color: var(--ms-accent); font-weight: 620; }
  .ms-prose :is(h2,h3) { text-wrap: balance; line-height: 1.22; }
  .ms-prose h2 { font-size: clamp(23px,2.1vw,29px); }
  .ms-prose h3 { margin-block: 32px 12px; }
  .ms-prose h3 span[id] { scroll-margin-block-start: calc(var(--ms-header) + 28px); }
  .ms-lesson-article .ms-inline-code { white-space: normal; overflow-wrap: anywhere; box-decoration-break: slice; }
  .ms-prose :is(figure,.ms-source-fold) { max-inline-size: 100%; }
  .ms-prose figure .ms-source [data-token=punct] { display: inline-block; text-indent: 0; }
  .ms-prose figure:has(+ .ms-source-fold) { margin-block-end: 0; }
  .ms-prose figure + .ms-source-fold { margin-block-start: 4px; }
  .ms-source-fold summary { min-block-size: 42px; overflow-wrap: anywhere; }

  .dh-lab {
    container: history / inline-size; --pad: clamp(12px,1.3vw,18px);
    background: var(--ms-surface); color: var(--ms-ink); margin-block: 24px;
    border: 1px solid var(--ms-border); border-radius: var(--ms-radius);
    font: 500 14px/1.45 var(--ms-font); font-variant-numeric: tabular-nums lining-nums;
  }
  .dh-lab * { min-inline-size: 0; overflow-wrap: anywhere; }
  .dh-lab :is(button,input,summary) { scroll-margin-block: calc(var(--ms-header) + 24px); }
  .dh-bar,.dh-restart,.dh-group {
    display:flex; align-items:center; flex-wrap:wrap; gap:8px;
  }
  .dh-bar,.dh-note,.dh-restart { padding:12px var(--pad); }
  .dh-time { justify-content:space-between; }
  .dh-bar small { margin-inline-start:auto; }
  .dh-lab button[data-command=reset] { flex:none; margin-inline-start:auto; }
  .dh-group,.dh-note,.dh-restart { font-size: 14px; }
  .dh-restart label { flex: 1 1 250px; }
  .dh-restart { gap:14px; align-items:end; }
  .dh-lab :is(button,input) {
    color:var(--ms-ink); background:var(--ms-surface-raised); border:1px solid var(--ms-ink-muted);
    border-radius:var(--ms-inner); padding:7px 12px; min-block-size:38px;
    font: 590 14px/1.35 var(--ms-font); text-wrap: balance;
  }
  .dh-lab button:enabled:hover { border-color:var(--ms-accent); color:var(--ms-accent); background:var(--ms-accent-subtle); }
  .dh-lab button[aria-pressed=true]:enabled { color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent); font-weight:680; }
  .dh-lab :disabled { color:var(--ms-ink-muted); background:var(--ms-well); border-color:var(--ms-border); border-style:dashed; }
  .dh-fields { padding-block-end:12px; }
  .dh-fields,.dh-regions { display:grid; grid-template-columns: 1fr 1fr 1.55fr; gap:12px; padding-inline:var(--pad); }
  .dh-lab :is(label,small) { font: 535 13px/1.45 var(--ms-font); color:var(--ms-ink-muted); }
  .dh-lab label { font-family:var(--ms-mono); }
  .dh-lab input { display:block; inline-size:100%; margin-block-start:4px; background:var(--ms-well); font-weight:510; }
  .dh-group button { min-block-size:32px; padding:6px 10px; }
  .dh-lab :is(.dh-json,.dh-note,.dh-regions) { background:var(--ms-well); border-block-start:1px solid var(--ms-hairline); }
  .dh-note:last-child { border-end-start-radius:var(--ms-radius);border-end-end-radius:var(--ms-radius); }
  .dh-json summary { padding:10px var(--pad); font:540 13px/1.5 var(--ms-mono); }
  .dh-json summary span { margin-inline-start:16px; font:550 14px/1.5 var(--ms-font); color:var(--ms-ink-muted); }
  .dh-json .dh-group { padding-inline:var(--pad); }
  .dh-json button[data-command=ids] { margin-inline-start:auto; }
  .dh-json pre { padding:12px var(--pad); }
  .dh-json pre[data-wire] { overflow-x:auto; overscroll-behavior-inline:contain; }
  .dh-json :is(pre,code) { font:500 13px/1.55 var(--ms-mono); white-space:pre-wrap; margin:0; }
  .dh-json pre[data-wire],.dh-json pre[data-wire] code { white-space:pre; overflow-wrap:normal; }
  .dh-note { border-inline-start:3px solid var(--ms-accent); text-wrap:pretty; }
  .dh-note strong { display:block; margin-block-start:4px; }
  .dh-regions { grid-template-columns:repeat(3,1fr); padding-block:var(--pad); border-block-end:1px solid var(--ms-hairline); }
  .dh-regions strong { display:block; color:var(--ms-accent); font:600 17px/1.5 var(--ms-mono); }

  .dh-lab table { margin:0; border-block-start:1px solid var(--ms-border); }
  .dh-lab table :is(td,th):nth-child(n) { padding:6px var(--pad); vertical-align:top; }
  .dh-lab table th { font:550 13px/1.48 var(--ms-mono); color:var(--ms-ink-muted); }
  .dh-lab table thead th { font:640 16px/1.4 var(--ms-font); color:var(--ms-ink); }
  .dh-lab table thead th:first-child { inline-size:26%; color:var(--ms-ink-muted); }
  .dh-lab table tr > :nth-child(3) { background:var(--ms-accent-subtle); }
  .dh-lab table thead th:nth-child(3) { color:var(--ms-accent); border-block-start:3px solid; }
  .dh-lab table td { font:510 14px/1.4 var(--ms-font); white-space:pre-wrap; border-inline-start:1px solid var(--ms-hairline); }
  .dh-lab table strong { font-weight:650; }
  .dh-tree { font:500 13px/1.38 var(--ms-mono); color:var(--ms-ink-muted); }
  .dh-tree span { display:block; position:relative; }
  .dh-tree span:nth-child(2) { margin-inline-start:1em; }
  .dh-tree span:nth-child(3) { margin-inline-start:2em; }
  .dh-tree span:nth-child(4) { margin-inline-start:3em; }
  .dh-tree span + span::before {
    content:""; position:absolute; inset-inline-start:-.85em; inset-block-start:0;
    inline-size:.55em; block-size:.67em; border-inline-start:1px solid; border-block-end:1px solid; color:var(--ms-ink-muted);
  }
  .dh-tree span:last-child { font-weight:680; color:var(--ms-accent); font-size:15px; }
  .dh-clock span { display:block; margin-block:5px; block-size:5px; background:var(--ms-border); }
  .dh-clock i { display:block; background:var(--ms-accent); block-size:100%; }
  @container history (width < 780px) {
    .dh-bar small { order:1; flex-basis:100%; }
    .dh-lab table :is(td,th):nth-child(n) { padding:8px; }
    .dh-lab table thead th { font-size:14px; }
    .dh-fields { grid-template-columns: 1fr 1fr; }
    .dh-fields label:last-child { grid-column:1 / -1; }
  }
  @container history (width < 620px) {
    .dh-lab :is(table,thead,tbody) { display:block; }
    .dh-lab table tr { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); }
    .dh-lab table thead th:first-child { display:none; }
    .dh-lab table :is(td,th):nth-child(n) { padding:7px; text-align:center; font-size:13px; }
    .dh-lab table tbody th:first-child { grid-column:1 / -1; padding-block:6px 0; border:0; background:var(--ms-well); }
    .dh-lab table td:nth-child(2) { border-inline-start:0; }
    .dh-lab table thead th:nth-child(3) { padding-block-start:4px; }
    .dh-lab table tbody tr td { white-space:normal; }
    .dh-tree { font-size:12px; }
    .dh-tree span:nth-child(n) { margin:0; }
    .dh-tree span + span::before { display:none; }
    .dh-group,.dh-bar { gap:6px; }
    .dh-lab button { padding-inline:8px; font-size:13px; flex:auto; }
    .dh-lab :is(label,summary,small) { font-size:12px; }
    .dh-json summary span { display:block; margin:2px 0 0 16px; font-size:13px; }
    .dh-regions { grid-template-columns:1fr 1fr; gap:6px; }
    .dh-regions > div:last-child { grid-column:1 / -1; display:flex; align-items:baseline; gap:8px; }
    .dh-regions strong { font-size:15px; }
    .dh-restart { gap:10px; }
    .dh-fields { gap:8px; }
    .dh-time .dh-group { flex-basis:100%; }
    .dh-time .dh-group:last-child button { flex:1 1 39%; }
    [data-explorable=review-regions] .dh-bar:first-child button:nth-child(-n+2) { flex:1 1 40%; }
    [data-explorable=review-regions] button[data-command=Pause] { flex:none; }
  }
  @container history (width < 350px) {
    .dh-lab table :is(td,th):nth-child(n) { padding-inline:4px; }
    .dh-lab button { padding-inline:6px; }
    [data-explorable=resume-bench] .dh-bar:first-child { align-items:stretch; }
    [data-explorable=resume-bench] .dh-bar:first-child button:nth-child(-n+2) { flex:1 1 0; }
    .dh-fields label { font:530 13px/1.5 var(--ms-font); }
    .dh-lab input { padding-inline:7px; }
    .dh-lab table thead th { font-size:12px; }
    .dh-group { font-size:13px; }
  }
  @media (forced-colors: active) {
    .ms-lesson-article { --ms-accent:CanvasText; --ms-ink-muted:CanvasText; --ms-border:CanvasText; --ms-hairline:CanvasText; }
    .dh-lab :is(button,input) { border-color:ButtonText; }
    .dh-lab :disabled { color:GrayText; border-color:GrayText; }
    .dh-lab button[aria-pressed=true]:enabled {
      forced-color-adjust:none; background:ButtonFace; color:ButtonText;
      border:3px double ButtonText; padding-block:5px;
    }
    .dh-lab :focus-visible { outline:2px solid Highlight; outline-offset:2px; }
    .dh-lab tr > :nth-child(3) { border-inline:1px solid CanvasText; }
    .dh-clock span {
      forced-color-adjust:none; background:Canvas; border:1px solid CanvasText; block-size:8px;
    }
    .dh-clock i { forced-color-adjust:none; background:CanvasText; }
    .ms-lesson-article :is(code,[data-token],strong) { color:CanvasText; text-decoration:none; }
  }
}
`
