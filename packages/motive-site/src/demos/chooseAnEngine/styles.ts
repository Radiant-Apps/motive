export const styles = `@layer site-components {
@scope ([data-lesson="run-and-observe/choose-an-engine"]) to ([data-motive-chart]) {
  .ms-lesson-body .ms-lesson-prose { max-inline-size: 920px; }
  .ms-lesson-prose .ms-prose > section + section { margin-block-start:clamp(3rem,5vw,4.5rem) }
  .ms-lesson-prose h2 { font-size:clamp(22px,2.2vw,29px); max-inline-size:42ch }
  .ms-lesson-prose .ms-prose > section > :is(p,ol) { max-inline-size:64ch; line-height:1.62 }
  .ms-lesson-prose .ms-prose :is(p,li) a { display:inline-block; min-block-size:24px }
  .ms-lesson-prose .ms-prose li + li { margin-block-start:1em }
  .ms-lesson-prose .ms-prose figure { max-inline-size: 48rem }
  .ms-lesson-prose .ms-prose .ms-inline-code {display:inline-block; max-inline-size:100%; line-height:1.35; overflow-wrap:normal; word-break:normal}
  .ms-lesson-prose .ms-prose .ms-inline-code:has(wbr) { display:inline; box-decoration-break:slice }
  @media (width < 520px) {
    .ms-lesson-prose .ms-prose .ms-inline-code {font-size:.85em}
  }
  .ms-prose .ms-table-scroll { container: matrix / inline-size; }
  .ms-prose .ms-table-scroll table :is(th,td):nth-child(n) { min-width:0; overflow-wrap:normal; word-break:normal; text-wrap:pretty; }
  .ms-prose .ms-table-scroll table td:first-child { font-weight:620; }
  @container matrix (width < 690px) {
    .ms-table-scroll table:has(td[data-column]):not(:has(thead a)) {
      display:block; font-size:14px;
      & thead { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%) }
      & tbody {display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr))}
      & tr { display:block; border:1px solid var(--ms-hairline); padding:12px 14px; background:var(--ms-surface); border-radius:var(--ms-inner) }
      & td[data-column]:nth-child(n) { display:grid; grid-template-columns:46% 1fr; gap:8px; padding:5px 0; border:0; font-size:13px; }
      & td[data-column]:first-child { display:block; font-size:16px; padding-block:0 8px; border-block-end:1px solid var(--ms-hairline) }
      & td + td::before { content:attr(data-column) / ""; color:var(--ms-ink-muted); font-size:12px; font-weight:600 }
      & td:first-child::before {display:none}
    }
  }

  .ce {
    --pad:clamp(12px,2vw,22px);
    --edge:1px solid var(--ms-hairline);
    container:bench / inline-size; margin-block:1.65rem;
    background:var(--ms-surface); border:var(--edge); border-radius:var(--ms-radius);
    box-shadow:var(--ms-shadow); font:500 14px/1.5 var(--ms-font);
    font-variant-numeric:lining-nums tabular-nums; text-wrap:pretty; overflow-wrap:normal;
  }
  .ce :is(button,input,summary) { scroll-margin-block:calc(var(--ms-header) + 14px) 18px }
  .ce button {
    min-block-size:38px; padding:7px 12px; font:600 13px/1.4 var(--ms-font);
    text-wrap:balance; background:var(--ms-surface-raised); box-shadow:var(--ms-key-shadow);
    border:1px solid var(--ms-border); border-radius:var(--ms-key); gap:5px;
  }
  .ce button > span { text-box:trim-both cap alphabetic; padding-block:3px }
  .ce button:disabled { background:var(--ms-well); border-color:var(--ms-hairline); color:var(--ms-ink-muted); box-shadow:none }
  :scope[data-polarity=dark] .ce button:disabled {
    opacity:.78; background:color-mix(in srgb,var(--ms-well),black 38%);
    border-color:color-mix(in srgb,var(--ms-hairline),transparent 30%);
    box-shadow:inset 0 1px 3px #0006;
  }
  .ce button:enabled:is(:hover,:focus-visible) { color:var(--ms-accent); border-color:var(--ms-accent); background:var(--ms-accent-subtle) }
  .ce-heading button[data-command="reset"] { border-color:transparent; box-shadow:none; background:none; color:var(--ms-ink-muted) }
  .ce button:enabled:is([data-command=send],[data-command=retry],[data-command=queue]) {
    border-color:var(--ms-accent); color:var(--ms-accent); background:var(--ms-accent-subtle)
  }
  .ce button:enabled:is([data-command=send],[data-command=retry],[data-command=queue]):hover { background:var(--ms-accent-soft) }
  .ce button:enabled:active { transform:translateY(1px) }
  .ce-modes,.ce-notches {
    display:grid; grid-auto-flow:column; grid-auto-columns:1fr; gap:3px;
    border:1px solid var(--ms-border); background:var(--ms-well); padding:3px; border-radius:calc(var(--ms-key) + 4px);
  }
  .ce :is(.ce-modes,.ce-notches) button { border:0; box-shadow:none; background:transparent; padding-inline:9px; min-block-size:34px }
  .ce button[aria-pressed=true]:enabled { color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent) }
  .ce :is(.ce-modes,.ce-notches) button[aria-pressed=true]:disabled {
    background:var(--ms-accent-soft); color:var(--ms-ink); opacity:1; box-shadow:none
  }
  .ce small,.ce-description,.ce-note { color:var(--ms-ink-muted); font:500 13px/1.5 var(--ms-font) }
  .ce strong { font-weight:650 }
  .ce samp,.ce-datum span,.ce-clock,.ce-channel { font:500 13px/1.5 var(--ms-mono); font-variant-numeric:tabular-nums }
  .ce [data-tone=error] { color:var(--ms-error) }
  .ce [data-tone=ok] { color:var(--ms-ok) }
  .ce [data-tone=warn] { color:var(--ms-warn) }
  .ce [data-tone=accent] { color:var(--ms-accent) }
  .ce-heading,.ce-row,.ce-settings,.ce-controls,.ce-options,.ce-sink,.ce-title,.ce-datum,.ce-clock,.ce-device {
    display:flex; align-items:center; gap:9px; flex-wrap:wrap;
  }
  .ce-heading,.ce-settings,.ce-options,.ce-sink,.ce-datum,.ce-device { justify-content:space-between }
  .ce-heading {padding:12px var(--pad) 0}
  .ce-heading h3 {font-size:21px}
  .ce-description { padding:3px var(--pad) 14px; max-inline-size:75ch; font-size:14px; }
  .ce .ce-footer { display:block; padding:0 var(--pad) 14px; font-size:12px }
  .ce .ce-tier { margin-inline-start:auto; color:var(--ms-accent); background:var(--ms-accent-subtle); border:1px solid var(--ms-accent-soft); border-radius:var(--ms-key); padding:1px 6px; font:600 11px/1.5 var(--ms-font) }
  .ce-settings,.ce-controls,.ce-actions,.ce-sink,.ce-options,.ce-status,.ce-code,.ce-placements {
    padding:14px var(--pad); border-block-start:var(--edge);
  }
  .ce-label { font:650 11px/1.5 var(--ms-font); color:var(--ms-ink-muted); text-transform:uppercase; letter-spacing:.075em }
  .ce-title { font-size:14px; font-weight:660; gap:7px }
  .ce-title svg { color:var(--ms-accent) }
  .ce-datum { gap:2px 8px }
  .ce-datum span { text-align:end; margin-inline-start:auto }
  .ce-stack,.ce-actions,.ce-placements,.ce-ledger,.ce-caller { display:grid; align-content:start; gap:10px }
  .ce-stack { gap:4px }
  .ce-actions .ce-label { flex:0 0 66px }
  .ce-time { display:flex; gap:10px 20px; flex-wrap:wrap }
  .ce-placements .ce-row { justify-content:space-between }
  @container bench (width >= 820px) {
    .ce-placements {grid-template-columns:repeat(3,minmax(0,1fr))}
    .ce-placements > small {grid-column:1/-1}
    .ce-placements .ce-row {display:grid; grid-template-columns:1fr}
    .ce .ce-placements .ce-modes button {padding-inline:3px}
  }
  .ce-device { padding:10px; background:var(--ms-well); border-radius:var(--ms-key) }
  .ce-status { background:var(--ms-accent-subtle); min-block-size:calc(3em + 29px); text-wrap:pretty; display:grid; align-content:center }
  .ce-status[data-tone=ok],.ce-answer[data-tone=ok] {background:var(--ms-ok-soft)}
  .ce-status[data-tone=error],.ce-answer[data-tone=error] {background:var(--ms-error-soft)}
  .ce-code {padding-block:7px}
  .ce-code summary { color:var(--ms-accent); padding-block:8px; font-weight:600 }
  .ce-code .ms-code-frame {max-inline-size:100%}
  .ms-lesson-prose .ms-prose .ms-code-scroll { overflow-x:auto }
  .ms-lesson-prose .ms-prose .ms-code-scroll pre { inline-size:max-content; white-space:pre; font-variant-ligatures:none }
  .ms-lesson-prose .ms-prose .ms-source { white-space:pre; overflow-wrap:normal; text-indent:0; padding-inline-start:0 }
  .ce-code .ms-code-line { block-size:auto; min-block-size:20px }

  .ce-map,.ce-rail {
    padding:var(--pad); border-block-start:var(--edge);
    background:radial-gradient(var(--ms-hairline) .75px,transparent 1px) 0 0 / 16px 16px var(--ms-well);
  }
  .ce-map {display:grid; grid-template-columns:minmax(0,1fr) clamp(108px,16cqi,150px) minmax(0,1.14fr); align-items:center }
  .ce-tabs,.ce-runners {display:grid; grid-auto-flow:column; grid-auto-columns:1fr; gap:10px }
  .ce-window,.ce-tray,.ce-transaction,.ce-runner {
    background:var(--ms-surface); border:1px solid var(--ms-border); border-radius:var(--ms-inner);
    display:grid; gap:6px; padding:12px; align-content:start; box-shadow:var(--ms-key-shadow);
  }
  .ce-window { padding:0 10px 10px; justify-items:start }
  .ce-window .ce-title { padding-block:8px; gap:4px; border-block-end:var(--edge); justify-self:stretch }
  .ce-window .ce-title svg { width:17px }
  .ce-window {container:tab / inline-size}
  @container tab (width < 128px) {
    .ce-window .ce-tier {margin-inline-start:0}
  }
  .ce-window[data-closed=true],.ce-runner:has(small:empty) { border-style:dashed; color:var(--ms-ink-muted) }
  .ce-menu { color:var(--ms-ink-muted); font-size:12px; line-height:1.6 }
  .ce-menu[data-open=true] { background:var(--ms-accent-soft); color:var(--ms-accent); border-radius:4px; padding-inline:6px; font-weight:740; word-spacing:.4em }
  .ce-leads { display:flex; justify-content:space-around; block-size:18px }
  .ce-leads span { border-inline-start:2px solid var(--ms-accent) }
  .ce-leads span::after { content:""; display:block; width:8px; height:8px; margin:-2px 0 0 -5px; border-radius:50%; background:var(--ms-accent) }
  .ce-tray { border-color:var(--ms-accent); background:var(--ms-accent-subtle) }
  .ce-tray[data-lost=true] { border-color:var(--ms-error); background:var(--ms-error-soft) }
  .ce-channel { text-align:center; display:grid; gap:8px; color:var(--ms-ink-muted); font-size:12px; }
  .ce-packet {display:grid; gap:5px}
  .ce-line { display:grid; place-items:center; position:relative; }
  .ce-line::before {content:""; position:absolute; width:100%; border-top:1px dashed currentColor}
  .ce-line::after {content:""; position:absolute; right:2px; width:7px; height:7px; border:solid currentColor; border-width:1.5px 1.5px 0 0; transform:rotate(45deg)}
  .ce-return .ce-line::after {left:2px;transform:rotate(-135deg)}
  .ce-line svg {background:var(--ms-well); z-index:1; width:30px; height:24px; padding-inline:2px}
  .ce-return[data-active=true] {color:var(--ms-accent)}
  .ce-server {display:grid; gap:10px}
  .ce-runner { gap:2px; padding:9px 12px }
  .ce-transaction[data-saved=true] { border-color:var(--ms-ok); box-shadow:inset 3px 0 var(--ms-ok) }
  .ce-clock {padding-inline:4px; font-size:12px}
  .ce-gauge {flex:1; background:var(--ms-hairline); border-radius:4px; block-size:5px}
  .ce-gauge div {height:100%; background:var(--ms-accent); border-radius:inherit}
  .ce-sink {gap:14px}
  .ce-sink .ce-modes {inline-size:112px; justify-self:start}
  .ce-sink .ce-modes + .ce-stack {border-inline-start:var(--edge); padding-inline-start:var(--pad)}

  .ce-stages {display:grid; grid-template-columns:repeat(4,1fr); gap:4px; text-align:center; font-weight:620}
  .ce-stages > div {text-wrap:balance; display:grid; justify-items:center; align-content:start; gap:6px; color:var(--ms-ink-muted)}
  .ce-stages > div[data-reached=true] {color:var(--ms-accent)}
  .ce-stages svg { width:42px; height:42px; border-radius:50%; padding:9px; background:var(--ms-surface); border:1px solid currentColor }
  .ce-track {position:relative; height:48px; display:flex; align-items:center}
  .ce-track::before {content:""; position:absolute; inset-inline:12.5%; height:3px;
    background:linear-gradient(to right,var(--ms-accent) calc((var(--cut) - .5) * 100% / 3),var(--ms-border) 0); border-radius:4px}
  .ce-blade { position:absolute; left:calc(var(--cut) * 25%); transform:translateX(-50%); display:grid; place-items:center;
    width:28px; height:36px; border-radius:8px; background:var(--ms-error-soft); border:2px solid var(--ms-error); color:var(--ms-error);
    box-shadow:var(--ms-shadow); font:600 20px/1 var(--ms-font) }
  .ce-track[data-answered=true]::before {background:var(--ms-accent)}
  .ce-track[data-answered=true] .ce-blade {background:var(--ms-accent-subtle); color:var(--ms-accent); border-color:currentColor}
  .ce-track input:disabled { cursor:default }
  .ce-track input {appearance:none; cursor:ew-resize; margin:0; position:absolute; left:calc(25% - 28px); width:calc(50% + 56px); height:44px; background:transparent; touch-action:pan-y}
  .ce-track input::-webkit-slider-thumb {appearance:none; width:56px; height:44px; background:transparent}
  .ce-track input::-moz-range-thumb {width:56px; height:44px; background:transparent; border:none}
  .ce-track input::-moz-range-track {background:transparent}
  .ce-notches { max-inline-size:75%; margin-inline:auto }
  .ce-comparison {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); border-block-start:var(--edge)}
  .ce-ledger,.ce-caller {padding:var(--pad)}
  .ce-ledger {border-inline-end:var(--edge)}
  .ce-ledger > strong {font-size:19px}
  .ce-ledger > button,.ce-caller > button { justify-self:start }
  .ce-answer,.ce-slip { padding:10px 12px; border-radius:var(--ms-key) }
  .ce-answer[data-tone=warn] { background:var(--ms-warn-soft) }
  .ce-answer { background:var(--ms-well); font-size:15px }
  .ce-slip { background:var(--ms-ok-soft) }
  .ce-slip[data-tone=warn] {background:var(--ms-warn-soft)}
  .ce-slip[data-tone=error] {background:var(--ms-error-soft)}
  .ce-slip small {color:inherit}
  .ce-note { font-size:14px; text-wrap:pretty; padding:12px var(--pad); border-block-start:var(--edge) }
  .ce-ledger samp,.ce-datum span {overflow-wrap:normal; min-inline-size:0}

  @container bench (width < 725px) {
    .ce-map { grid-template-columns:minmax(0,1fr) 104px minmax(0,1.15fr) }
    .ce-notches {max-inline-size:none}
    .ce-actions .ce-label { flex-basis:100% }
    .ce-time .ce-row { width:fit-content; max-width:100%; display:grid; gap:6px }
    .ce-time { align-items:flex-start; gap:10px }
    .ce-sink {display:grid; grid-template-columns:1fr 1fr; align-items:start}
    .ce-sink .ce-modes + .ce-stack {border:0; padding:0}
  }
  @container bench (width < 620px) {
    .ce-comparison {grid-template-columns:1fr}
    .ce-ledger {border-inline-end:0; border-block-end:var(--edge)}
    .ce-settings,.ce-options {display:grid; grid-template-columns:1fr}
    .ce-controls {display:grid; grid-template-columns:repeat(2,minmax(0,1fr))}
    .ce button {min-block-size:42px; padding-inline:8px}
    .ce :is(.ce-modes,.ce-notches) button {min-block-size:38px; padding-inline:5px}
    .ce-placements .ce-row {display:grid; grid-template-columns:1fr}
    .ce-stages {font-size:12px; gap:8px; line-height:1.3}
    .ce-notches button span {font-size:12px; line-height:1.5}
  }
  @container bench (width < 360px) {
    .ce button {font-size:12.5px}
    .ce .ce-placements .ce-modes button {padding-inline:2px; font-size:12px}
    .ce .ce-notches button {gap:2px; padding-inline:2px}
    .ce-notches button span {font-size:11.5px}
    .ce-sink {grid-template-columns:1fr}
    .ce-runner { padding-inline:8px }
    .ce-title {font-size:13px}
    .ce-answer {font-size:14px;padding-inline:6px}
    .ce-sink .ce-stack {display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap}
  }
  @media (width < 768px) {
    .ce-map {grid-template-columns:1fr}
    .ce-channel { grid-template-columns:1fr 1fr; gap:6px 36px; padding-block:10px; --dx:0%; --dy:85% }
    .ce-channel > .ce-label,.ce-channel > span {grid-column:1/-1}
    .ce-channel > span {grid-row:3}
    .ce-packet {display:flex; align-items:center; justify-content:flex-end; gap:8px}
    .ce-packet:has(.ce-key) {display:grid; grid-template-columns:auto auto; gap:0 8px; align-items:end}
    .ce-packet:has(.ce-key) .ce-line {grid-area:1/2/3/3}
    .ce-key {align-self:start}
    .ce-return {justify-content:flex-start}
    .ce-line {height:68px}
    .ce-line::before { height:100%; width:0; border-top:0; border-left:1px dashed currentColor }
    .ce-line::after { right:auto; bottom:2px; transform:rotate(135deg) }
    .ce-return .ce-line::after { left:auto; top:2px; bottom:auto; transform:rotate(-45deg) }
    .ce-line svg {height:28px; padding-block:3px}
  }
  @media (prefers-reduced-motion:no-preference) {
    .ce-return[data-active=true] svg {animation:ce-reply 550ms both}
    .ce-transaction[data-saved=true],.ce-tray {animation:ce-stamp 530ms ease-out}
    .ce-blade {transition:left 130ms ease-out}
    @keyframes ce-reply {from{transform:translate(var(--dx,125%),var(--dy,0%))} to{transform:translateX(0)}}
    @keyframes ce-stamp {from{box-shadow:inset 0 0 0 3px var(--ms-accent)}}
  }
  @media (forced-colors:active) {
    .ce button[aria-pressed=true],.ce-blade {outline:2px solid Highlight; outline-offset:-3px}
    .ce-track::before,.ce-gauge div {background:CanvasText}
  }
}
}`
