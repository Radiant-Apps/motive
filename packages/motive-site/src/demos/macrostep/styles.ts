import { hubSourceFold } from "../hubSourceFold.js"

export const styles = `@layer site-components {
 @scope ([data-lesson="understand/macrostep"]) {
  .ms-lesson-article { container: pipeline / inline-size }
  .ms-lesson-article .ms-lesson-prose .ms-prose { max-inline-size:68rem }
  .ms-lesson-intro .ms-deck, .ms-lesson-prose .ms-prose > section > :is(p,ul) { max-inline-size:72ch; text-wrap:pretty }
  .ms-prose :is(p,li) a { padding-block: 3px; }
  .ms-prose p[id] { scroll-margin-block-start:calc(var(--ms-header) + 20px) }
  .ms-lesson-prose .ms-prose h2 { font-size:clamp(21px,2vw,27px); text-wrap:balance; letter-spacing:-.018em }
  .ms-lesson-prose .ms-prose > section + section { padding-block-start:24px; margin-block-start:36px }
  .ms-prose li > strong { display:block; margin-block:18px 4px }
  .ms-lesson-prose .ms-prose li { text-wrap:pretty }
  .ms-prose .ms-inline-code { overflow-wrap:anywhere }
  ${hubSourceFold}
  .ms-lesson-prose .ms-source-fold { max-inline-size:86ch }
  .ms-source-fold summary { border-color:var(--ms-ink-muted); cursor:pointer }
  .ms-source-fold figcaption a { display:inline-flex; align-items:center; min-block-size:32px }
  .ms-lesson-prose figure .ms-source { overflow-wrap:normal }
  .ms-source [data-token="punct"]::after { content:"\\200b" }
  .ms-lesson-prose .ms-prose .ms-table-scroll { max-inline-size:none }
  .ms-prose table { table-layout:fixed; font-size:14px }
  .ms-prose table :is(th,td) { padding:12px 8px; overflow-wrap:anywhere }
  .ms-prose td:first-child { font-weight:610 }
  @container pipeline (width < 960px) {
    .ms-prose .ms-table-scroll :is(table,tbody,tr,td) { display:block }
    .ms-prose .ms-table-scroll thead { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%) }
    .ms-prose .ms-table-scroll tr { padding-block:12px; border-block-start:1px solid var(--ms-border) }
    .ms-prose .ms-table-scroll td[data-column] { display:block; padding:5px; border:0 }
    .ms-prose .ms-table-scroll td::before { content:attr(data-column) / ""; color:var(--ms-ink-muted); font-size:13px; font-weight:550 }
    .ms-prose .ms-table-scroll td[data-column]:first-child { display:block; font-size:16px }
    .ms-prose .ms-table-scroll td:first-child::before { content:none }
    .ms-prose .ms-table-scroll td::before { display:inline-block; min-inline-size:10rem; margin-inline-end:8px }
  }
  @container pipeline (width < 480px) {
    .ms-prose .ms-table-scroll td::before { display:block }
    .ms-lesson-prose figure .ms-code-line { font-size:12px }
  }
  .dp-lab,.dp-jump,.dp-lab button,.ms-source-fold { scroll-margin-block:calc(var(--ms-header) + 14px) 20px }
  .dp-lab {
    --pad:clamp(12px,2cqi,22px);
    container: drain / inline-size; margin-block:20px 26px;
    font-size:14px; line-height:1.45; font-variant-numeric:tabular-nums;
    color:var(--ms-ink); background:var(--ms-surface);
    border:1px solid var(--ms-border); border-radius:var(--ms-radius); box-shadow:var(--ms-shadow);
  }
  .dp-lab * { min-inline-size:0; overflow-wrap:anywhere }
  .dp-bar,.dp-rule,.dp-choices,.dp-frames,.dp-queue,.dp-recovery { display:flex; align-items:center; flex-wrap:wrap; gap:8px }
  .dp-bar,.dp-rule,.dp-choices,.dp-head,.dp-details,.dp-abort,.dp-recovery { padding:14px var(--pad) }
  .dp-bar > :first-child { margin-inline-end:auto }
  .dp-lab .dp-bar h3 { margin-block:0; font-size:19px; font-weight:640; line-height:1.25; letter-spacing:-.015em }
  .dp-fold .dp-bar strong { font-size:16px }
  .dp-lab button,.dp-jump {
    font:560 14px/1.35 var(--ms-font); min-block-size:36px; padding:7px 13px; border:1px solid var(--ms-ink-muted);
    border-radius:var(--ms-key); color:var(--ms-ink); background:var(--ms-surface-raised); cursor:pointer;
  }
  .dp-lab button:disabled { background:var(--ms-well); color:var(--ms-ink-muted); border-style:dashed; opacity:1; cursor:default }
  .dp-lab button:enabled:is(:hover,:focus-visible),.dp-jump:hover { border-color:var(--ms-accent); color:var(--ms-accent); background:var(--ms-accent-subtle) }
  .dp-lab button:focus-visible,.dp-jump:focus-visible { outline:2px solid var(--ms-accent); outline-offset:3px }
  .dp-lab button:is([data-command=send],[data-command=retry]):enabled { background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent) }
  .dp-lab button:is([data-command=send],[data-command=retry]):hover { text-decoration:underline; text-underline-offset:3px }
  .dp-settings { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:12px; padding:0 var(--pad) 14px }
  .dp-settings > div { padding:0 }
  .dp-choices { padding-block-start:0 }
  .dp-choices button { font-size:13px; border-radius:2em; min-block-size:34px }
  .dp-choices button[aria-pressed=true],.dp-stops button[aria-pressed=true] {
    background:var(--ms-accent-subtle); border-color:var(--ms-accent); color:var(--ms-accent); box-shadow:inset 0 0 0 1px currentColor;
  }
  .dp-choices button[aria-pressed=true] { text-decoration:underline 2px; text-underline-offset:3px }
  .dp-rule { padding-block-start:0; gap:10px }
  .dp-rule button { font-size:13px; display:flex; align-items:center; gap:7px; min-block-size:32px; padding:4px 9px }
  .dp-rule button::before { content:""; border-radius:20px; width:26px; height:14px; border:1px solid; background:radial-gradient(circle at 6px 50%,currentColor 4px,transparent 4.5px) }
  .dp-rule button[aria-checked=true] { color:var(--ms-accent); border-color:currentColor; flex-direction:row-reverse }
  .dp-rule button[aria-checked=true]::before { transform:rotate(180deg) }
  .dp-head { display:grid; grid-template-columns: minmax(155px,32%) auto; align-items:center; gap:8px;
    background:var(--ms-accent-subtle); border-block:1px solid var(--ms-accent) }
  .dp-body .dp-head { position:sticky; inset-block-start:var(--ms-header); z-index:1 }
  .dp-fold button { scroll-margin-block-start:calc(var(--ms-header) + 10rem) }
  .dp-head strong { display:block; font:650 clamp(18px,3cqi,24px)/1.45 var(--ms-mono); color:var(--ms-accent) }
  .dp-head > div > span,.dp-details > div > span,.dp-wall > div > span,.dp-lab small { font-size:13px; font-weight:500; color:var(--ms-ink-muted) }
  .dp-frames b,.dp-details b,.dp-stops b,.dp-wall b { font:550 14px/1.5 var(--ms-mono) }
  .dp-frames span { font-size:13px }
  .dp-frames .dp-zero { margin-inline-start:auto; border-inline-start:1px solid var(--ms-ink-muted); padding-inline-start:10px }
  .dp-stops { display:flex; padding-inline:var(--pad); gap:6px; flex-wrap:wrap }
  .dp-stops button { flex:1 1 96px; padding:8px 4px; display:grid; align-content:start; gap:3px; font-size:13px }
  @container drain (width >= 740px) {
    .dp-stops:has(> :nth-child(6)) { display:grid; grid-template-columns:1fr 1.4fr 1.4fr 1.55fr 1fr 1fr }
  }
  .dp-stops button[aria-pressed=true] { border-block-end-width:3px; padding-block-end:6px }
  .dp-stops small { font:500 12px/1.45 var(--ms-mono) }
  .dp-details { display:grid; gap:16px; grid-template-columns:minmax(0,1fr) minmax(0,.9fr) minmax(0,1fr) }
  .dp-details > div { display:grid; align-content:start; gap:6px }
  .dp-details > div + div { border-inline-start:1px solid var(--ms-hairline); padding-inline-start:var(--pad) }
  .dp-details > div > b { font-size:16px }
  .dp-priority { display:grid; gap:3px }
  .dp-priority b { display:flex; align-items:center; gap:7px; font-size:13px }
  .dp-priority b > span { font:12px var(--ms-font); color:var(--ms-ink-muted) }
  .dp-priority [data-active=true] { color:var(--ms-accent); font-weight:680; text-decoration:underline; text-underline-offset:3px }
  .dp-queue { gap:5px; font:500 18px/1.5 var(--ms-mono) }
  .dp-queue b { color:var(--ms-accent); border-radius:20px; border:1px solid; padding:3px 9px; background:var(--ms-accent-subtle) }
  .dp-abort { display:grid; gap:6px }
  .dp-abort strong,.dp-wall [data-failed=true] > b,.dp-wall code[data-failed=true] { color:var(--ms-error) }
  .dp-abort strong { font:600 16px/1.5 var(--ms-mono) }
  .dp-wall { display:grid; grid-template-columns:1fr auto 1fr }
  .dp-wall > div:not(.dp-divider) { display:grid; align-content:start; gap:8px; padding:var(--pad) }
  .dp-wall strong { font-size:16px }
  .dp-wall code { font-size:13px }
  .dp-wall > div[data-failed=true] { border-block-start:3px solid var(--ms-error) }
  .dp-wall > div[data-inactive=true] { background:var(--ms-well); color:var(--ms-ink-muted) }
  .dp-wall [data-inactive=true] b { font-weight:400 }
  .dp-recovery button { margin-inline-start:auto }
  .dp-divider { display:flex; align-items:center; gap:8px; writing-mode:vertical-rl }
  .dp-divider::before,.dp-divider::after { content:""; flex:1; border-inline-start:2px solid var(--ms-ink-muted); width:2px; background:var(--ms-ink-muted) }
  .dp-recovery { border-block-start:1px solid var(--ms-hairline) }
  @container drain (width < 650px) {
    .dp-head { grid-template-columns:1fr }
    .dp-frames span:last-child { margin:0 }
    .dp-details,.dp-wall { grid-template-columns:1fr; gap:0 }
    .dp-details { padding-block-start:6px }
    .dp-details > div { padding-block:9px; display:flex; flex-wrap:wrap; align-items:center; gap:5px 10px }
    .dp-details > div + div { border-inline-start:0; padding-inline-start:0; border-block-start:1px solid var(--ms-hairline) }
    .dp-priority { margin-inline-start:auto }
    .dp-priority b { font-size:12px }
    .dp-divider { writing-mode:horizontal-tb }
    .dp-divider::before,.dp-divider::after { height:2px }
    .dp-stops { margin-block-end:8px }
    .dp-stops:has(> :nth-child(4):last-child) { display:grid; grid-template-columns:repeat(2,1fr); grid-auto-rows:1fr }
    .dp-stops button { flex-basis:28% }
    .dp-stops button :is(b,small) { font-size:12px }
    .dp-lab button { padding-inline:8px }
    .dp-lab .dp-stops button { padding-inline:3px }
  }
  @container drain (width < 430px) {
    .dp-lab .dp-bar h3 { width:100% }
    .dp-bar { gap:6px }
    .dp-bar,.dp-head { padding-block:10px }
    .dp-stops button { padding-block:5px }
    .dp-stops button[aria-pressed=true] { padding-block-end:3px }
    .dp-lab .dp-choices button { min-block-size:32px; padding:5px 8px }
    .dp-lab .dp-rule { gap:6px }
    .dp-lab .dp-rule button { padding-inline:6px }
    .dp-settings { padding-block-end:10px; gap:9px }
    .dp-rule button::before { width:22px }
    .dp-head > div:first-child { display:flex; align-items:center; gap:12px }
    .dp-frames .dp-zero { padding-inline-start:7px; margin-inline-start:3px }
    .dp-details > div { padding-block:6px }
    .dp-details { padding-block:4px }
    .dp-priority b { gap:4px }
    .dp-queue { gap:3px }
    .dp-queue b { font-size:12px; padding:3px 6px }
    .dp-choices { gap:6px }
    .dp-choices button { font-size:12px }
    .dp-rule code { font-size:12px }
    .dp-frames { gap:5px }
    .dp-frames b { font-size:13px }
    .dp-lab .dp-stops button { flex-basis:29% }
    .dp-lab .dp-stops:has(> :nth-child(6)) button { flex-basis:43% }
    .dp-details > div:not(:has(.dp-priority)) > span { flex-basis:100% }
  }
  @container drain (width < 330px) {
    .dp-rule code { font-size:12px }
    .dp-head { gap:4px }
    .dp-wall code { font-size:12px }
    .dp-lab .dp-bar h3 { font-size:17px }
    .dp-lab .dp-bar > button { font-size:13px; padding-inline:7px }
  }
  @media (forced-colors:active) {
    .dp-lab,.dp-jump {
      forced-color-adjust:none; --ms-ink:CanvasText; --ms-ink-muted:CanvasText; --ms-accent:CanvasText; --ms-on-accent:Canvas;
      --ms-well:Canvas; --ms-surface:Canvas; --ms-surface-raised:Canvas; --ms-accent-subtle:Canvas;
      --ms-error:CanvasText; --ms-border:CanvasText; --ms-hairline:CanvasText; box-shadow:none;
    }
    .dp-lab button[aria-pressed=true] { outline:1px solid CanvasText; outline-offset:-4px; text-decoration:underline; text-underline-offset:3px }
    .dp-lab button:focus-visible,.dp-jump:focus-visible { outline:3px solid Highlight; outline-offset:2px }
    .dp-wall > div[data-failed=true],.dp-abort { border-block-start:4px double CanvasText }
  }
 }
}`
