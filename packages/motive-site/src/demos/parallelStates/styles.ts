export const styles = `@layer site-components {
 @scope ([data-lesson="state-modeling/parallel-states"]) {
  .ms-lesson-article { --ms-measure: 69ch; }
  .ms-lesson-article:not(.ms-curriculum) { padding-block-start:clamp(16px,2vw,30px); }
  .ms-lesson-article .ms-lesson-intro .ms-deck { margin-block-start:8px; line-height:1.55; }
  .ms-lesson-article :is(.ms-lesson,.ms-lesson-prose,.ms-exercises) { max-inline-size:850px; }
  .ms-lesson-article .ms-lesson { margin-block-start:6px; border:0; padding:0; }
  .ms-lesson-article .ms-lesson-progress {
    max-inline-size:none; display:flex; justify-content:start; gap:4px; border:0; padding:0; margin:0 0 10px;
    font:590 14px/1.4 var(--ms-font); white-space:normal;
  }
  .ms-lesson-article .ms-lesson-progress button:enabled {
    min-block-size:40px; padding-inline:14px; color:var(--ms-ink-muted); scroll-margin-block-start:calc(var(--ms-header) + 12px);
  }
  .ms-lesson-article .ms-lesson-progress button[aria-current] {
    color:var(--ms-accent); background:var(--ms-accent-subtle); border-color:currentColor;
  }
  .ms-lesson-progress button:hover,.ps-lab button:enabled:hover { text-decoration:underline; text-underline-offset:.2em; }
  .ms-lesson-article .ms-lesson-beats { margin-block-start:28px; }
  .ms-lesson-article .ms-lesson-beats section[data-selected=true] { padding:0; }
  .ms-lesson-article :is(.ms-lesson-beats,.ms-lesson-prose,.ms-exercises) h2 { font-size:clamp(22px,2vw,27px); line-height:1.2; }
  .ms-lesson-article :is(.ms-prose,.ms-lesson-beats) :is(p,li) { text-wrap:pretty; line-height:1.65; }
  .ms-lesson-article .ms-lesson-prose { margin-block-start:30px; }
  .ms-lesson-prose .ms-prose > section { border-block-start:1px solid var(--ms-hairline); padding-block-start:26px; }
  .ms-prose :is(p,li) a,.ms-lesson-beats p a { padding-block:3px; }
  .ms-lesson-article .ms-inline-code { box-decoration-break:slice; padding-inline:.15em; font-variant-ligatures:none; overflow-wrap:anywhere; }
  .ms-lesson-stage-head .ms-file { display:none; }
  .ms-lesson-article .ms-code-scroll pre { inline-size:100%; }
  .ms-lesson-article .ms-code-line { block-size:auto; min-block-size:20px; }
  .ms-lesson-article .ms-code-line .ms-source { white-space:pre-wrap; overflow-wrap:anywhere; padding-inline-start:2ch; text-indent:-2ch; }
  .ms-lesson-article .ms-lesson-panel[data-panel=Source] { max-block-size:none; }
  .ms-lesson-panel .ms-code-frame { border:0; }
  .ms-lesson-article .ms-lesson-panel:focus-visible { outline-offset:-3px; }
  .ps-lab {
    container: locker / inline-size; color:var(--ms-ink); font:500 14px/1.45 var(--ms-font);
    font-variant-numeric:tabular-nums; overflow-wrap:anywhere;
  }
  .ps-lab > * { --pad:clamp(10px,2.7cqi,22px); }
  .ms-prose .ps-box {
    margin-block:22px; background:var(--ms-surface); border:1px solid var(--ms-border); border-radius:var(--ms-radius);
    box-shadow:var(--ms-shadow); scroll-margin-block-start:calc(var(--ms-header) + 12px);
  }
  .ps-lab :is(dl,dt,dd,div,span,strong,button) { margin:0; min-inline-size:0; }
  .ps-lab button,.ps-lab .ms-lesson-status .ms-reset {
    min-block-size:40px; min-inline-size:24px; border:1px solid var(--ms-ink-muted);
    background:var(--ms-surface-raised); color:var(--ms-ink); padding:6px 10px; font:570 14px/1.4 var(--ms-font);
    scroll-margin-block:calc(var(--ms-header) + 12px) 16px;
  }
  .ps-lab button:hover:enabled { background:var(--ms-accent-subtle); color:var(--ms-accent); border-color:currentColor; }
  .ps-lab button:disabled { background:var(--ms-well); border-style:dashed; color:var(--ms-ink-muted); }
  .ps-lab button:focus-visible { position:relative; z-index:1; outline:2px solid var(--ms-accent); outline-offset:2px; }
  .ps-lab .ps-bar,.ps-name,.ps-current,.ps-counts > div,.ps-lab .ps-read > div {
    display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:5px 12px;
  }
  .ps-lab :is(.ps-toolbar,.ms-lesson-status) { padding:9px var(--pad); border-block-end:1px solid var(--ms-border); font:600 16px/1.35 var(--ms-mono); color:var(--ms-ink); }
  .ps-lab :is(.ps-toolbar,.ms-lesson-status) button,.ps-lab .ms-lesson-status .ms-reset { font-size:13px; min-block-size:34px; }
  .ps-channels,.ps-counts,.ps-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .ps-channels { grid-template-rows:auto auto auto; }
  .ps-channel { padding:var(--pad); display:grid; grid-row:span 3; grid-template-rows:subgrid; row-gap:12px; }
  .ps-channel + .ps-channel { border-inline-start:1px dashed var(--ms-ink-muted); }
  .ps-lab[data-explorable=settlement] .ps-actions { align-self:start; }
  .ps-channel strong { font-size:16px; }
  .ps-query,.ps-read,.ps-results,.ps-copies,.ps-grid,.ps-commit,.ps-counts span {
    font:500 13px/1.55 var(--ms-mono); font-variant-ligatures:none; font-variant-numeric:tabular-nums;
  }
  .ps-query,.ps-phases dt,.ps-read dt,.ps-row button > span,.ps-results > span { color:var(--ms-ink-muted); }
  .ps-lab .ps-leaf,.ps-lab button.ps-leaf:hover:enabled {
    justify-self:start; background:transparent; border:0; padding:0;
    font:610 clamp(18px,3.1cqi,26px)/1.35 var(--ms-mono); color:var(--ms-accent);
    display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding-block:3px;
  }
  .ps-switch { display:flex; inline-size:1.65em; padding:.12em; border:1.5px solid; border-radius:2em; }
  .ps-switch span { inline-size:50%; aspect-ratio:1; background:currentColor; border-radius:50%; }
  [aria-checked=true] .ps-switch { color:var(--ms-on-accent); background:var(--ms-accent); border-color:var(--ms-accent); }
  [aria-checked=true] .ps-switch span { transform:translateX(100%); }
  .ps-actions { display:flex; gap:8px; flex-wrap:wrap; }
  .ps-actions button { flex:1 1 90px; font-family:var(--ms-mono); }
  .ps-trigger { padding:0 var(--pad) var(--pad); }
  .ps-lab button[data-action=Reset],.ps-lab button[data-command=Latch][aria-pressed=true] {
    background:var(--ms-accent); color:var(--ms-on-accent); border-color:var(--ms-accent);
  }
  .ps-lab button[data-action=Reset] { flex:1; inline-size:100%; font:650 15px/1.4 var(--ms-mono); }
  .ps-commit,.ps-results { background:var(--ms-well); border-block-start:1px solid var(--ms-border); padding:14px var(--pad); }
  .ps-commit .ps-bar { font:560 14px/1.5 var(--ms-font); }
  .ps-commit .ms-lesson-seq { font:600 14px/1.5 var(--ms-mono); }
  .ps-commit [data-outcome=Handled],.ps-row[data-tested=true] button > span:last-child { color:var(--ms-ok); }
  .ps-commit [data-outcome=Refused] { color:var(--ms-warn); }
  .ps-commit .ps-phases { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; border-block-start:1px solid var(--ms-border); margin-block-start:10px; padding-block-start:10px; }
  .ps-phases dt { font:560 13px/1.5 var(--ms-font); }
  .ps-phases dd span,.ps-results span { display:block; }
  .ps-phases dd { min-block-size:2lh; }
  .ps-phases > div:not(:last-child) dt::after { content:" →" / ""; }
  .ps-lab .ps-read { display:block; padding:10px var(--pad); border:0; }
  .ps-lab .ps-read > div { padding:0; justify-content:start; }
  .ps-results,.ps-results > div { display:grid; gap:5px; }
  .ps-box :is(.ps-results,.ps-commit) { border-end-start-radius:inherit; border-end-end-radius:inherit; }
  .ps-lab .ps-row { padding:0 8px 6px; }
  .ps-lab .ps-toolbar + .ps-row { padding-block-start:8px; }
  .ps-lab .ps-row button {
    inline-size:100%; display:grid; text-align:start; grid-template-columns:1fr 1.8fr 1fr; gap:6px 16px; padding:10px 14px;
    font-size:13px; font-weight:480;
  }
  .ps-row button > span,.ps-row button > span > span { display:grid; gap:3px; }
  .ps-row button > span:nth-child(2) > span { grid-template-columns:112px 1fr; }
  .ps-row button > span:last-child { text-align:end; }
  .ps-row strong { color:var(--ms-ink); font-weight:610; }
  .ps-row button > span:first-child strong { font-size:15px; }
  .ps-lab .ps-row button[aria-pressed=true] { border-color:var(--ms-accent); background:var(--ms-accent-subtle); box-shadow:inset 3px 0 var(--ms-accent); }
  .ps-current { padding:6px var(--pad) 14px; }
  .ps-current strong { flex:1; }
  .ps-flat { padding:var(--pad); }
  .ps-grid { gap:6px; }
  .ps-grid span { padding:8px; border:1px solid var(--ms-border); border-radius:var(--ms-key); text-align:center; }
  .ps-grid [data-active=true],.ps-copies [data-won=true] { background:var(--ms-accent-subtle); font-weight:650; color:var(--ms-accent); border-color:currentColor; }
  .ps-flat .ps-actions,.ps-flat .ps-copies { margin-block-start:12px; }
  .ps-copies > div { padding:7px; display:grid; grid-template-columns:16ch 1fr auto; gap:6px; }
  .ps-flat .ps-multiplier { border-block-start:1px solid var(--ms-border); padding-block-start:12px; margin-block-start:12px; }
  .ps-multiplier .ps-counts { gap:12px; margin-block-start:10px; }
  .ps-counts > div { padding:10px; background:var(--ms-well); border-radius:var(--ms-inner); }
  @container locker (width < 700px) {
    .ps-name { display:grid; }
    .ps-lab .ps-row button { grid-template-columns:1fr 1fr; gap:4px; }
    .ps-row button > span:nth-child(2) { grid-column:1/-1; grid-row:2; }
    .ps-row button > span:nth-child(2) > span { grid-template-columns:105px 1fr; }
  }
  @container locker (width < 480px) {
    .ps-query { font-size:12px; text-wrap:balance; }
    .ps-channel { row-gap:7px; }
    .ps-actions button { font-size:13px; flex-basis:44%; padding-inline:4px; }
    .ps-channel .ps-actions { flex-direction:column; gap:6px; }
    .ps-channel .ps-actions button { flex-basis:auto; }
    .ps-commit .ps-phases { grid-template-columns:minmax(0,1fr); gap:6px; }
    .ps-commit .ps-phases > div { display:grid; grid-template-columns:68px 1fr; gap:6px; }
    .ps-phases dd { min-block-size:0; }
    .ps-phases dd span { display:inline-block; margin-inline-end:4px; }
    .ps-lab .ps-row button { padding:8px; font-size:12px; }
    .ps-lab .ps-row button > span:first-child strong { font-size:13px; }
    .ps-row button > span:nth-child(2) > span { grid-template-columns:99px 1fr; }
    .ps-lab .ps-bar { gap:4px 8px; }
    .ps-commit .ps-bar,.ps-commit .ms-lesson-seq { font-size:13px; }
    .ps-copies > div { grid-template-columns:1fr auto; }
    .ps-copies code { grid-column:1/-1; grid-row:2; }
    .ps-multiplier .ps-counts { gap:6px; }
    .ps-lab .ps-counts > div { padding:6px; }
    .ps-counts span,.ps-grid { font-size:12px; }
    .ps-grid span { padding-inline:2px; }
    .ps-lab .ps-toolbar { font-size:14px; }
  }
  @media (width < 520px) {
    .ms-lesson-article .ms-lesson-progress button:enabled { padding-inline:6px; flex:auto; }
    .ms-lesson-article .ms-code-line { column-gap:6px; padding-inline:4px; }
    .ms-lesson-article .ms-code-scroll { font-size:12px; }
    .ms-lesson-article .ms-lesson-progress { font-size:13px; }
    .ms-lesson-article .ms-lesson-stage-head { padding-inline:6px; }
  }
  @media (prefers-reduced-motion:no-preference) {
    .ps-switch span { transition:transform 140ms ease-out; }
  }
  @media (forced-colors:active) {
    .ps-lab button,.ms-lesson-progress button { border:1px solid ButtonText; }
    .ps-lab button:disabled { color:GrayText; border:1px dashed GrayText; }
    .ps-lab button[aria-pressed=true],.ms-lesson-progress button[aria-current],.ps-grid [data-active=true],.ps-copies [data-won=true] {
      outline:2px solid Highlight; outline-offset:-4px; text-decoration:underline; text-underline-offset:.2em;
    }
    .ps-switch span { forced-color-adjust:none; background:CanvasText; }
    .ps-lab button[data-action=Reset],.ps-lab button[data-command=Latch][aria-pressed=true] {
      forced-color-adjust:none; background:ButtonFace; color:ButtonText; border:2px solid ButtonText;
    }
    .ps-lab button[data-command=Latch][aria-pressed=true] { text-decoration:underline; }
    .ps-lab button[role=switch] .ps-switch { border-color:ButtonText; background:ButtonFace; }
    .ps-lab button:focus-visible { outline:2px solid Highlight; outline-offset:2px; }
    .ps-lab :is(.ps-channel,.ps-commit,.ps-results,.ps-toolbar) { border-color:CanvasText; }
  }
 }
}`
