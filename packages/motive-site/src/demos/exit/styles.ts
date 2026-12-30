export const styles = `@layer site-components {
 @scope ([data-lesson="actions/exit"]) {
  .ms-lesson-article .ms-lesson-prose { margin-block-start:24px; }
  .ms-lesson-article .ms-lesson-prose,.ms-lesson-article .ms-pagination { max-inline-size:56rem; }
  .ms-lesson-prose .ms-prose,.ms-prose :is(.ms-source-fold,.ms-table-scroll,figure) { max-inline-size:none; }
  .ms-prose > section + section { border-block-start:1px solid var(--ms-hairline); padding-block-start:28px; }
  .ms-lesson-prose .ms-prose :is(p,ol,ul) { max-inline-size:64ch; line-height:1.5; font-size:clamp(16px,1.2vw,17px); text-wrap:pretty; }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose :is(p,section)[id] { scroll-margin-block-start:calc(var(--ms-header) + 18px); }
  .ms-prose li + li { margin-block-start:.85em; }
  .ms-prose li::marker { color:var(--ms-accent); font-weight:620; }
  .ms-prose h2 { font-size:clamp(23px,2.1vw,29px); text-wrap:balance; }
  .ms-prose .ms-inline-code { box-decoration-break:slice; overflow-wrap:anywhere; }
  .ms-prose :is(p,li) code:has(wbr) { display:inline-block; max-inline-size:100%; vertical-align:baseline; }
  #save-note .ms-inline-code { display:block; padding:10px 12px; line-height:1.5; text-wrap:pretty; }
  #save-note wbr { display:none; }
  #gallery-note .ex-lab { margin-block-end:10px; }
  #gallery-note .ms-source-fold { margin-block:10px 0; }
  #leaving-owner { margin-block-start:40px; }
  .ms-prose .ms-table-scroll :is(td,th) { min-inline-size:0; line-height:1.5; overflow-wrap:anywhere; }
  .ms-table-scroll a { display:inline-block; min-block-size:24px; }
  .ms-source-fold summary { min-block-size:42px; overflow-wrap:anywhere; }
  .ms-code-head .ms-copy { min-block-size:36px; min-inline-size:36px; }
  .ms-prose figure .ms-source [data-token=punct] { display:inline-block; text-indent:0; }
  @media (width >= 560px) { .ms-table-scroll th:first-child { width:28%; } }
  @media (width < 560px) {
    .ms-source-fold summary span { display:block; margin-inline-start:1.25em; }
    .ms-table-scroll :is(tbody,tr,td) { display:block; }
    .ms-table-scroll tr { padding-inline:12px; border:1px solid var(--ms-border); border-radius:var(--ms-key); }
    .ms-table-scroll tr + tr { margin-block-start:10px; }
  }

  .ex-lab {
    --pad:clamp(12px,1.4vw,20px); container:departure / inline-size;
    background:var(--ms-surface); border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    color:var(--ms-ink); box-shadow:var(--ms-shadow); margin-block:24px;
    font:480 15px/1.5 var(--ms-font); overflow-wrap:anywhere;
  }
  .ex-lab * { min-inline-size:0; }
  .ex-lab :is(h3,dl,dt,dd) { margin:0; }
  .ex-top,.ex-route,.ex-input { display:flex; align-items:center; gap:10px; }
  .ex-top { justify-content:space-between; padding:var(--pad); }
  .ex-top h3 { font:635 18px/1.35 var(--ms-font); text-wrap:balance; }
  .ex-lab :is(button,input) {
    border:1px solid var(--ms-ink-muted); border-radius:var(--ms-key);
    transition:none; color:var(--ms-ink); background:var(--ms-surface-raised); min-block-size:40px; min-inline-size:32px;
    padding:8px 10px; font:580 14px/1.35 var(--ms-font); scroll-margin-block:calc(var(--ms-header) + 14px);
  }
  .ex-top button { flex:none; }
  .ex-lab input { flex:1; font:500 16px/1.4 var(--ms-mono); background:var(--ms-well); }
  .ex-lab button:disabled { opacity:1; border-style:dashed; color:var(--ms-ink-muted); background:var(--ms-well); }
  .ex-lab button:enabled:hover { text-decoration:underline; text-underline-offset:3px; }
  .ex-lab button[aria-pressed=true] { color:var(--ms-accent); border-color:currentColor; box-shadow:inset 0 -2px currentColor; background:var(--ms-accent-subtle); }
  .ex-lab :focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px; }
  .ex-input { padding:0 var(--pad) 14px; }
  .ex-input label { display:flex; align-items:center; gap:10px; flex:1; font-weight:600; }
  .ex-events,.ex-choices { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; padding:var(--pad); background:var(--ms-well); border-block:1px solid var(--ms-hairline); }
  .ex-events button:enabled { color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:currentColor; }
  .ex-route { padding:12px var(--pad); justify-content:space-between; flex-wrap:wrap; background:var(--ms-accent-subtle); }
  .ex-route strong { color:var(--ms-accent); }
  .ex-lab :is(code,dd) { font:550 14px/1.5 var(--ms-mono); white-space:pre-wrap; font-variant-numeric:tabular-nums; }
  .ex-lab dl { display:grid; gap:12px; padding:var(--pad); }
  .ex-lab dl + dl { border-block-start:1px solid var(--ms-hairline); }
  .ex-lab dt { color:var(--ms-ink-muted); font:540 14px/1.5 var(--ms-font); }
  .ex-steps { grid-template-columns:repeat(3,1fr); }
  .ex-lab .ex-accent { color:var(--ms-accent); }
  .ex-notes,.ex-counts { grid-template-columns:1fr 1fr; }
  .ex-counts dd { font-size:20px; }
  .ex-choices { grid-template-columns:repeat(4,1fr); }
  .ex-before { padding:0 var(--pad) var(--pad); color:var(--ms-ink-muted); }
  .ex-before code { display:inline-block; color:var(--ms-ink); }
  .ex-check { display:grid; gap:12px; padding:var(--pad); }
  .ex-check code { text-wrap:pretty; }
  .ex-check dl { border-block-start:1px solid var(--ms-hairline); padding:12px 0 0; }
  .ex-check strong { justify-self:start; padding:4px 8px; color:var(--ms-error); border:1px solid currentColor; font:600 14px/1.45 var(--ms-mono); border-radius:var(--ms-key); }
  .ex-check strong[data-result=Accepted] { color:var(--ms-ok); }
  @container departure (width < 660px) {
    .ex-lab :is(button,dt,dd,code) { font-size:13px; }
    .ex-lab button { padding-inline:4px; }
    .ex-top button { padding-inline:9px; }
    .ex-input { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    .ex-input label { grid-column:1/-1; }
    .ex-events,.ex-choices { grid-template-columns:1fr 1fr; }
    .ex-route { display:grid; gap:2px; }
    .ex-lab dl { gap:8px; }
    .ex-steps,.ex-notes { grid-template-columns:1fr; }
    .ex-steps > div,.ex-notes > div { display:flex; flex-wrap:wrap; justify-content:space-between; gap:0 8px; }
    .ex-steps dd,.ex-notes dd { margin-inline-start:auto; }
    .ex-counts dd { font-size:18px; }
  }
  @container departure (width < 335px) {
    .ex-choices { grid-template-columns: 44fr 56fr; }
    .ex-check .ex-steps > div { display:block; }
  }
  @container departure (width < 305px) {
    .ex-events,.ex-choices { gap:6px; padding:10px; }
    .ex-events button { font-size:12px; }
    .ex-check strong { font-size:13px; }
  }
  @media (forced-colors:active) {
    .ms-prose li::marker { color:CanvasText; }
    .ex-lab {
      --ms-accent:CanvasText; --ms-accent-subtle:Canvas;
      --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-ok:CanvasText; --ms-error:CanvasText;
    }
    .ex-lab,.ex-check strong,.ex-route,.ms-source-fold { border:1px solid CanvasText; }
    .ex-lab :is(button:enabled,input),.ms-source-fold :is(summary,button) { border-color:ButtonText; border-style:solid; border-width:1px; }
    .ex-lab button:disabled { forced-color-adjust:none; color:ButtonText; background:ButtonFace; border:1px dashed ButtonText; }
    .ex-lab button:enabled[aria-pressed=true] { outline:2px solid ButtonText; outline-offset:-4px; text-decoration:underline; }
    .ex-lab :is(input,button):focus-visible,.ms-source-fold :focus-visible { outline:2px solid CanvasText; outline-offset:2px; }
    .ex-check strong[data-result=Accepted] { border:3px double CanvasText; }
  }
 }
}`
